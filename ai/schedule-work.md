# Schedula integration status

The `dormitory` branch includes the new Schedula and Facilities services, generated Go/TypeScript contracts, API Gateway routing, portal routes, and typed MDM schedule permission groups. The legacy ScheduleService, its public page, and schedule collection flow are outside this integration.

Authentication uses the portal's current JWT/session headers, API Gateway's internal secret, and MDM's current roles, typed permissions, employee appointments, and student group data. Students and employees can view published group schedules; personal calendars and management actions remain permission-based. Department access is resolved from current MDM organization data and restricted to departments named as кафедры.

Static Go and portal builds plus a local Compose migration run are verified. End-to-end account workflows still need verification.

## Autumn 2026 schedule seed migration

Schedula API now registers Goose Go-migration 00042. On first startup it reads the current active MDM groups and imports the embedded autumn 2026 schedule into a clean 2026/27 year as unpublished drafts, without teachers or rooms. Existing workload, events, or course plans in that academic year cause the migration to fail instead of recording a successful no-op. The API startup migration timeout is 15 minutes; Compose healthcheck allows the same startup window. This applies to every Schedula database running the updated API. The old `seed-autumn-2026 -apply` command must not be run after migration 00042.

The first local migration attempt exposed a directory adapter bug: `StudentGroupsList` only returns group codes, while the seed validator also requires a positive enrollment count and the original MDM faculty code. The adapter now fetches `StudentGroupMembersList`, counts members, and preserves the source faculty. On local Compose, migration 00042 then applied successfully with 231 groups, 178 subjects, 3,533 workload items, 964 cycles, and 29,958 draft events. SQL confirmed version 42, no room or instructor assignments, and no non-draft events.

Legacy three-digit MDM group values are now returned with the faculty prefix derived from the record-book code, without rewriting stored rows. For example, `309` from faculty `20` is returned as `20309`. Student fetches, group listings, member listings, and directory searches use the canonical code. Local MDM RPC checks returned `20309` for the student, listed it for faculty 20/course 3, and resolved its 12 members from the stored `309` rows.

Validation: the focused directory adapter test passed using `go test internal/grpc/directory.go internal/grpc/auth.go internal/grpc/directory_test.go`; MDM model tests passed, and local MDM RPCs confirmed canonicalization and member lookup. The Schedula Docker image built and migration 00042 completed against local MDM/PostgreSQL. `go test ./internal/grpc ./internal/seed2026 ./internal/app` remains blocked by stale generated MDM symbols in unrelated `internal/grpc` tests. Manual `seed-autumn-2026` preview/apply commands were not run; the startup migration invoked the same seed implementation.

## Selective frontend backport from `dev`

The existing `apps/lk` Schedula frontend now includes calendar date-range preservation across list/grid switching, retention of the active day when navigating to a week, and per-group semester/date filtering for the general education grid. The upstream work was adapted to the legacy portal rather than merging `dev` or migrating to `apps/fesmu/web`. Central MDM and AUTH code was not changed. Other upstream changes, including resilient room labels and room-ID deduplication, were not included in this pass.

Validation: the focused `apps/lk/tests/schedula-period.test.mjs` regression test and ESLint on the touched Schedula files pass. `pnpm --dir apps/lk build` remains blocked by two TypeScript errors in unchanged base files: missing `canUseExamTesting` in `src/page/home-overview.page.tsx` and missing `testCategoryTitle` in `src/widgets/test/test-global-analytics.ui.tsx`. `git diff --check` passes. Browser-based wide/narrow viewport checks have not been performed.

The local database used for this migration was empty before startup. The `services/schedula/api/cmd/seed-autumn-2026` manual preview/apply commands were not run; migration 00042 called the same seed implementation at API startup.
