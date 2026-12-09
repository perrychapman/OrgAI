---
name: break-ui
description: "Stress-test a UI with realistic worst-case data and report failures without redesigning it."
---

# Stress-test UI data

Adapted from https://github.com/emilkowalski/skills (MIT), copyright 2026 Emil Kowalski.

Map displayed fields to schemas and real constraints. Build realistic edge-case fixtures with the same data shape: long unbroken strings, Unicode names, missing fields, zero and large counts, dates and timezones, broken media, empty/single/large collections, and mixed states. Where practical expose fixtures through a development-only switch; do not modify styles to manufacture failures.

Inspect normal and narrow containers, 200% zoom, and supported dark/RTL modes. Check readability, clipping, actions, accessibility, correctness, and list performance. Report each observed issue with severity, trigger, location, and proposed fix; separate inferred risks from tested results and mention cases that held up. Do not fix or redesign unless requested.
