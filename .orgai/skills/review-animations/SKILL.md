---
name: review-animations
description: "Review motion in a UI diff for unnecessary animation, accessibility, performance, and interaction quality without implementing changes."
---

# Review animation changes

Adapted from https://github.com/emilkowalski/skills (MIT), copyright 2026 Emil Kowalski.

Review only motion in the requested diff. Identify purpose and frequency, duration/easing, origin, interruption, performance, reduced motion, hover input, and consistency. Favor removing unnecessary motion over polishing it. Flag scale-from-zero, inappropriate animation on frequent keyboard interactions, unspecified transition properties, and missing reduced-motion support where relevant.

Cite file and line for each actionable finding; explain user impact and a specific remedy. Present a Before / After / Why table followed by a risk-ordered verdict. Mark visual feel, performance, and device behavior as unverified unless actually tested; do not claim approval based on inaccessible evidence.
