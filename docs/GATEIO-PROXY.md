# LEO Gate.io Proxy

This Worker is a narrow, read-only proxy for the public Gate.io Spot endpoints used by LEO:
- `/spot/tickers?currency_pair=SOL_USDT`
- `/spot/candlesticks?currency_pair=SOL_USDT&interval=...`

It does not accept arbitrary upstream URLs, does not expose private/account endpoints, and allows browser CORS only from the LEO GitHub Pages origin.

## One-time deployment setup

The Worker must be deployed to a Cloudflare account. GitHub Pages cannot run a server-side proxy by itself.

1. In Cloudflare, create an API token with **Workers Scripts: Edit** permission for the target account.
2. In the GitHub repository settings, add Actions repository secrets:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
3. Run the GitHub Actions workflow **Deploy Gate.io proxy** (or push a change under `proxy/`).
4. Copy the resulting Worker URL, normally `https://leo-gate-proxy.<your-workers-subdomain>.workers.dev`.

## Connect the app

After deployment, set `GATE_PROXY_BASE` in the LEO app to the exact Worker URL and route Gate.io requests through `/spot/...`. Do not guess the workers.dev subdomain. Verify ticker and 5m/15m/1h candles before enabling historical backfill.

## Smoke tests

Open these URLs on the deployed Worker:
- `/spot/tickers?currency_pair=SOL_USDT`
- `/spot/candlesticks?currency_pair=SOL_USDT&interval=5m&limit=3`

Both must return JSON from Gate.io. A request from a non-LEO origin should not receive permissive CORS headers.
