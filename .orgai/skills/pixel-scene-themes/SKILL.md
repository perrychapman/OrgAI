---
name: pixel-scene-themes
description: "Use when designing or implementing an opt-in pixel-art scene canvas with agent sprites, office tiles, event-driven movement or speech bubbles."
---

# Pixel scene themes

Apply only to explicitly selected scene canvas modes. Read the architecture and existing canvas design before work; shared contracts land before renderer changes. Use frontend-design, motion-design and accessibility guidance alongside this skill.

## Art contract
Specify base tile size, sprite frame dimensions, feet pivot, four directional frame tags, palette, scale steps, and foreground depth rules before creating assets. Prefer an original 16×16 tile grid for a handheld style. Export editable sources, transparent PNG atlases and frame metadata. Use nearest-neighbor rendering and consistent alignment. Keep a provenance manifest with creator URL, exact license, attribution and distribution restrictions. Do not reuse franchise artwork. Verify downloaded asset tier permissions before bundling.

## Events and movement
Use actual agent identity, state and communication events. A delivery animation illustrates an already delivered message and never gates runtime communication. Keep stable desk anchors, collision-free aisles and deterministic routes. Bound concurrent walks, caption count and queued events; coalesce bursts and avoid unbounded catch-up. Agent removal and run completion cancel obsolete movement cleanly. Do not infer replayable message history from live-only events.

Walking is a scoped scene behavior triggered by real communication. Other canvases keep their existing motion rules. Avoid idle wandering by default. Stop animation work while hidden or unmounted and share a single scene animation clock. Profile before adding a game engine.

## Captions and access
Use available agent-authored updates, status or message excerpts for bubbles. Never fabricate private thoughts or label ordinary streamed text as hidden reasoning. Make shortened text identifiable and full available content inspectable. Provide keyboard selection, readable names and status words outside small pixel art. Do not rely on color or motion alone. Reduced motion keeps sprites static and presents messages immediately without traversal. Keep interaction targets and text readable at supported window sizes.

## Verification
Review a still vignette and directional animation strip before expanding the asset set. Validate both application themes, reduced motion, keyboard use, rapid message bursts, agent removal, hidden/resumed tabs and large teams. Use the existing mock desktop and UX walkthrough workflows and the project QA gate for implementation. Report assets, licenses, visible animation limits and checks performed.
