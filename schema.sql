CREATE TABLE IF NOT EXISTS indexer_state (
  id TEXT PRIMARY KEY,
  last_block BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO indexer_state (id, last_block)
VALUES ('dotone_nft_market', 0)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS nfts (
  contract_address TEXT NOT NULL,
  token_id NUMERIC(78, 0) NOT NULL,
  owner_address TEXT NOT NULL,
  token_uri TEXT,
  metadata JSONB,
  metadata_synced BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (contract_address, token_id)
);

CREATE TABLE IF NOT EXISTS listings (
  listing_id TEXT PRIMARY KEY,
  contract_address TEXT NOT NULL,
  token_id NUMERIC(78, 0) NOT NULL,
  seller_address TEXT NOT NULL,
  price_wei NUMERIC(78, 0) NOT NULL,
  payment_token TEXT NOT NULL DEFAULT 'NATIVE_DOTO',
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'SOLD', 'CANCELLED')),
  tx_hash TEXT NOT NULL,
  block_number BIGINT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS offers (
  offer_id TEXT PRIMARY KEY,
  contract_address TEXT NOT NULL,
  token_id NUMERIC(78, 0) NOT NULL,
  buyer_address TEXT NOT NULL,
  amount_wei NUMERIC(78, 0) NOT NULL,
  payment_token TEXT NOT NULL DEFAULT 'NATIVE_DOTO',
  expires_at BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'ACCEPTED', 'CANCELLED')),
  tx_hash TEXT NOT NULL,
  block_number BIGINT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS market_events (
  id BIGSERIAL PRIMARY KEY,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  block_number BIGINT NOT NULL,
  event_name TEXT NOT NULL,
  contract_address TEXT NOT NULL,
  token_id NUMERIC(78, 0),
  from_address TEXT,
  to_address TEXT,
  price_wei NUMERIC(78, 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tx_hash, log_index)
);

CREATE INDEX IF NOT EXISTS idx_listings_status_price
  ON listings (status, price_wei ASC);

CREATE INDEX IF NOT EXISTS idx_nfts_owner
  ON nfts (owner_address);

CREATE INDEX IF NOT EXISTS idx_offers_token_status
  ON offers (contract_address, token_id, status, amount_wei DESC);
