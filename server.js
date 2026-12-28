import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import pg from 'pg';

const { Pool } = pg;
const app = express();

const PORT = Number(process.env.PORT || 3001);
const API_VERSION = '0.2.0';
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be configured before starting the API');
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const allowedOrigins = (process.env.CORS_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin not allowed by CORS'));
  }
}));
app.use(express.json());

const ETH_ADDR_RE = /^0x[a-fA-F0-9]{40}$/;

function clampLimit(val, fallback = 24, max = 100) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

function clampOffset(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function normalizeIpfs(uri) {
  if (!uri || typeof uri !== 'string') return null;
  if (uri.startsWith('ipfs://')) return `https://ipfs.io/ipfs/${uri.slice(7)}`;
  return uri;
}

app.get('/health', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT last_block, updated_at FROM indexer_state WHERE id = 'dotone_nft_market'`
    );
    res.json({ ok: true, service: 'dotone-nft-marketplace-api', version: API_VERSION, chainId: 505, rpc: process.env.DOTONE_RPC_URL || 'https://rpc.dotone.online', indexer: rows[0] || null });
  } catch (err) {
    console.error('Health check failed:', err.message);
    res.status(503).json({ ok: false, error: 'Database or indexer unavailable' });
  }
});

app.get('/api/explore', async (req, res) => {
  try {
    const limit = clampLimit(req.query.limit, 24, 100);
    const offset = clampOffset(req.query.offset);
    const paymentToken = req.query.paymentToken ? String(req.query.paymentToken).toLowerCase() : null;
    const search = req.query.q ? String(req.query.q).trim() : '';

    const sortMap = {
      price_asc: 'l.price_wei ASC, l.block_number DESC',
      price_desc: 'l.price_wei DESC, l.block_number DESC',
      newest: 'l.block_number DESC, l.updated_at DESC'
    };
    const orderBy = sortMap[req.query.sort] || sortMap.newest;

    const params = [];
    const where = [`l.status = 'ACTIVE'`];

    if (paymentToken) {
      params.push(paymentToken);
      where.push(`l.payment_token = $${params.length}`);
    }

    if (search) {
      params.push(search);
      const searchIdx = params.length;
      params.push(`%${search}%`);
      const likeIdx = params.length;
      where.push(`(COALESCE(n.metadata->>'name', '') ILIKE $${likeIdx} OR l.token_id::text = $${searchIdx})`);
    }

    params.push(limit, offset);

    const sql = `
      SELECT
        l.listing_id, l.contract_address, l.token_id, l.seller_address,
        l.price_wei, l.payment_token, l.tx_hash, l.block_number,
        n.owner_address, n.token_uri, n.metadata,
        COUNT(*) OVER()::int AS total_count
      FROM listings l
      LEFT JOIN nfts n
        ON n.contract_address = l.contract_address
       AND n.token_id = l.token_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;

    const { rows } = await pool.query(sql, params);
    const total = rows[0]?.total_count ?? 0;

    res.json({
      total,
      limit,
      offset,
      items: rows.map(({ total_count, ...item }) => ({
        ...item,
        image_url: normalizeIpfs(item.metadata?.image)
      }))
    });
  } catch (err) {
    console.error('API request failed:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/stats', async (_req, res) => {
  try {
    const [floorRes, volRes, countRes] = await Promise.all([
      pool.query(
        `SELECT MIN(price_wei) AS floor_price_wei
         FROM listings WHERE status = 'ACTIVE' AND payment_token = 'NATIVE_DOTO'`
      ),
      pool.query(
        `SELECT COALESCE(SUM(price_wei), 0) AS volume_wei, COUNT(*)::int AS sales_count
         FROM market_events WHERE event_name = 'ItemSold'`
      ),
      pool.query(`SELECT COUNT(*)::int AS active_listings FROM listings WHERE status = 'ACTIVE'`)
    ]);

    res.json({
      floor_price_wei: floorRes.rows[0]?.floor_price_wei ?? null,
      volume_wei: volRes.rows[0]?.volume_wei ?? '0',
      sales_count: volRes.rows[0]?.sales_count ?? 0,
      active_listings: countRes.rows[0]?.active_listings ?? 0
    });
  } catch (err) {
    console.error('API request failed:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/profile/:address', async (req, res) => {
  const address = String(req.params.address || '').toLowerCase();
  if (!ETH_ADDR_RE.test(address)) {
    return res.status(400).json({ error: 'Invalid wallet address' });
  }

  try {
    const limit = clampLimit(req.query.limit, 30, 100);
    const offset = clampOffset(req.query.offset);

    const { rows } = await pool.query(
      `
      SELECT
        n.contract_address, n.token_id, n.owner_address, n.token_uri, n.metadata,
        l.listing_id, l.price_wei AS active_price_wei, l.payment_token AS active_payment_token
      FROM nfts n
      LEFT JOIN LATERAL (
        SELECT listing_id, price_wei, payment_token
        FROM listings
        WHERE contract_address = n.contract_address
          AND token_id = n.token_id
          AND status = 'ACTIVE'
        ORDER BY block_number DESC
        LIMIT 1
      ) l ON TRUE
      WHERE n.owner_address = $1
      ORDER BY n.updated_at DESC
      LIMIT $2 OFFSET $3
      `,
      [address, limit, offset]
    );

    res.json({
      address,
      items: rows.map((item) => ({ ...item, image_url: normalizeIpfs(item.metadata?.image) }))
    });
  } catch (err) {
    console.error('API request failed:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/offers', async (req, res) => {
  const contract = String(req.query.contract || '').toLowerCase();
  const tokenId = String(req.query.tokenId || '');
  if (!ETH_ADDR_RE.test(contract) || !/^\d+$/.test(tokenId)) {
    return res.status(400).json({ error: 'Invalid contract or tokenId' });
  }

  try {
    const { rows } = await pool.query(
      `
      SELECT offer_id, buyer_address, amount_wei, payment_token, expires_at, status, block_number
      FROM offers
      WHERE contract_address = $1
        AND token_id = $2
        AND status = 'ACTIVE'
        AND expires_at >= EXTRACT(EPOCH FROM NOW())::bigint
      ORDER BY amount_wei DESC
      `,
      [contract, tokenId]
    );
    res.json({ items: rows });
  } catch (err) {
    console.error('API request failed:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/activity', async (req, res) => {
  try {
    const limit = clampLimit(req.query.limit, 30, 100);
    const contract = req.query.contract ? String(req.query.contract).toLowerCase() : null;
    const tokenId = req.query.tokenId ? String(req.query.tokenId) : null;

    const params = [];
    const where = [];
    if (contract && !ETH_ADDR_RE.test(contract)) {
      return res.status(400).json({ error: 'Invalid contract address' });
    }
    if (tokenId && !/^\d+$/.test(tokenId)) {
      return res.status(400).json({ error: 'Invalid tokenId' });
    }
    if (contract) {
      params.push(contract);
      where.push(`contract_address = $${params.length}`);
    }
    if (tokenId) {
      params.push(tokenId);
      where.push(`token_id = $${params.length}`);
    }
    params.push(limit);

    const sql = `
      SELECT id, tx_hash, log_index, block_number, event_name, contract_address, token_id, from_address, to_address, price_wei, created_at
      FROM market_events
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY block_number DESC, log_index DESC
      LIMIT $${params.length}
    `;
    const { rows } = await pool.query(sql, params);
    res.json({ items: rows });
  } catch (err) {
    console.error('API request failed:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.listen(PORT, () => {
  console.log(`DotOne NFT Market API running on http://localhost:${PORT}`);
});
