# Design review · Project memory

The lead works automatically in eligible team runs. The current task remains the focus. A user who never opens History or Settings still benefits.

Reviewed against [the brief](./DESIGN_BRIEF.md) on 27 December 2026. Keep the existing canvas, dock and keyboard patterns. Show the effect of learning where the user is already working.

## What changed after the walkthrough

| Friction | Decision |
| --- | --- |
| A settings page listed technical IDs and repeated a separate record for every retry. | Removed that page. Run feedback is a collapsed action under Agents on the selected History entry. Only opening it requests the project ledger. |
| A worker panel repeated the procedure, its origin and an empty source count. | The expanded panel shows one short change when history mattered. The lead keeps the full procedure privately. |
| Planned staffing appeared alongside the same choice under a different label. | Display the requested choice only when the model, tier or effort actually differs. |
| Cell width checks passed when a collapsed pane was invisible. | Reopen disclosures after resize and assert actual visibility, bounds, keyboard operation and action effects. |

## Desktop evidence

The Electron walkthrough uses isolated data and a mock proxy. It starts two sessions for a code project and an engagement, reopens saved records, exercises optional correction, forgetting and reset and confirms that the two sessions remain. It checks light and dark themes, reduced motion, keyboard focus and controls at 1280 × 800, 1024 × 640, 768 × 1024 and 375 × 812. The smallest widths stress the existing desktop layout. They are diagnostic sizes.

Real provider measurements and the limitations of the comparison are in [the study](./MEASUREMENTS.md). To capture the same views, build the app, set `ORGAI_MEMORY_SHOTS=1`, run `node e2e/project-memory.mjs`, then run it with `--engagement`.

| Screen | Selected captures |
| --- | --- |
| Code project | [Expanded worker, 1280](./screenshots/code-live-light-1280.png) · [Feedback, 1024](./screenshots/code-history-dark-1024.png) · [Stacked layout, 768](./screenshots/code-history-light-768.png) · [Feedback, 375](./screenshots/code-history-dark-375.png) |
| Engagement | [Dark plan, 1280](./screenshots/engagement-live-dark-1280.png) · [Light plan, 768](./screenshots/engagement-live-light-768.png) · [Feedback, 375](./screenshots/engagement-history-light-375.png) |
| Controls | [Correction confirmation](./screenshots/engagement-correction.png) · [Existing privacy controls](./screenshots/engagement-preferences.png) |

## Findings

The default view has no new form or explanation to dismiss. The expanded assignment keeps its check, change and model visible. Run feedback fits beside the actions that refer to it. Focus rings remain visible in both themes. A feedback action has an explicit confirmation, and deleting observations does not delete a session.

There are no unresolved blocking findings in the changed controls. At 375 pixels, the existing desktop tab strip abbreviates session labels and the Plan pane needs vertical scrolling. A future mobile layout would need separate navigation and larger targets. The walkthrough covers desktop fit and keyboard behavior. Touch-device certification is outside its scope.
