# DotOne NFT Marketplace

Standalone NFT marketplace project for **DotOne Smart Chain (Chain ID 505)**.
This repository is independent from My DOTO Wallet.

## Included modules

- `frontend/dotone_nft_market.html` — Persian RTL single-page wallet-connected interface.
- `contracts/DotOneNFT.sol` — ERC-721 collection contract with ERC-2981 royalties.
- `contracts/DotOneMarketplace.sol` — fixed-price listings, native DOTO/ERC-20 payments, offers and pull-based proceeds.
- `indexer/` — PostgreSQL schema and event indexer.
- `api/server.js` — Explore, stats, profile, offers, activity and health endpoints.

## Requirements

- Node.js 20+
- PostgreSQL 14+
- Solidity 0.8.24
- A wallet supporting EIP-1193

## Local setup

```bash
npm install
cp .env.example .env
# Edit .env and set DATABASE_URL plus deployed NFT_CONTRACT and MARKET_CONTRACT.
npm run db:init
npm run compile:contracts
npm run test:rpc
npm run api
# In a second terminal:
npm run indexer
```

Serve the frontend from a local static server (for example `npx http-server frontend -p 8080`).
Set `CORS_ORIGINS` to the exact frontend origin when running the API in a non-local environment.

## Network

- Chain ID: `505` (`0x1f9`)
- Native currency: `DOTO` (18 decimals)
- RPC: `https://rpc.dotone.online`
- Explorer: `https://dotscan.one`

## Frontend Explore

The frontend now reads `/api/explore` and `/api/stats`, supports name/token-ID search,
sort order and pagination, and submits native-DOTO purchases using the listing ID and
exact indexed wei price. Enter the deployed NFT and marketplace contract addresses in
the contract settings section. Set the API base URL to the deployed API origin.

ERC-20 purchases remain deliberately disabled in the UI until an explicit token allowlist,
approval flow, and token-decimal handling are implemented.

## Testnet smoke check

`npm run test:rpc` performs read-only RPC checks against Chain ID 505. If deployed
contract addresses are supplied in `.env`, it also verifies that bytecode exists at
those addresses. It never sends a transaction.

## Important deployment status

The supplied ZIP is a starter implementation, not a production-ready marketplace.
The frontend currently requires contract addresses to be entered manually and does not yet consume the Explore API.
No contract addresses are configured in `.env.example`; zero addresses are placeholders only.
Do not deploy to mainnet or use real funds until the contracts have been independently audited and tested on a testnet.

## Initial review notes

- Listing IDs now use a monotonically increasing contract nonce and no longer depend on `tx.origin`.
- NFT minting remains permissionless by design in this starter; confirm whether public minting is intended before mainnet.
- Expired offer escrow can now be reclaimed by anyone, with the refund always returned to the original buyer.
- The browser UI is an admin/interaction prototype, not yet a complete browse-and-buy marketplace.
- ERC-20 listing purchases require buyer allowance, but the current UI does not implement the approval flow.
- The indexer is configured for one NFT contract and one marketplace contract only.


## Work completed in v0.2

- Added an Explore interface connected to the API: NFT cards, metadata images, search,
  sorting, pagination, market statistics and native-DOTO purchase transactions.
- Kept ERC-20 purchases disabled in the UI because a safe approval/token-decimal flow
  and an explicit payment-token allowlist are not yet implemented.
- Removed `tx.origin` from listing-ID generation and replaced it with a chain/contract
  scoped monotonic nonce.
- Added permissionless cleanup for expired offers; refunds always return to the offer buyer.
- Added recipient/URI/royalty bounds to the NFT contract.
- Added a read-only RPC/contract-code smoke-check script.

## Verification performed in this workspace

- `node --check` passed for API, indexer, RPC smoke-check script and inline frontend JavaScript.
- Live RPC check could not complete because DNS/network access to `rpc.dotone.online`
  was unavailable in this execution environment.
- Solidity compilation and automated contract tests remain pending dependency installation.
