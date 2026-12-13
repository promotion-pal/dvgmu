---
name: dvgmu-architect
description: Apply and review architecture conventions in the DVGМУ repository, especially FSD boundaries in apps/lk and service, gRPC, and proto layering in services.
metadata:
  short-description: Architecture rules for DVGМУ
---

# DVGМУ architecture

Use this skill when adding or restructuring application code, reviewing architecture, or deciding where a module belongs. First inspect the current branch, repository instructions, neighboring modules, package scripts, and generated-code workflow. Follow the established behavior of the target service; do not assume every service has identical internals. Keep changes scoped to the requested application/service and preserve unrelated working-tree edits.

## Frontend: `apps/lk`

Organize the frontend by FSD layers:

- `app/`: application composition, providers, router shell, global initialization. Keep domain UI and request logic out of this layer.
- `page/`: route-level screens and route registry. A widget that is itself a complete route screen belongs in `page/`; compose smaller widgets there.
- `widgets/`: substantial page sections and reusable domain UI. Each widget owns its view, behavior, data, types, and helpers that are specific to it.
- `features/`: user actions and domain operations, including API modules grouped by domain (`auth`, `users`, `documents`, `test`, and so on).
- `entities/` (when needed): reusable domain entities and their model/view pieces. Do not create this layer just to duplicate generated contract types.
- `shared/`: app-wide UI primitives, configuration, transport utilities, and generic helpers with no domain ownership.

Dependencies flow from higher layers to lower layers: `app → page → widgets/features/entities → shared`. A lower layer must not import from a higher one. Avoid reaching into another slice's private files; expose a small public API with `index.ts` when it improves encapsulation. Do not add a barrel solely to re-export one-off internals.

### Frontend file conventions

Use a stable `<module>.<role>.<extension>` pattern for module-owned files, with the module name matching its directory/domain:

- React view: `<module>.ui.tsx`.
- React behavior, hooks, or state composition: `<module>.fn.ts` or `.fn.tsx` only when it contains JSX.
- Network operations: `<module>.api.ts`.
- Static or mock data: `<module>.data.ts` (or `.data.tsx` only when JSX is genuinely part of the data module).
- Domain/type declarations: `<module>.types.ts`.
- Pure formatting or transformations: `<module>.utils.ts`.
- Validation schemas: `<module>.schema.ts`.
- Route screen: `<route-name>.page.tsx`.

Keep each file focused on its role. Do not put JSX in `.ts`; do not name a React component `.fn.tsx`. Keep mocks and schemas in the frontend module that owns them, label demo data clearly, and never let demo fallbacks silently masquerade as server responses. Shared UI belongs in `shared/ui`; domain-specific view code remains with its feature/widget.

### API and state

Put transport clients and request/response mapping in the owning feature's `*.api.ts`. API modules may import generated contract clients and transport configuration. Components should call feature APIs directly for isolated operations, or use a state module for cross-screen/session state; avoid passing all network functions through a global provider.

Session/auth state owns session lifecycle and state transitions, not client construction or raw RPC calls. It may call auth/user/document API modules and update cached state after mutations. Keep API modules independent of React where practical. Centralize request failure mapping only when behavior is genuinely shared; do not hide domain-specific errors behind generic fallbacks.

## Backend: `services/*`

Treat each service directory as an independently owned process and contract boundary. Inspect its actual entrypoint and wiring before changing it. In services following the layered layout, keep responsibilities separated:

- `cmd/`: executable entrypoints and administrative commands.
- `config/` and `internal/config/`: configuration parsing and validation; do not embed secrets or environment-specific values in code.
- `internal/app/`: dependency construction, lifecycle, server startup, and shutdown wiring.
- `internal/grpc/`: transport handlers, protobuf-to-domain mapping, validation at the boundary, and gRPC status conversion. Keep business rules out of handlers.
- `internal/service/`: use cases, orchestration, authorization/business decisions, and transaction coordination.
- `internal/domain/`: domain models and rules that should not depend on gRPC or database implementations.
- `internal/storage/`: persistence queries, repositories, and database mapping. Do not make storage the owner of transport behavior.
- `internal/clients/`: clients for other services. Call other services through their contracts/clients; do not reach into their database or internal packages.
- `db/migrations/`: ordered, additive schema changes with a clear rollback/compatibility story consistent with the service's migration tooling.
- `contract/`: the service-owned protobuf contract and related source definitions.

Expected request direction is generally `gRPC handler → service/use case → domain and storage/client interfaces`. Startup wiring connects concrete implementations. Preserve established exceptions where the service architecture differs, and document why a new boundary is needed instead of mechanically creating empty directories.

## Protobuf and generated code

`.proto` files are contract source, not generated output. They define service methods and message/enum schemas shared across process boundaries. Before editing one, inspect its imports, package and language options, field numbers, and all consumers. Never reuse or renumber a field number; reserve removed numbers/names according to protobuf compatibility rules. Prefer additive changes and consider old clients/servers during rollout.

Regenerate Go/TypeScript bindings using the repository's existing generation command. Do not hand-edit generated files. Update the source `.proto`, generated bindings in the appropriate `packages/*` tree, and affected server/client code together. Check the gateway's routing and public/auth allowlists when exposing or changing an RPC; a declared RPC is not necessarily reachable from the browser.

## Architecture change workflow

1. Map the current flow from route/component to feature API, generated client, gateway, service handler, use case, and storage as applicable. Verify each step in source; names alone are not proof.
2. Identify the owner of each responsibility and the smallest boundary change that removes the coupling or inconsistency.
3. Follow local naming and export conventions, updating every import/reference after moves. Do not perform broad unrelated renames.
4. Check for duplicate request logic, mock data embedded in views, UI-only dependencies in API modules, transport code in state modules, forbidden layer imports, and stale references.
5. Run focused formatting, generation, lint/typecheck, or tests only when relevant and available; do not claim verification that was not run. Report unverified behavior and any discovered pre-existing issue separately from changes made.
