ALTER TABLE portal_news ADD COLUMN importance TEXT NOT NULL DEFAULT 'regular'
  CHECK (importance IN ('regular','important','required'));
ALTER TABLE portal_news ADD COLUMN review_due_at TEXT;

CREATE TABLE portal_news_acknowledgements (
  news_id TEXT NOT NULL REFERENCES portal_news(id) ON DELETE RESTRICT,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  acknowledged_at TEXT NOT NULL,
  PRIMARY KEY (news_id,employee_id)
);
CREATE INDEX ix_news_pending_published ON portal_news(published_at DESC,id)
  WHERE importance='required' AND status='published';
