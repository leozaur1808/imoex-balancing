# index-investment

Multi-user DCA (dollar-cost averaging) into a **MOEX stock index of your
choice** with per-user commissions and position tracking. Fetches the index
composition from MOEX ISS, computes index-proportional targets for your
portfolio, and produces commission-aware buy orders that minimize tracking
error (L1 weight error). DCA mode never sells.

ASP.NET Core rewrite of the original Python/FastAPI app (removed from the
repo at the migration — it is still visible in the initial git commits).
Every user has their own portfolio, commission rate and index — the
allocator and run/undo pipeline are the same as the original, ported 1:1.

## Project layout

```
src/
  IndexInvestment.Core/   core logic: MOEX client, allocator, run/undo
                          pipeline, EF Core data layer, CSV import
  IndexInvestment.Web/    ASP.NET Core webapp (Identity auth, API, dashboard)
  IndexInvestment.Cli/    small console wrapper (same engine + database)
tests/IndexInvestment.Tests/  xunit suite (allocator, pipeline, undo,
                          imports, per-user isolation)
data/                     app.db (SQLite)                          (gitignored)
```

## Setup

Requires the .NET 10 SDK.

```bash
dotnet build
dotnet test
```

## Webapp

From the **repo root** (so the webapp and the CLI share `data/app.db`):

```bash
cd <repo-root>
dotnet build
ASPNETCORE_URLS=http://127.0.0.1:8000 dotnet src/IndexInvestment.Web/bin/Debug/net10.0/IndexInvestment.Web.dll
```

Then open <http://127.0.0.1:8000>.

> The default database path is `data/app.db`, resolved against the
> *working directory*. Run both the webapp and the CLI from the repo
> root to share one database; point them elsewhere with
> `ConnectionStrings__Default` (webapp) / `--db` (CLI).

### First run — creating the admin account

The app contains personal financial data, so every page and API endpoint is
behind authentication:

1. On the first launch (no users yet) you get a **setup screen** instead of
   a login form: create the **admin** account (email + password).
2. The password is stored **hashed** (ASP.NET Core Identity, PBKDF2) in the
   `AspNetUsers` table of `data/app.db`, inside the gitignored `data/`
   directory — nothing personal ever reaches git.
3. Login sets a cookie session (`HttpOnly`, `SameSite=Lax`, 7-day sliding
   expiry). After 5 failed logins the account is locked out for 30 seconds.
4. Further accounts are created **only by the admin** (`Admin` link in the
   header → *Create account*). The admin can reset passwords and lock/
   unlock accounts.

> **Security note:** the dev server binds to `127.0.0.1`. Keep it that way —
> the password is a second layer, not the only one. Do not expose this app
> on your LAN without putting it behind a proper reverse proxy with TLS.

### Using the dashboard

The UI is in **Russian** («Индексное инвестирование»); this section describes
it in English.

- **⚙ Настройки (Settings)** — your own **commission %**, **MOEX index**
  (free text, suggestions: IMOEX, MOEXBMI, MOEXC, MOEXRUS, MOEXDYN, MOEXGAP,
  MOEXAIR), and a **spend-leftover checkbox** (see *How the allocator
  works*). Any stock-based MOEX index id works. Applies to your runs only.
- **Summary cards** — portfolio value, cost basis, P/L, held/index ticker
  counts, and the **current L1 error** (half-sum weight deviation of your
  holdings from the index, recomputed live; a subline shows the last run's
  value). Prices are the last legal close (if the market is still trading,
  that is the previous session's close).
- **↻ Обновить (Refresh)** (header) — drops the market-data cache and
  refetches from MOEX (2 requests, ~1 s).
- **Взнос (Run DCA)** — enter the contribution amount (quick chips:
  5 000 / 10 000 / 25 000 / 50 000 ₽):
  1. *Предпросмотр (dry run)* computes the buy orders **without writing
     anything**.
  2. *Применить (Confirm & apply)* computes on a fresh fetch and commits
     the run.
- **↩ Отменить последний взнос (Undo last run)** — appears while there is an
  applied run. Reverses the most recent run (one step back, like popping a
  commit): restores the pre-run positions and marks the run undone. `UNDO`
  rows are appended to the audit log. Only the latest applied run can be
  undone at a time.
- **Позиции (Holdings) tab** — current positions vs index weights,
  including the **current weight and Δ-to-index columns** (coloured:
  overweight / underweight), plus a *Ваши позиции* section: add / edit /
  delete positions directly.
- **Транзакции (Transactions) tab** — full audit log (BUY and UNDO rows,
  shown as Покупка / Отмена). Each BUY row has a **✎ цена** button: runs are
  priced at last legal closes (t-1), so this is where you correct the
  *actual* fill price / commission — the position's average price is
  recomputed exactly.
- **История взносов (Runs) tab** — contribution history, newest first:
  date, amount, trade date, index, #buys and status
  (применён / отменён / импорт).
- **Отчёт (Report) tab** — per-ticker composition after the last run
  (what was held, what was bought, resulting vs target weights).
- **Footer** — **CSV exports** (positions / transactions / composition,
  synthesized from the DB on demand) and the **import** blocks: import your
  current positions and/or a transaction history (CSV, same formats as the
  old app's `positions.csv` / `transactions.csv`, accepted verbatim).
  Positions import replaces the listed tickers; a history import is replayed
  (BUY adds, UNDO reverses) and stored as a non-undoable *imported* run.
- Notifications are non-blocking toasts; destructive actions (undo,
  position delete, lock) ask for confirmation.

## Storage

All portfolio state lives in **SQLite** (`data/app.db`, gitignored):

```
AspNetUsers / AspNetRoles        Identity (accounts, hashed passwords)
UserSettings(user_id PK, commission_percent, index_id, spend_leftover)
positions(user_id, ticker PK, shares, avg_price)
runs(id PK, user_id, date, amount, trade_date, index_id,
      status: applied | undone | imported)
transactions(id PK, run_id, user_id, date, ticker,
      action: BUY | UNDO, shares, price, value, commission)
run_report(run_id, ticker, …per-ticker composition + cost basis…)
```

- An applied run is one atomic database transaction (positions + audit
  rows + report), so an overlapping webapp + CLI run can never both apply —
  the second one waits on the database lock (or times out).
- Undo math is exact: `avg_price` is recomputed from
  `shares · avg_price − buy_value − commission`, which restores the
  pre-run value bit-for-bit. Editing a BUY row's price later keeps this
  consistent (undo reads the corrected values).
- PostgreSQL: the data layer is EF Core, but the provider is hardwired to
  SQLite in `Program.cs` (`UseSqlite` + the default `data/app.db`
  connection string). Switching to PostgreSQL is a small code change
  (Npgsql provider registration + `ConnectionStrings__Default`), not just
  an environment variable.

## CLI

From the **repo root** (same working-directory note as the webapp above):

```bash
dotnet build
dotnet src/IndexInvestment.Cli/bin/Debug/net10.0/IndexInvestment.Cli.dll run  --user <email> --amount 10000 [--dry-run]
dotnet src/IndexInvestment.Cli/bin/Debug/net10.0/IndexInvestment.Cli.dll undo --user <email>
dotnet src/IndexInvestment.Cli/bin/Debug/net10.0/IndexInvestment.Cli.dll list --user <email>
```

Uses the same database as the webapp (default `data/app.db`, `--db` to
override) and the user's own settings (commission + index). Overlapping
webapp + CLI writers are serialized by the database.

## Docker

```bash
docker compose up --build
```

Then open <http://127.0.0.1:8080>. The container runs the app directly —
no TLS or reverse proxy inside. Set `APP_PORT` (e.g. in a `.env` file next
to `docker-compose.yml`) to publish a different port:

```bash
APP_PORT=9090 docker compose up --build
```

- `Dockerfile` — .NET image with the app. Kestrel binds to `0.0.0.0:8080`
  inside the container and that port is published. The container runs as
  root, so the bind-mounted `data/` is root-owned on a Linux host.
- **Russian CA prerequisite** — MOEX ISS (`iss.moex.com`) presents a
  Russian trust chain that is not in the container's default CA bundle;
  without it every market-data request from the container fails TLS
  verification. The Dockerfile downloads the Russian Trusted Root and Sub
  CAs from the official source into `/usr/local/share/ca-certificates/` and
  runs `update-ca-certificates`.
- TLS termination is left to whatever you put in front of the app (an
  external reverse proxy, tunnel, etc.). A cold-cache MOEX fetch can take
  up to ~60 s, so give your proxy a generous timeout (e.g. 120 s).
- `data/` is bind-mounted from the host, so the database (and everything
  in it) survives image rebuilds and is never baked into the image (see
  `.dockerignore`).

## Caching

Market data (index composition + closes) is settled once per trading day,
so it is cached in-process for an hour (`SnapshotTtl` in `MarketDataService`),
**per index** — two users on different indexes don't evict each other:

- the cache is invalidated on every login, on every *applied* run (which
  fetches fresh data), and via the **↻ Refresh** button;
- dashboard loads and dry-run previews are served from the cache.

A snapshot is exactly two MOEX requests: the index analytics (weights +
trade date, paginated for large indexes) and the TQBR board (lot sizes +
last legal close per ticker), so a cold fetch takes ~1 s. Tickers whose
last settled session is more than 30 days old (long suspensions) make the
snapshot fail with a clear error.

## How the allocator works

Given the new cash (net of commission) and the positive gaps between current
holdings and index-proportional targets, the allocator:

1. starts from the floor number of lots per ticker,
2. greedily adds one lot at a time to whichever ticker reduces the L1 weight
   error the most,
3. optionally spends the remaining cash — but each leftover lot may increase
   the post-trade half-sum L1 weight error (the same metric the dashboard
   reports) by at most **0.25 pp**
   (`Allocator.MaxPhase2L1IncreasePp`), i.e. a leftover lot may be only
   about 0.25% of the post-buy portfolio value. The step is on by default
   and can be switched off entirely per user (⚙ Settings, *spend leftover
   cash*); with it off the remainder stays in the reported leftover.

If fewer than `CarryThreshold` tickers fit in the budget, the whole
contribution is carried over to the next period instead of buying.
Leftover cash is reported per run but not persisted — add it to the next
contribution manually if you want.

## Tests

```bash
dotnet test
```

Covers the allocator (floor start, greedy phase, phase-2 remainder, budget
with commission), the run/undo pipeline end-to-end with a fake market and
temp databases (apply → undo round-trip restores the exact pre-run state),
dry-run purity, position/transaction editing and average-price recompute,
CSV imports (including rollback on inconsistency), snapshot error handling,
and per-user isolation (two users' data never mix).
