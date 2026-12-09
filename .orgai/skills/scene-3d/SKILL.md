---
name: scene-3d
description: "Use when specifying, building, dressing or reviewing a real-time 3D scene presentation in OrgAI's renderer (three.js, WebGL2), such as the Factory Floor: stack and CSP limits, scene model, camera, assets and licences, performance, accessibility mirror, fallbacks and verification."
---

# 3D scene presentations

Apply only to an explicitly selected 3D scene presentation. Read the scene's spec in `docs/design/` first; it decides concept, camera, layout and art direction. A 3D scene is designed on its own terms: do not carry over layout, art, timing or component structure from another scene presentation (Graph, Pocket Office). The `pixel-scene-themes` skill does not apply here.

## Stack and limits
- Plain `three` with `WebGLRenderer` on WebGL2, imported by named ES imports. No react-three-fiber, drei, Babylon, PlayCanvas or WebGPU unless a brief names it and the Reviewer has passed the dependency.
- The CSP stays `script-src 'self'` with no `worker-src blob:` and no `wasm-unsafe-eval`. So: no DRACOLoader, no KTX2Loader, no worker or WASM decoders. Assets are uncompressed GLB loaded from the app bundle, or geometry built in code. Never fetch a remote URL.
- A new dependency, a CSP change or a new asset source needs the Reviewer.

## Architecture
- Pure modules hold the truth: scene model (what exists and its state), layout (tree to world positions, deterministic and stable when agents arrive or leave), cue mapping (real run events to scene cues) and camera maths. No three.js, React or DOM in them. Unit test them beside the module.
- One component owns the renderer, the scene graph and the loop. It reads the pure model and never invents state.
- Every cue traces to a real event: agent identity and state, activity text, tool use, delivered messages, plan steps, merges. Never fabricate thoughts or activity. Old events are not replayed.

## GPU lifecycle and performance
- Probe WebGL2 before mounting. On failure, on `webglcontextlost` without restore, or on asset load failure, show the spec's fallback state with its exact copy.
- Render on demand: no frames while nothing changes. Stop the loop when the document is hidden or the component unmounts. One clock for the scene.
- Cap device pixel ratio (2 at most). Use InstancedMesh for repeated parts, shared materials and geometries, and keep draw calls in the low hundreds. Shadows only as the spec allows.
- Dispose geometries, materials, textures and the renderer on unmount. Check for leaks by mounting and unmounting repeatedly.
- Measure frame time, draw calls (`renderer.info`) and triangles against the spec's budget, and report the numbers and the machine.

## Art and assets
- Prefer procedural low-poly geometry; bundle a GLB only where code cannot reach the look.
- Before bundling anything, read the licence at the source. Record source URL, author, exact licence, attribution text and file hash in the provenance manifest. CC0 or an equally permissive licence only; no franchise artwork; unclear means no.
- Palettes come from design tokens where the scene meets the app chrome, and both app themes are designed, not inverted. State never relies on colour alone: pair it with shape, a beacon pattern, an icon or a word.

## Accessibility and interaction
- The canvas is hidden from assistive technology. Every interactive object has a native DOM control in a mirror layer, in a stable reading order, with a name and a state word, positioned so the focus ring sits on the object.
- Everything a pointer can do has a keyboard path, including camera pan, zoom, fit and focus on selection.
- `prefers-reduced-motion` and Pause motion give a static scene with events shown immediately. Focused objects do not move away from the focus ring.
- Labels are DOM text, legible at every zoom level the camera allows, in both themes.

## Verification
- Tests assert scene state through the pure model or a test hook with a fixed clock, never pixels. GPU-less CI runners may have no WebGL: e2e must pass through the fallback path or skip the GPU part with a stated reason.
- Look at it. Run the built app on mock data, take screenshots at near and far zoom, in both themes and at both window sizes, with 1, 5, 15 and 40 agents, and review them against the spec. Code that typechecks is not evidence of how a scene looks.
- Report files, licences, measurements, screenshots taken and what remains visually unverified.
