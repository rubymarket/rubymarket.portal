ALTER TABLE rewards ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE rewards ADD COLUMN fulfillment_terms TEXT NOT NULL DEFAULT '';
ALTER TABLE rewards ADD COLUMN offer_revision INTEGER NOT NULL DEFAULT 1;

ALTER TABLE reward_redemptions ADD COLUMN title_snapshot TEXT;
ALTER TABLE reward_redemptions ADD COLUMN fulfillment_terms_snapshot TEXT;
UPDATE reward_redemptions SET title_snapshot=(SELECT title FROM rewards WHERE rewards.id=reward_redemptions.reward_id);

CREATE TABLE reward_photos (
  reward_id TEXT PRIMARY KEY REFERENCES rewards(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK(media_type IN ('image/jpeg','image/png','image/webp')),
  bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 2097152),
  updated_at TEXT NOT NULL
);
