---
name: dvgmu-service-architect
description: Use this skill whenever the user asks to create, design, extend, or integrate a backend service in the DVGМУ repository. Analyze the requested domain and current code, then implement the service using this repository's Go, Connect RPC, protobuf, PostgreSQL, migration, security, and deployment conventions. Do not substitute a static scaffolding script for the requested AI-assisted engineering work.
---

# DVGМУ Service Architect

Create or extend a real backend service in this repository by reasoning from the user's domain requirements and the code that exists now. Treat this skill as an engineering workflow, not as a fixed file copier: choose the right boundaries, data model, RPC operations, access rules, and integrations for the requested service.

## Before changing files

1. Read the repository's `AGENTS.md` files if present, `docs/architecture/README.md`, and the architecture pages relevant to the request.
2. Inspect current service implementations and configuration. Use MDM for user/profile and role patterns, Tickets for a small domain service with owner-scoped data and MDM permission checks, Analytics or other existing services for their specific database and migration patterns, Auth for identity/session behavior, and Gateway for external routing. Verify paths and behavior in source; documentation can lag behind code.
3. Inspect `git status` and preserve all pre-existing user changes. Do not overwrite untracked files or unrelated edits. Before adding a file, check whether it already exists.
4. Extract the service's purpose, actors, core entities, operations, access policy, data ownership, and required integrations from the request and repository context.
5. If a missing domain decision would change the data model, authorization, or externally visible behavior, ask a short focused question before implementing that dependent part. Continue independent analysis in the meantime. Do not invent business rules. When details are conventional and low impact, make a reasonable choice and state it in the completion summary.

## Design the service

Choose a bounded responsibility and define its source of truth before adding code. Avoid putting domain logic into the Gateway or duplicating MDM-owned identity data. Keep each service's persistent data in its own database unless the repository's existing design for that domain explicitly says otherwise.

Use the established Go layering where it fits the domain:

```text
cmd → internal/app composition → transport controller → service → storage → database
                                      ↘ domain models ↗
```

- Keep `cmd` focused on configuration, startup, signals, and shutdown.
- Compose dependencies, database connections, and migration startup in `internal/app`.
- Keep protobuf-to-domain mapping, transport identity extraction, and RPC status mapping at the Connect controller boundary.
- Put validation and business rules in service/domain code, not in handlers or SQL-only code.
- Keep database access in storage/repository code and pass request contexts through.
- Use interfaces at meaningful boundaries (for example, external service clients) without adding abstraction for its own sake.

## Implement the complete requested slice

When required by the feature, update all affected layers and integration points:

1. **Contract:** add or extend protobuf entities, enums, and service methods in the owning service's `contract` directory. Keep field numbers stable; reserve removed field numbers/names. Do not put trusted user identity in request bodies when it can be derived from verified Gateway context.
2. **Generated code:** update Buf module configuration if the service adds a new contract module, then regenerate shared Go and TypeScript clients with the repository's existing `make proto` workflow when available. Do not hand-edit generated files.
3. **Domain and persistence:** add models, validation, storage, migrations, and database configuration only when the service needs them. Follow the active migration mechanism and directory convention of the closest current service. Keep ownership and nullability behavior explicit for existing data.
4. **Authorization:** decide whether an operation is public, internal-service-only, user-scoped, permission-scoped, or admin-only. For browser API calls, preserve the trust chain Gateway JWT validation → regenerated identity headers → service verification of `GATEWAY_SHARED_SECRET`. For Auth-to-MDM calls, use the internal service token mechanism. Never trust client-provided identity or role headers.
5. **Runtime:** add configuration, Dockerfile, Compose configuration, and health/readiness behavior consistent with actual deployment needs. Keep secrets out of source and examples; use variable placeholders in `.env.example` where required.
6. **Integration:** add the Gateway upstream and route only if the service must be reachable through the public API. Update dev/prod Make targets, shared networks, CORS allowlists, and deployment docs only when required. Do not publish internal service ports in production by default.
7. **Frontend:** change the LK only if requested or necessary for the requested end-to-end feature. Use shared generated contracts and existing authenticated transport; hide actions based on permissions for usability while relying on server-side checks for security.
8. **Documentation:** document service ownership, data, RPC operations, auth flow, startup/configuration, migration process, and unresolved limitations in the relevant architecture or service README.

Do not copy another service wholesale. Reuse its conventions while removing domain-specific assumptions. Keep changes scoped to the requested service and required integration points.

## Verification and reporting

- Do not run tests unless the user asks for tests or test verification. For other validation, prefer a targeted build, formatter, contract generation check, or config parse when appropriate and available; clearly report what actually ran.
- Do not claim a service is deployed or production-ready based only on generated files or a successful local build.
- Summarize the new responsibility and request flow, important design decisions, files changed, commands actually run, and remaining integration or operational steps.
- Link to the service entry point and its API contract using full repository file paths in the final response.

## Trigger examples

- “Добавь сервис расписания с выдачей занятий студенту и редактированием для деканата.”
- “Создай backend для заявок и подключи его к Gateway.”
- “Раздели аналитику на отдельный сервис и перенеси API по стандартам проекта.”

Do not trigger this workflow for a general architecture explanation or a question about whether such a service could be created; answer those directly without creating files.
