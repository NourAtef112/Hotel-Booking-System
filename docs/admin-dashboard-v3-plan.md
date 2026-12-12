# Admin Dashboard v3 — Plan

> Working branch: `feature/admin-dashboard-v3` = `origin/master` (`d360280`) + PR #26 (`feature/production-readiness`, `2238d51`) merged in.
> Each roadmap item is built on its own branch `feat/admin-v3-<nn>-<slug>` off `feature/admin-dashboard-v3`, with a PR back into it. Once PR #26 is merged upstream, `feature/admin-dashboard-v3` goes to `master` in one PR, or the item PRs are retargeted to `master`.

## Decisions (2026-12-12)

| # | Open question in the handoff | Decision |
|---|---|---|
| 1 | Guest data | Separate **`guests` table** plus `bookings.guest_id` |
| 2 | Room type "family" | **Dropped from the UI.** The DB enum stays `single | double | suite | vip_suite` (already done in PR #26) |
| 3 | Real-time transport | Decided in Phase B (item 11) |
| 4 | shadcn/ui | Decided in Phase C (item 18) |
| 5 | Staff roles | **`manager`, `front_desk`, `housekeeping`, `maintenance`, `viewer`.** The existing `admin` value stays as a manager-equivalent superuser so the Framer staff login and `scripts/create_admin.py` keep working |

## Corrections after the repo review

The handoff below was written before a full read of PR #26 and the test suite. These points override it:

1. **PR #26 already covers most of items 1–2.** It adds:
   - an axios request interceptor and 401/403 → `/login` (`web-app/src/lib/apiClient.ts`);
   - `family` → `vip_suite` across the UI;
   - the `completed` and `rejected` statuses (migration `d5e6f7a8b9c0`) and `can_transition()` in `services/booking_service.py`;
   - a `Literal` `RoomType` and the `capacity=1` crash fix in `create_room`;
   - a DB exclusion constraint against overlapping bookings, mapped to a 409;
   - `scripts/create_admin.py`.

   The statement "PR #26 changes no file in `web-app/`" is wrong. What is left of item 1: separate 403 handling (currently it logs the user out), expiry checks on `exp`, a session-expiry banner, and no polling while on `/login`.
2. **The integration tests don't touch a real DB.** `backend/tests/integration/conftest.py` uses a `FakeAsyncSession` and in-memory stores, so migrations, the exclusion constraint and any SQL stats are untested. **Item 0 (new): a real-Postgres test harness** comes before the other items.
3. **There are two admin routers.** `/api/admin/*` (`app/api/admin_routes.py`) is the one the dashboard uses; `/api/v1/admin/bookings` (`app/api/v1/admin.py`) also exists. New work goes into `/api/admin`, and both routers get the RBAC guard.
4. `GET /api/admin/bookings` has no `ORDER BY` as well as the 100-row limit.
5. Manual bookings store `total_price = 0.0`, so revenue stats will be wrong unless item 3 computes the price and backfills the existing rows.
6. The token blacklist is an in-memory set (`services/auth_service.py`): logout does not survive a restart and is not shared between workers. Fix it later, for example with a `revoked_tokens` table or a short-lived token plus refresh.
7. `NotificationProvider` wraps `/login`, so it polls while logged out.
8. Startup runs `create_all_tables()` in addition to Alembic. **Alembic is the source of truth** for every new table and enum value.
9. `seed.py` exists. The local `backend/seed_data.py` and `backend/create_admin.py` are git-ignored and stale (they use `capacity` and an `occupied` status), so don't rely on them.

## Phase A execution plan

### Item 0: Real-Postgres test harness
- `backend/tests/db/conftest.py`: uses `TEST_DATABASE_URL` (the docker-compose `db` on port 5555, DB `university_housing_test`), runs `alembic upgrade head` once per session, and wraps each test in a transaction that is rolled back. Tests are marked `@pytest.mark.db` and skipped when the env var is unset.
- Factories for users, rooms and bookings (reuse `tests/utils/dates.py`).
- A `make test-db` target.

### Item 1: Finish auth wiring
- `apiClient.ts`: 401 → `clearToken()` and `/login?expired=1`. 403 → keep the session and show a "no permission" toast. Login shows a notice when it sees `?expired=1`.
- `lib/auth.ts`: `getTokenPayload()` / `isTokenExpired()`. `PrivateRoute` treats an expired token as logged out.
- `SessionExpiryBanner` in `AdminLayout`, shown at T−10 min.
- Move `NotificationProvider` inside `PrivateRoute`.
- `initFromUrl()` stays (Framer staff login), but validates `exp` before saving.

### Item 2: Status/enum hardening
- `BookingStatusUpdate.status` becomes a `Literal`. Drop `ALLOWED_STATUSES`, and every 4xx returns `{error_code, message}`.
- One `web-app/src/lib/constants.ts` for statuses, room types, transitions and colours, replacing the per-page copies.
- `getErrorMessage(err)` so toasts show the server's message.
- Tests for each illegal transition.

### Item 3: Server-side stats, pagination, filtering
- `GET /api/admin/bookings` → `{items,total,page,page_size}` with `status, room_id, q, from, to, sort, page, page_size`.
- `GET /api/admin/bookings/calendar?from&to`, `GET /api/admin/stats/overview?from&to`, `GET /api/admin/stats/revenue?granularity&from&to`. All are SQL aggregates, and "today" means Africa/Cairo.
- Manual bookings compute `total_price`, and a data migration backfills the existing zeros.
- The frontend hooks use `keepPreviousData`, and the pages stop reducing the booking array.
- A db-test with 500+ seeded bookings, checked against handwritten SQL.

### Item 4: Guests table
- `guests(id, full_name, email, phone, national_id, university_id, nationality, notes, flags jsonb, created_at)` plus `bookings.guest_id`.
- A data migration from the pipe-encoded `special_requests` and from guest-site bookings, de-duplicated on email, then phone.
- Manual and guest-site booking creation find or create the guest. `_encode_guest` is removed.
- `GET /api/admin/guests`, `GET /api/admin/guests/{id}`. National ID is masked by default; `POST /guests/{id}/reveal-pii` requires a permission and is audit-logged.
- Must not break `/api/v1/bookings`, the Framer widget or the Paymob webhook.

### Item 5: RBAC
- Add the enum values (keeping `admin`). `app/core/permissions.py` holds `Perm` and `ROLE_PERMISSIONS`, and `deps.require(*perms)`.
- A router-level `get_current_staff` guard; inactive users are rejected.
- `/auth/me` returns `permissions`.
- `/api/admin/staff` CRUD with deactivate and reset-password (no hard delete).
- Frontend: `AuthContext`, `usePermission`, gated navigation, a Staff page, and the housekeeping role lands on `/admin/housekeeping`.
- A role × endpoint test matrix.

### Item 6: Audit log
- `audit_log(id, at, user_id, action, entity, entity_id, before, after, ip)`, written in the same transaction as each mutation, PII reveal and login.
- `bookings.created_by` replaces `_get_any_admin_id`.
- `GET /api/admin/audit`. Frontend: a History tab and a manager-only Audit page.

### Verification for every PR
1. `cd backend && pytest`, then `TEST_DATABASE_URL=... pytest -m db` against `docker compose up db`.
2. Migrations: `alembic upgrade head` → `downgrade -1` → `upgrade head`.
3. `cd web-app && npm run build`.
4. Manual click-through of every dashboard page, plus the item's acceptance steps.
5. Guest flow regression: `POST /api/v1/bookings` with a guest token still succeeds.

---

## Original handoff (2026-12-12)

Written from a read of `master` (`d360280`) plus open PR #26. The corrections above take precedence.

### 1. Context
- **What it is:** a booking system for the **E-JUST university guest house**. The dashboard is used by guest-house **staff** (front desk, housekeeping, managers).
- **Backend:** FastAPI + SQLAlchemy async + Postgres (Supabase), Alembic, JWT auth (plus Firebase on the guest side), Paymob payments. Admin routes are in `backend/app/api/admin_routes.py` (`/api/admin`), the repository in `backend/app/repositories/admin_repo.py`, schemas in `backend/app/schemas/admin.py`, and models in `backend/app/models/models.py`.
- **Dashboard:** React 18 + Vite + TypeScript + Tailwind 3 + TanStack Query 5 + axios + exceljs, deployed on Vercel. Root: `web-app/`.
- **Guest site:** Framer (`framer/`).
- **Deployment target:** self-hosting on E-JUST servers via `docker-compose.prod.yml`.

### 2. Current dashboard pages
| Page | File | What it does |
|---|---|---|
| Login | `pages/admin/Login.tsx` | Logs in, checks the role via `/auth/me`, stores the JWT in `localStorage` |
| Overview | `pages/admin/Overview.tsx` (~1,100 lines) | KPIs, revenue trend, status breakdown, agenda, approvals, activity |
| Bookings | `pages/admin/Bookings.tsx` (~1,200 lines) | Table, filters, pagination, bulk actions, manual booking, edit, export |
| Rooms | `pages/admin/Rooms.tsx` | Room CRUD (soft delete), room detail |
| Calendar | `pages/admin/Calendar.tsx` | Month view, room × day grid |
| Guests | `pages/admin/Guests.tsx` | Guest directory built client-side from the bookings |
| Housekeeping | `pages/admin/Housekeeping.tsx` | Kanban stored in `localStorage` only |
| Shell | `layouts/AdminLayout.tsx` | Sidebar, theme toggle, `NotificationBell` |
| Notifications | `contexts/NotificationContext.tsx` | Polls every 30 s and diffs in the browser |

### 3. Gaps
- **Bugs and launch blockers:**
  - auth wiring (now mostly fixed by PR #26);
  - enum mismatches (fixed by PR #26);
  - stats computed from the first 100 bookings;
  - housekeeping state is per-browser;
  - guest contact info is pipe-encoded into `special_requests`;
  - only one staff role, and manual bookings are owned by "the first admin";
  - thin accessibility, no error boundary, 1,000+ line page files.
- **Missing operations:** check-in/out, room housekeeping status, payments/folio view, audit log, staff accounts, reports, printables, Arabic/RTL, global search.

### 4. Roadmap
| # | Item | Priority | Size | Depends on |
|---|---|---|---|---|
| 1 | Auth wiring in dashboard | P0 | S | PR #26 |
| 2 | Enum mismatches + strict status transitions | P0 | S | PR #26 |
| 3 | Server-side stats + pagination/filtering | P0 | M | — |
| 4 | Real guest/contact fields | P0 | M | — |
| 5 | Staff accounts + RBAC | P0 | M | 1 |
| 6 | Audit log | P0 | S | 5 |
| 7 | Front desk: arrivals/departures/in-house + check-in/out | P1 | M | 2, 4 |
| 8 | Room status model + shared housekeeping board | P1 | M | 5, 7 |
| 9 | Tape chart / timeline calendar | P1 | L | 3, 8 |
| 10 | Out-of-order / maintenance blocks | P1 | S | 8 |
| 11 | Real-time updates (WebSocket/SSE) | P1 | M | 5 |
| 12 | Global search + command palette | P1 | S | 3 |
| 13 | Reports: occupancy, ADR, RevPAR, daily report, PDF | P2 | M | 3 |
| 14 | Payments / folio panel | P2 | M | 6 |
| 15 | Guest profiles | P2 | M | 4 |
| 16 | Printables | P2 | S | 4 |
| 17 | Arabic / English + RTL | P2 | M | — |
| 18 | UI system refresh | P2 | M | — |
| 19 | Guest email/WhatsApp notifications | P3 | M | 4 |
| 20 | Night audit | P3 | M | 13, 14 |
| 21 | Maintenance tickets | P3 | M | 8 |

Phases: **A** = 1–6 · **B** = 7–12 · **C** = 13–18 · **D** = 19–21.

### 5. Phase B–D specs (summary)
- **7 Front desk:**
  - New statuses `checked_in`, `checked_out`, `no_show`.
  - `POST /bookings/{id}/check-in`, `/check-out` (marks the room dirty) and `/no-show`.
  - `GET /front-desk/today`.
  - A `FrontDesk.tsx` page, which is the landing page for `front_desk`.
- **8 Room status:**
  - Housekeeping status `clean | dirty | inspected | pickup`, occupancy `vacant | occupied`, availability `in_service | out_of_order | out_of_service`.
  - A `housekeeping_tasks` table; check-out → dirty; a nightly job marks occupied rooms dirty.
  - The Housekeeping page moves to the API, mobile-first.
- **9 Tape chart:** rooms × days with booking bars. Drag to move or extend (a 409 snaps the bar back), click an empty cell to book, status colours, dirty/OOO overlays. Options: extend `Calendar.tsx`, or use `react-calendar-timeline` (MIT) or `planby`.
- **10 OOO blocks:** `room_blocks(room_id, from, to, type, reason, created_by)`. Blocked rooms are removed from guest availability.
- **11 Real-time:** an authenticated `/ws/admin` channel or SSE for `booking.*`, `room.status_changed` and `hk.task_updated`, which invalidate queries. Notifications are stored server-side per user.
- **12 Search:** Ctrl/Cmd+K over `GET /api/admin/search?q=` (`cmdk`).
- **13 Reports:** daily manager report, occupancy and revenue by room type, ADR, RevPAR, average length of stay, lead time, cancellation rate, source. Compare to the previous period; Excel/PDF export.
- **14 Folio:** charges, payments (Paymob/cash/transfer) and balance. Refunds are manager-only and audited. Needs a payments table; nothing is persisted today.
- **15 Guest profiles:** history, totals, notes, flags (VIP, faculty, do-not-rent), duplicate merge.
- **16 Printables:** registration card, confirmation and receipt using `@media print`, with `public/ejust_logo.png`.
- **17 i18n:** `react-i18next`, Tailwind logical properties, `dir="rtl"`, an Arabic font, Africa/Cairo dates.
- **18 UI refresh:**
  - Split Overview and Bookings into smaller components.
  - Shared primitives (Button, Dialog, Drawer, DataTable, Badge, EmptyState, Skeleton, ErrorState).
  - An ErrorBoundary.
  - Accessibility: focus traps, aria labels, contrast, and status shown by more than colour.
  - Keyboard shortcuts and a responsive layout. Consider shadcn/ui.
- **19–21:** guest messaging; night audit; maintenance tickets linked to OOO blocks.

### 6. Reliability checklist
- [ ] GitHub Actions CI: `pytest` + `npm run build` on every PR
- [ ] Playwright e2e for login, booking, check-in and housekeeping (`tests/e2e/` exists)
- [ ] Sentry on frontend and backend
- [ ] Health endpoint monitored; daily Postgres backup with a restore test
- [ ] Rate-limit `/auth/login`, with lockout after N failures
- [ ] Hotel-local dates (Africa/Cairo) everywhere
- [ ] Idempotent mutations
- [ ] Staff training doc / "What's new" panel

### 7. References
- **Commercial PMSs:**
  - Oracle OPERA Cloud housekeeping statuses: https://docs.oracle.com/cd/E81346_01/doc.183/e81527/c_housekeeping_room_statuses.htm
  - Mews: https://mews.com/en/property-management-system
  - Cloudbeds housekeeping: https://myfrontdesk.cloudbeds.com/hc//articles/25695101078427
  - Apaleo API: https://apaleo.com/open-apis
- **Open-source projects:**
  - Kamra PMS (AGPL, study only): https://github.com/Kamra-PMS/kamra-pms/wiki
  - QloApps: https://github.com/Qloapps/QloApps
  - MotelManagement: https://github.com/izou3/MotelManagement
  - The Wild Oasis: https://github.com/CodePapa360/The-Wild-Oasis
- **UI kits and components:**
  - shadcn-admin: https://github.com/satnaing/shadcn-admin
  - TailAdmin React: https://github.com/TailAdmin/free-react-tailwind-admin-dashboard
  - react-calendar-timeline: https://github.com/namespace-ee/react-calendar-timeline
