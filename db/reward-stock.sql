CREATE TABLE IF NOT EXISTS reward_stock_movements (
  id INTEGER PRIMARY KEY,
  reward_id TEXT NOT NULL REFERENCES rewards(id) ON DELETE RESTRICT,
  operation TEXT NOT NULL,
  quantity_delta INTEGER NOT NULL,
  reserved_delta INTEGER NOT NULL,
  quantity_after INTEGER NOT NULL,
  reserved_after INTEGER NOT NULL,
  reference_id TEXT,
  actor_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  reason TEXT,
  occurred_at TEXT NOT NULL,
  request_key TEXT,
  UNIQUE (reward_id, request_key)
);
CREATE INDEX IF NOT EXISTS ix_reward_stock_movements ON reward_stock_movements(reward_id,id DESC);

INSERT INTO reward_stock_movements(reward_id,operation,quantity_delta,reserved_delta,quantity_after,reserved_after,occurred_at)
SELECT reward_id,'baseline',0,0,quantity_available,quantity_reserved,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM reward_inventory;
