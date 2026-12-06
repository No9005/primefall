# Deploying the online server to Cloudflare

The online server (`apps/server`) is a Cloudflare Worker with one Durable Object per **Lobby** and one global object for **Matchmaking** (ADR 0028). The web app stays a static site on Vercel. The GitHub Action `.github/workflows/deploy-server.yml` deploys the Worker with Wrangler from a GitHub runner. You can do all of it in a mobile browser (use "Desktop site" if a page looks cramped).

> **Not run against Cloudflare.** The workflow, the commands and the steps below follow Wrangler's and Cloudflare's documented behaviour, but nobody has run them against a real account yet. The first deploy is the test: read its log.

## When it deploys

- **Automatically**, on a push to `main` that changes something the server is built from: `apps/server/**`, `packages/protocol/**`, `packages/game-core/**`, `package.json`, `package-lock.json` or the workflow file itself. A merge that only touches the web app, docs or other files does not deploy.
- **By hand**, any time: repo -> **Actions** tab -> **Deploy server** (left list) -> **Run workflow** -> pick the branch or type a tag or commit (default `main`) -> **Run workflow**. Use it for the first deploy, for a re-deploy, or to put an older ref back.

There is no deploy for pull requests and none on a schedule. Typecheck and tests are not repeated in this workflow; CI already runs them on every pull request.

## One-time setup

| Name | Kind | Where to set it | What breaks without it |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | repository **secret** | repo -> Settings -> Secrets and variables -> Actions -> Secrets | The first step of the workflow fails with "Repository secret CLOUDFLARE_API_TOKEN is missing"; nothing is deployed. |
| `CLOUDFLARE_ACCOUNT_ID` | repository **secret** | same page | Same, with this name. |
| `ALLOWED_ORIGINS` | repository **variable** (optional) | same page -> Variables | The deploy keeps `ALLOWED_ORIGINS` from `apps/server/wrangler.jsonc` (`http://localhost:5173` only). Browsers on your Vercel address then get `403` from the Worker. |
| `VITE_SERVER_URL` | **Vercel** environment variable | Vercel project -> Settings -> Environment Variables | The web app is built without an online server and offers no online play (`configuredServerUrl()` is `undefined`). |

Steps:

1. **Account:** sign up at <https://dash.cloudflare.com/sign-up> (the free plan is enough for a start).
2. **API token with the least rights:** dashboard -> profile icon -> My Profile -> API Tokens -> Create Token -> template **Edit Cloudflare Workers** -> narrow it: Account Resources = your account only, Zone Resources = none or the one zone you use, no other permissions. Create it and copy it; it is shown once.
3. **Account ID:** dashboard -> Workers & Pages; the ID is shown on the right (and in the URL `dash.cloudflare.com/<account-id>/...`).
4. **Secrets:** create `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as in the table. Never commit them or paste them into an issue.
5. **Allowed origins:** create the variable `ALLOWED_ORIGINS` as a comma-separated list of every address the web app is opened from, spelled as the address bar shows it, for example `https://primefall.vercel.app,http://localhost:5173`. Vercel gives one project several addresses (production, branch alias, one per deployment); each is a separate origin. Case and a trailing `/` do not matter. The list is read at deploy time, so run the workflow again after you change it.

## First deploy

1. Run the workflow by hand as above. It checks the secrets, checks out the ref, installs with `npm ci` and runs `npm run deploy` in `apps/server`, which is `wrangler deploy`.
2. The deploy log prints the Worker URL, `https://primefall-server.<your-subdomain>.workers.dev`. On the very first deploy Cloudflare may ask for a `workers.dev` subdomain first: dashboard -> Workers & Pages -> "Your subdomain". Set it once and run the workflow again.
3. Check it: `https://primefall-server.<your-subdomain>.workers.dev/health` answers `ok` (it needs an allowed origin only for the CORS headers). `POST /lobbies` creates a Lobby; WebSocket clients connect to `/lobby/<id>` and `/queue`.

### Durable Object migrations

`apps/server/wrangler.jsonc` lists the migrations, and the first deploy applies them in order: `v1` creates the `MatchRoom` class and `v2` the `Matchmaking` class, both SQLite-backed (the free plan allows only SQLite-backed Durable Objects). Rules for later changes:

- A new Durable Object class, a rename or a deletion needs a **new** entry with a new tag (`v3`, ...) in `migrations`. Never edit or reorder a tag that was already deployed.
- A rollback of the Worker code does not undo a migration.
- Adding or changing code inside an existing class needs no migration.

## Point the web app at it

The web app reads the server address at build time from `VITE_SERVER_URL`. In the Vercel project add it for Production (and Preview if you test previews):

```text
VITE_SERVER_URL = https://primefall-server.<your-subdomain>.workers.dev
```

Then redeploy the web app: Vite bakes the value into the build, so changing the variable alone does not change a page that is already built. The Worker's `ALLOWED_ORIGINS` must list the Vercel origin, otherwise the browser gets `403`.

## Logs

- **Live:** from a PC, `npm exec -w server -- wrangler tail` streams the logs of the deployed Worker (it needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exported, or `wrangler login`).
- **Dashboard:** Workers & Pages -> `primefall-server` -> Logs / Metrics, and the Durable Objects page for the objects and their storage.
- **The deploy itself:** the run page of "Deploy server" in the Actions tab.

## Updating, rolling back, removing

- **Update:** merge a server change to `main` (automatic), or run the workflow by hand. Connected sockets are dropped when new code goes live; players come back with their stored Seat Token and the Lobby state is still in its object.
- **Roll back:** from a PC, `npm exec -w server -- wrangler rollback` returns to the previous Worker version, or run the workflow by hand with an older ref. A migration cannot be undone by a rollback.
- **Remove everything:** `npm exec -w server -- wrangler delete` deletes the Worker and its Durable Objects with all Lobbies.

## Limits and what to check (not yet verified)

The numbers below are **not verified**; read Cloudflare's current pages before relying on them:

- Request and duration limits of the free plan for Workers and Durable Objects: <https://developers.cloudflare.com/durable-objects/platform/pricing/> and <https://developers.cloudflare.com/durable-objects/platform/limits/>. When a free-plan limit is used up, requests fail instead of being billed, until the daily reset.
- **How WebSocket messages count under hibernation** is an open question: whether an incoming message to a hibernating object counts as a request, and how the duration is counted while the object sleeps. The pricing page above is the place to look; check it before a public test with many players, and watch the usage under Workers & Pages -> Metrics after the first real match.

## Troubleshooting

- **The run fails in the first step:** a secret is missing or misspelled; the error names it.
- **`403` from the Worker in the browser:** the page's origin is missing from `ALLOWED_ORIGINS`. Add it to the variable and run the workflow again.
- **No online play in the web app:** the Vercel build has no `VITE_SERVER_URL`; set it and redeploy the web app.
- **A push to `main` did not deploy:** it changed none of the paths listed under "When it deploys"; run the workflow by hand if you want it anyway.
