ALTER TABLE rewards ADD COLUMN fulfillment_kind TEXT NOT NULL DEFAULT 'standard'
  CHECK (fulfillment_kind IN ('standard','day_off','event_invitation','privilege'));

ALTER TABLE reward_redemptions ADD COLUMN fulfillment_kind TEXT NOT NULL DEFAULT 'standard'
  CHECK (fulfillment_kind IN ('standard','day_off','event_invitation','privilege'));
ALTER TABLE reward_redemptions ADD COLUMN privilege_date TEXT;
ALTER TABLE reward_redemptions ADD COLUMN privilege_confirmation TEXT;

ALTER TABLE auction_terms ADD COLUMN reward_title_snapshot TEXT;
ALTER TABLE auction_terms ADD COLUMN reward_terms_snapshot TEXT;
ALTER TABLE auction_terms ADD COLUMN reward_kind_snapshot TEXT;

UPDATE auction_terms
SET reward_title_snapshot = (SELECT r.title FROM auctions a JOIN rewards r ON r.id=a.reward_id WHERE a.id=auction_id),
    reward_terms_snapshot = (SELECT r.fulfillment_terms FROM auctions a JOIN rewards r ON r.id=a.reward_id WHERE a.id=auction_id),
    reward_kind_snapshot = 'standard'
WHERE auction_id IN (SELECT id FROM auctions WHERE status='active');
