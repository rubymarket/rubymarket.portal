ALTER TABLE practical_task_assignments ADD COLUMN due_notice_at TEXT;
ALTER TABLE practical_task_assignments ADD COLUMN overdue_notice_at TEXT;

CREATE INDEX practical_tasks_by_due ON practical_tasks(due_at,id) WHERE status='published' AND due_at IS NOT NULL;
