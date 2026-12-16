---
name: improve-animations
description: "Audit a codebase's motion and prepare prioritized, self-contained improvement plans without editing product source."
---

# Audit and plan motion improvements

Adapted from https://github.com/emilkowalski/skills (MIT), copyright 2026 Emil Kowalski.

1. Read the relevant stack, motion libraries, tokens, and product context. Audit purpose/frequency, timing/easing, physicality, interruption, performance, accessibility, and consistency.
2. Recheck each finding at its location; remove duplicates and respect documented design choices. Present a prioritized table with evidence, impact, effort, and uncertainty. Ask which findings to plan.
3. For selected findings, create self-contained plans only if requested: record the current revision if available, affected files and current behavior, precise target values, edit steps, boundaries, automated checks, and a manual feel/reduced-motion check. Note dependencies and execution order.
4. Do not change product source, install packages, or execute plans unless separately requested. Mark untested visual and device behavior.
