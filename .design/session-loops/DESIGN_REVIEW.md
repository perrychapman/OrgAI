# Design review of session specialists

Reviewed December 27, 2026 against [the brief](DESIGN_BRIEF.md) in the Windows Electron app. The walkthrough uses synthetic code and engagement projects with an offline proxy. The screenshots show the mock adapter. Live provider verification is a separate check.

## Screenshots captured

| Evidence | Window | What to look for |
| --- | --- | --- |
| [New run](screenshots/start-1280.png) | 1280 × 800 | Run-specific control alongside the included roles |
| [Preparation](screenshots/preparing-1280.png) | 1280 × 800 | The waiting assignment has a named prerequisite and takes no node on the canvas |
| [Checked plans](screenshots/results-1280.png) | 1280 × 800 | Attempt counts and related work remain in Plan |
| [Correction](screenshots/revision-1280.png) | 1280 × 800 | Check, change, model, effort and links to both attempts |
| [Engagement follow-up](screenshots/engagement-reuse-1280.png) | 1280 × 800 | A later assignment identifies the method source |
| [Agent details](screenshots/agent-1280.png) | 1280 × 800 | The worker selection and reply target are distinct |
| [Desktop minimum](screenshots/details-1024.png) | 1024 × 640 | Composer and plan remain independently reachable |
| [Compact portrait](screenshots/details-768.png) | 768 × 1024 | Dock wrapping and keyboard target |
| [Narrow stress test](screenshots/details-375.png) | 375 × 812 | Stacked labels in a constrained pane |
| [Dark](screenshots/details-dark-1280.png) | 1280 × 800 | Active focus and readable acceptance state |

## Summary

The first version separated specialists from the plan and put several explanations in a small popover. The current version places routine decisions with their plan step and reserves the Agents view for inspecting a worker. A new run can proceed with the default settings. No extra click is needed to start prepared work.

## Must fix

- **Resolved · Misleading status.** A finished provider turn could look like verified work. The Plan distinguishes work in progress, a lead check, a blocked assignment, retirement and acceptance. It calls the reviewer the lead. The agent's own completion remains visible in Agents.
- **Resolved · Narrow composer.** A wrapped row could leave individual letters stacked over the controls. The composer now makes room for the canvas and folds its label on narrow screens. The narrow-width check verifies the actual element bounds and access to the action.
- **Resolved · Attempt identity.** Two workers with the same name were difficult to distinguish after a correction. Plan has separate links to both attempts and the agent list, focus view and canvas use the same numbering. An earlier attempt never inherits the latest acceptance label.

## Should fix

- **Resolved · Repetition.** The long automatic-continuation explanation is keyboard-accessible below the plan. The header now uses the space for progress, assignments and retries. A single assignment no longer repeats a staffing paragraph under its own step.
- **Resolved · Control scope.** The team control disappears when no included role can supply access. Re-enabling a group restores the preference. A separate engagement run confirms that opting out reaches the runtime.
- **Resolved · Follow-up context.** Expanding an assignment shows what changed and how the current worker was staffed. The source of a reused method is named. A separate proposed-versus-used comparison appears when the labels differ.

## Could improve

At wide fan-out the existing chart zooms out to include every node. In a narrow dock the Plan and Agents tabs are the easier ways to read a long worker name. Retaining the existing zoom, focus and fold controls keeps the chart predictable for teams that also use ordinary reports.

## What works well

The workflow uses existing checkboxes, disclosures, badges and links, with no new palette or navigation surface. Keyboard checks exercise Space, Enter, collapse focus, opt-out and navigation to the worker. The walkthrough uses reduced motion and also reopens the saved record. Tests at 768 and 375 pixels deliberately go below the desktop minimum. They are layout stress tests. Screen-reader speech and a native macOS window were not evaluated.
