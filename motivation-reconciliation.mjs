const pageSize = 30;
const dayMs = 24 * 60 * 60 * 1000;
const walletKeys = "SELECT employee_id FROM point_wallets UNION SELECT employee_id FROM points_ledger";

const walletIssues = `
  WITH ledger AS (
    SELECT employee_id, SUM(delta) AS expected FROM points_ledger GROUP BY employee_id
  )
  SELECT k.employee_id AS id, w.balance AS actual, COALESCE(l.expected, 0) AS expected
  FROM (${walletKeys}) k
  LEFT JOIN point_wallets w ON w.employee_id=k.employee_id
  LEFT JOIN ledger l ON l.employee_id=k.employee_id
  WHERE w.balance IS NULL OR w.balance<>COALESCE(l.expected, 0)`;

// An opening balance has no per-order journal for prior issues.
const rewardIssues = `
  WITH steps AS (
    SELECT *,
      LAG(quantity_after, 1, 0) OVER stock_order AS prior_quantity,
      LAG(reserved_after, 1, 0) OVER stock_order AS prior_reserved,
      ROW_NUMBER() OVER stock_order AS sequence
    FROM reward_stock_movements
    WINDOW stock_order AS (PARTITION BY reward_id ORDER BY id)
  ), stock AS (
    SELECT reward_id,
      MIN(occurred_at) FILTER (WHERE operation='baseline') AS baseline_at,
      SUM(CASE WHEN operation='baseline' THEN quantity_after ELSE quantity_delta END) AS quantity,
      SUM(CASE WHEN operation='baseline' THEN reserved_after ELSE reserved_delta END) AS reserved,
      COUNT(*) FILTER (WHERE quantity_after<0 OR reserved_after<0 OR reserved_after>quantity_after
        OR (operation='baseline' AND (sequence<>1 OR quantity_delta<>0 OR reserved_delta<>0))
        OR (operation<>'baseline' AND (quantity_after<>prior_quantity+quantity_delta
          OR reserved_after<>prior_reserved+reserved_delta))) AS inconsistencies
    FROM steps GROUP BY reward_id
  ), commitments AS (
    SELECT reward_id, SUM(amount) AS total FROM (
      SELECT reward_id, COUNT(*) AS amount FROM reward_redemptions
        WHERE status IN ('requested','approved') GROUP BY reward_id
      UNION ALL
      SELECT reward_id, COUNT(*) AS amount FROM auctions WHERE status='active' GROUP BY reward_id
    ) GROUP BY reward_id
  ), issue_movements AS (
    SELECT reward_id, reference_id, COUNT(*) AS movements,
      COUNT(*) FILTER (WHERE quantity_delta=-1 AND reserved_delta=-1) AS valid_deltas
    FROM reward_stock_movements WHERE operation='order_issued' GROUP BY reward_id, reference_id
  ), issue_problems AS (
    SELECT reward_id, SUM(amount) AS total FROM (
      SELECT o.reward_id, COUNT(*) AS amount FROM reward_redemptions o
      LEFT JOIN stock s ON s.reward_id=o.reward_id
      LEFT JOIN issue_movements m ON m.reward_id=o.reward_id AND m.reference_id=o.id
      WHERE o.status='issued' AND (m.movements IS NOT NULL OR s.baseline_at IS NULL OR o.processed_at>s.baseline_at)
        AND (COALESCE(m.movements,0)<>1 OR COALESCE(m.valid_deltas,0)<>1)
      GROUP BY o.reward_id
      UNION ALL
      SELECT m.reward_id, COUNT(*) AS amount FROM issue_movements m
      LEFT JOIN reward_redemptions o ON o.id=m.reference_id AND o.reward_id=m.reward_id AND o.status='issued'
      WHERE o.id IS NULL GROUP BY m.reward_id
    ) GROUP BY reward_id
  ), comparison AS (
    SELECT r.id, i.quantity_available AS quantity, i.quantity_reserved AS reserved,
      COALESCE(s.quantity,0) AS journalQuantity, COALESCE(s.reserved,0) AS journalReserved,
      COALESCE(c.total,0) AS commitments, COALESCE(s.inconsistencies,0) AS movementIssues,
      COALESCE(p.total,0) AS issueProblems, s.reward_id IS NOT NULL AS journalExists
    FROM rewards r LEFT JOIN reward_inventory i ON i.reward_id=r.id
    LEFT JOIN stock s ON s.reward_id=r.id LEFT JOIN commitments c ON c.reward_id=r.id
    LEFT JOIN issue_problems p ON p.reward_id=r.id
  )
  SELECT id, quantity, reserved, journalQuantity, journalReserved, commitments, movementIssues, issueProblems
  FROM comparison WHERE COALESCE(quantity,0)<>journalQuantity OR COALESCE(reserved,0)<>journalReserved
    OR COALESCE(reserved,0)<>commitments OR movementIssues>0 OR issueProblems>0 OR (quantity IS NULL AND journalExists)`;

export function runMotivationReconciliation(db, trigger = "scheduled") {
  db.exec("BEGIN IMMEDIATE");
  try {
    const wallets = db.prepare(`SELECT COUNT(*) AS total FROM (${walletKeys})`).get().total;
    const rewards = db.prepare("SELECT COUNT(*) AS total FROM rewards").get().total;
    db.exec("DELETE FROM motivation_reconciliation_issues");
    const insert = db.prepare("INSERT INTO motivation_reconciliation_issues (kind, subject_id, details_json) VALUES (?,?,?)");
    for (const [kind, query] of [["wallet", walletIssues], ["reward", rewardIssues]]) {
      for (const { id, ...details } of db.prepare(query).iterate()) insert.run(kind, id, JSON.stringify(details));
    }
    db.prepare(`INSERT INTO motivation_reconciliation (id, revision, checked_at, trigger, wallets_checked, rewards_checked)
      VALUES (1,1,?,?,?,?) ON CONFLICT (id) DO UPDATE SET revision=revision+1,
      checked_at=excluded.checked_at, trigger=excluded.trigger, wallets_checked=excluded.wallets_checked,
      rewards_checked=excluded.rewards_checked`).run(new Date().toISOString(), trigger, wallets, rewards);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function runScheduledMotivationReconciliation(db) {
  const last = db.prepare("SELECT checked_at FROM motivation_reconciliation WHERE id=1").get();
  if (!last || Date.now() - Date.parse(last.checked_at) >= dayMs) runMotivationReconciliation(db);
}

export function readMotivationReconciliation(db, params) {
  const kind = params.get("kind") ?? "wallet";
  const offset = Number(params.get("offset") ?? "0");
  if (!["wallet", "reward"].includes(kind) || !Number.isSafeInteger(offset) || offset < 0) {
    throw Object.assign(new Error("Проверьте параметры отчёта."), { status: 400 });
  }
  const report = db.prepare(`SELECT revision, checked_at AS checkedAt, trigger,
    wallets_checked AS walletsChecked, rewards_checked AS rewardsChecked FROM motivation_reconciliation WHERE id=1`).get();
  if (!report) return { report: null, items: [], previousOffset: null, nextOffset: null, offset: 0 };

  const counts = { wallet: 0, reward: 0 };
  for (const row of db.prepare("SELECT kind, COUNT(*) AS total FROM motivation_reconciliation_issues GROUP BY kind").all()) {
    counts[row.kind] = row.total;
  }
  const from = params.has("revision") && params.get("revision") !== String(report.revision) ? 0 : offset;
  const rows = db.prepare(`SELECT i.subject_id AS id, COALESCE(e.full_name, r.title, i.subject_id) AS label, i.details_json
    FROM motivation_reconciliation_issues i
    LEFT JOIN employees e ON i.kind='wallet' AND e.id=i.subject_id
    LEFT JOIN rewards r ON i.kind='reward' AND r.id=i.subject_id
    WHERE i.kind=? ORDER BY i.subject_id LIMIT ? OFFSET ?`).all(kind, pageSize, from);
  return {
    report: { ...report, counts },
    items: rows.map(({ id, label, details_json }) => ({ id, label, ...JSON.parse(details_json) })),
    previousOffset: from ? Math.max(0, from - pageSize) : null,
    nextOffset: from + rows.length < counts[kind] ? from + rows.length : null,
    offset: from,
  };
}
