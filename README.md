# Spinlytics Domain Checker

Thai ISP domain monitoring SaaS — AIS / TRUE / DTAC / 3BB / NT status, PromptPay billing, Telegram alerts.

Built for Cursor **publish-app** (declared Postgres via `cursor-app.json` + `migrations/`). No GitHub remote required to run locally.

## Stack

- Next.js (App Router) + Tailwind + Lucide
- Postgres via `pg` when `DATABASE_URL` is set; **PGlite** in-memory fallback locally
- Prisma schema kept in sync at `prisma/schema.prisma` (runtime uses SQL + `src/lib/db.ts`)
- BullMQ + Redis when `REDIS_URL` is set; otherwise in-process scheduler
- PromptPay QR (`PROMPTPAY_ID`, default `0846301733`) + SlipOK verify (mock when key absent)

## Quick start (local)

```bash
cd /home/ubuntu/spinlytics-domain-checker
cp .env.example .env.local
# leave DATABASE_URL empty for PGlite
npm install
env -u DATABASE_URL npm run build
env -u DATABASE_URL npm start
# or for iteration: env -u DATABASE_URL npm run dev
```

Open http://localhost:3000

Prefer `build` + `start` for demos on this VM (dev HMR websocket can flake).

Default seeded admins (PGlite auto-seed / `npm run seed`):

- Local: `admin@spinlytics.local` / `admin123!`
- Production bootstrap: `admin@db357.com` (password is **not** stored in the repo — see ops handoff / PR description)

Admin control panel: `/admin` (ADMIN role only).

Or register a new account (starts on Free/Trial — 1 domain, hourly checks).

### Billing plans

Paid tiers (Monthly / Yearly — ประหยัด 2 เดือน) on `/billing`:

| Plan | Monthly | Yearly | Domains | Interval | History | Telegram |
|------|---------|--------|---------|----------|---------|----------|
| Starter | ฿99 | ฿990 | 2 | 30m | 7d | 1 |
| Standard (Popular) | ฿299 | ฿2,990 | 5 | 15m | 30d | 1 |
| Pro | ฿599 | ฿5,990 | 15 | 5m | 90d | 3 |
| Business (Enterprise) | ฿1,290 | ฿12,900 | 50 | 1m | 365d | 99 |

Add-on: Extra Domain Slot ฿50/domain/month. Domain add is blocked when over `max_domains + extra_domain_slots`.

### Worker

Domain checks also run from the Next process (in-process fallback) and via:

```bash
# optional dedicated worker
env -u DATABASE_URL npm run worker

# or manual tick
curl -X POST http://localhost:3000/api/worker/tick
```

With Redis:

```bash
REDIS_URL=redis://127.0.0.1:6379 npm run worker
```

### Seed (Postgres only)

```bash
DATABASE_URL=postgres://... npm run seed
DATABASE_URL=postgres://... npm run migrate
```

## Scripts

| Script | Purpose |
|--------|---------|
| `npm run dev` | Next.js dev server |
| `npm run build` | Production build + migrate |
| `npm start` | Production server |
| `npm run worker` | Background domain-check worker |
| `npm run seed` | Upsert plans + admin |
| `npm run migrate` | Apply `migrations/*.sql` |

## Env vars you must provide for production

| Var | Why |
|-----|-----|
| `JWT_SECRET` | Sign auth cookies |
| `DMCK_HANDOFF_SECRET` | Same value as the hub. Verifies the 60-second Open token. At least 32 characters. Not `LAND_HANDOFF_SECRET`. |
| `JWT_ACCESS_TTL` / `JWT_ACCESS_MAX_AGE_SEC` | Short-lived session (default 2h) |
| `PROMPTPAY_ID` | Merchant ID (defaults to `0846301733`) |
| `SLIPOK_API_KEY` (+ optional `SLIPOK_BRANCH_ID`) | Live slip verification |
| `TELEGRAM_BOT_TOKEN` | Bot for alerts + admin payment notices |
| `TELEGRAM_ADMIN_CHAT_ID` | Admin group for payment notifications |
| `TELEGRAM_SLIP_APPROVE_CHAT_ID` | Backup group for manual slip Approve/Reject |
| `TELEGRAM_WEBHOOK_SECRET` | Optional; Telegram webhook secret (else `WORKER_SECRET`) |
| `REDIS_URL` | Optional; enables BullMQ |
| `WORKER_SECRET` | Protect `/api/worker/tick` + admin tick |
| `CRON_SECRET` | Vercel Cron bearer for `/api/worker/tick` |
| `MAX_SLIP_BYTES` / `LOGIN_MAX_*` | Upload size + brute-force lockout |

`DATABASE_URL` is the Postgres connection. Do not hardcode it.

## Hub database

DM-CK tables on the Singapore Hub project (`https://ugtwqpfqnvbdcgvkftht.supabase.co`, ref `ugtwqpfqnvbdcgvkftht`) live in schema `dmck`. Hub tables stay in `public`. A URL for the previous Hub ref `aozoakeghslgnhdegdyr` also uses schema `dmck`. This app does not use Supabase Auth and does not read `NEXT_PUBLIC_SUPABASE_URL`.

1. Paste `migrations/hub/dmck_schema.sql` once in the Hub SQL editor. It creates schema `dmck`, the DM-CK tables, and the plan catalog. It does not insert users, does not alter `public` hub tables, and does not touch the previous DM-CK database.
2. Set the existing `DATABASE_URL` to that project's session pooler URI (port 5432, `*.pooler.supabase.com`) or the direct URI `db.ugtwqpfqnvbdcgvkftht.supabase.co:5432`. Set `DATABASE_URL_UNPOOLED` to the direct URI. Supabase includes `?sslmode=require` on these URIs; leave it in place. Do not invent a new variable name.
3. Redeploy. Queries then use schema `dmck` (`SET LOCAL search_path TO dmck` on each transaction, with `public` left out). `/auth/hub` still looks up an existing `users.email` and does not create an account.

Until `DATABASE_URL` contains a hub project ref, the running app keeps using the previous database. `npm run migrate` and `npm run seed` refuse a hub URL so they cannot create `public` tables or users there. Accounts are not copied by this change. `dmck.users` stays empty until rows are copied by hand.

## Hub Open

The DB357 hub posts a 60-second HMAC token to `/auth/hub` when `can_access_dmck` is true. DM-CK checks `DMCK_HANDOFF_SECRET`, looks up an existing `users.email`, and sets the normal session cookie. It does not create an account, copy rows into the hub, or change the password. A missing or disabled email stops on this page. A direct visit to `/auth/hub` does not sign anyone in.

## Domain check assumptions

Engine: **DNS** (A/AAAA + CNAME sinkhole detection) + **HTTP(S)** fingerprinting for Thai ministry/ISP block pages (`ถูกระงับ`, `block.go.th`, `mdes.go.th`, status 451, carrier block hosts). Results persist as `ais_status` / `true_status` / `dtac_status` / `tbb_status` / `nt_status` on `domain_check_logs` and `domains.last_checked_at` / `domains.status`.

**Limitation (honest):** this host has **no residential Thai ISP vantage**. We do not egress from AIS/TRUE/DTAC/3BB/NT networks, so carrier-only DNS hijacks can look SAFE here. Unless the HTML/URL names a specific ISP, the same public probe is mirrored across all five columns. Multi-egress / residential proxies are a future upgrade. Set `DEMO_FORCE_BLOCK=1` to force BLOCKED for alert demos.

Dashboard: bulk paste (newline-separated, quota-aware), **Check All Now** (queued job + poll progress), search/filter, pagination.

## Publish (Cursor)

1. Ensure `cursor-app.json` → `{ "database": "postgres" }` and `migrations/` are present.
2. From Cursor, use **publish-app** on `/home/ubuntu/spinlytics-domain-checker`.
3. Bind secrets (`JWT_SECRET`, PromptPay/SlipOK, Telegram) in the publish dialog / secrets UI.
4. Attach a Git remote later when a reachable repo URL is available — not required for publish-app.
