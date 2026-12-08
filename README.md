# Primefall

Mobile-first, 2.5D tactical 3v3 game. Both Squads plan at the same time, commit their commands, and a deterministic Resolution plays out. A Squad wins by holding the Prime Zone for three Resolutions in a row.

The current state is an **offline prototype**: you command the Bruiser of a Squad of three against an AI-controlled enemy Squad, on the Notstrom Map, in a browser, held in landscape. The simulation runs in the browser behind the same interface the online server uses. The online server (`apps/server`, a Cloudflare Worker, ADR 0028) exists and deploys separately, see _Deployment (Cloudflare)_; the web app has no online play screen yet.

## Where to read what

| You want | Read |
|---|---|
| The idea and the design | `docs/design/principles.md`, the card data `packages/game-core/src/rules/cards.ts` |
| The words the project uses | `GLOSSARY.md` |
| Why things are the way they are | `docs/adr/` (one decision per file) |
| The UI and the assets | `docs/design/world-and-style.md` (entry), `docs/design/decisions.md`, `docs/design/asset-contract.md` |
| How agents and the owner work | `CLAUDE.md`, `CODING_STANDARDS.md`, `docs/agents/`, `docs/process/status.md` |
| Deploying the online server | the section _Deployment (Cloudflare)_ below, `docs/deploy-cloudflare.md` |
| What is planned and in progress | the GitHub issues and pull requests (they are the truth, not the docs) |

## Development

Requires Node 22 or newer.

```bash
npm install
```

```bash
npm run dev        # start the web app
npm run build      # production build of the web app
npm test           # unit tests of all workspaces (no browser)
npm run test:e2e   # browser smoke test with Playwright (builds first)
npm run lint
npm run typecheck
npm run sim        # AI-versus-AI simulations for balance analysis
```

CI runs lint, type check and tests on every pull request. The browser smoke test runs only when a pull request touches `apps/web/**` or the map data.

Layout:

- `packages/game-core`: rules, simulation, AI and game data. No browser APIs, no `Math.random()`; the same inputs always give the same result.
- `apps/web`: the React interface and the PixiJS rendering. It imports only `game-core` and `game-core/local-host`.
- `tools/factory`: the code of the software factory (see below).

See ADR 0017 and ADR 0018.

## How work happens

Work is tracked as GitHub issues. Issues labelled `ready-for-agent` are picked up one at a time by the **software factory**: a GitHub Actions workflow in which a Claude agent implements the ticket, a separate agent reviews the pull request, and low-risk pull requests merge automatically. Pull requests that touch design, decision, spec or agent files, the factory, or tooling are always merged by the owner. Design: `docs/agents/software-factory.md`; setup and switches: `docs/agents/factory-setup.md`. Code owners are listed in `.github/CODEOWNERS`.

## Deployment (Vercel)

The web app is a static single-page app. Expected project settings:

- Root Directory: `apps/web` (keep "Include source files outside of the Root Directory" enabled so the workspace package `game-core` is installed).
- Build Command: `npm run build`; Output Directory: `dist`.

These settings are not verified yet; check them when the Vercel project is first connected.

## Deployment (Cloudflare)

The online server `apps/server` is a Cloudflare Worker, deployed by the GitHub Action `.github/workflows/deploy-server.yml`. Full guide with troubleshooting, logs, rollback and limits: [docs/deploy-cloudflare.md](docs/deploy-cloudflare.md). The workflow and the steps below have **not been run against a real Cloudflare account yet**; the first deploy is the test.

**When it deploys**

- Automatically on a push to `main` that changes `apps/server/**`, `packages/protocol/**`, `packages/game-core/**`, `package.json`, `package-lock.json` or the workflow file. Other merges (web app, docs) do not deploy.
- By hand: GitHub -> **Actions** -> **Deploy server** -> **Run workflow** -> pick the branch or type a tag or commit (default `main`) -> **Run workflow**.

**Where each setting lives**

| Name | Where | Kind | What breaks without it |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | GitHub: Settings -> Secrets and variables -> Actions -> Secrets | secret | The first step of the workflow fails and names it; nothing is deployed |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub: same page | secret | Same |
| `ALLOWED_ORIGINS` | GitHub: same page -> Variables | variable, optional | The Worker keeps `http://localhost:5173` from `apps/server/wrangler.jsonc`; browsers on your Vercel address get `403` |
| `VITE_SERVER_URL` | **Vercel**: Project -> Settings -> Environment Variables | environment variable | The web app is built without an online server |

**Checklist, in this order** (nothing is forgotten if you tick them off)

1. [ ] Create a free Cloudflare account: <https://dash.cloudflare.com/sign-up>.
2. [ ] Create an API token: profile -> My Profile -> API Tokens -> Create Token -> template **Edit Cloudflare Workers**, limited to your account only. Copy it (shown once).
3. [ ] Copy the Account ID: dashboard -> Workers & Pages (right side).
4. [ ] In GitHub add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
5. [ ] In GitHub add the variable `ALLOWED_ORIGINS`: every address the web app is opened from, comma-separated, spelled as in the address bar, for example `https://<your-project>.vercel.app,http://localhost:5173`. Vercel has several addresses per project (production, branch alias, one per deployment); each is a separate origin.
6. [ ] Run the workflow by hand (see above). If Cloudflare asks for a `workers.dev` subdomain, set it (dashboard -> Workers & Pages -> "Your subdomain") and run it again.
7. [ ] Copy the Worker URL from the deploy log (`https://primefall-server.<subdomain>.workers.dev`) and open `<URL>/health`; it answers `ok`.
8. [ ] In Vercel set `VITE_SERVER_URL` to that URL (Production, and Preview if you test previews), then **redeploy the web app**. Vite bakes the value into the build, so changing the variable alone changes nothing.
9. [ ] After you change `ALLOWED_ORIGINS` later, run the workflow again: the list is read at deploy time.

A push that touches none of the paths above does not deploy; run the workflow by hand if you want it anyway. Free-plan limits and how WebSocket messages count while the server sleeps are **not verified**; see the last section of the guide before a public test.

## License

Primefall is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, study and change it for any noncommercial purpose; commercial use is not allowed.
