import 'dotenv/config';
import { ethers } from 'ethers';
import pg from 'pg';

const { Pool } = pg;

const RPC_URL = process.env.DOTONE_RPC_URL || 'https://rpc.dotone.online';
const NFT_ADDRESS = (process.env.NFT_CONTRACT || '').toLowerCase();
const MARKET_ADDRESS = (process.env.MARKET_CONTRACT || '').toLowerCase();

for (const [name, value] of [['NFT_CONTRACT', NFT_ADDRESS], ['MARKET_CONTRACT', MARKET_ADDRESS]]) {
  if (!ethers.isAddress(value) || value === ethers.ZeroAddress) {
    throw new Error(`${name} must be set to a deployed, non-zero contract address`);
  }
}
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be configured before starting the indexer');
}
const START_BLOCK = Number(process.env.START_BLOCK || 0);
const BATCH_SIZE = Number(process.env.BATCH_SIZE || 500);
const CONFIRMATIONS = Number(process.env.CONFIRMATIONS || 3);
const POLL_MS = Number(process.env.POLL_MS || 4000);

const provider = new ethers.JsonRpcProvider(RPC_URL, 505, { staticNetwork: true });
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const NFT_ABI = [
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
  'function tokenURI(uint256 tokenId) view returns (string)'
];

const MARKET_ABI = [
  'event ItemListed(bytes32 indexed listingId, address indexed nftContract, uint256 indexed tokenId, address seller, uint256 price, address paymentToken)',
  'event ItemSold(bytes32 indexed listingId, address indexed buyer, uint256 price)',
  'event ItemCancelled(bytes32 indexed listingId)',
  'event OfferCreated(bytes32 indexed offerId, address indexed nftContract, uint256 indexed tokenId, address buyer, uint256 amount, address paymentToken, uint64 expiresAt)',
  'event OfferAccepted(bytes32 indexed offerId, address indexed seller, address indexed buyer, uint256 amount)',
  'event OfferCancelled(bytes32 indexed offerId)'
];

const nftContract = new ethers.Contract(NFT_ADDRESS, NFT_ABI, provider);
const nftIface = new ethers.Interface(NFT_ABI);
const marketIface = new ethers.Interface(MARKET_ABI);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getLastIndexedBlock(client) {
  const { rows } = await client.query(
    `SELECT last_block FROM indexer_state WHERE id = 'dotone_nft_market'`
  );
  const current = rows[0] ? Number(rows[0].last_block) : 0;
  return Math.max(current, START_BLOCK > 0 ? START_BLOCK - 1 : current);
}

async function handleLogs(client, logs) {
  for (const log of logs) {
    const addr = log.address.toLowerCase();
    const txHash = log.transactionHash.toLowerCase();
    const logIndex = log.index;
    const blockNumber = log.blockNumber;

    if (addr === NFT_ADDRESS) {
      let parsed;
      try { parsed = nftIface.parseLog(log); } catch { continue; }
      if (parsed?.name === 'Transfer') {
        const from = parsed.args.from.toLowerCase();
        const to = parsed.args.to.toLowerCase();
        const tokenId = parsed.args.tokenId.toString();

        await client.query(
          `INSERT INTO nfts (contract_address, token_id, owner_address)
           VALUES ($1, $2, $3)
           ON CONFLICT (contract_address, token_id)
           DO UPDATE SET owner_address = EXCLUDED.owner_address, updated_at = NOW()`,
          [addr, tokenId, to]
        );

        if (from !== ethers.ZeroAddress) {
          await client.query(
            `UPDATE listings SET status = 'CANCELLED', updated_at = NOW()
             WHERE contract_address = $1 AND token_id = $2 AND status = 'ACTIVE' AND seller_address = $3`,
            [addr, tokenId, from]
          );
        }

        await client.query(
          `INSERT INTO market_events (tx_hash, log_index, block_number, event_name, contract_address, token_id, from_address, to_address)
           VALUES ($1, $2, $3, 'Transfer', $4, $5, $6, $7)
           ON CONFLICT (tx_hash, log_index) DO NOTHING`,
          [txHash, logIndex, blockNumber, addr, tokenId, from, to]
        );
      }
    }

    if (addr === MARKET_ADDRESS) {
      let parsed;
      try { parsed = marketIface.parseLog(log); } catch { continue; }

      if (parsed?.name === 'ItemListed') {
        const listingId = parsed.args.listingId.toLowerCase();
        const nftAddr = parsed.args.nftContract.toLowerCase();
        const tokenId = parsed.args.tokenId.toString();
        const seller = parsed.args.seller.toLowerCase();
        const priceWei = parsed.args.price.toString();
        const paymentToken =
          parsed.args.paymentToken === ethers.ZeroAddress
            ? 'NATIVE_DOTO'
            : parsed.args.paymentToken.toLowerCase();

        await client.query(
          `INSERT INTO listings (listing_id, contract_address, token_id, seller_address, price_wei, payment_token, status, tx_hash, block_number)
           VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8)
           ON CONFLICT (listing_id)
           DO UPDATE SET price_wei = EXCLUDED.price_wei, status = 'ACTIVE', tx_hash = EXCLUDED.tx_hash, block_number = EXCLUDED.block_number, updated_at = NOW()`,
          [listingId, nftAddr, tokenId, seller, priceWei, paymentToken, txHash, blockNumber]
        );

        await client.query(
          `INSERT INTO market_events (tx_hash, log_index, block_number, event_name, contract_address, token_id, from_address, price_wei)
           VALUES ($1, $2, $3, 'ItemListed', $4, $5, $6, $7)
           ON CONFLICT (tx_hash, log_index) DO NOTHING`,
          [txHash, logIndex, blockNumber, nftAddr, tokenId, seller, priceWei]
        );
      }

      if (parsed?.name === 'ItemSold') {
        const listingId = parsed.args.listingId.toLowerCase();
        const buyer = parsed.args.buyer.toLowerCase();
        const priceWei = parsed.args.price.toString();

        const { rows } = await client.query(
          `UPDATE listings SET status = 'SOLD', block_number = $2, updated_at = NOW()
           WHERE listing_id = $1 RETURNING contract_address, token_id`,
          [listingId, blockNumber]
        );

        const item = rows[0];
        await client.query(
          `INSERT INTO market_events (tx_hash, log_index, block_number, event_name, contract_address, token_id, to_address, price_wei)
           VALUES ($1, $2, $3, 'ItemSold', $4, $5, $6, $7)
           ON CONFLICT (tx_hash, log_index) DO NOTHING`,
          [txHash, logIndex, blockNumber, item?.contract_address || MARKET_ADDRESS, item?.token_id || null, buyer, priceWei]
        );
      }

      if (parsed?.name === 'ItemCancelled') {
        const listingId = parsed.args.listingId.toLowerCase();
        await client.query(
          `UPDATE listings SET status = 'CANCELLED', block_number = $2, updated_at = NOW()
           WHERE listing_id = $1`,
          [listingId, blockNumber]
        );
      }

      if (parsed?.name === 'OfferCreated') {
        const offerId = parsed.args.offerId.toLowerCase();
        const nftAddr = parsed.args.nftContract.toLowerCase();
        const tokenId = parsed.args.tokenId.toString();
        const buyer = parsed.args.buyer.toLowerCase();
        const amountWei = parsed.args.amount.toString();
        const paymentToken =
          parsed.args.paymentToken === ethers.ZeroAddress
            ? 'NATIVE_DOTO'
            : parsed.args.paymentToken.toLowerCase();
        const expiresAt = Number(parsed.args.expiresAt);

        await client.query(
          `INSERT INTO offers (offer_id, contract_address, token_id, buyer_address, amount_wei, payment_token, expires_at, status, tx_hash, block_number)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', $8, $9)
           ON CONFLICT (offer_id)
           DO UPDATE SET amount_wei = EXCLUDED.amount_wei, expires_at = EXCLUDED.expires_at, status = 'ACTIVE', tx_hash = EXCLUDED.tx_hash, block_number = EXCLUDED.block_number, updated_at = NOW()`,
          [offerId, nftAddr, tokenId, buyer, amountWei, paymentToken, expiresAt, txHash, blockNumber]
        );
      }

      if (parsed?.name === 'OfferAccepted') {
        const offerId = parsed.args.offerId.toLowerCase();
        const seller = parsed.args.seller.toLowerCase();
        const buyer = parsed.args.buyer.toLowerCase();
        const amountWei = parsed.args.amount.toString();

        const { rows } = await client.query(
          `UPDATE offers SET status = 'ACCEPTED', block_number = $2, updated_at = NOW()
           WHERE offer_id = $1 RETURNING contract_address, token_id`,
          [offerId, blockNumber]
        );

        const item = rows[0];
        if (item) {
          await client.query(
            `UPDATE listings SET status = 'CANCELLED', updated_at = NOW()
             WHERE contract_address = $1 AND token_id = $2 AND status = 'ACTIVE'`,
            [item.contract_address, item.token_id]
          );
        }

        await client.query(
          `INSERT INTO market_events (tx_hash, log_index, block_number, event_name, contract_address, token_id, from_address, to_address, price_wei)
           VALUES ($1, $2, $3, 'OfferAccepted', $4, $5, $6, $7, $8)
           ON CONFLICT (tx_hash, log_index) DO NOTHING`,
          [txHash, logIndex, blockNumber, item?.contract_address || MARKET_ADDRESS, item?.token_id || null, seller, buyer, amountWei]
        );
      }

      if (parsed?.name === 'OfferCancelled') {
        const offerId = parsed.args.offerId.toLowerCase();
        await client.query(
          `UPDATE offers SET status = 'CANCELLED', block_number = $2, updated_at = NOW()
           WHERE offer_id = $1`,
          [offerId, blockNumber]
        );
      }
    }
  }
}

async function syncPendingMetadata(limit = 20) {
  const { rows } = await pool.query(
    `SELECT contract_address, token_id FROM nfts WHERE metadata_synced = FALSE LIMIT $1`,
    [limit]
  );

  for (const row of rows) {
    try {
      const rawUri = await nftContract.tokenURI(row.token_id);
      const httpUri = rawUri.startsWith('ipfs://')
        ? `https://ipfs.io/ipfs/${rawUri.slice(7)}`
        : rawUri;

      const res = await fetch(httpUri, { signal: AbortSignal.timeout(8000) });
      const meta = res.ok ? await res.json() : null;

      await pool.query(
        `UPDATE nfts SET token_uri = $3, metadata = $4::jsonb, metadata_synced = TRUE, updated_at = NOW()
         WHERE contract_address = $1 AND token_id = $2`,
        [row.contract_address, row.token_id, rawUri, meta ? JSON.stringify(meta) : null]
      );
    } catch {
      // retry next poll
    }
  }
}

async function run() {
  console.log('DotOne NFT Indexer started on Chain ID 505');
  while (true) {
    const client = await pool.connect();
    try {
      const latest = await provider.getBlockNumber();
      const safeHead = Math.max(0, latest - CONFIRMATIONS);
      const lastIndexed = await getLastIndexedBlock(client);

      if (lastIndexed < safeHead) {
        const fromBlock = lastIndexed + 1;
        const toBlock = Math.min(safeHead, fromBlock + BATCH_SIZE - 1);

        const [nftLogs, marketLogs] = await Promise.all([
          provider.getLogs({ address: NFT_ADDRESS, fromBlock, toBlock }),
          provider.getLogs({ address: MARKET_ADDRESS, fromBlock, toBlock })
        ]);

        const merged = [...nftLogs, ...marketLogs].sort((a, b) =>
          a.blockNumber !== b.blockNumber ? a.blockNumber - b.blockNumber : a.index - b.index
        );

        await client.query('BEGIN');
        await handleLogs(client, merged);
        await client.query(
          `UPDATE indexer_state SET last_block = $1, updated_at = NOW() WHERE id = 'dotone_nft_market'`,
          [toBlock]
        );
        await client.query('COMMIT');
        console.log(`Indexed blocks ${fromBlock}..${toBlock} (${merged.length} logs)`);
      } else {
        await sleep(POLL_MS);
      }

      await syncPendingMetadata();
      if (process.env.RUN_ONCE === 'true') break;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('Indexer error:', err.message);
      if (process.env.RUN_ONCE === 'true') throw err;
      await sleep(POLL_MS * 2);
    } finally {
      client.release();
    }
  }
}

run()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error('Indexer stopped:', err);
    await pool.end().catch(() => {});
    process.exitCode = 1;
  });
