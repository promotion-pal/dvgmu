---
name: dvgmu-architect
description: Apply and review architecture conventions across ДВГМУ frontends, especially FSD boundaries in apps/lk, plus service, gRPC, and proto layering in services.
metadata:
  short-description: Architecture rules for DVGМУ
---

# DVGМУ architecture

Use this skill when adding or restructuring application code, reviewing architecture, or deciding where a module belongs. First inspect the current branch, repository instructions, neighboring modules, package scripts, and generated-code workflow. Follow the established behavior of the target service; do not assume every service has identical internals. Keep changes scoped to the requested application/service and preserve unrelated working-tree edits.

## Frontend: all applications

For every frontend task in `apps/*` or a service-owned web UI, read and apply [`docs/frontend-architecture.md`](../frontend-architecture.md). That document is the normative repository-wide standard for page/widget boundaries, API and controller ownership, access control, shared UI, localization, accessibility, file-size limits, and completion checks. Treat its requirements as mandatory when creating code or substantially changing it.

Inspect the target application's local instructions and architecture before editing. The repository contains multiple frontend stacks, so preserve the target app's established structure and tooling. Apply the document's responsibility boundaries across all stacks. Apply the concrete `apps/lk` directory layout and `Common*` component rules only to LK. If a valid app-specific convention conflicts with a general example in the document, retain the app-specific convention and preserve the responsibility boundaries.

## Frontend: `apps/lk`

Organize the frontend with FSD boundaries adapted to this repository. Domain modules live together under `widgets/` (the established project convention), with application composition and route screens kept separate:

- `app/`: application composition, providers, router shell, global initialization. Keep domain UI and request logic out of this layer.
- `page/`: route-level screens and route registry. A widget that is itself a complete route screen belongs in `page/`; compose smaller widgets there. Keep a small route as `<route>.page.tsx`; group a larger route in `page/<route>/` with an `index.ts` public entry and route-specific files. Put reusable domain behavior and UI in the owning widget module, not in the page folder.
- `widgets/`: domain modules and substantial page sections. Keep each module self-contained: view, behavior, API, data, types, and helpers belong together by domain (for example `widgets/tickets/ticket.fn.ts`, `ticket.api.ts`, `ticket.utils.ts`, and `index.ts`). A complete route screen belongs in `page/`, while reusable sections remain widgets. Avoid a separate `features/` tree in `apps/lk`; place domain operations beside their owning widget.
- `entities/` (when needed): reusable domain entities and their model/view pieces. Do not create this layer just to duplicate generated contract types.
- `shared/`: app-wide UI primitives, configuration, transport utilities, and generic helpers with no domain ownership.

Dependencies flow from higher layers to lower layers: `app → page → widgets/entities → shared`. A lower layer must not import from a higher one. A widget may use another widget’s public `index.ts` API when a cross-domain dependency is necessary; keep private implementation imports within the owning module. Avoid reaching into another slice's private files; expose a small public API with `index.ts` when it improves encapsulation. Do not add a barrel solely to re-export one-off internals.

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

Use `widgets/tickets` as the concrete module template: `ticket.api.ts` owns transport and DTO mapping; `ticket.fn.ts` owns the hook and domain orchestration; `ticket.utils.ts` contains pure formatting; `index.ts` exposes the module public API. For another domain, use the same role separation with that module’s name. Keep each file focused on its role. Do not put JSX in `.ts`; do not name a React component `.fn.tsx`. Keep mocks and schemas in the frontend module that owns them, label demo data clearly, and never let demo fallbacks silently masquerade as server responses. Shared UI belongs in `shared/ui`; domain-specific view code remains with its widget.

### API and state

Put transport clients and request/response mapping in the owning widget module's `*.api.ts`. API modules may import generated contract clients and transport configuration. Components should call the owning widget APIs directly for isolated operations, or use a state module for cross-screen/session state; avoid passing all network functions through a global provider.

Reuse identical cross-widget behavior instead of copying it: loading/error/retry flow belongs in a shared hook (for example `shared/lib/remote-list.fn.ts`), and loading/empty/error UI belongs in shared state components. Keep permission checks, mutations, and domain-specific mapping in the owning widget. Session/auth state owns session lifecycle and state transitions, not client construction or raw RPC calls. It may call auth/user/document widget API modules and update cached state after mutations. Keep API modules independent of React where practical. Centralize request failure mapping only when behavior is genuinely shared; do not hide domain-specific errors behind generic fallbacks.

### Reusing `shared`

Before creating a component or hook, inspect the matching `shared/` module, its `index.ts` exports, and current call sites. Reuse an existing implementation when the behavior is the same; extend it with a small option when the difference is presentation or configuration. Keep domain rules and service-specific wording in the owning widget.

- Use `shared/ui/` for generic visual primitives and form controls; use `shared/components/` for composed patterns such as page wrappers, action menus, modals, pagination, filters, calendars, and loading/empty/error states.
- For remote lists, prefer `shared/lib/remote-list.fn.ts` when the caller needs the standard load/error/retry lifecycle. `shared/lib/fetch-state.fn.ts` is a state container for cases that need independently managed list/item/request state; do not duplicate either hook's behavior inside a widget.
- Use the common page wrapper and state components where their behavior fits. Keep local table rows, domain cards, permissions, and server-specific error handling in the widget.
- Form controls built on `react-hook-form` require a surrounding `FormProvider`. Use the shared form field hook and supported field modules; do not assume a UI primitive exists because an import path appears in a sibling file. Verify that every referenced module exists before adding an import.
- Keep Storybook stories out of runtime barrels. A production `index.ts` should export runtime components, hooks, types, and helpers only.
- Use `shared/lib/utils.ts` as the common class-name merge utility. Do not introduce a second `cn` implementation or import a similarly named package without verifying the project convention.
- Read service URLs and route constants from `shared/config/env.ts` and `shared/config/path.ts`; do not recreate those values in widgets or pages.

Shared code should stay domain-neutral. If an abstraction needs a particular service, permission, or business vocabulary to work, keep it in that widget instead of broadening `shared/`.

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
4. Check for duplicate request logic and UI, missed `shared/` reuse, mock data embedded in views, UI-only dependencies in API modules, transport code in state modules, runtime barrels that export stories, missing import targets, forbidden layer imports, and stale references.
5. Run focused formatting, generation, lint/typecheck, or tests only when relevant and available; do not claim verification that was not run. Report unverified behavior and any discovered pre-existing issue separately from changes made.
