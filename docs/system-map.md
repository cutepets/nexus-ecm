# Nexus ECM system map

This is the current implementation map. The Prisma schema and source code are the
authoritative references; this page is a navigation aid, not a second roadmap.

## Workspace

```text
nexus-ecm/
|-- apps/api/                 NestJS REST API and Socket.IO gateway
|-- apps/web/                 Next.js App Router web client
|-- packages/database/        Prisma schema, migrations, seed
|-- packages/shared/          Shared types and permission keys
|-- packages/config/          Shared TypeScript configuration
|-- docker/                   Local and production compose + images
`-- docs/                     System map and focused test records
```

The workspace is a pnpm + Turborepo modular monolith. The API owns business rules
and persistence; the web app talks to it through the shared API client. PostgreSQL
is the system of record, Redis supports cache/realtime infrastructure, and MinIO
stores private uploads.

## API capabilities

Modules are registered from `apps/api/src/app.module.ts`:

| Capability                | API module                 | Main responsibilities                                                                                                                               |
| ------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication and access | `auth`, `users`, `rbac`    | Login/session, accounts, roles and permissions                                                                                                      |
| People                    | `employees`                | Employee profiles, departments, positions, employment history                                                                                       |
| Attendance                | `attendance`               | Face enrollment, check-in/out, schedules, daily roster and approvals                                                                                |
| Time and pay              | `payroll`                  | Timesheet calculations, effective-dated employee compensations (`/api/v1/payroll/compensations`), and payroll settings (`/api/v1/payroll/settings`) |
| Leave                     | `leave`                    | Leave balance, requests and approval workflow                                                                                                       |
| Work delivery             | `projects`                 | Projects, tasks, assignments and progress                                                                                                           |
| Knowledge                 | `documents`                | Folders, document versions and private file access                                                                                                  |
| Collaboration             | `chat`                     | REST messaging, announcements and Socket.IO realtime events                                                                                         |
| Overview                  | `dashboard`                | Dashboard aggregates, activity, calendar and search                                                                                                 |
| Administration            | `settings`, `integrations` | Company/branch policy and external integration endpoints                                                                                            |
| Network security          | `security`                 | Vietnam-only GeoIP check, IP failure windows, temporary/permanent blocks and audit settings                                                         |
| Platform                  | `health`                   | Liveness/readiness probes                                                                                                                           |

Cross-cutting providers live under `apps/api/src/core/`: Prisma, encrypted data,
object storage, audit trail, notifications, and production security configuration.
The API prefix is `/api/v1`; Swagger is served at `/api/docs` in development.
During Payroll Phase 1, `/api/v1/payroll/settings` (`payroll_settings`) runs alongside legacy `/api/v1/settings/payroll` (`company_settings`); `/api/v1/payroll/settings` is the source used for the new payroll calculation.

## Web routes

All business screens live under `apps/web/src/app/dashboard/` and share the
permission-filtered app shell:

| Route area                                      | Purpose                                                                                                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `/dashboard`                                    | Role-scoped KPIs and activity                                                                                                                   |
| `/dashboard/nhan-vien`                          | Employee list, profile, create and edit                                                                                                         |
| `/dashboard/cham-cong`                          | Personal attendance summary, face scan/enrollment and self-service corrections (`?mode=history` redirects to `/dashboard/bang-cong?view=daily`) |
| `/dashboard/bang-cong`                          | Unified timesheet hub: daily attendance history (`?view=daily`) and calendar-month period timesheets (`?view=period`)                           |
| `/dashboard/nghi-phep`                          | Leave requests and detail/approval                                                                                                              |
| `/dashboard/phe-duyet`                          | Approval inbox                                                                                                                                  |
| `/dashboard/du-an`, `/dashboard/cong-viec`      | Projects and task board/detail                                                                                                                  |
| `/dashboard/tai-lieu`                           | Document workspace                                                                                                                              |
| `/dashboard/chat`                               | Realtime conversations                                                                                                                          |
| `/dashboard/lich`                               | Company calendar and daily work roster                                                                                                          |
| `/dashboard/phan-quyen`, `/dashboard/tai-khoan` | Access and account administration                                                                                                               |
| `/dashboard/thong-bao`                          | Notification center                                                                                                                             |
| `/dashboard/cai-dat`                            | Company, branch, attendance, payroll, integration and IP security settings                                                                      |
| `/dashboard/ho-so-ca-nhan`                      | Current user's self-service profile                                                                                                             |

### Legacy Indonesian route redirects (HTTP 308)

Configured in `apps/web/next.config.ts` (`permanent: true`, preserving query strings; specific rules ordered before general rules):

| Old route                         | New route                                |
| --------------------------------- | ---------------------------------------- |
| `/dashboard/absensi`              | `/dashboard/cham-cong`                   |
| `/dashboard/absensi/cham-cong`    | `/dashboard/cham-cong/ca-nhan`           |
| `/dashboard/absensi/check-in`     | `/dashboard/cham-cong/check-in`          |
| `/dashboard/absensi/check-out`    | `/dashboard/cham-cong/check-out`         |
| `/dashboard/absensi/enroll`       | `/dashboard/cham-cong/dang-ky-khuon-mat` |
| `/dashboard/absensi/lich-su`      | `/dashboard/cham-cong/lich-su`           |
| `/dashboard/absensi/lich-su/[id]` | `/dashboard/cham-cong/lich-su/[id]`      |
| `/dashboard/cuti`                 | `/dashboard/nghi-phep`                   |
| `/dashboard/cuti/baru`            | `/dashboard/nghi-phep/moi`               |
| `/dashboard/dokumen`              | `/dashboard/tai-lieu`                    |
| `/dashboard/kalender`             | `/dashboard/lich`                        |
| `/dashboard/karyawan`             | `/dashboard/nhan-vien`                   |
| `/dashboard/karyawan/baru`        | `/dashboard/nhan-vien/moi`               |
| `/dashboard/karyawan/[id]`        | `/dashboard/nhan-vien/[id]`              |
| `/dashboard/karyawan/[id]/edit`   | `/dashboard/nhan-vien/[id]/sua`          |
| `/dashboard/pengaturan`           | `/dashboard/cai-dat`                     |
| `/dashboard/profil`               | `/dashboard/ho-so-ca-nhan`               |
| `/dashboard/proyek`               | `/dashboard/du-an`                       |
| `/dashboard/proyek/[id]`          | `/dashboard/du-an/[id]`                  |
| `/dashboard/tugas`                | `/dashboard/cong-viec`                   |
| `/dashboard/tugas/[id]`           | `/dashboard/cong-viec/[id]`              |

Additional legacy Vietnamese redirect pages updated:

- `/dashboard/cham-cong/lich-su` -> `/dashboard/bang-cong?view=daily`
- `/dashboard/cham-cong/lich-su/[id]` -> `/dashboard/bang-cong?view=daily&attendanceId=[id]`
- `/dashboard/cham-cong?mode=history` -> `/dashboard/bang-cong?view=daily` (preserving `attendanceId`, `review`)
- `/dashboard/cai-dat-luong` -> `/dashboard/cai-dat?section=payroll`
- `/dashboard/ho-so-luong` -> `/dashboard/nhan-vien`
- `/dashboard/tai-khoan` -> `/dashboard/nhan-vien`

Feature API hooks and UI are grouped under `apps/web/src/features/`; reusable
shell, shared components and primitives are under `components/`.

## Attendance and work-roster flow

```text
WorkSchedule templates
        -> EmployeeWorkScheduleAssignment (recurring assignment)
        -> WorkRosterMonth (DRAFT -> PUBLISHED -> LOCKED)
        -> EmployeeDailySchedule + branch-specific segments
        -> attendance and timesheet schedule resolution
```

Managers generate a draft roster from recurring assignments, review/edit daily
segments, then publish or lock it. An automation service checks the company-local
schedule every 15 minutes, generates the next month from the configured generation
day, and can lock elapsed days. Check-in and timesheet calculations prefer a
published/locked daily roster, then legacy overrides, then recurring assignments.
Roster endpoints are part of the attendance API; the management calendar is
`/dashboard/lich`.

## Persistence and migrations

- Prisma model definitions: `packages/database/schema.prisma`.
- Ordered SQL migrations: `packages/database/migrations/`.
- Initial/reference seed: `packages/database/seed.ts`.
- Preserve migration history; do not rewrite an applied migration to change schema.
- Run `pnpm db:generate` after schema changes, then apply migrations deliberately
  with `pnpm db:migrate` against the intended database.

## Local development

Prerequisites: Node.js 20+, pnpm 9+, and Docker. Keep real secrets in the ignored
`.env`; `.env.example` documents the required configuration.

```powershell
pnpm install
pnpm docker:up --build
pnpm db:generate
pnpm db:migrate
```

The local Compose stack starts PostgreSQL, Redis, SeaweedFS (S3-compatible
storage), MailHog, the API, and the web app. Docker restarts the app containers
after Docker Desktop starts; Docker Desktop itself must be configured to start
with Windows. For hot reload, start only `postgres redis minio mailhog` through
Compose and run `pnpm dev` on the host.

The web client uses `http://localhost:3100`; the API uses
`http://localhost:4100/api/v1`. Postgres, Redis and MinIO use the ports configured
in `docker/docker-compose.yml` and `.env`. Stop local infrastructure with
`pnpm docker:down`.

Useful checks: `pnpm typecheck`, `pnpm build`, and `pnpm --filter @nexus/api test`.
Attendance camera pages additionally need the committed face models and a camera;
real deployment needs production secrets, TLS, persistent storage and backups.

## Production deployment

Production on the current VPS reuses its existing Caddy on ports 80/443.
`docker/docker-compose.prod.yml` attaches API/web to external Docker network
`n8n_net`; PostgreSQL, Redis and MinIO stay private on Nexus's Compose network.
Point an owned domain at the VPS, set the public HTTPS origins, mount GeoLite2
Country at `geoip/GeoLite2-Country.mmdb`, then add the Nexus site block to the
existing Caddy config. See [`DEPLOYMENT_SECURITY.md`](../_archive/quality-gate-adopt-2026-12-08/doc-hygiene/DEPLOYMENT_SECURITY.md)
for the verified VPS details and install procedure.

## Admin CLI: unblock login IP

- List blocked IPs: `pnpm admin:unblock-ip --list`
- Unblock one IP: `pnpm admin:unblock-ip <ip>` (bulk unblock requires `pnpm admin:unblock-ip --all --yes`)
- Use when an admin or legitimate IP is locked out of login and cannot access the web settings screen.
- Run manually directly on the server/host with `DATABASE_URL` configured; every unblock writes a `cli:admin-unblock-ip` audit trail.

## Handoff

- `docs/DEV-NEXT.md`: remaining pilot inputs, acceptance evidence, and operational cautions.
