# DotOne NFT Marketplace

Standalone NFT marketplace for **DotOne Smart Chain (Chain ID 505)**. This repository is independent from My DOTO Wallet.

## Repository layout

- `frontend/index.html` — static Persian RTL marketplace interface for Cloudflare Pages.
- `DotOneNFT.sol` and `DotOneMarketplace.sol` — Solidity contracts.
- `server.js` — Express API.
- `indexer.js` and `schema.sql` — PostgreSQL event indexer and schema.
- `check-dotone.js` — read-only RPC smoke check.
- `render.yaml` — Render API deployment blueprint.
- `.github/workflows/indexer.yml` — scheduled, one-batch indexer workflow.

## Free-tier deployment

### 1. Database (Neon)

Create a PostgreSQL project at https://neon.com and copy its connection string. Keep it private; do not commit it to GitHub.

### 2. API (Render)

Create a Blueprint from this repository at https://render.com and select `render.yaml`. Set `DATABASE_URL` to the Neon connection string. The build runs the idempotent schema initializer, then starts the API.

After deploy, check `https://YOUR-SERVICE.onrender.com/health`. Free web services may sleep when idle.

### 3. Frontend (Cloudflare Pages)

Connect the same repository at https://pages.cloudflare.com with:
- Production branch: `main`
- Root directory: `frontend`
- Build command: leave empty
- Build output directory: `.`

Open the deployed site and enter the Render service origin in the **آدرس API بازار** field (no trailing slash).

### 4. Scheduled indexer

The GitHub Actions workflow runs every 15 minutes and can also be started manually. In repository Settings → Secrets and variables → Actions, add:
- `DATABASE_URL` — Neon connection string
- `NFT_CONTRACT` — deployed NFT contract address
- `MARKET_CONTRACT` — deployed marketplace contract address

Optionally add the repository variable `START_BLOCK` to the block immediately before the first relevant contract event. The workflow skips indexing until all required secrets are present. GitHub Actions is a periodic batch runner, not a continuously running indexer.

## Network

- Chain ID: `505` (`0x1f9`)
- Native currency: `DOTO` (18 decimals)
- RPC: `https://rpc.dotone.online`
- Explorer: `https://dotscan.one`

## Local development

Requires Node.js 20+ and PostgreSQL.

```bash
npm install
cp .env.example .env
# Set DATABASE_URL and deployed contract addresses as applicable.
npm run db:init
npm run check
npm run test:rpc
npm run api
```

Run the continuous indexer separately with `npm run indexer`; for a single indexing batch use `npm run indexer:once`.

## Safety and deployment status

This is a starter implementation, not an audited production marketplace. The frontend and API can be hosted before contracts are deployed, but the marketplace will not show indexed NFTs until valid NFT and marketplace contract addresses are configured and the indexer has processed their events.

Do not deploy contracts or use real funds until Solidity compilation, automated tests, testnet validation, and an independent security review are complete. No contract addresses are configured by default. ERC-20 purchases remain disabled pending a safe token allowlist and approval/decimal handling.

The NFT contract currently permits public minting; confirm that this is intentional before any production deployment.
