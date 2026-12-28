# FESMU Design System

This is the implementation spec for the entire DVGMU portal, not a homepage brief. Keep existing Russian UI copy, routes, permissions, data contracts, and behavior.

## Reference and implementation order

1. **This spec governs production.** The hybrid supplies the visual identity: America-inspired shell and surfaces, Runner schedule timeline, Natural recent tiles. Accessibility, reflow, and existing behavior take precedence over prototype dimensions.
2. **Inspect [the original prototype America stylesheet](docs/design/reference/america.css) for visual details.** It is an unchanged reference from `prototypes/student/designs/america.css`, not a production dependency or a copy of the public website's styles. Its [campus illustration](docs/design/reference/america.svg) sits beside it because the CSS points to it. Do not import the stylesheet or copy its DOM selectors, fixed sizes, or breakpoints into the app.
3. **Implement in `apps/fesmu/web`.** Reuse the React/Tailwind 4/shadcn/Radix stack, Lucide icons, `src/shared/ui`, `src/shared/components`, and `src/widgets/layout`. Define semantic tokens in `src/index.css` and map them through `@theme inline`. Prefer existing theme and component variants to per-page overrides.

## Visual tokens

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--background`, `--card`, `--sidebar` | `#FFFFFF` | `#08111F` | Page, cards, navigation |
| `--popover` | `#FFFFFF` | `#162439` | Dialogs and popovers |
| `--muted` | `#F2F4F7` | `#162439` | Secondary surfaces, date bar |
| `--foreground` | `#000C1F` | `#F7FAFF` | Text |
| `--muted-foreground` | `#505B6B` | `#B3C2D5` | Supporting text |
| `--brand`, `--ring` | `#0F1C7A` | `#B4CFFF` | Links, timeline, focus |
| `--primary` | `#0F1C7A` | `#283593` | Primary actions, selected role |
| `--primary-foreground` | `#FFFFFF` | `#FFFFFF` | Text and icons on primary fills |
| `--primary-hover` | `#0C54A0` | `#0C54A0` | Hovered primary fill |
| `--primary-pressed` | `#092C63` | `#092C63` | Pressed primary fill |
| `--border` | `#E6E7E9` | `#293850` | Decorative dividers only |
| `--input` | `#64748B` | `#94A3B8` | Meaningful control boundaries |
| `--transfer` | `#924120` | `#F1AD8A` | Room changes only |
| `--success` | `#156343` | `#85E0B0` | Successful completion |
| `--warning` | `#735500` | `#F5D078` | Warning |
| `--destructive` | `#B42318` | `#FFB4AB` | Error or destructive action |

- Use text and shape as well as color for state. Check final rendered colors: normal text ≥4.5:1, large text ≥3:1, meaningful boundaries/icons/focus ≥3:1 against adjacent colors. Use `--input` or `--brand` for control boundaries; add a contrasting edge to a dark primary button if its fill does not distinguish it. Use status colors on `--background` or `--muted` unless another pairing is verified.
- Keep the root at the browser default (`100%`) and express all type sizes in `rem` with unitless line heights. Use the locally bundled, Cyrillic-capable Inter Variable as the sole sans-serif family for all application UI. Set the global family to `"Inter Variable", system-ui, sans-serif`; use that exact family name in scoped styles too. Do not substitute `Inter`, Arial, another downloaded font, or a component-specific sans family. The system stack is only a fallback when the bundled font cannot load.
- Use this fixed type scale. The size is the default for the named role; do not choose an arbitrary value within a range:

  | Role | Size | Weight | Line height |
  | --- | ---: | ---: | ---: |
  | Page title (`h1`) | `2rem` | `700` | `1.2` |
  | Existing overview hero title | `clamp(2.25rem, 5vw, 6rem)` | `700` | `1.05` |
  | Section title (`h2`) | `1.5rem` | `650` | `1.25` |
  | Card/subsection title (`h3`) | `1.25rem` | `600` | `1.3` |
  | University wordmark | `1.5rem` | `700` | `1` |
  | Navigation group title | `1.1875rem` | `500` | `1.3` |
  | Body text, labels, fields, buttons, table values | `1rem` | `400` (controls `500`) | `1.5` |
  | Supporting text, metadata, table headers | `0.875rem` | `400` (headers `600`) | `1.45` |
  | Dense secondary metadata only | `0.75rem` | `400` | `1.4` |

  Never use text below `0.75rem`; supporting text and table values must remain at least `0.875rem`. Buttons and inputs inherit the body family and size. Do not use viewport-only type sizes; the hero clamp is the only responsive type-size exception.
- Approved non-UI exceptions are limited to Times New Roman/Times/serif for the university wordmark, navigation group titles, and existing overview hero; and monospace for schedule times. Do not apply these exceptions to other headings or content. Use tabular numerals for comparable values. Print documents may keep their print-specific typography.
- Spacing scale in rem: `0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4`. Page gutters `0.75–2rem`; content max `76.25rem`. Radii: fields `0.5rem`, compact panels `0.875rem`, cards `1.25rem`, dialogs `1.625rem`, primary actions and search pill-shaped. Use 1px decorative dividers and reserve a soft shadow (`0 0.625rem 2.5rem rgb(1 14 36 / .08)`) for floating surfaces. In dark mode, add an edge where shadow alone is insufficient.

## Layout and native browser zoom

| Pattern | Rule |
| --- | --- |
| App shell | From `64rem` viewport width: `18rem minmax(0, 1fr)`. Below: show one visible menu trigger and the same navigation in a named, dismissible drawer. Keep the header in flow when height is tight. |
| Working page | Title/context, then filters/actions, then results. Paired blocks sit side by side only from `45rem` container width if labels fit. KPI columns: 3 from `45rem`, 2 from `30rem`, otherwise 1. |
| Recent tiles | Up to 5 columns from `56rem` available, 3 from `22rem`, 2 from `18.5rem`, otherwise 1. Use fewer columns if labels need space; never shrink text to keep a column count. |

- Use viewport queries for shell changes and container queries for modules. Use `minmax(0, 1fr)`, `min-inline-size: 0`, wrapping toolbars, and content-driven heights. Let Cyrillic titles and control labels wrap; use `overflow-wrap: anywhere` on unbroken IDs. Do not clip meaningful text, hide actions, or change DOM reading order to fit.
- Support standard page zoom **200% and 400%** from a **1280 CSS px** viewport (about **640 and 320 CSS px**), a real **320 CSS px** viewport, and **200% text-only enlargement**. No custom zoom control, CSS `zoom`, inverse scaling, JS/DPR detection, disabled pinch zoom, or root overflow masking.
- No horizontal scroll on the page or a dialog. Only genuinely two-dimensional data may use its own horizontal scroll region. Preserve the active route, role, filters, date, pagination, open record and form input when the layout reflows.

## Shared interaction

- Use real links for navigation, buttons for actions, labeled native fields, a skip link to `main`, and a clear `h1`. Mark current routes with `aria-current="page"` and collapsible groups with `aria-expanded`. Move the role switcher to its own line if needed. Keep existing search entry points/shortcuts and empty/no-results states; comboboxes use arrow keys and Enter, not mouse-only controls.
- Primary actions are blue pills with a visible verb. Secondary actions use a contrast-checked outline or a soft surface. Icon-only controls need accessible names. Standard hit area: `2.75rem × 2.75rem` (44 × 44 CSS px at the default base); compact data controls may be `2rem` with spacing and at least 24 × 24 CSS px, not for core or touch actions.
- Provide distinct hover, pressed, selected, disabled, busy and error states. Use a visible keyboard focus ring at least 2px thick with 2px offset; add a contrasting gap on filled controls. Keep the focused element clear of sticky headers. Respect `prefers-reduced-motion` and preserve focus in `forced-colors`. Do not hide information behind hover.
- Use Radix primitives for menus, popovers and dialogs. Portal overlays out of clipping containers but keep nested overlays inside the active dialog's focus scope. Flip/shift at viewport edges; leave at least `0.5rem` space and allow vertical scroll (`max-block-size: calc(100dvb - 1rem)` with a `vh` fallback). Keep the close button and last action reachable with the on-screen keyboard open. A modal traps focus, makes the background inert, and restores focus on close. Escape closes only the topmost layer; nonmodal popovers do not trap Tab.

## Module patterns

- **Schedule:** Show date, previous/next and Today above the Runner timeline. Each row has start/end, marker, title, type or group, and room. Align times left of details from `22rem` card width; below it, put times above details. Outline normal markers and end the dotted line at the last event. Use a filled copper marker plus explicit old-to-new room text for transfers, e.g. «Смена аудитории · 204 → 312». Preserve empty-day states, range boundaries, tabs and role-specific links.
- **Analytics:** Put filters before results, keep chosen values visible, and group label, value, units and period. Charts need visible axes/units and a text or table equivalent. Distinguish series by more than color and expose values without hover.
- **Testing:** Keep the page title and context above role-specific actions, filters, and results. Separate student sessions from manager tools; show test type, audience, duration, question count and status as readable metadata, not color alone. Keep create/issue/edit/archive actions distinct from navigation and available at narrow widths. During an attempt, prioritize the question, answer controls, remaining time, progress and question navigation; keep answers and submission reachable by keyboard and do not add unrelated page chrome. Preserve attempt state, autosave, permission checks, and result visibility when reflowing. Use labeled cards instead of dense tables on narrow layouts; retain an accessible table or equivalent linear view for results.
- **Tables:** Use native table semantics, scoped headers and `aria-sort` where applicable. Align comparable numbers to the end; let cells wrap and rows grow. Independent records may become labeled stacks, but no columns or actions may disappear. A comparison table or schedule grid may retain both axes in a named, focusable, keyboard- and touch-scrollable region with a visible overflow cue; offer an equivalent linear view when practical. Keep actions and filters outside that region.
- **Requests and forms:** Surface subject, ID, status and date; label values on narrow layouts. Separate primary navigation from row actions. Use `dl` for key/value details. Show labels and requirements before entry; placeholders are examples, not labels. Connect field errors via `aria-invalid` and `aria-describedby` and direct users to them after failed submit. Keep entered values and buttons reachable.
- **Favorites and recent:** Keep favorites on soft surfaces. Natural recent tiles use white icon at top left and full label at bottom left. Fill by position: `#10294A`, `var(--primary)`, `#1C3659`, `#285264`, `#2C4057`; hover uses `--primary-hover`. Keep role-specific history, newest first, with no duplicates.
- **Overview:** Use the campus panorama and overlapping search only in the existing overview, keeping the university mark visible. Do not bring the hero to working pages.
- **Service states:** Reuse `CommonControlState` / `CommonServiceError`. Distinguish loading, empty, no results, partial failure, access limits and full failure; keep available data. Use `aria-busy` during refresh, `role="status"` for nonurgent feedback and `role="alert"` for urgent errors without unexpected focus jumps.

## Acceptance checks

Test relevant roles and both themes with long Russian labels, unbroken IDs, empty results, and errors. Test the actual screen, not only a resized screenshot.

| Check | Pass condition |
| --- | --- |
| Reflow | At 320, 390, 768 and 1280 CSS px, around breakpoints, and at native 200% / 400% zoom: no page horizontal scroll, clipping, overlap or lost actions. |
| Text and input | At 200% text-only enlargement: content and inputs grow without loss. At narrow widths and short heights, the on-screen keyboard does not trap the user away from a field, error or action. |
| Keyboard and overlays | Tab/Shift+Tab order and focus are visible; Enter, Space, arrows and Escape behave as expected. Test a nested list at a viewport edge at 400%, including scrolling and focus return. |
| Core flows | Navigate and inspect a room change, filter analytics and read any wide table, open and submit or cancel a request. Preserve behavior and state across reflow. |
| Visual and semantic | Check palette and hierarchy against the hybrid, contrast in both themes, and accessible names for actions and data. |

References: [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html), [resize text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html), [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html).
