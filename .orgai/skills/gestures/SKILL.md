---
name: gestures
description: "Build or troubleshoot direct-manipulation drag, swipe, drawer, and sheet interactions on the web."
---

# Direct-manipulation gestures

Adapted from https://github.com/emilkowalski/skills (MIT), copyright 2026 Emil Kowalski.

Prefer an existing accessible gesture or sheet primitive if it fits. During tracking, preserve the grab offset and follow the pointer directly; avoid React state updates on every move. Capture the active pointer, handle cancellation, ignore extra pointers, and set appropriate touch-action without preventing normal scrolling.

On release consider distance and velocity, settle with an interruptible spring, and add restrained resistance beyond boundaries. Derive linked effects from the same progress value. Provide keyboard and non-gesture alternatives, usable hit targets, and reduced-motion handling. Verify flick, cancel, reversal, scroll conflict, and focus on real devices.
