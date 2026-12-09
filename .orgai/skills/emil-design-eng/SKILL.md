---
name: emil-design-eng
description: "Apply design-engineering judgment to UI polish, motion, interaction feedback, and animation reviews."
---

# Design engineering

Adapted from https://github.com/emilkowalski/skills (MIT), copyright 2026 Emil Kowalski.

- First ask whether motion has a purpose and whether its frequency justifies it. Favor instant keyboard actions and restraint on frequent workflows.
- Prefer existing design tokens and minimal implementation. Typical starting durations: press 100–160ms, tooltip 125–200ms, dropdown 150–250ms, modal/drawer 200–500ms. Evaluate in context.
- Use ease-out for entrances, ease-in-out for movement, and linear for constant progress. Anchor popovers to their trigger; center modals. Avoid scale-from-zero.
- Prefer transform and opacity; test actual rendering performance. Make motion interruptible, preserve reduced-motion alternatives, and gate hover effects to hover-capable pointers.
- Check feel at 2–5× duration and test touch on real devices. For reviews, report concrete Before / After / Why with locations and distinguish observations from inference.
