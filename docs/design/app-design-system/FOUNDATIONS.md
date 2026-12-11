# Foundations: tokens, primitives, rules

**This replaces the renderer's existing tokens, shared styles and `components/ui` look.** The old values, classes and
one-off components listed here are removed as each primitive lands, not kept beside the new ones. Build step 1 of
SPEC.md section 11 ("Primitives and chart parts, with unit tests; no page changes") is this file. Page streams build on
it and never restyle a primitive locally.

Sources: `orgai.css` (sections cited as "css N"), SPEC.md, `screens/System.dark.jpg`, `screens/Motion.dark.jpg`,
`screens/NewRun.dark.jpg`, `screens/Team.tab-model.dark.jpg`, `source/site.mjs`. App facts are cited as path:line from
`src/renderer/src/` unless the path says otherwise. Motion is specified in [MOTION.md](MOTION.md); stylesheet removal in
[CSS-MIGRATION.md](CSS-MIGRATION.md).

## 1. Tokens

`orgai.css` declares its tokens on `.og` (css 1, 10, 34). In the app they live in `styles/tokens.css` on `:root`, in
three themed blocks that must hold the same set: dark (`:root, :root[data-theme='dark']`, tokens.css:22), light
(tokens.css:201) and system-prefers-light (`@media (prefers-color-scheme: light)`, tokens.css:366). Every themed token
below is written in all three blocks. The `.og` wrapper, `.og[data-theme]` and the `.og` page grid are not ported: the
app's `<html data-theme>` and `.app` grid (styles/shell.css:3) already do this.

Status: **same** (value identical, nothing to do), **new**, **changed** (app value given), **keep (app)** (orgai.css
differs or omits it; the app value stays, reason given), **unused** (delete once its last use goes).

### 1.1 Colour

| Token | Dark | Light | Status | Used by |
| --- | --- | --- | --- | --- |
| `--surface-0` | `#0b0d12` | `#f4f5f9` | same | file stage, code block, canvas well, `.og-num` fill |
| `--surface-1` | `#131722` | `#fafbfd` | same | sticky table header in a file, graph labels |
| `--surface-2` | `#1a1e2c` | `#ffffff` | same | node card, avatar mix base, flow box |
| `--surface-3` | `#232839` | `#e9ecf4` | same | switch track (off), stepper hover |
| `--field-bg` | `#1f2330` | `#f3f4f8` | same | input, select, checkbox box |
| `--overlay-scrim` | `rgb(4 5 10 / 0.62)` | `rgb(16 20 40 / 0.35)` | same (orgai.css writes them as literals in `.og-overlay`, css 22; use the token) | dialog backdrop, pop-up overlay |
| `--border-subtle` | `rgb(255 255 255 / 0.09)` | `rgb(24 28 56 / 0.1)` | same | row hairlines, tile edge, chip in setbar |
| `--border-default` | `rgb(255 255 255 / 0.13)` | `rgb(24 28 56 / 0.15)` | same | button, chip, menus, chart baseline |
| `--border-strong` | `rgb(255 255 255 / 0.19)` | `rgb(24 28 56 / 0.22)` | same | hover edges, tree lines |
| `--border-input` | `#8089a6` | `#7d869b` | same | switch track ring; see rule 3.9 for inputs |
| `--text-primary` | `#eef0f7` | `#12151f` | same | titles, values |
| `--text-secondary` | `#bcc3d3` | `#444c60` | same | body, labels |
| `--text-tertiary` | `#a3acc0` | `#596277` | same | meta, hints, axes |
| `--text-disabled` | `#646d82` | `#9aa3b5` | same | disabled Forward button |
| `--text-on-accent` | `#ffffff` | `#ffffff` | same (orgai.css `#fff`) | primary button |
| `--text-on-success`, `--text-on-danger` | `#0b0d12`, `#0b0d12` | `#0b0d12`, `#ffffff` | keep (app) | not used by the kit; keep while used |
| `--accent` | `#6a59f0` | `#5b4be0` | same | primary, meters, bars |
| `--accent-hover` | `#7767ff` | `#4f3fd4` | same | selected edges, tab underline, resizer |
| `--accent-text` | `#b6acff` | `#4a3bd0` | same | focus ring, links, sparkline, current bar |
| `--accent-active` | `#5444d8` | `#4535c0` | unused after Button (orgai.css has no pressed colour; the press is `scale(0.98)`). tokens.test.ts:123 reads it: update that test when removed | `.btn.primary:active` (styles/controls.css:44) today |
| `--accent-soft` | `color-mix(in oklab, var(--accent) 20%, transparent)` | 12% | same | selected row, seg option, chip `is-accent`, user bubble |
| `--accent-soft-border` | 40% | 30% | unused after SegmentedControl (the kit uses `--accent-border`, 55%) | `.seg-item.on` (styles/connections.css:335) today |
| `--accent-border` (invariant) | `color-mix(in oklab, var(--accent) 55%, transparent)` | same | same (orgai.css writes the mix inline in `.og-seg`, `.og-inl`) | seg selected ring, inline sentence buttons |
| `--success`, `--success-text` | `#34c08a`, `#52d6a0` | `#12a06f`, `#0c6b47` | same | done status, steps meter, Saved |
| `--warning`, `--warning-text` | `#f5a623`, `#f5b260` | `#e08a00`, `#944705` | same | needs you, meter from 80% |
| `--danger`, `--danger-text` | `#ff6b6b`, `#ff9a92` | `#d9363e`, `#b3261e` | same | failed, meter at limit, danger button text |
| `--success-soft`, `--warning-soft`, `--danger-soft` | 14% mixes | app: 10%, 12%, 10% | keep (app). orgai.css never overrides them for light, so its light board shows 14%; its header says values are copied from tokens.css, so this is an artefact. tokens.test.ts:141 proves the app values reach 4.5:1 | count `is-needs`, soft fills |
| `--working`, `--working-text` | `#4cc9f0`, `#6fd3f3` | `#0a84ad`, `#086a8c` | same | running status, pulse |
| `--working-soft` | `rgb(76 201 240 / 0.16)` | `rgb(10 132 173 / 0.12)` | keep (app). Dark equals orgai.css's `color-mix(... 16%)`; light orgai.css is 16%, same artefact as above | running tool row, working halo |
| `--warning-border` (invariant) | `color-mix(in oklab, var(--warning) 55%, transparent)` | same | same | `is-needs` card, decision item |
| `--info`, `--info-text`, `--info-soft` | `#4cc9f0`, `#6fd3f3` | `#0a84ad`, `#086a8c` | keep (app); the kit uses `--working` for cyan | Banner `info` tone |
| `--bg-art` | three radial gradients over `#0b0d12` (tokens.css:88) | two over `#f4f5f9` (tokens.css:263) | same | app ground |
| `--glass` | `rgb(255 255 255 / 0.055)` | `rgb(255 255 255 / 0.62)` | same | card, sidebar, top bar |
| `--glass-strong` | `rgb(22 25 38 / 0.72)` | `rgb(255 255 255 / 0.82)` | same | composer, menus, tooltip, dialog |
| `--glass-line` | `rgb(255 255 255 / 0.11)` | `rgb(24 28 56 / 0.12)` | same | card edge, meter rim, plot top edge |
| `--glass-blur` | `blur(22px) saturate(1.6)` | `blur(18px) saturate(1.4)` | same | card, pop, modal |
| `--sheen` | `rgb(255 255 255 / 0.35)` | `rgb(255 255 255 / 0.55)` | keep (app) | `.motion-sheen` |
| `--tile` | `rgb(255 255 255 / 0.045)` | `rgb(255 255 255 / 0.7)` | **new** (SPEC 10) | tile, button fill, seg track, chip hover, count, row hover |
| `--chart-s1` | `#9388ff` | `#6353c5` | **changed** (app `#d4ccff` / `#2a1d86`) | stacked series 1, Knowledge organisations |
| `--chart-s2` | `#0267c7` | `#56a0fc` | **changed** (app `#0d6cbc` / `#4796d9`) | series 2, Knowledge people |
| `--chart-s3` | `#05acd1` | `#0388a5` | **changed** (app `#98f5c8` / `#073a26`) | series 3, Knowledge notes |
| `--chart-s4` | `#c04688` | `#971c65` | **changed** (app `#9a6200` / `#c07800`) | series 4, Knowledge risks |
| `--chart-s5` | `#1bb2ab` | `#04a19b` | **changed** (app `#ffc2ba` / `#7a1620`) | series 5, Knowledge decisions |
| `--chart-s6` | `#0b7a74` | `#14857f` | **unused**: orgai.css has five series and "a sixth series folds into Other" (SPEC 10). Last use: `lib/schedulesBoard.ts:191` `SCHEDULE_COLOURS` | Schedules colours today |
| `--chart-other` | `#5e687d` | `#8890a4` | same | Other segment |
| `--chart-grid` | `var(--border-subtle)` | same | same | plot gridlines |
| `--chart-axis` | `var(--text-tertiary)` | same | same | ticks |
| `--chart-gap` | `#12151f` | `#fafbfd` | **new** (SPEC 10) | 2 px ring around the sparkline end dot |
| `--chart-unknown`, `--chart-hatch`, `--chart-focus` | tokens.css:180, 181, 184 | | keep while used; `--chart-hatch` becomes unused (the kit's partly-priced stripe is the bar colour itself, css 7 and 13) | |
| `--project-1` … `--project-8`, `--project-ink` | tokens.css:188-196 | tokens.css:353-361 | same | project avatar only |
| `--scrollbar-thumb` | `#2a3041` | `#c3cadb` | same | thin scrollbars (css 10) |
| `--shadow-pop` | `0 24px 64px rgb(0 0 0 / 0.6)` | `0 24px 64px rgb(16 24 40 / 0.2)` | **new** (the outer part of today's `--elev-3`, tokens.css:152 / 322) | menus, tooltip, dialog, modal, `motion-lift` hover |
| `--elev-1`, `--elev-2`, `--elev-3` | tokens.css:150-152 | tokens.css:320-322 | unused once `.card`, popover, dialog and `.motion-lift` use the kit (cards have no shadow, SPEC 3) | `.card` (controls.css:222), `.popover-panel`, `.ctx-menu`, `.dialog` today |
| `--glow-working`, `--halo-working`, `--halo-*` | tokens.css:99, 658-663 | | unused once nodes use `0 0 0 3px var(--working-soft)` (css 8) | canvas nodes, dashboard band today |
| `--eng`, `--eng-soft`, `--eng-line` | tokens.css:100-102 | tokens.css:274-276 | **unused** (SPEC 9.1: engagement pages lose the coral). tokens.test.ts:181 (`OVERHAUL_TOKENS`) and e2e/home-checks.mjs:348 read `--eng`: both change in the same PR | home.css, knowledge.css, roleEditor.css today |
| `--brand-ui-from`, `--brand-ui-to`, `--gradient-ui` | tokens.css:112, 677 | | **unused** (tab indicator becomes `--accent-hover`; usage bar becomes a meter; SPEC 5 "the brand gradient is for the logo mark only"). tokens.test.ts:73, 88, 94, 126 read them | tabs indicator (shell.css:865), `.usage-mini`, empty-state glyph |
| `--brand-from`, `--brand-to`, `--gradient-mark` | `#7c5cff`, `#2bb0ff` | same | same (`.og-mark` uses `linear-gradient(135deg, #7c5cff, #2bb0ff)`, css 2: use `--gradient-mark`) | logo mark, chat greeting mark |
| `--aura-from`, `--aura-to` | `#7c5cff2e`, `#2bb0ff1f` | `#6a4cf01f`, `#1a86d914` | keep (app), used only by the one hero. orgai.css writes the dark values as literals in both themes (`.og-card.is-hero`, css 4; `.og-tile.is-hero`, css 28); use the tokens so light keeps its own | Usage cost card, run Usage hero tile |
| `--dash-strip-bar`, `--dash-strip-today`, `--text-on-role`, `--dim-opacity`, `--mark-highlight`, `--code-bg`, `--diff-*`, `--edge*`, `--canvas-*`, `--neural-*`, `--office-*` | | | keep: scene, canvas, outputs and legacy tokens outside the kit; `--dash-strip-*` and `--text-on-role` go with their last dashboard use | |
| Legacy alias block (`--bg`, `--panel`, `--text-dim`, …) | tokens.css:730 | | already scheduled for removal (tokens.css:725 comment); the kit uses none | |

### 1.2 Size, type, layout

| Token | Value | Status | Used by |
| --- | --- | --- | --- |
| `--radius-sm` / `-md` / `-lg` / `-xl` / `-full` | 6 / 8 / 12 / 16 / 999 px | same | radius of seg option and file kind tag / button, input, menu item / tile, menu, node / card, modal / chip, count |
| `--radius-xs` | 4 px | keep (app). orgai.css writes `4px` literally (`.og-kbd`, `.og-check2`, `.og-doc code`, `.og-cond`, `.og-glab`, `.og-resizer`): use the token | |
| `--gutter` | 16 px | **new** (css 1). Write it as `16px`, not `var(--space-4)`: compact density sets `--space-4` to 12 px (tokens.css:1501) and SPEC 2 fixes the gutter at 16 | grid gap, page stack gap |
| `--control-sm` / `--control-md` | 28 / 32 px | same (compact: 24 / 28, tokens.css:1497) | small button, ctx selects, search / button, input |
| `--control-lg` | 36 px | keep (app); the kit has none | |
| `--sidebar-w` / `--sidebar-w-collapsed` | 232 / 56 px | same (orgai.css sets `--sidebar-w: 56px` under 1180 px; the app uses `--sidebar-w-collapsed` and `.app[data-sidebar='rail']`, shell.css:11) | |
| `--topbar-h` | 48 px | same (tokens.test.ts:90 pins it) | top bar |
| `--runbar-h`, `--space-*`, `--icon-*`, `--z-*`, `--scroll-region-max` | tokens.css:532-639 | keep (app) | |
| `--font-sans` | `'Inter', 'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, sans-serif` | keep (app; orgai.css omits `-apple-system`) | everything |
| `--font-display` | `'Space Grotesk', …` | keep (app; same difference) | page title, card title, section heads, dialog titles |
| `--font-mono` | `'JetBrains Mono', 'Cascadia Code', 'Cascadia Mono', Consolas, …` | keep (app; orgai.css shorter) | figures in rows, ticks, ids |
| `--font-serif` | Fraunces stack | **unused** (SPEC 9.1). tokens.test.ts:186 expects it: update | engagement headings today |
| Type ramp `--text-caption` … `--text-mono` | tokens.css:570-585 | same; the kit's literal sizes map onto it: 12/16 caption, 12/18 small, 13/20 body, 14/20 title-sm (card title), 16/24 title, 20/28 title-lg, 24/32 display (stat value), 12/18 mono. Use the tokens, not literals, so Settings › Appearance › Text size (tokens.css:1462) keeps working | |
| `--text-page-title` / `-lh` | 15 / 24 px | **new**: the top bar `h1` (css 2, `.og-top h1`) is off the ramp | top bar title |
| `--text-hero` | 40 / 48 px, -0.02em | **new name** for today's `--text-display-lg` (tokens.css:591-593, identical values) | `.og-figure` |
| `--text-stat` / `-lh` / `-ls` | 24 / 32 px, -0.01em | **changed** (app 28 / 36, tokens.css:588) | `.og-stat-value` |
| `--text-figure` | 48 / 56 px | **unused** (largest figure is now 40) | Usage Pacing today |
| `--text-key` | 20 / 26 px, -0.01em | **new** (`.og-key b`, css 16) | Efficiency key values |
| `--weight-regular` / `--weight-semibold` | 400 / 600 | same | |
| Motion tokens | `--dur-instant` 50ms, `--dur-fast` 100ms, `--dur-base` 160ms, `--dur-slow` 260ms, `--dur-fade` 80ms, `--dur-draw` 480ms, `--dur-pulse` 1800ms, `--dur-signal` 2400ms, `--ease-out` `cubic-bezier(0.2, 0.8, 0.2, 1)`, `--ease-in` `cubic-bezier(0.4, 0, 1, 1)`, `--ease-in-out` `cubic-bezier(0.4, 0, 0.2, 1)`, `--ease-spring` `linear(0, 0.55 12%, 0.95 28%, 1.04 42%, 1 60%, 1)`, `--motion-distance` 8px, `--motion-distance-sm` 4px, `--motion-scale-from` 0.96, `--motion-stagger` 30ms | same (css 34 vs tokens.css:603-669); reduced-motion blocks same (tokens.css:687, 701). `--ease` (css 14) is a board helper: not ported | see MOTION.md |

### 1.3 Tests that pin tokens

| Test | What it checks | Change needed |
| --- | --- | --- |
| `styles/tokens.test.ts:262` "dark and light define the same custom properties" and `:267` "system matches the light set" | the three themed blocks hold one set | add `--tile`, `--chart-gap`, `--shadow-pop` to all three blocks; remove `--chart-s6`, `--eng*`, `--brand-ui-*` from all three together |
| `styles/tokens.test.ts:73` `NEW_THEME_TOKENS`, `:86` invariant brand tokens, `:94` light gradient stops, `:126` gradient stops contrast | `--brand-ui-from/to`, `--gradient-ui` exist with fixed values | drop those expectations when the tokens go |
| `styles/tokens.test.ts:122` "white on the accent set" | reads `--accent-active` | drop `--accent-active` from the list when it goes |
| `styles/tokens.test.ts:181` `OVERHAUL_TOKENS`, `:186` display and serif stacks | `--eng*`, `--font-serif` | remove those names |
| `styles/tokens.test.ts:141`, `:211`, `:223` | soft-fill and glass contrast | unchanged (the soft values stay the app's) |
| `styles/tokens.css:168-172` and `:337-338` comments | measured contrast of the old series | rewrite with the new set's checks (SPEC 10: 3:1 on `#161a26` / `#fafbfd`, worst neighbour separation 10.1 dark, 12.2 light) |
| none today | chart series values | tokens.test.ts has **no** chart-series check (verified: no `chart-s` match in any `*.test.ts`). Add one: each series reaches 3:1 on `--surface-1` and on glass, in both themes |
| `lib/factory/palette.test.ts:10` | `--surface-0` per theme | unaffected |
| `lib/roleAvatarContrast.test.ts:39-48` | reads `styles/editor.css` and `styles/roleEditor.css` for the avatar mix share | when the avatar moves to the kit (26% mix, section 2), move the test to read the kit stylesheet and re-check white initials at 4.5:1 |
| e2e/home-checks.mjs:348 (run by engagement, engagement2, per-project) | reads `--eng` | update with the engagement pages |

## 2. Primitives catalogue

Every `og-` component in orgai.css. "Becomes" names the React primitive: **restyle** an existing component (its file
and line) or **create** a new one in `components/ui/` (charts in `components/charts/`). Values are copied from
orgai.css; where the app differs, the app value is given with its line. Keyboard and accessibility needs include what the
existing component already does, which must be kept.

### 2.1 Page frame

| Primitive | Anatomy and classes | Values | States | Keyboard, a11y | Becomes |
| --- | --- | --- | --- | --- | --- |
| Sidebar | `.og-side` > `.og-brand` (`.og-mark` 26 px, radius 8, brand gradient), `.og-jump` (search, 32 px, 1 px `--glass-line`, radius 8, tertiary), `.og-nav` > `.og-nav-label` (600 12/16 tertiary, 4/8 px padding) and `a` items, `.og-sub` (session line), `.og-side-foot` > `.og-account` (meter `is-sm`) | 232 px; padding 12 / 8; gap 14; `--glass` + blur; right edge `--glass-line`. Item min 32 px, padding 0 8, radius 8, gap 8. `.og-sub`: min 26 px, margin-left 14, padding 0 8 0 10, 1 px left `--glass-line`, 12 px tertiary; dot 6 px. Account: 12 px secondary, top `--glass-line`, padding 10 8 0. Grip `.og-grip` 6×14 dotted, left 1 px, visible on hover | hover `--tile` + primary; active `rgb(255 255 255 / 0.09)` (light `rgb(24 28 56 / 0.08)`) + 600; sub active `rgb(255 255 255 / 0.07)` | rail under 1180 px hides labels, counts, kbd, subs; under 760 px a horizontal strip, targets 44 px. Drag: Alt+Up / Alt+Down, Escape cancels (SPEC 13.1) | restyle `components/Sidebar.tsx:119`; status mark is `StatusDot` (below); drag reorder is new behaviour owned by the shell stream |
| Top bar | `.og-top` > `.og-hist` (Back, Forward), `h1` or project name + kind chip + `.og-tabs`, `.og-spacer`, "Needs you · N" chip | min 48 px; padding 0 24; gap 4 16; `--glass` + blur; bottom `--glass-line`; sticky; `h1` 600 15/24 display, nowrap. `.og-hist` margin-left -8, buttons ghost sm 28 px wide; disabled: `--text-disabled`, no fill, default cursor | | Alt+Left / Alt+Right, mouse back/forward (SPEC 13.1); Forward disabled (native `disabled`) when nothing ahead | create `components/ui/TopBar.tsx` (`title`, `back`, `forward`, `children` slot for tabs, `end` slot); replaces `.topbar` markup in `App.tsx:255`, `views/DashboardView.tsx`, `views/UsageView.tsx`, `views/SchedulesView.tsx`, `views/AppSettingsView.tsx` |
| Top-bar tabs | `.og-tabs` > `.og-tab` (`is-active`) | gap 18; tab 400 13/20 secondary, 2 px transparent top and bottom border; active primary 600, bottom `--accent-hover`; hover primary | see Tabs | see Tabs | `Tabs` variant `top` (below) |
| Context row | `.og-ctx` > `.og-sum` (status sentence, `b` = primary 600), filters, `.og-spacer`, actions | flex wrap; gap 8 12; min 44 px. `.og-sum` 13/20 secondary. `.og-sum.is-steady`: 350 px fixed, nowrap, ellipsis, tabular (css 14) | | the sentence is a `<p>`; at most one primary action | create `components/ui/PageContext.tsx` (`summary`, `steady?`, `filters`, `actions`) (SPEC 8 names it) |
| Page | `.og-page` (`is-narrow` 860, `is-mid` 1140, `is-full`, `is-chat`) | max 1320; padding 12 24 32; column gap `--gutter`. Under 760 px side padding 14 | | | create `components/ui/Page.tsx` (`width: 'default' \| 'narrow' \| 'mid' \| 'full' \| 'chat'`) |
| Grid | `.og-g` > `.c3` … `.c9` | 12 columns, gap 16 both ways. Under 1100: c3 → 6, c4/5/7/8/9 → 12. Under 760: c3, c6 → 12 | | | create `Grid` and `GridCell span` in `components/ui/Page.tsx`; `.og-stack` (column, 12 gap), `.og-line` (wrap row, 8 gap), `.og-auto` (`--min` 200 auto-fit) are utility classes |
| Main scroller | `.og-main` | the one page scroller; thin `--scrollbar-thumb` bar (css 10) | | | shell (`App.tsx` content region) |

### 2.2 Surfaces

| Primitive | Anatomy and classes | Values | States | Keyboard, a11y | Becomes |
| --- | --- | --- | --- | --- | --- |
| Card | `section.og-card` > `.og-card-h` (`h2`, count, one control) > `.og-card-b` > `.og-card-f` | `--glass` + blur, 1 px `--glass-line`, radius 16, no shadow. Head min 48, padding 8 16 4, gap 8, wrap; title 600 14/20 display. Body padding 4 16 16, gap 12, flex 1. Foot padding 0 16 12. `is-needs`: border `--warning-border`, fill `color-mix(warning 7%, --glass)`. `is-hero`: aura top-left 520×260 and bottom-right (tokens `--aura-from/to`) over `--glass` | | `<section aria-labelledby>` the `h2`; a card with nothing to show is not drawn (SPEC 3) | create `components/ui/Card.tsx` (`title`, `count?`, `action?`, `tone?: 'needs' \| 'hero'`, `footer?`, `children`). Replaces `.card` (styles/controls.css:222) and `SettingsCard` (`components/settings/SettingsCard.tsx:4`) |
| Tile | `.og-tile` (`is-selected`, `is-hero`) | `--tile` fill, 1 px `--border-subtle`, radius 12, padding 12 14, column gap 6. `is-hero` gap 10, 360×180 aura over `--tile` | hover (link or button): `--border-strong` + lift 2 px (css 34.2); selected: `--accent-hover` border + inset 1 px ring | a clickable tile is a native `button` or `a`; selected uses `aria-pressed` or `aria-checked` | create `components/ui/Tile.tsx` (`as`, `selected?`, `hero?`). Replaces `SettingTile` (`components/newRun/SettingTile.tsx:8`) and the tile classes in CSS-MIGRATION |
| Row | `.og-row` (div, `a` or `button`) > leading mark, `.og-row-main` (`.og-row-title`, `.og-row-meta`), status, mono figures | min 44, padding 7 16, gap 2 12, wrap; hairline `--border-subtle` above all but the first. Title 600, one line, ellipsis. Meta 12/18 tertiary, one line. `is-needs-row`: 7% warning wash. `button.og-row.is-new`: 9% success wash + arrival | hover (`a`, `button`): `--tile`; selected: `--accent-soft` + inset 2 px `--accent-hover` bar | a selectable row is a `button` with `aria-pressed` or an option in a listbox; never a `div` with onClick | create `components/ui/Row.tsx` (`as`, `title`, `meta?`, `lead?`, `end?`, `selected?`, `tone?`) |
| List and group | `.og-list` (`is-flush`), `.og-group` | list: column, 6 px bottom padding. Group: 600 12/16 tertiary, padding 10 16 4, hairline above (not first), optional mono total right. `is-flush`: 1 px `--border-subtle` box, radius 12, rows padded 12 | | group header is text, not a heading, unless the page needs one | `List`, `ListGroup` in `Row.tsx` |
| Table | `.og-scroll` > `table.og-table` | min-width 520; cells padding 10 16, hairline above; head 600 12/16 tertiary nowrap; `tbody th` 600 primary; `.is-num` right, 400 12/18 mono tabular; selected row `--accent-soft` | | real `<table>` with `<th scope>`; sortable headers keep `ChartTable`'s buttons | restyle `components/usage/ChartTable.tsx:33` into `components/charts/ChartTable.tsx` and add a plain `components/ui/Table.tsx` wrapper. Replaces `.usage-table`, `.usage-tbl`, `.uc-table`, `.history-table` |
| Empty line | `.og-empty` | flex, gap 10, padding 14 16 18, tertiary | | plain text, no icon (SPEC 3) | restyle `components/ui/EmptyState.tsx:11`: add `inline` (the default inside cards) that renders one muted line; the large glyph variant keeps only page-level empties (first launch) and loses `--gradient-ui` |
| Section and disclosure (in panels) | `.og-sects` > `.og-sect` > `.og-sect-h`; `.og-disc` > `.og-disc-h` + `.og-disc-b`; `<details class="og-det">` | sect: padding-top 16, hairline, gap 10; head 600 13/20 display. Disclosure head 600 12/18 secondary, `▸` / `▾` 10 px tertiary; body padding-left 14, 1 px left `--border-subtle`, gap 10. `.og-det summary` 600 12/18 secondary | open | disclosure head is a `button` with `aria-expanded` and `aria-controls`; the body is a `.motion-collapse` region | create `components/ui/Disclosure.tsx` (`label`, `open`, `onToggle`); native `<details>` stays for read-only text |
| Code block | `.og-code` | padding 10 12, radius 8, `--surface-0`, 1 px subtle, 12/18 mono secondary, pre, x-scroll | | untrusted text is text (CLAUDE.md) | existing `.code-block` (styles/ui.css:514) restyled |
| Facts | `.og-facts` | auto-fit min 260 (Knowledge detail 150), gap 14 28, padding 14 0, hairlines top and bottom | | `dl` | utility class |

### 2.3 Controls

| Primitive | Anatomy and classes | Variants, sizes | States | Keyboard, a11y | Becomes |
| --- | --- | --- | --- | --- | --- |
| Button | `.og-btn` (`is-primary`, `is-ghost`, `is-danger`, `is-sm`, `is-icon`, `is-pressed`) | md: 32 px (`--control-md`), padding 0 12, gap 6, 1 px `--border-default`, radius 8, `--tile` fill, 600 13/20 primary. Primary: `--accent`, no border, white; hover `--accent-hover`. Ghost: transparent, secondary; hover `--tile` + primary. Danger: danger-text on the normal fill. sm: 28 px, padding 0 10, 12 px. App today: 32 / 26 px, `--glass` fill, `--border-strong`, weight 400 on secondary, danger = soft red fill (controls.css:5-89) | hover: border `--border-strong`; press `scale(0.98)` at 50 ms (css 34.2; app 0.97, controls.css:31); focus: the one ring (rule 3.1). Disabled and loading are **not designed**: keep the app's neutral disabled (controls.css:72-89: `--surface-3`, `--border-subtle`, `--text-disabled`; ghost stays transparent) and the spinner with `aria-busy` (Button.tsx:70) | native `button`; `inert` = `aria-disabled` and swallowed click (Button.tsx:63-66); `pressed` = `aria-pressed`; `autoFocusDialog` | restyle `components/ui/Button.tsx:9`; keep the `btn` class names (31 e2e scripts select `.btn`); rename variant classes only if e2e is updated in the same PR. Raw `className="btn …"` in 26 files become `<Button>` (SPEC 8) |
| Icon button | `.og-btn.is-icon` (`width: var(--control-sm)`, padding 0) | the reference uses only `is-sm is-icon` (28 × 28) and ghost sm buttons 28 wide; zoom group buttons 24 wide | as Button | `label` required (aria-label + title), `expanded`, `controls` (IconButton.tsx:5-47) | restyle `components/ui/IconButton.tsx:6`: `sm` 28 × 28, `md` 32 × 32 (keep for existing callers), add `variant` (`ghost` default, `primary` for Send) |
| Link button | `.og-link` | accent-text, 600, 12 px | hover not designed | a `button` when it acts, an `a` when it navigates | create `variant: 'link'` on Button; replaces `.link-btn` (connections.css:674), `home-link`, `home-mini-btn`, `eng-text-btn` |
| Chip | `.og-chip` (`is-accent`, `is-working`, `is-needs`, `is-warnchip`); node chips | 24 px, padding 0 10, gap 6, 1 px `--border-default`, radius full, no fill, 400 12/16 secondary. `is-accent`: no border, `--accent-soft`, accent-text 600. `is-working`: `--working` border, working-text. `is-needs`: `--warning-border`, warning-text. `is-warnchip` ("Changes things"): 18 px, padding 0 6, 11 px, warning. In a node: 20 px, padding 0 8, 11 px | `button` hover: `--border-strong` + primary. App today: 28 px, glass fill, 600, selected `--accent-soft` + accent-text border (ui.css:698-774) | as a filter: `button` with `aria-pressed` (Chip.tsx:36); selected = `is-accent`. As a tag: a `span`. A `count` follows as text | restyle `components/ui/Chip.tsx:9`: add `as: 'button' \| 'span'`; tones `neutral`, `accent`, `working`, `needs` (`warning` stays an alias), `warn-small`. Replaces `.chip` (controls.css:196), `.pill` (shell.css:617) and the 26 `*-chip` classes |
| Count | `.og-count` (`is-needs`, `is-needs.is-live`) | min 20 × 20, padding 0 6, radius full, `--tile`, 600 11/16 mono, secondary. `is-needs`: `--warning-soft`, warning-text; `is-live` breathes | rises: `motion-ping` once | numbers only; give the owning control an accessible name that includes the count (Tabs.tsx `countLabel`) | restyle `components/ui/Badge.tsx:14` as the count: numbers render in this shape; tones `neutral`, `needs`, `accent`. Word labels move to `Chip as="span"` or `Status`; `ConnectionStatusBadge` (`components/ui/ConnectionStatusBadge.tsx:14`) becomes a `Status` |
| Key hint | `.og-kbd` | padding 0 5, 1 px `--border-default`, radius 4, 400 11/16 mono tertiary | | decorative next to a visible label | restyle `.kbd-hint` (ui.css:682) |
| Field | `.og-field` > `.og-label` + control + `.og-hint` | column gap 4; label 600 12/16 secondary; hint 12/18 tertiary | invalid not designed: keep `aria-invalid` and the danger border (controls.css:131) | `label htmlFor`; hint via `aria-describedby` | create `components/ui/Field.tsx` (`label`, `hint?`, `error?`, `children`); replaces `.field` (controls.css:90) |
| Input, select, textarea | `.og-input`, `.og-select`, `textarea.og-input` | 32 px, padding 0 10, 1 px **`--border-default`** in orgai.css, radius 8, `--field-bg`, 400 13/20. Textarea min 72, padding 8 10, vertical resize. Placeholder tertiary. In `.og-ctx` and `.og-card-h` a select is auto width, 28 px, 12 px. App: padding 7 11, `--border-input`, focus = accent border + 3 px soft ring (controls.css:107-130) | focus: rule 3.1 (outline, no soft ring); invalid: keep app | keep `aria-invalid`, `mono` | restyle `components/ui/Input.tsx:13`, `Textarea.tsx:11`, `Select.tsx:4`, `ModelSelect.tsx:16`, `SecretField.tsx:14` (mask, Set / Not set become `Chip as="span"`). Border: see rule 3.9 |
| Search | `.og-search` > svg + `.og-input` | flex 0 1 260 (180 in a file toolbar); icon at left 9, top 6; input 28 px, padding-left 32, 12 px | | `input type="search"` with a label | create `components/ui/SearchField.tsx` |
| Switch | `button.og-switch[role=switch]` | 36 × 20, radius full; off: `--surface-3` + inset 1 px `--border-input`, thumb 14 px at top 3 left 3, `--text-secondary`; on: `--accent`, no ring, thumb white, `translateX(16px)`. Track colour 100 ms linear, thumb 160 ms `--ease-spring` (css 34.2). App: 32 × 20, 16 px thumb, `translateX(12px)` (ui.css:215-259) | disabled not designed: keep opacity 0.5 | `role="switch"`, `aria-checked`, Space toggles. Keep the thumb as a child span: the app's `::after` is the 24 px hit area (ui.css:232), orgai.css uses `::after` as the thumb | restyle `components/ui/Switch.tsx:4` |
| Checkbox | `.og-check2` (drawn box; `.og-check` is the bare native box), `.og-ck` (box + text + hint line) | 16 × 16, 1 px `--border-strong`, radius 4, `--field-bg`; on: `--accent` fill and border; tick 4 × 8, 2 px white, rotate 45°, scale 0.6 → 1 and opacity 0 → 1 at 100 ms. `.og-ck`: gap 8, box 2 px down, text column; hint 12/18 tertiary. App: border `--border-input`, desc 12 px secondary (ui.css:582-655) | hover not designed: keep `--border-strong`; disabled: keep app | native input kept for Space and forms (Checkbox.tsx:29) | restyle `components/ui/Checkbox.tsx:9`; `description` renders as the `.og-ck` hint. Border: rule 3.9 |
| Segmented row | `.og-seg` > `button` or `a` (`is-active`); `.og-seg.is-sm` | 2 px padding and gap, `--tile`, 1 px `--border-subtle`, radius 8. Option 26 px, padding 0 10, radius 6, 400 12/16 secondary, nowrap. Selected: `--accent-soft` + inset 1 px `color-mix(accent 55%)`, primary text, weight unchanged. `is-sm` option 22 px, padding 0 8, 11 px. App track `--surface-1`, `--border-default`, wraps (connections.css:308) | colour and background change over `--dur-base` linear (css 14); no slide; never bold (rule 3.2) | radio group: Tab in, arrows move (SegmentedControl.tsx:19-25); focus ring on the option | restyle `components/ui/SegmentedControl.tsx:5`; add `size: 'sm' \| 'md'`; no wrap; move its CSS out of connections.css |
| Stepper | `.og-stepper` > `button` − , `b` value, `button` + | 1 px `--border-default`, radius 8, clipped. Buttons 28 × 28, `--tile`, 600 14; hover `--surface-3`. Value min 36, 600 13/28 mono | | `role="group"` with a label; buttons say "Decrease …" / "Increase …"; the value is also editable or announced (`aria-live` off) | create `components/ui/Stepper.tsx` (`value`, `min`, `max`, `onChange`, `label`) |
| Model tier card | `.og-tiers` > `button.og-tier-card` (`is-on`) + `.og-costmarks` | grid 2 columns, gap 8. Card padding 10 12, 1 px subtle, radius 12, `--tile`; title 600 primary; mono 11/16 secondary. On: `--accent-hover` border, `--accent-soft`, inset ring. Cost marks: four 4 × 10 bars, gap 2, radius 1, `--border-strong`, on `--accent-text` | hover `--border-strong` + lift; selection fades 100 ms | radio group semantics (`role="radio"`, `aria-checked`) | create `components/ui/ChoiceCards.tsx` (generic radio cards; tier cards and kind tiles) |
| Colour swatch | `.og-swatch` (`is-on`) | 24 px circle; on: rings 2 px `--surface-1` then 2 px primary | | radio group | part of `ChoiceCards` or the role colour picker |
| Selector with menu | `.og-selwrap` > `button.og-sel` (`is-open`, `is-compact`) > label + `b` value + chevron; `.og-pop` (`is-open`) > `.og-pop-g` group label, `button.og-opt` (`is-on`) > `.og-opt-t` (`b` name, `span` explanation) + `i` tick, `.og-pop-f` foot | Button 30 px, padding 0 8 0 10, gap 6, 1 px subtle, radius 8, `--tile`, 400 12/16 tertiary; value 600 primary; chevron 12 px rotates 180° over `--dur-fast`. Open: `--accent-hover` border, `--accent-soft`. Compact: 28 px, padding 0 5 0 7, gap 4, leading 14 px icon tertiary, value ellipsis. Menu: 300 wide (280 in the dock), max `100vw - 48`, padding 4, gap 1, 1 px `--border-default`, radius 12, `--shadow-pop`, blur, fill `color-mix(--surface-2 95%, transparent)` (css 28). Group 600 11/16 tertiary, padding 8 10 2. Option padding 7 10, gap 10, radius 8, 13/20; explanation 12/16 tertiary; hover `--tile`; on `--accent-soft` + accent-text tick. Foot: hairline, 12/16 tertiary, padding 8 10 6. Opens down 6 px below; `.og-setbar.is-up` opens up; `.og-selwrap.is-end` aligns right | open, on, hover; pop `motion-pop` 160 ms from the trigger side | listbox pattern: trigger `aria-haspopup="listbox"`, `aria-expanded`; options `role="option"` + `aria-selected`; arrows, Home, End, Enter / Space choose and close, Escape closes and returns focus; search field first when present (model menu). Choosing applies at once (SPEC 13.1); a choice that asks less still confirms (CLAUDE.md, live model selection) | create `components/ui/Selector.tsx` on top of `Popover` (`components/ui/Popover.tsx:18`, `role="listbox"`, `placement` handles up / end); props `label`, `value`, `valueLabel`, `groups`, `onChange`, `icon?`, `compact?`, `search?`, `footer?`. The model picker list (`components/runSettings/ModelPickerList.tsx:88`) renders inside it |
| Selector banner | `.og-setbar` (`is-up`, `is-dock`) | wrap row, gap 6, padding-top 10, hairline above. Dock: no wrap, gap 5, items shrink | | one Tab stop per selector | create `components/ui/SettingsBar.tsx`; restyles `RunSettingsRow` (`components/runSettings/RunSettingsRow.tsx:18`) |
| Menu (row and context menus) | `.og-menu` > `.og-menu-t` title, `button.og-menu-i` (`is-danger`, `is-off`) > `i` mark + label + `.og-menu-s` shortcut, `hr` | padding 4, gap 1, `--glass-strong`, 1 px `--border-default`, radius 8. Item min 28, padding 2 8, gap 8, radius 6, 400 12/18; hover `--tile`; danger danger-text; off tertiary. Title 600 11/16 tertiary. Shortcut 11/16 mono tertiary. Rule: menus are 95% opaque (rule 3.4) | | `role="menu"`, roving focus, arrows, Home / End, Escape, Tab closes (ContextMenu.tsx:345-370); Menu key and Shift+F10 open it | restyle `components/ui/ContextMenu.tsx` (`MenuButton` :159, `ContextMenu` :204, `MenuPanel` :235); item min height 32 → 28 |
| Popover panel | `.og-pop` look | as the selector menu | enter `motion-pop`; exit fade | `Popover` already handles top layer, flip, focus-in, focus return (Popover.tsx:64-176) | restyle `components/ui/Popover.tsx:18` (`.popover-panel`, ui.css:835): `--shadow-pop`, 95% surface fill, radius 12, padding 4 |
| Dialog | `.og-dialog` (a `.og-card` 600 wide) + `.og-dialog-foot`; large pop-up `.og-overlay` > `.og-modal` (`is-wide`) > `.og-card-h`, `.og-modal-b` > `.og-modal-nav` + `.og-modal-main` | dialog: `min(600px, 100% - 32px)`, `--glass-strong`, `--shadow-pop`, card radius 16; foot right-aligned, gap 8, padding 12 16, hairline. Overlay: scrim (dark `rgb(4 5 10 / 0.62)`, light `rgb(16 20 40 / 0.35)` = `--overlay-scrim`), padding 24 (8 under 760). Modal `min(920px, 100%)`, wide 1080, blur, `--shadow-pop`; body grid 190 px nav + main, nav padding 12 8, main padding 14 16 18, gap 18, scrolls; under 760 one column, nav a scrolling row. Provider pop-up `.og-pp` (css 36): header padding 14 12 12 18, title 600 15/20 display, close 28 px; body two columns 5fr / 6fr, column padding 16 18 20, gap 20; stacks under 860. App sizes sm 440 / md 560 / lg 720 (ui.css:275-282) | enter: rise 8 px + scale 0.96, backdrop fades (MOTION.md) | native `<dialog>`, `showModal`, Escape, backdrop click, focus to `data-autofocus`, focus return, inert exit (Dialog.tsx:13-86) | restyle `components/ui/Dialog.tsx:13`: sizes `sm` 440, `md` 600, `lg` 720, `modal` 920, `wide` 1080; new `nav` slot for the two-column modal; `ConfirmDialog` (Dialog.tsx:89, `useConfirm` ConfirmDialog.tsx:26) unchanged in behaviour |
| Tabs (in a card or panel) | `.og-tabs.is-inset`, `.og-tabs.is-fill` | inset: gap 12, padding 0 16, hairline under, tabs min 40, x-scroll with no bar. Fill: equal grid columns, padding 0 8, centred. Tab: 400 13/20 secondary; active 600 primary, 2 px `--accent-hover` underline. App: 600 on every tab, gradient indicator (ui.css:997, shell.css:865) | underline slides 260 ms `--ease-in-out` (keep `.tabs-indicator`, colour becomes `--accent-hover`); see rule 3.10 on weight | tablist with roving tabindex, arrows, Home, End, automatic activation; `count` + `countLabel`, `dot` + `dotLabel` (Tabs.tsx:33-163) | restyle `components/ui/Tabs.tsx:33` (`TabPanel` :166 keeps `.motion-view`); variants `top`, `inset`, `fill` |
| Session tabs | `.og-runtabs` > `.og-runtab` (`is-active`, `is-new`) > dot, title, `.og-runtab-x` | row min 36, gap 4. Tab 30 px, padding 0 6 0 8, gap 6, radius 8, 12 px secondary; hover `--tile`; active `--glass` + `--glass-line` + inset -2 px `--accent-hover`, 600. Close 18 × 18, radius 4. New 30 × 30, 16 px | | keep `RunTabs` keyboard and shortcuts (`components/RunTabs.tsx:105`, `:139`) | restyle `components/RunTabs.tsx` (run view stream) |
| Inline sentence controls | `.og-sent` > `button.og-inl` (`is-quiet`); `.og-title-in` (`is-sm`) | sentence 400 18/32 secondary, max 62ch. Inline 26 px, padding 0 8, 1 px `color-mix(accent 55%)`, radius 8, `--accent-soft`, 600 13/20; hover accent 32%. Quiet 20 px, padding 0 6, subtle border, no fill, 12/16 secondary. Title input: no chrome, 600 20/28 display (16/24 `is-sm`) | | each inline control is a `button` whose name includes the slot ("When: weekdays at 9") and opens a `Selector` menu | create `components/ui/SentenceButton.tsx`; `.og-title-in` is `Input variant="title"` |
| Progress steps | `.og-psteps` (`is-col`) > `.og-pstep` (`is-now`, `is-done`, `is-off`) > `i` | auto-fit min 210, gap 8 16 (column: gap 6). Step 16 px circle, inset 1.5 px `--border-strong`, tertiary text. Now: working ring + 4 px working centre, blinks at `--dur-pulse`, 600 primary. Done: `--success` fill with a `--surface-0` tick. Off: a 6 × 1.5 tertiary dash | | an `ol`; the current step has `aria-current="step"`; a polite status line names the step | create `components/ui/ProgressSteps.tsx` |
| Notice row | `.og-notice` | min 32, padding 0 8 0 12, gap 8, 1 px `--glass-line`, radius 8, `--glass`, 12 px secondary | enter `motion-enter`, leave `motion-exit` | keep `Banner`'s live-region rules (Banner.tsx:40) | restyle `components/ui/Banner.tsx:13` as variant `notice`; `BannerPresence` (:70) for exits |
| Saved note | `.og-saved` | inline-flex, gap 6, 12 px success-text, `✓` before | rises in, fades after 2 s (MOTION.md) | announced politely once | restyle `components/layout/SaveIndicator.tsx:14` (`.save-indicator`, styles/layout.css:307); keep "Saving…" and "Save failed" states, not designed |
| Resizer | `.og-resizer` > `i` | column 16 px (`--gutter`) between canvas and dock; grip 4 × 36, radius 2, `--border-strong`; hover, focus, drag: grip 72 px tall, `--accent-hover`, full-height 1 px line scales in (`--dur-base`). Dock width 360 to 720, default 448; hidden under 1100 | hover, focus, `is-resizing` | `role="separator"`, `aria-valuenow`, arrows resize, double-click resets (already in `ResizeHandle`) | restyle `components/layout/ResizeHandle.tsx:13` (`.resize-handle`, styles/layout.css:179) |
| Chat box | `.og-composer` (textarea + foot); `.og-chat-in`; `.og-askbar` in `.og-tray.is-slim` | composer: column, gap 8, padding 12, `--glass-strong`, 1 px `--border-default`, radius 16; textarea no chrome, 400 14/22, min 44, padding 2 4. Ask bar: row, gap 8; input 32 px, no border, no fill; leading icon accent-text; tray padding 8 10 8 12, gap 4 | focus: the box border turns `--accent-hover` (`:focus-within`); the field inside draws no ring (rule 3.3) | Ctrl+Enter key-repeat guard and hand-off hold stay (`components/Composer.tsx:30-33`); Send becomes Stop while working | restyle `components/Composer.tsx:108`; create `components/ui/AskBar.tsx` for the Team assistant bar and the To-dos / Schedules ask box |
| Tray | `.og-tray` (`is-slim`) | max 46% of the column, scrolls; slim: no max, padding as above | | | Team stream (layout only) |

### 2.4 Status, people, marks

| Primitive | Anatomy and classes | Values | States | Keyboard, a11y | Becomes |
| --- | --- | --- | --- | --- | --- |
| Status | `.og-status` (`is-working`, `is-needs`, `is-done`, `is-failed`) | 400 12/16 secondary, gap 6, 8 px dot before. Working: working-text, `--working` dot, 3 px `--working-soft` halo, pulse ring. Needs: warning-text, 2 px-radius square, breathes. Done: success. Failed: hollow ring inset 2 px `--danger`, danger-text. Idle, Paused, Stopped: tertiary dot (System board) | | always a word; colour is never alone | create `components/ui/Status.tsx` (`state: 'working' \| 'needs' \| 'done' \| 'failed' \| 'idle' \| 'paused' \| 'stopped'`, `children` word). Replaces `ConnectionStatusBadge`, `.pill` dots, `RunMark` (`components/dashboard/RunMark.tsx:26`) |
| Status dot | `.og-dotm` (`is-working`, `is-needs`) | 8 px, margin 0 4, tertiary; working + 3 px halo + pulse; needs square. In a session line 6 px | | decorative beside text, or labelled | `StatusDot` in `Status.tsx` |
| Avatar | `.og-avatar` (`is-project`, `is-lg`, `h1`…`h8`) | 28 px, radius 8, fill `color-mix(hue 26%, --surface-2)`, inset 1 px `color-mix(hue 60%)`, 600 11/16 primary. Project: solid hue, `--project-ink` text. lg 36, radius 10, 13 px. Sizes in context: 24 (stream, radius 7, 10 px), 22 (volume node, radius 6, 9 px), 20 (lanes, radius 6, 9 px), 18 (volume row, 8 px), 16 (tool row, radius 5, no text). App `.avatar`: 32 px circle, 24% mix, ring 50% / 60% light (styles/editor.css:252) | done message: `saturate(0.35)` | `aria-hidden` beside a name | create `components/ui/Avatar.tsx` (`initials`, `hue` (role colour or `project-N`), `kind: 'agent' \| 'project'`, `size`); restyle `components/dashboard/ProjectBadge.tsx:14` onto it |
| Activity icon | `.og-ico` (`k-read` … `k-watch`, `is-bare`, `h1`…`h8`) | 20 px tile, radius 6, hue 24% over `--surface-2`, inset 60% ring, 12 px icon stroke 2. Bare: 14 × 16, no tile. Failed: inset 1 px `--danger` | | `aria-hidden`; the line's text says the action | create `components/ui/ActivityIcon.tsx` (`kind`, `hue?`, `bare?`, `failed?`); lucide names per SPEC 6a |
| Number pin | `.og-num` | 18 px circle, `--surface-0`, inset 1 px accent-text, 600 10 mono | | referenced by the key text | part of `components/charts/Lanes.tsx` |
| File kind tag | `.og-ficon` | 36 × 28, radius 6, `--tile`, 1 px subtle, 600 9/12 mono caps, 0.04em | | `aria-hidden`; kind is in the meta line | Files stream |
| Knowledge kind mark | `.og-kdot` + `kk-*` | 10 px, radius 3, glass gradient of the kind's series colour | | | restyle `components/knowledge/KindMark.tsx:10` |
| Conditional tag | `.og-cond` | 18 px, padding 0 6, radius 4, `--tile`, 1 px dashed `--border-strong`, 400 10/14 mono tertiary | | | `Chip as="span" tone="dashed"` |

### 2.5 Figures and charts (`components/charts/`)

Specified in SPEC 4 and 5; values here are the stylesheet's.

| Primitive | Classes | Values | Becomes |
| --- | --- | --- | --- |
| Figure | `.og-figure` | 600 40/48 sans, -0.02em (32/40 under 760) | `Figure` in `components/charts/StatTile.tsx` |
| Stat tile | `.og-stat` > `.og-stat-label`, `.og-stat-value`, `.og-delta` (`is-up`, `is-down`), optional spark | label 400 12/16 secondary; value 600 24/32, -0.01em; delta 12/18 tertiary, ellipsis, `▲ ` / `▼ ` at 9 px | create `StatTile` (`label`, `value`, `delta?`, `direction?`, `spark?`); replaces `StatCards` (`components/dashboard/StatCards.tsx:62`), `.dash-stat`, `.usage-kpi`, `.usage-stat` |
| Sparkline | `.og-spark` | 32 px high, margin 6 4 0 0, `--accent-text`; line 2 px non-scaling, 5 px glow; area 10%; end dot 8 px, ring 2 px `--chart-gap` | restyle `components/usage/Sparkline.tsx:14` (today 200 × 28, `SPARK_H` :5) |
| Columns | `.og-chart` > `.og-yaxis`, `.og-plot` > `.og-slot` > `.og-bar` (`is-now`, `is-stack` > `i.k1…k5`, `is-part`), `.og-xaxis` (`b` today) | plot height `--h` (108, 180, 200, 220); bars `min(24px, 72%)`, min 2 px, radius 4 4 0 0, gap 2; grid 25% `--chart-grid`; baseline `--border-default`; plot well radius 8 8 0 0, padding 0 6, white 4.5% → 1% (light 70% → 30%), inset top `--glass-line`; ticks 400 11/16 mono `--chart-axis`, y right-aligned, margin -8 0; slot hover `--tile`. Glass marks second pass (css 19): fill `m` 58% → 34% → 18%, rim inset 1 px `m` 78%, sheen inset 1 px white 55%, base glow, `backdrop-filter: blur(3px) saturate(1.5)`; light fill 62% → 40%; current bar glow `0 0 20px -4px m 70%`; part bar 135° stripe 3 px / 6 px | create `components/charts/Columns.tsx`; replaces SpendPanel's plot, UsageTrends chart, `CommitsSection`, `RunBars` bars |
| Mini columns | `.og-mini` | 24 px high, bars max 8 px, radius 2 2 0 0, gap 2 | `Columns size="mini"` |
| Ranked bars | `.og-rank` | rows gap 12; name 600 + mono value; 8 px meter under; optional 8 px swatch before the name | restyle `components/usage/RankedBars.tsx:127` (drop the ribbon, `rankFill` :23) into `components/charts/RankedBars.tsx` |
| Meter | `.og-meter` (`is-warn`, `is-over`, `is-steps`, `is-sm`) > `span` | 8 px, radius full, track white 6% (light `rgb(24 28 56 / 0.06)`) + `--glass-line` rim; fill glass of `--c` (accent / warning / danger); `is-sm` 4 px; steps: segments gap 2, tertiary 30%, done success, now working | create `components/charts/Meter.tsx` (`value`, `max`, `warnAt = 0.8`, `size`, `steps?`); `role="meter"` with `aria-valuenow` / `aria-valuetext`. Replaces `PlanGauge` (`components/limits/PlanGauge.tsx`), BurnDial, `.usage-bar`, `.usage-mini`, `.dash-plan-bar`, `.share-fill` |
| Activity grid | `.og-heat` | 14 columns, cells 14 px, gap 3, radius 3, `color-mix(--accent-text v%, --tile)`, inset top 8% white; today outlined 1 px tertiary; 11/14 mono labels | restyle `components/dashboard/ActivityMap.tsx:17` into `components/charts/ActivityGrid.tsx` |
| Outcome strip | `.og-marks` | 8 px marks, gap 3; done success circle; failed danger diamond (`rotate(45deg) scale(0.85)`, radius 1); stopped hollow 2 px tertiary; working `--working` | create `components/charts/OutcomeStrip.tsx` (`role="img"`, label "Last N runs") |
| Legend | `.og-legend` | wrap, gap 4 14, 12 px secondary; 8 px swatch radius 2, glass of `--c`; `is-line` 2 px line, `is-hatch` stripe | create `components/charts/ChartLegend.tsx` |
| Tooltip | `.og-tip` | column gap 4, padding 8 10, radius 8, `--glass-strong`, 1 px `--border-default`, `--shadow-pop`, 12 px; date line 600; mono values | create `components/charts/ChartTooltip.tsx`; shown on hover and keyboard focus of a mark; replaces `.uc-tip` (`components/usage/SpendPanel.tsx:792`) and `.uc-readout`. There is no general tooltip primitive: other controls keep `title` (IconButton) |
| Lanes, strip, key | `.og-lanes`, `.og-lane` > `i` (`is-lead`, `is-wait`, `is-none`), `.og-lane-axis`, `.og-strip`, `.og-key` | lanes box padding 18 16 12, 1 px subtle, radius 12; lane 28 px, radius 6; bar inset 5 px, radius 4; wait 2 px line; none hatch; strip 52 px, 8 px dots; key rows grid 18 / min 56 / 1fr, padding 12 0; container `.og-eff-wrap` collapses under 560 px | create `components/charts/Lanes.tsx`, `DistributionStrip.tsx` (Usage stream owns the card) |

### 2.6 Page-owned parts (listed so nothing is missed; their streams build them)

Run canvas and dock (`.og-live`, `.og-canvas`, `.og-drawer`, `.og-tree`, `.og-node`, `.og-node-act`, `.og-pulse`,
`.og-planstrip`, `.og-dock`, `.og-dock-scroll`, `.og-dock-foot`, `.og-log`, `.og-stage`, `.og-pan`, `.og-zoomgrp`,
`.og-minimap`, `.og-vol` family, `.og-handle`, `.og-node-tools`, `.og-zoom`): run view and Team. Activity stream
(`.og-feed`, `.og-item` and its `is-tool`, `is-step`, `is-say`, `is-user`, `is-ask`, `is-hand`, `is-card`,
`is-streaming`): run view and Chat share one `ActivityItem` component; build it once in the run view stream and export
it from `components/ui/`. Needs you (`.og-msg`, `.og-mailpane`, `.og-read-*`, `.og-reply`, `.og-attach`), Chat
(`.og-chat*`), Files (`.og-pv*`, `.og-doc`, `.og-flow`, `.og-slide`, `.og-thumbs`, `.og-json`), Knowledge (`.og-gnode`,
`.og-gdot`, `.og-gtip`, `.og-gedges`, `.og-gkey`, `.og-kdetail`), Team (`.og-teamcol`, `.og-rhead`, `.og-rpane`,
`.og-rgroup`, `.og-trow`, `.og-rsum`, `.og-rfoot`, `.og-sug*`, `.og-assist-*`), Schedules (`.og-newrow`), sidebar drag
(`.og-grip`, `.og-dropline`). Board-only, never built: `.og-demo` (the "Motion playing" pill), `.og-dragwrap`,
`.og-dragdemo`, `.og-mo-*`, `.og-sw-box`, `.og-thumb`, `.og.is-motion-paused`, `.og-hide`.

## 3. Rules for every primitive

1. **One focus ring.** `outline: 2px solid var(--accent-text); outline-offset: 2px` on `:focus-visible` (css 1; the app's
   global rule, styles/global.css:151, already does this with `--focus-ring` = `--accent-text`). No primitive adds a
   second ring or a `box-shadow` focus halo (drop `.input:focus` box-shadow, controls.css:125). Inside a clipped list
   (menu item, tab) the offset is -2 px (ContextMenu, Tabs today).
2. **A segmented control never changes size.** Selected is background, a 1 px inset accent ring and primary text; never
   bold, never a sliding thumb (SPEC 13.2, css 14, MOTION 14.3.1). Summaries beside a filter reserve their width
   (`.og-sum.is-steady`, 350 px, tabular).
3. **A chat box shows one focus highlight.** `.og-composer`, `.og-chat-in`, `.og-askbar` draw `:focus-within` on the box
   (`--accent-hover` border) and `outline: none` on the field inside (css 26). Every other input keeps rule 1.
4. **Menus and selectors are 95% opaque**: `color-mix(in oklab, var(--surface-2) 95%, transparent)` with the glass blur and
   `--shadow-pop` (css 28; the Knowledge hover card is 96%, css 31). Never the 72% `--glass-strong` behind text lists.
5. **One card.** Nothing else draws a container: no shadow on cards, no card inside a card (panel sections use
   `.og-sect` hairlines, SPEC 6e). Amber appears only on `is-needs` surfaces; the aura only on the one hero.
6. **Three figure sizes**, Inter 600 (40, 24, 13); never the display, mono or serif face for a headline number;
   proportional figures on hero and stat values, `tabular-nums` only in columns (SPEC 4).
7. **Text never takes a series colour**; series follow the entity; project hues only on the project mark; state colours
   only for state; the brand gradient only on the logo mark (SPEC 5).
8. **Unknown cost is never $0**: "Not priced" or a lower bound "$0.84+" (CLAUDE.md, SPEC 4). One formatter module
   (`@shared/view/cost`, SPEC 8) feeds `Cost` (`components/ui/Cost.tsx:10`).
9. **Edges a person must find reach 3:1.** orgai.css draws input, select and checkbox edges with `--border-default` /
   `--border-strong` (translucent white at 13% / 19%), which is below 3:1 on `--field-bg`; the app uses `--border-input`,
   which tokens.test.ts:130 proves at 3:1. Keep `--border-input` on input, select, textarea and checkbox boxes; the
   kit's lighter edges stay on buttons, chips, tiles and cards, whose label or fill identifies them. Owner's yes needed
   (see Not verified).
10. **Selection, pressed, focus, drag, resize, pan and zoom are instant**; colour changes take 50 ms; presses scale to
    0.98; tiles lift 2 px (MOTION.md).
11. **Controls on the context row and in a card title row are small**: buttons, selects, search 28 px; at most one
    primary per context row; at most one control or link per card title row (SPEC 2, 3).
12. **Touch width.** Under 760 px nav items, buttons, inputs and selects grow to 44 px (36 px for `is-sm`) (css 9).
13. **Labels are plain words, sentence case**; the code's label wins where an artboard shortens it (SPEC 12).
14. **Untrusted text is text**: commit subjects, branch names, imported agent and skill text render as text nodes in
    rows, chips and tooltips, never as markup (CLAUDE.md).
15. **Every primitive keeps today's ids and test ids**: `testId` props and `data-testid` survive restyles; class
    changes that e2e selects on (`.btn` in 31 scripts, `.dialog` in 6, `.checkbox` in 4, `.seg-item` in 1) update those
    scripts in the same PR (CLAUDE.md).
16. **Glass off.** `:root[data-glass='off']` (tokens.css:1454) turns glass opaque; `--tile` needs no override. Every
    primitive reads glass through tokens so the switch keeps working.

## 4. Not verified

- Hover, focus order and screen-reader output of the boards were never tested (SPEC 12); the keyboard patterns above are
  the app's existing ones plus standard WAI-ARIA patterns for the new selector, stepper and choice cards.
- Rule 3.9 (keep `--border-input` on fields) departs from the stylesheet; no contrast was measured for `--border-default`
  on `--field-bg` beyond reading the alpha values. Needs the owner's yes.
- Active-tab weight: orgai.css makes only the active tab 600, which changes its width; the app sets 600 on every tab
  (ui.css:997) for that reason. Not decided; the sliding indicator copes either way.
- Light soft fills and `--working-soft` (orgai.css 14% / 16% vs app 10-12%) are read as artefacts of orgai.css not
  overriding them; not confirmed with the designer.
- The new chart series' contrast figures are SPEC 10's; I did not recompute them.
- Disabled, loading and invalid states are not drawn for any control; the app's are kept.
- `IconButton md` (32 × 32) has no reference use; kept for existing callers.
- `Avatar` hue for agents: the boards use project hues `h1`-`h8` for agents too; the app tints by role colour
  (`--role`). Which source the build uses is a run-view decision.
- `ActivityIcon` kinds need a kind per tool; `activity.ts` is in `src/main/runtime/` (main process), so carrying the kind
  to the renderer may need a field on a normalized RunEvent (shared types). Not checked.
