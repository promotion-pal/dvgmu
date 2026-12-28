# Schedula integration status

The `dormitory` branch includes the new Schedula and Facilities services, generated Go/TypeScript contracts, API Gateway routing, portal routes, and typed MDM schedule permission groups. The legacy ScheduleService, its public page, and schedule collection flow are outside this integration.

Authentication uses the portal's current JWT/session headers, API Gateway's internal secret, and MDM's current roles, typed permissions, employee appointments, and student group data. Students and employees can view published group schedules; personal calendars and management actions remain permission-based. Department access is resolved from current MDM organization data and restricted to departments named as кафедры.

Static Go and portal builds are the current verification scope. Runtime Compose startup, database migrations against local data, and end-to-end account workflows still need verification.

## Autumn 2026 schedule seed migration

Schedula API now registers Goose Go-migration 00042. On first startup it reads the current active MDM groups and imports the embedded autumn 2026 schedule into a clean 2026/27 year as unpublished drafts, without teachers or rooms. Existing workload, events, or course plans in that academic year cause the migration to fail instead of recording a successful no-op. The API startup migration timeout is 15 minutes; Compose healthcheck allows the same startup window. This applies to every Schedula database running the updated API. The old `seed-autumn-2026 -apply` command must not be run after migration 00042.

Validation: `go test ./internal/app ./internal/seed2026` passes. Database-backed migration and Compose startup were not run: no Schedula DB or MDM credentials are present in this workspace. Make a backup and inspect each target database before rollout; an existing or partial 2026/27 load will block API startup until handled.

## Selective frontend backport from `dev`

The existing `apps/lk` Schedula frontend now includes calendar date-range preservation across list/grid switching, retention of the active day when navigating to a week, and per-group semester/date filtering for the general education grid. The upstream work was adapted to the legacy portal rather than merging `dev` or migrating to `apps/fesmu/web`. Central MDM and AUTH code was not changed. Other upstream changes, including resilient room labels and room-ID deduplication, were not included in this pass.

Validation: the focused `apps/lk/tests/schedula-period.test.mjs` regression test and ESLint on the touched Schedula files pass. `pnpm --dir apps/lk build` remains blocked by two TypeScript errors in unchanged base files: missing `canUseExamTesting` in `src/page/home-overview.page.tsx` and missing `testCategoryTitle` in `src/widgets/test/test-global-analytics.ui.tsx`. `git diff --check` passes. Browser-based wide/narrow viewport checks have not been performed.

The `services/schedula/api/cmd/seed-autumn-2026` preview and apply commands were not run. Preview requires `SCHEDULA_SEED_DSN`, `PACKAGE_MDM`, and `INTERNAL_SERVICE_TOKEN`, reads active groups from MDM, and rolls back its transaction. `-apply` commits seed changes and has no built-in rollback; confirm the target database, backup/recovery plan, and expected preview totals before separately authorizing it.
