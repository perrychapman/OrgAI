# <Page name> (`<Board>`)

> One sentence: what the page is for.

| | |
| --- | --- |
| Screens | `../screens/<Board>.dark.jpg`, `../screens/<Board>.light.jpg`, states: `../screens/<Board>.<state>.dark.jpg` |
| Reference markup | `../reference/<Board>.html` (and `<Board>.<state>.html`) |
| Generator | `../source/<file>.mjs` |
| Replaces | the renderer files this page takes over, as `path:line` |
| Build stream | filled in by `../BUILD-PLAN.md` |

![<Page name>, dark](../screens/<Board>.dark.jpg)

## 1. What it replaces

What is in the app today (files, with `path:line`), what is deleted, and what is kept as it is: hooks, store slices,
IPC calls, test ids, keyboard shortcuts. State plainly: "This page replaces X. Do not keep the old layout beside it."

## 2. Layout

Regions from top to bottom and left to right, with the grid columns, fixed sizes and what scrolls. Breakpoints and
what changes at each. Use the class names from `../orgai.css`.

## 3. Elements

One table per region.

| Element | Classes | Shows (data and where it comes from) | States | Behaviour |
| --- | --- | --- | --- | --- |

## 4. Interactions

Every click, key and drag: what it does and what it calls (store action, IPC channel, route). Mark each
**Exists** (with `path:line`), **Changed** or **New**.

## 5. New functionality

What does not exist in the app today. For each item: what the user gets, whether it needs renderer work only or also
shared types (`src/shared/types.ts`), IPC or main-process work, and which project rule in `CLAUDE.md` applies
(spending guards, desktop-only channels, untrusted text as plain text). Write "None" when there is none.

## 6. Copy

Exact strings: titles, labels, buttons, empty states, errors. Note any string that differs from the code today.

## 7. Motion

From `../SPEC.md` section 14.4 for this page: what moves, how, which recipe.

## 8. Accessibility

Roles, labels, focus order, keyboard, what is announced. What the reference markup already carries.

## 9. Tests

The e2e scripts in `e2e/` that drive this page and the selectors or test ids they use (with `path:line`); unit tests
beside the components. What must be updated in the same change.

## 10. Done when

A checklist a reviewer can tick: layout matches the screenshots at 1440 px and 760 px in dark and light, every element
in section 3 is present, every interaction in section 4 works, nothing from the old page remains, tests pass.

## 11. Not designed or not verified

Anything the board does not show (keep today's behaviour) and every claim that was not checked against code.
