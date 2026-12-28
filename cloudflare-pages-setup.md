# Cloudflare Pages deployment

This repository's static frontend entry point is `frontend/index.html`.

Create a Pages project and connect this GitHub repository with:

- Production branch: `main`
- Root directory: `frontend`
- Build command: leave empty
- Build output directory: `.`

After the first deployment, open the marketplace and enter the deployed Render API origin in the **آدرس API بازار** field (for example, the Render `onrender.com` origin). Do not include a trailing slash.

The frontend is static. Node.js API and PostgreSQL are hosted separately; Pages does not run `server.js` or the indexer.
