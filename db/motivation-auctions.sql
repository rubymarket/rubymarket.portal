CREATE TABLE auction_terms (
  auction_id TEXT PRIMARY KEY REFERENCES auctions(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  opening_bid INTEGER NOT NULL CHECK(opening_bid > 0),
  revision INTEGER NOT NULL DEFAULT 1,
  leader_bid_id TEXT REFERENCES auction_bids(id) ON DELETE RESTRICT,
  redemption_id TEXT UNIQUE REFERENCES reward_redemptions(id) ON DELETE RESTRICT,
  closed_reason TEXT
);

ALTER TABLE auction_bids ADD COLUMN request_key TEXT;
CREATE UNIQUE INDEX ix_auction_bid_request ON auction_bids(auction_id,employee_id,request_key) WHERE request_key IS NOT NULL;
CREATE INDEX ix_auction_bid_employee ON auction_bids(auction_id,employee_id,placed_at,id);
CREATE INDEX ix_auction_settlement ON auctions(status,ends_at);
