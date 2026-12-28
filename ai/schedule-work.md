# Schedula integration status

The `dormitory` branch includes the new Schedula and Facilities services, generated Go/TypeScript contracts, API Gateway routing, portal routes, and typed MDM schedule permission groups. The legacy ScheduleService, its public page, and schedule collection flow are outside this integration.

Authentication uses the portal's current JWT/session headers, API Gateway's internal secret, and MDM's current roles, typed permissions, employee appointments, and student group data. Students and employees can view published group schedules; personal calendars and management actions remain permission-based. Department access is resolved from current MDM organization data and restricted to departments named as кафедры.

Static Go and portal builds are the current verification scope. Runtime Compose startup, database migrations against local data, and end-to-end account workflows still need verification.
