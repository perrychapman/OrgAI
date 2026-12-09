---
name: animation-performance
description: "Diagnose dropped frames and rendering bottlenecks in web animations using measured evidence."
---

# Diagnose animation performance

Adapted from https://github.com/emilkowalski/skills (MIT), copyright 2026 Emil Kowalski.

Identify the actual bottleneck before prescribing a fix. Inspect animated properties, layout/paint/compositing, main-thread work, per-frame React state updates, inherited CSS-variable updates, excessive blur, and large numbers of animated nodes. Prefer transform and opacity where they preserve correct layout; CSS or WAAPI may help for suitable animations, but acceleration is not guaranteed. Apply will-change sparingly and only with evidence.

Profile with browser performance and animation tools, then test on representative real devices. Frame budgets are roughly 16.7ms at 60Hz and 8.3ms at 120Hz. Verify current browser and motion-library version behavior rather than assuming acceleration. Report location, suspected cause, proposed change, and whether measured or inferred.
