# OrgAI app design: build package

**Start here.** This folder is everything an agent needs to rebuild the OrgAI renderer to the design the owner
approved on 2026-12-11.

## 1. The mandate

**This design replaces the existing renderer UI. It is not an option, a restyle on top, or a second theme.**

- Every page in [PAGES.md](PAGES.md) is rebuilt to its spec. The old layout, the old page stylesheets and the old
  one-off components for that page are **deleted in the same change**. Do not keep an old layout beside a new one, do
  not hide it behind a flag, and do not blend the two.
- A page is not done while anything it shows still uses a page-specific card, chip, button, header, figure or chart
  style. [CSS-MIGRATION.md](CSS-MIGRATION.md) lists what is removed and who removes it.
- Where this package disagrees with an older design document (`docs/design/ui-overhaul/*`, `dashboard*.md`,
  `canvas-toolbar-declutter.md`, `copy-reduction.md`, the parts of `motion.md` that [MOTION.md](MOTION.md) lists),
  **this package wins** for layout, look, copy and motion.

What does **not** change:

- **Behaviour and safety.** `CLAUDE.md` and `docs/agent-notes/*` stay binding: spending guards, permission rules,
  desktop-only channels, untrusted text shown as plain text, what the renderer may see. A page spec never loosens
  them. The one owner decision that changes such a rule is written out in [SPEC.md](SPEC.md) section 9, with the guards
  that must stay.
- **What the app can do.** Nothing a user can do today is lost unless a spec says so in words. A control or setting
  that exists in the code but is not on a board is kept and placed in the nearest group.
- **The colours.** The interface colours keep their values. Only the five chart series colours change
  ([SPEC.md](SPEC.md) section 10).
- **The scenes.** Pocket Office and Factory Floor keep their own tokens and code. Only the chrome around them follows
  this design.

## 2. What is in the package

| File or folder | What it is | Read it when |
| --- | --- | --- |
| [README.md](README.md) | This page: the mandate, how to use the package, the rules | First |
| [BUILD-PLAN.md](BUILD-PLAN.md) | The work split into streams: what is built first, what runs in parallel, which files each stream owns | Before you claim work |
| [ORGAI.md](ORGAI.md) | How OrgAI's own team builds this: which role takes which stream, the runs and the prompt that starts each, the gate, where the team's skills and this package differ | Before you start a run |
| [STATUS.md](STATUS.md) | What has landed on `dev`, stream by stream. One writer: the Orchestrator | At the start of every run |
| [impl/](impl/) | One note per stream, written by the stream that built it | When your stream lands |
| [SPEC.md](SPEC.md) | The design system: the five rules, page frame, cards, figures, charts, the owner's decisions, tokens, motion | Before any page |
| [FOUNDATIONS.md](FOUNDATIONS.md) | Tokens and every shared primitive, mapped to the React component it becomes | Before any page |
| [CSS-MIGRATION.md](CSS-MIGRATION.md) | Every existing stylesheet: deleted, replaced or kept, and by which stream | When you delete old styles |
| [MOTION.md](MOTION.md) | The motion recipes and where each is used | When a page animates |
| [NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) | Everything the design adds that the app cannot do today, and what each needs outside the renderer | Before you plan a page |
| [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md) | 54 places where a board and the app disagree, each with the default that is built until the owner decides | When a spec says "owner decision" |
| [PAGES.md](PAGES.md) | Index: every page with its spec, reference markup and screenshots | To find a page |
| [pages/](pages/) | One build spec per page, all on the same template ([pages/_TEMPLATE.md](pages/_TEMPLATE.md)) | When you build that page |
| [reference/](reference/) | The exact markup of every page and state, as static HTML. Open a file in a browser. | While you build |
| [orgai.css](orgai.css) | The stylesheet the reference markup uses. The exact sizes, spacing, colours and timings. | While you build |
| [screens/](screens/) | Screenshots of every page in dark and light, and of every state | To compare your result |
| [manifest.json](manifest.json) | Every board: size, kind, states, file names | For scripts |
| [source/](source/) | The generator that produced the reference markup. Provenance only; nothing is built from it. | Rarely |

## 3. How to build a page

1. Read this page, then [SPEC.md](SPEC.md) sections 1 to 6 and [FOUNDATIONS.md](FOUNDATIONS.md).
2. Find your stream in [BUILD-PLAN.md](BUILD-PLAN.md). Check what it depends on and which files it owns. Claim the
   work as `CONTRIBUTING.md` "Work tracking" says. Do not edit a file another stream owns: ask for the change.
3. Read the page's spec in [pages/](pages/). Open its reference file in a browser beside your work and look at its
   screenshots, including every state.
4. Build it with the shared primitives and chart parts. If a page needs something they do not have, add it to the
   primitive, not to the page.
5. Compare with the screenshots at 1440 px and at 760 px wide, in dark and in light, and with reduced motion on. Then
   look at 1024x640 and 1600x1000, the two sizes this team checks ([ORGAI.md](ORGAI.md) section 4).
6. Delete what the page replaced: its old components, its old stylesheet, its old classes. Prove it with the grep
   checks in [CSS-MIGRATION.md](CSS-MIGRATION.md).
7. Update the page's e2e selectors in the same change and run the gate in `CLAUDE.md`: `npm run typecheck`, the unit
   suite, the build, and the e2e scripts for the area.
8. Tick the page's "Done when" list, write your stream's note in `impl/`, and say in your report what you could not
   check.

## 4. Which source wins

| Question | Source that wins | Then |
| --- | --- | --- |
| Structure, sizes, spacing, colours, timings | `reference/*.html` with `orgai.css` | the screenshots, then the spec's prose |
| What a control does, where data comes from, what must be kept | the code and `CLAUDE.md` | the page spec |
| A safety or spending rule | `CLAUDE.md` and `docs/agent-notes/*` | [SPEC.md](SPEC.md) section 9 for the one recorded exception |
| The words on screen | the page spec, section 6 | the code's label, when a board shortened a label and no rename is recorded |
| Something a board does not show | today's behaviour | ask the owner if it cannot be kept |

If two files in this package disagree, the reference markup wins for look and the page spec wins for behaviour. Report
the disagreement so it is fixed here.

## 5. Rules for building agents

- **Class names.** `og-` classes are the names of the reference. [FOUNDATIONS.md](FOUNDATIONS.md) and
  [CSS-MIGRATION.md](CSS-MIGRATION.md) say what each becomes in the app: new shared classes take the `ui-` prefix,
  chart classes `chart-`, and classes the existing primitives already use keep their names. Do not paste `orgai.css`
  into the app.
- **Sample data is invented.** Project names, people, figures, model ids and branch names on the boards are filler.
  Labels, headings and button text are real.
- **Canvas helpers are not built.** The dashed "Motion playing" pill and the loops that make a board play by itself
  exist only so the owner could see motion on the canvas. Build the motion they show, not the loop.
- **Test ids stay.** Keep every `data-testid` whose element survives. Update e2e scripts in the same change.
- **Both themes, four sizes.** Every page works in dark and light, at 1440 px and 760 px wide and at 1024x640 and
  1600x1000.
- **Icons.** The reference markup draws icons as inline SVG and a few text marks. In the app every icon is
  lucide-react through `Icon`.
- **Shared code first.** Tokens, primitives, chart parts, the shell and the message box are built once by their
  stream ([BUILD-PLAN.md](BUILD-PLAN.md)). Page streams use them and do not fork them.
- **Hot files.** `src/shared/types.ts`, `src/main/ipc.ts`, `runManager.ts`, `src/preload/index.ts`, `defaults.ts`,
  `.orgai/ARCHITECTURE.md`, `CLAUDE.md` and `package.json` take one claim at a time. New contracts land through the
  contracts stream, not from a page stream.
- **Spending.** An action that spends opens New run or asks, with key-repeat guards. Unknown cost is never shown as
  zero. A change that can raise spend needs the Reviewer.
- **When a board and the app disagree**, build the default in [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md): nothing the
  app does is lost, the code's words and option lists win, and no safety rule is loosened.
- **Say what you did not check.** Each fact in your notes says how it was checked, as the repo's notes do.

## 6. Status

- **Approved.** The owner reviewed every board on the design canvas, asked for changes in 35 comment threads, and on
  2026-12-11 said the result "looks great" and asked for this package. The choices listed in [SPEC.md](SPEC.md) section
  9 and section 14.3 were on the canvas as drawn and are part of what was approved.
- **Not built.** Nothing here exists in the app yet.
- **How it was checked.** Each page was checked as static HTML against `orgai.css` at 1440 px in dark and light, and
  the scripted boards were run through their states by script. Hover, focus order, screen readers and narrow widths
  below 980 px were not tested on every page. Each page spec ends with what was not verified.
- **Which code it was read against.** The specs were written from the code at `7d48c13e` (the head of `main`). `dev`
  was ahead of that when this package landed. Line references were remapped to `dev` at `367c2c9a`; the changed files
  were not re-read. [BUILD-PLAN.md](BUILD-PLAN.md) section 9.1 lists what changed and which stream must read it first.
- **Added after approval.** On 2026-12-12 the owner asked for the file sheet: what a file from a run opens in
  ([pages/FileSheet.md](pages/FileSheet.md), stream P16, items A13 and A14). Its three boards were checked in a local
  player, not on the canvas and not in the app. Its questions are rows 55 to 63 of [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md).
- **The canvas.** The design canvas is a private artifact of the owner. Agents cannot open it and do not need to:
  this folder holds the same pages.
