export function activePortalAdmins(db, now = new Date().toISOString()) {
  return db.prepare(`SELECT DISTINCT e.id, e.employee_number
    FROM employees e JOIN accounts a ON a.employee_id=e.id
    JOIN account_role_assignments ara ON ara.account_id=a.id JOIN roles r ON r.id=ara.role_id
    WHERE e.employment_status='active' AND a.status='active' AND r.code='portal_admin'
      AND r.active=1 AND ara.valid_from<=? AND (ara.valid_to IS NULL OR ara.valid_to>?)
    ORDER BY e.id`).all(now, now);
}

export const lastAdminError = "Операция оставит портал без активного администратора. Сохраните хотя бы одного действующего администратора.";

// Call inside the same write transaction as the change.
export function assertPortalAdminRemains(db, previousAdmins, now) {
  if (previousAdmins.length && !activePortalAdmins(db, now).length) {
    throw Object.assign(new Error(lastAdminError), { status: 409 });
  }
}
