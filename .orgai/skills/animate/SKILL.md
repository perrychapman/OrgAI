---
name: animate
description: "Design and implement purposeful, accessible web UI animations when the user asks for motion."
---

# Build web motion

Adapted from https://github.com/emilkowalski/skills (MIT), copyright 2026 Emil Kowalski.

1. Decide whether motion helps: frequent or keyboard actions often need none. Name its feedback, spatial, state, or explanatory purpose.
2. Reuse project tokens. Choose the simplest suitable tool: CSS transitions, entry styles, keyframes for one-shot sequences, WAAPI for imperative control, or a motion library for complex gestures and layout.
3. Prefer transform and opacity; anchor popovers to triggers, not scale(0). Typical duration starting points: press 100–160ms, tooltips 125–200ms, menus 150–250ms, modal/drawer 200–500ms. Use ease-out for entry and ease-in-out for movement.
4. Make rapid changes interruptible; keep exits coherent with entrances. Gate hover to capable pointers and provide reduced-motion behavior without removing necessary feedback.
5. Verify build and interactions; slow playback, inspect interruption and check on a device. Report values and any feel that remains unverified.
