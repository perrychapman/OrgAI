// Token-free. Mock adapter, temp ORGAI_DATA_DIR. Home as rebuilt by the app redesign (stream P1,
// docs/design/app-design-system/pages/Main.md, impl/P1.md): the context row (status sentence, New chat, New project, Customise),
// the ask box, Needs you and Working now (fixed regions), then the arrangeable cards Your week, Commits this week, Pick up,
// To-dos, Up next and Projects (layout v2, localStorage `orgai.dashboardLayout`; a saved Engagements id is dropped).
// Check names carry a tag:
//  BR  the context row: the greeting with and without a name in every hour band, the status sentence, the since part,
//      the actions New chat / New project / Customise, the setup popover, Pause motion (in Customise; aria-pressed).
//  A7  the name: Add your name popover (focus, Enter saves, Esc cancels, maxLength, zero-width refused, clearing, Settings field).
//  NY  Needs you: rows equal the sidebar bell, count, inline Deny / Allow once only when the whole request is visible,
//      order by kind, a row does not move, a compound command is answered inline.
//  RN  Working now: one row per run (a button), waiting run says it, no raw command.
//  WK  Your week: four stat tiles (kit StatTile, one button each, Usage opens on 7 days with the right metric), the activity
//      grid (kit ActivityGrid), Pick up (state word, Continue / Open names carry the run title), Up next, To-dos.
//  PR  Projects: pin by keyboard (aria-pressed, constant name), pinned first, data-pinned edge; More menu, delete confirm.
//  CU  Customise: move / hide / show, focus figure persists, Reset layout, Needs you and Working now are never in the controls,
//      reload keeps the layout, corrupt storage loads a valid layout, a version 1 layout migrates.
//  EM  empty cards are not drawn.   MO  page arrival (cards rise while arriving, none on return) and reduced motion.
//  SZ  both window sizes and both themes: no horizontal overflow, one page scroll.
// Multi-day history: the mock puts every run on one day, so a phase near the end closes the app, shifts some run records in
// the script's own throwaway data dir back by whole days (nothing in src is touched), relaunches and checks the activity map
// columns, the stat card movement lines and the since line.
// Not covered here (unit tests or later): the IPC argument of Allow once, the 25th pin, a second real window (a synthetic storage
// event stands in), the other brief variants (`dashboardBrief` unit tests), plan limits off the mock adapter, a failed name save.
// Kept from the earlier script: first launch Tab order, New project dialog and Escape, the tile More menu and delete confirm,
// New run from the menu, Enter on a Working now row opens the run, both sizes and themes, relaunch with a run cut while waiting.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, createProject, deleteProject, endSession, finish, gotoProjects, launch, log, makeFixtureRepo, openAppSettings, openProject, projectTab, relaunch, removeFixture, runRecordsDir, screenshot, setThemeAndWait, setWindowSize, sleep, t, checkRadio } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const scriptFile = path.join(fs.mkdtempSync(path.join(TMP, 'orgai-e2e-dash-script-')), 'script.json')
fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 400 }))
process.env.ORGAI_MOCK_SCRIPT = scriptFile

const WAIT = 'E2E dash waiting (orgai test)'
const BUSY = 'E2E dash busy (orgai test)'
const PINNED = 'E2E dash pinned (orgai test)'
const SCHED = 'E2E dash schedule (orgai test)'
const INLINE = 'E2E dash inline (orgai test)'
const COMPOUND = 'E2E dash compound (orgai test)'
const repoA = makeFixtureRepo('dash-a')
const repoB = makeFixtureRepo('dash-b')
const repoP = makeFixtureRepo('dash-p')
const repoS = makeFixtureRepo('dash-s')
const repoC = makeFixtureRepo('dash-c')
const repoD = makeFixtureRepo('dash-d')

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
// App redesign P1 (docs/design/app-design-system/pages/Main.md): the board's order; Engagements is no longer a section.
const DEFAULT_ORDER = ['week', 'commits', 'pickup', 'todos', 'upnext', 'projects']
const TITLES = { week: 'Your week', pickup: 'Pick up', upnext: 'Up next', projects: 'Projects', commits: 'Commits this week', todos: 'To-dos' }
const SECTION_IDS = { 'dash-needs-you': 'Needs you', 'dash-now': 'Working now', 'dash-week': TITLES.week, 'dash-activity': 'When your team worked', 'dash-resume': TITLES.pickup, 'dash-upnext': TITLES.upnext, 'dash-projects': TITLES.projects, 'dash-commits': TITLES.commits, 'dash-todos': TITLES.todos }
const KIND_WEIGHT = { plan: 0, question: 1, permission: 2, merge: 3, proposal: 4, install: 5, rules: 6, team: 7 }
const REMOVED_IDS = [
  'dashboard-app-facts', 'dash-status-line', 'dash-paused', 'dash-since-clear', 'dash-now-empty', 'dash-attn-summary', 'dash-attn-tile', 'dash-attn-reply-count', 'dash-hero-stat', 'dash-hero-stats',
  'dash-needs-clear', 'dash-week-runs', 'dash-week-time', 'dash-week-cost', 'dash-week-top-project', 'dash-week-share', 'dash-strip-day', 'dash-strip-readout', 'dash-strip-bar', 'dash-today',
  'dash-today-schedule', 'dash-today-schedules', 'dash-today-paused', 'dash-today-more-schedules', 'dash-commits-empty', 'dash-commits-loading', 'tile-pinned-glyph', 'tile-run', 'dash-cost', 'dash-limits'
]
const LAYOUT_KEY = 'orgai.dashboardLayout'
const LAST_SEEN_KEY = 'orgai.dashboardSeenAt'
const T0 = Date.now()

let { app, page, shot } = await launch({ shotPrefix: 'dashboard' })
const pageErrors = []
const watchErrors = (p) => p.on('pageerror', (e) => pageErrors.push(e.message))
watchErrors(page)

const T = (id) => page.locator(`[data-testid=${id}]`)
const visible = async (sel) => (await page.locator(sel).count()) > 0 && (await page.locator(sel).first().isVisible())
const text = async (id) => clean(await T(id).first().innerText().catch(() => ''))
const tileOf = (name) => page.locator(`[data-testid=project-tile][data-name="${name}"]`)
const live = () => text('dashboard-live')
// A polite announcement is replaced by the next one and a slow renderer draws it late, so a check waits for the text to show
// (a standing state while it is there) and does not read the region once after a sleep.
const liveHas = async (what) => !!(await until(async () => (await live()).includes(what), 4000, 100))
const liveMatch = async (re) => !!(await until(async () => re.test(await live()), 4000, 100))
const setSize = (w, h) => setWindowSize(app, page, w, h, 500)
const setTheme = (theme) => setThemeAndWait(page, theme, 600)
/** Merge a patch into the saved settings through settings:set (the broadcast re-applies it). */
const setSettings = async (patch) => {
  await page.evaluate(async (p) => {
    const info = await window.orgai.settings.get()
    const { dataDir: _d, appVersion: _v, ...s } = info
    await window.orgai.settings.set({ ...s, ...p })
  }, patch)
  await sleep(400)
}
const setAppearance = async (patch) => {
  await page.evaluate(async (p) => {
    const info = await window.orgai.settings.get()
    const { dataDir: _d, appVersion: _v, ...s } = info
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, ...p } })
  }, patch)
  await sleep(500)
}
/** Poll `fn` until truthy (returned) or the deadline passes (null). */
async function until(fn, ms = 20_000, every = 250) {
  const end = Date.now() + t(ms)
  for (;;) {
    const v = await fn().catch(() => null)
    if (v) return v
    if (Date.now() > end) return null
    await sleep(every)
  }
}
/** The name popover's input is visible a frame or more before the popover hands it focus; typing earlier loses characters. */
const nameInputFocused = async () => {
  await T('dash-name-input').waitFor({ timeout: t(5000) })
  await until(async () => (await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'dash-name-input', 5000, 50)
}
const activeInfo = () =>
  page.evaluate(() => {
    const a = document.activeElement
    return {
      tag: a?.tagName ?? '',
      testid: a?.getAttribute('data-testid') ?? '',
      section: a?.closest?.('[data-testid=dash-section-controls]')?.getAttribute('data-section') ?? '',
      inMainTopbarH1: !!a?.matches?.('main h1'),
      type: a?.getAttribute('type') ?? '',
      inChoice: !!a?.closest?.('[data-testid=dash-start-choice]'),
      inComposer: !!a?.closest?.('.composer')
    }
  })
const startRun = async (prompt) => {
  await projectTab(page, 'Live').click()
  const ta = page.locator('.composer textarea')
  await ta.waitFor({ timeout: t(10_000) })
  await ta.fill(prompt)
  await page.locator('.composer .btn.primary').click()
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
}
const bellCount = async () => Number(/Needs you · (\d+)/.exec(await text('needs-you-row'))?.[1] ?? 0)
const layoutOf = () =>
  page.evaluate((k) => {
    try {
      return JSON.parse(localStorage.getItem(k) ?? 'null')
    } catch {
      return 'unparsable'
    }
  }, LAYOUT_KEY)
/** The arrangeable slots in DOM order (the fixed Right now slot is not one of them). */
const slotOrder = () => page.evaluate(() => [...document.querySelectorAll('[data-testid=dash-section]')].map((e) => e.getAttribute('data-section')).filter((s) => s !== 'now'))
const ctl = (id, testid) => page.locator(`[data-testid=dash-section-controls][data-section="${id}"] [data-testid="${testid}"]`)
const store = (scope) => page.evaluate((s) => window.orgai.todos.list(s), scope)
const runsOf = (projectId) => page.evaluate((id) => window.orgai.runs.list(id), projectId)
const needsKinds = () => page.locator('[data-testid=dash-needs-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-kind')))
const needsKeys = () => page.locator('[data-testid=dash-needs-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')))
const weightsAscend = (kinds) => kinds.every((k, i) => i === 0 || (KIND_WEIGHT[k] ?? 99) >= (KIND_WEIGHT[kinds[i - 1]] ?? 99))
const salutationText = () => text('dash-greeting-salutation')
const briefText = () => text('dash-greeting-brief')

/** The h1 / h2 facts of the page: counts, titles of the rendered sections and whether DOM order is visual order. */
const headingFacts = () =>
  page.evaluate((map) => {
    const present = Object.keys(map).filter((id) => {
      const el = document.querySelector(`[data-testid=${id}]`)
      return !!el && el.offsetParent !== null
    })
    const wrong = present.filter((id) => (document.querySelector(`[data-testid=${id}] h2`)?.textContent ?? '').trim() !== map[id])
    // The quiet-state panels (EmptyState titles) are not sections.
    // Visible card titles only (Your week's h2 is for assistive tech: its four tiles have no card title of their own).
    const hs = [...document.querySelectorAll('[data-testid=dashboard] h2:not(.empty-state-title):not(.sr-only)')].filter((h) => h.offsetParent !== null).map((h) => {
      const r = h.getBoundingClientRect()
      return { text: (h.textContent ?? '').trim(), top: r.top, left: r.left }
    })
    let ordered = true
    for (let i = 1; i < hs.length; i++) {
      const a = hs[i - 1]
      const b = hs[i]
      if (!(b.top > a.top + 2 || (Math.abs(b.top - a.top) <= 2 && b.left > a.left))) ordered = false
    }
    return { h1s: document.querySelectorAll('h1').length, h1: document.querySelector('h1')?.textContent?.trim() ?? '', present, wrong, h2s: hs.length, texts: hs.map((h) => h.text), ordered }
  }, SECTION_IDS)
async function checkHeadings(tag) {
  const f = await headingFacts()
  check(f.h1s === 1 && f.h1 === 'Home', `A1 the page has exactly one h1 "Home" ${tag}`, JSON.stringify(f))
  // One h2 per rendered card with its title (Your week's is visually hidden), in reading order; no other h2 on the page.
  const weekShown = f.present.includes('dash-week') ? 1 : 0
  check(f.wrong.length === 0 && f.h2s === f.present.length - weekShown && f.present.length >= 1, `A1 every rendered card has one h2 with its title ${tag}`, JSON.stringify(f))
  check(f.ordered, `A1 DOM order of the section headings equals their visual order ${tag}`, JSON.stringify(f))
}
/** The same salutation / brief rules everywhere: no "$0.00", the brief is not live, one live region. */
async function checkBrief(tag) {
  const brief = await briefText()
  check(!/\$0\.00/.test(brief), `A4 the brief never reads $0.00 ${tag}`, brief)
  const inLive = await T('dash-greeting-brief').first().evaluate((el) => !!el.closest('[aria-live], [role=status], [role=alert]'))
  check(!inLive, `A4 the brief is not inside a live region ${tag}`)
  // Inside the Dashboard view: exactly dashboard-live. Elsewhere in the app shell (menu announcer, ...) other regions
  // legitimately exist and are only logged.
  const regions = await page.evaluate(() =>
    [...document.querySelectorAll('[aria-live], [role=status]')].map((e) => ({
      id: e.getAttribute('data-testid') ?? e.id ?? '',
      cls: String(e.className).slice(0, 30),
      inDashboard: !!e.closest('[data-testid=dashboard]'),
      parent: e.parentElement?.className?.toString().slice(0, 40) ?? ''
    }))
  )
  // The inline New project form on first launch keeps its own progress status (new-project-status, clone and setup
  // steps; FirstLaunch is unchanged by the overhaul, spec 2.6 and the amended section 10): it is the one allowed extra.
  // The kit's Columns keeps its own polite readout (chart-sr) for keyboard users on the plot: also allowed.
  const inside = regions.filter((r) => r.inDashboard && r.id !== 'new-project-status' && !r.cls.startsWith('chart-sr'))
  check(inside.length === 1 && inside[0].id === 'dashboard-live', `A5 dashboard-live is the only Dashboard aria-live / role=status element (besides the New project form's own status) ${tag}`, JSON.stringify(regions))
  const outside = regions.filter((r) => !r.inDashboard)
  if (outside.length) log(`note: live regions outside the Dashboard view ${tag}: ${JSON.stringify(outside)}`)
}
/** The page's own overflow and window-scroll facts. */
const overflowFacts = () =>
  page.evaluate(() => {
    const d = document.querySelector('[data-testid=dashboard]')
    const se = document.scrollingElement
    return {
      over: d.scrollWidth - d.clientWidth,
      docOver: document.documentElement.scrollWidth - window.innerWidth,
      winTop: se?.scrollTop ?? 0,
      scrolls: d.scrollHeight > d.clientHeight + 1,
      dTop: d.getBoundingClientRect().top
    }
  })

/**
 * Visual pass checks (dashboard-overhaul.md "Visual pass"), run at each size and theme: the text budget (no tile over two
 * text lines), one identity hue per project across sections, text alternatives on the instruments, the lead band and the
 * board tiles present.
 */
async function visualPassChecks(tag) {
  const v = await page.evaluate(() => {
    /** Distinct visible text lines in an element: line boxes of its text nodes grouped by top (6 px), skipping sr-only
     *  text, aria-hidden decoration and the action buttons. */
    const linesOf = (root) => {
      const tops = []
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent.trim()) continue
        const el = n.parentElement
        if (!el || el.closest('.sr-only, [aria-hidden=true], .btn, svg')) continue
        const r = document.createRange()
        r.selectNodeContents(n)
        for (const rect of r.getClientRects()) {
          if (rect.width < 1 || rect.height < 1) continue
          if (!tops.some((t) => Math.abs(t - rect.top) <= 6)) tops.push(rect.top)
        }
      }
      return tops.length
    }
    const over = []
    // A Pick up row: the state word, the title and one caption line (three); the others two.
    const sel = [['[data-testid=dash-resume-row]', 2], ['[data-testid=dash-today-todo]', 2], ['[data-testid=dash-upnext-row]', 2]]
    for (const [s, max] of sel) for (const el of document.querySelectorAll(s)) {
      const n = linesOf(el)
      if (n > max) over.push(`${s}:${n}:${(el.textContent ?? '').slice(0, 40)}`)
    }
    // A project tile: name, kind line, then its status and run count on one line (three lines, four with signal chips).
    for (const el of document.querySelectorAll('[data-testid=project-tile]')) {
      const n = linesOf(el)
      if (n > (el.querySelector('[data-testid=tile-chips]') ? 4 : 3)) over.push(`tile:${n}:${(el.textContent ?? '').slice(0, 40)}`)
    }
    const hues = {}
    for (const b of document.querySelectorAll('[data-testid=dash-project-badge]')) {
      const p = b.getAttribute('data-project')
      if (!p) continue
      ;(hues[p] ??= new Set()).add(`${b.getAttribute('data-hue')}|${getComputedStyle(b.querySelector('.ui-avatar') ?? b).backgroundColor}`)
    }
    const mixed = Object.entries(hues).filter(([, s]) => s.size > 1).map(([p, s]) => `${p}:${[...s].join('/')}`)
    const runsLines = [...document.querySelectorAll('[data-testid=tile-runs]')].map((e) => e.textContent ?? '')
    const commits = document.querySelector('[data-testid=dash-commits]')
    const commitDays = document.querySelectorAll('[data-testid=dash-commits-day] .chart-slot:not(.is-off)').length
    const commitsText = document.querySelector('[data-testid=dash-commits-text]')?.textContent?.trim() ?? ''
    const needs = document.querySelector('[data-testid=dash-needs-you]')
    const now = document.querySelector('[data-testid=dash-now]')
    const stats = [...document.querySelectorAll('[data-testid=dash-stat]')].map((li) => {
      const b = li.querySelectorAll('button')
      return { stat: li.getAttribute('data-stat'), buttons: b.length, name: b[0]?.getAttribute('aria-label') ?? '' }
    })
    const heatRoot = document.querySelector('[data-testid=dash-heat]')
    const heat = heatRoot?.matches('[role=grid]') ? heatRoot : heatRoot?.querySelector('[role=grid]')
    return {
      over,
      mixed,
      badges: Object.keys(hues).length,
      runsLines,
      commits: !!commits,
      commitDays,
      commitsText,
      sideBeside: !!(needs && now && now.getBoundingClientRect().left > needs.getBoundingClientRect().right - 1),
      stats,
      heatName: heat?.getAttribute('aria-label') ?? '',
      heatToday: new Set([...document.querySelectorAll('[data-testid=dash-heat] [role=gridcell].is-now')].map((c) => c.getAttribute('data-date'))).size
    }
  })
  check(v.over.length === 0, `VP no row or tile has more than its text lines ${tag}`, v.over.join(' | '))
  check(v.badges >= 2 && v.mixed.length === 0, `VP a project has one identity hue in every section ${tag}`, `${v.badges} projects ${v.mixed.join(' ')}`)
  check(v.runsLines.length >= 1 && v.runsLines.every((s) => /^\d+ runs?$/.test(s.trim())), `VP every project tile says its runs of the last 7 days ${tag}`, JSON.stringify(v.runsLines).slice(0, 200))
  check(!v.commits || (v.commitDays === 7 && v.commitsText.length > 0), `VP Commits this week, when drawn, shows its chart with a text alternative ${tag}`, JSON.stringify({ c: v.commits, d: v.commitDays, t: v.commitsText.slice(0, 80) }))
  // Decisions has no card until a run of the week carries the count, so three or four cards.
  check(v.stats.length >= 3 && v.stats.length <= 4 && ['spend', 'runs', 'time'].every((id) => v.stats.some((s) => s.stat === id)) && v.stats.every((s) => s.buttons === 1 && s.name.length > 0), `VP Your week shows its stat cards (Spend, Runs, Agent time, Decisions once counted), each one named button ${tag}`, JSON.stringify(v.stats))
  check(v.heatName.length > 0 && v.heatToday === 1, `VP the activity map has a text alternative and one marked today column ${tag}`, JSON.stringify({ n: v.heatName.slice(0, 60), t: v.heatToday }))
  if (tag.includes('1600')) check(v.sideBeside, `VP Needs you sits to the left of Working now ${tag}`, JSON.stringify(v))
}

const NOW_OFFSET_DAY = (h, m) => `new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 1, ${h}, ${m}).getTime()`

try {
  // ---------------------------------------------------------------- First launch (A2)
  await setSize(1600, 1000)
  await gotoProjects(page)
  check(await visible('[data-testid=dash-start-choice]'), 'A2 first launch shows the start choice')
  check((await salutationText()) === 'Welcome to OrgAI', 'A2 first launch greets with "Welcome to OrgAI"', await salutationText())
  check((await briefText()) === 'Start a project or just chat. Nothing runs until you say so.', 'A2 first launch shows its line', await briefText())
  check((await T('dash-customise').count()) === 0 && (await T('dash-section').count()) === 0 && (await T('dash-needs-you').count()) === 0, 'A2 first launch has no Customise button, no section and no Needs you')
  check((await T('dash-quick-actions').count()) === 0 && (await T('dash-pulse').count()) === 0 && (await T('dash-pause-motion').count()) === 0 && (await T('dash-since').count()) === 0, 'BR first launch has no quick actions, Team pulse, Pause motion or since line')
  check(await visible('[data-testid=dash-name-add]'), 'A2 first launch offers "Add your name"')
  check((await T('dashboard-app-facts').count()) === 0, 'BR there is no app-facts footer on first launch')
  const first = await headingFacts()
  check(first.h1s === 1 && first.h1 === 'Home' && first.h2s === 0 && (await T('home-hero').count()) === 0, 'A1 first launch has exactly one h1, no card and no ask box', JSON.stringify(first))
  await checkBrief('on first launch')
  await page.evaluate(() => {
    const h = document.querySelector('main h1')
    h.tabIndex = -1
    h.focus()
  })
  const stops = []
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab')
    stops.push(await activeInfo())
  }
  check(stops[0].testid === 'dash-name-add' && stops[1].inChoice && stops[1].type === 'radio', 'the first Tab stops in main are "Add your name", then the start-choice radio', JSON.stringify(stops))
  const primaries = await page.locator('main .btn.primary:visible').count()
  check(primaries === 1, 'first launch has exactly one primary button', String(primaries))
  await shot('first-launch')
  await checkRadio(T('dash-start-choice').getByRole('radio', { name: 'Chat now' }), 'the Chat now choice')
  check(await visible('[data-testid=empty-chat-now]'), 'choosing Chat now shows the Chat now button')
  check((await page.locator('main .btn.primary:visible').count()) === 1, 'still exactly one primary with Chat now chosen')
  await checkRadio(T('dash-start-choice').getByRole('radio', { name: 'Start a project' }), 'the Start a project choice')

  // Walk 4 M2: on first launch a saved name shows in the greeting at once, and "Add your name" looks like a control.
  const addBox = await T('dash-name-add').evaluate((el) => {
    const s = getComputedStyle(el)
    return { border: parseFloat(s.borderTopWidth), bg: s.backgroundColor }
  })
  check(addBox.border >= 1 || addBox.bg !== 'rgba(0, 0, 0, 0)', 'M2 "Add your name" has a border or a fill (it reads as a control)', JSON.stringify(addBox))
  await T('dash-name-add').click()
  await nameInputFocused()
  await page.keyboard.type('Sam')
  await page.keyboard.press('Enter')
  check(!!(await until(async () => (await salutationText()) === 'Welcome to OrgAI, Sam', 8000)), 'M2 first launch: saving a name puts it in the greeting at once', await salutationText())
  await T('dash-name-edit').click()
  await nameInputFocused()
  // Select the field with the locator: a synthetic Cmd+A does not reach a field on macOS (CI run 44674564818).
  await T('dash-name-input').selectText()
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Enter')
  check(!!(await until(async () => (await salutationText()) === 'Welcome to OrgAI', 5000)), 'M2 first launch: removing the name restores the plain welcome', await salutationText())

  // ---------------------------------------------------------------- Projects with no runs yet
  const waiting = await createProject(page, { path: repoA, name: WAIT })
  check(!!waiting, 'first project created from the inline form')
  const busy = await createProject(page, { path: repoB, name: BUSY })
  check(!!busy, 'second project created from the dialog')
  check((await page.locator('main .topbar h1').first().innerText()).trim() === BUSY, 'creating a project opens it')
  const pinProject = await createProject(page, { path: repoP, name: PINNED })
  check(!!pinProject, 'third project created (it will be pinned and stay without runs)')
  const pinId = pinProject?.id
  const waitId = waiting?.id
  await gotoProjects(page)
  await sleep(600)

  check((await briefText()) === 'No runs yet. Open a project to start one.', 'A4 with projects and no run the brief says "No runs yet. Open a project to start one."', await briefText())
  // Empty regions are not drawn at all (outside Customise).
  const drawnIds = await page.evaluate((ids) => ids.filter((id) => !!document.querySelector(`[data-testid="${id}"]`)), ['dash-resume', 'dash-upnext', 'dash-todos', 'dash-week', 'dash-needs-you', 'dash-stat', 'dash-activity'])
  check(drawnIds.length === 0, 'EM with nothing to show Pick up, Up next, To-dos, Your week and Needs you are not in the DOM', JSON.stringify(drawnIds))
  check(await visible('[data-testid=dash-now] [data-testid=home-empty-now]'), 'EM Working now is a fixed region: idle, it is one muted line', await text('dash-now'))
  check((await T('dash-now-empty').count()) === 0, 'EM there is no dash-now-empty')
  check((await T('dash-section').count()) <= 3 && (await T('dash-setup').count()) === 0, 'EM no empty section slots are left in the DOM outside Customise', String(await T('dash-section').count()))
  // The context row's actions (Main board): New chat, New project, Customise. "Continue {project}" survives as the ask box's default target.
  const quick = await page.locator('[data-testid=dashboard-hero] .ui-ctx-actions > *').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? e.textContent?.trim()))
  check(quick.join() === 'projects-new-chat,new-project,dash-customise', 'BR the context row actions are New chat, New project, Customise in that order', quick.join())
  check((await T('dash-continue').count()) === 0, 'BR there is no Continue button (its job is the ask box default target)')
  check((await page.locator('main .topbar [data-testid=new-project], main .topbar [data-testid=projects-new-chat]').count()) === 0, 'BR New chat and New project are no longer in the topbar')
  check((await T('dash-since').count()) === 0, 'BR no since line while nothing ended since the last visit')
  check(await visible('[data-testid=dash-projects]'), 'Projects renders with projects')
  check(await visible('[data-testid=dash-customise]'), 'the Customise button shows once a project exists')
  await checkHeadings('with no runs')
  await checkBrief('with no runs')

  // ---------------------------------------------------------------- HM Home task box and quiet states (Main board)
  check(await visible('[data-testid=home-hero]'), 'HM Home shows the task box')
  check((await page.getByRole('textbox', { name: 'Message', exact: true }).count()) === 1, 'HM the ask box field has the accessible name "Message"')
  check((await T('home-task').getAttribute('placeholder')) === 'What should your team work on?', 'HM the question is the placeholder')
  check(await T('home-start').isDisabled(), 'HM Review and start is disabled while the task is empty')
  check((await T('home-suggest').count()) === 0 && (await T('home-chat').count()) === 0, 'HM no "Try" starters and no "Just chat" chip (Main board)')
  await T('home-task').fill('Fix a failing test')
  check(!(await T('home-start').isDisabled()) && (await T('home-start').innerText()).trim() === 'Review and start', 'HM typing enables Review and start')
  await T('home-target').click()
  await T('home-target-menu').waitFor({ timeout: t(5000) })
  const targetOptions = await T('home-target-menu').getByRole('option').allInnerTexts()
  check(targetOptions.some((o) => o.includes(BUSY)) && targetOptions.some((o) => o.includes(WAIT)) && targetOptions.some((o) => /^Chat/.test(o.trim())), 'HM the target menu lists the projects and Chat', targetOptions.join('|'))
  await page.keyboard.press('Escape')
  check(/^Whole team · \d+ roles?$/.test(await text('home-scope')) && (await text('home-permission')).length > 0, 'HM the team scope and permission setting show as read-only chips', `${await text('home-scope')} / ${await text('home-permission')}`)
  check((await T('home-scope').evaluate((e) => e.tagName)) === 'SPAN' && (await T('home-permission').evaluate((e) => e.tagName)) === 'SPAN', 'HM the default chips are not controls')
  check(/\+ Enter/.test(await page.locator('[data-testid=home-hero] .composer-hint').innerText()), 'HM the shortcut hint is shown')
  check((await text('home-start-note')) === 'Opens New run with this message. Nothing is sent yet.', 'HM the box is described by what its button does')
  check(await visible('[data-testid=home-empty-now]') && (await T('dash-needs-you').count()) === 0, 'HM idle Working now shows its line; Needs you is not drawn at zero')
  check((await T('dash-open-inbox').count()) === 0, 'HM Open all is only drawn with decisions waiting')
  await T('home-target').click()
  await T('home-target-menu').getByRole('option', { name: PINNED }).click()
  await T('home-task').fill('Check the home task box')
  await T('home-task').press('Control+Enter')
  await page.locator('.composer textarea').waitFor({ timeout: t(10_000) })
  check((await page.locator('.composer textarea').inputValue()) === 'Check the home task box', 'HM Ctrl+Enter opens that project\'s New run page with the task in the composer')
  check((await page.locator('main .topbar h1').first().innerText()).trim() === PINNED, 'HM the New run page is the chosen project\'s')
  await page.locator('.composer textarea').fill('')
  await gotoProjects(page)
  await sleep(400)
  check((await T('home-task').inputValue()) === '', 'HM the box is empty after the task moved to the composer')

  // ---------------------------------------------------------------- A3 / A7 The name
  const noName = await salutationText()
  const hourWord = await page.evaluate(() => {
    const h = new Date().getHours()
    return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : h >= 17 && h < 22 ? 'Good evening' : 'Hello'
  })
  check(noName === hourWord, 'A3 without a name the salutation is the time-of-day word alone', `${noName} / ${hourWord}`)
  check((await T('dash-name-edit').count()) === 0, 'A7 no edit button while no name is set')
  await T('dash-name-add').click()
  await nameInputFocused()
  await until(async () => (await activeInfo()).testid === 'dash-name-input', 5000, 50)
  check((await activeInfo()).testid === 'dash-name-input', 'A7 Add your name opens the popover with focus in dash-name-input')
  check((await T('dash-name-input').getAttribute('maxlength')) === '40', 'A7 the name field stops at 40 characters (maxLength)')
  await page.keyboard.type('Sam')
  await page.keyboard.press('Enter')
  check(!!(await until(async () => (await salutationText()).endsWith(', Sam'), 8000)), 'A7 Enter saves and the salutation shows the name at once', await salutationText())
  // The live region is set in an effect after the salutation changes: poll it rather than read it once (a one-shot read failed intermittently on Windows).
  check(!!(await until(async () => (await liveHas('Name saved.')), 3000)), 'A7 saving the name is announced "Name saved."', await live())
  await until(async () => (await activeInfo()).testid === 'dash-name-edit', 5000, 50)
  check((await activeInfo()).testid === 'dash-name-edit', 'A7 focus lands on the Change your name button after saving', JSON.stringify(await activeInfo()))
  check(!!(await page.evaluate(async () => (await window.orgai.settings.get()).displayName === 'Sam')), 'A7 the name is in the saved settings')
  // Esc cancels, focus returns.
  await T('dash-name-edit').click()
  await nameInputFocused()
  await T('dash-name-input').selectText()
  await page.keyboard.type('Zed')
  await page.keyboard.press('Escape')
  await until(async () => !(await visible('[data-testid=dash-name-input]')) && (await activeInfo()).testid === 'dash-name-edit', 5000, 50)
  check(!(await visible('[data-testid=dash-name-input]')), 'A7 Esc closes the name popover')
  check((await activeInfo()).testid === 'dash-name-edit' && (await salutationText()).endsWith(', Sam'), 'A7 Esc keeps the name and returns focus to the control', `${await salutationText()} ${JSON.stringify(await activeInfo())}`)
  // 41 characters pasted stop at 40; a zero-width character is refused with the stated sentence.
  await T('dash-name-edit').click()
  await nameInputFocused()
  await T('dash-name-input').selectText()
  await page.keyboard.insertText('x'.repeat(41))
  await until(async () => (await T('dash-name-input').inputValue()).length >= 40, 5000, 50)
  check((await T('dash-name-input').inputValue()).length === 40, 'A7 a 41-character paste is stopped at 40 by maxLength', String((await T('dash-name-input').inputValue()).length))
  await T('dash-name-input').selectText()
  await page.keyboard.insertText('Sam​')
  await page.keyboard.press('Enter')
  await T('dash-name-error').waitFor({ timeout: t(5000) }).catch(() => {})
  check((await text('dash-name-error')) === 'Use up to 40 letters, numbers or spaces.', 'A7 a hidden character gives "Use up to 40 letters, numbers or spaces."', await text('dash-name-error'))
  check((await T('dash-name-input').inputValue()) === 'Sam​' && (await salutationText()).endsWith(', Sam'), 'A7 the refused field keeps what was typed and the saved name is unchanged')
  await page.keyboard.press('Escape')
  await sleep(300)
  // Settings > General > About you shows the name (A30).
  await openAppSettings(page)
  await T('display-name-input').waitFor({ timeout: t(10_000) })
  check(await visible('[data-testid=appsettings-section-about-you]'), 'A30 Settings > General has the About you section')
  check((await T('display-name-input').inputValue()) === 'Sam' && (await T('display-name-input').getAttribute('maxlength')) === '40', 'A30 / A7 display-name-input shows the saved name and stops at 40', await T('display-name-input').inputValue())
  await T('display-name-input').fill('')
  await T('display-name-input').press('Enter')
  await sleep(500)
  await gotoProjects(page)
  check(!!(await until(async () => (await salutationText()) === hourWord, 5000)), 'A7 clearing the Settings field removes the name from the salutation', await salutationText())
  check((await T('dash-name-add').count()) === 1 && (await T('dash-name-edit').count()) === 0, 'A7 with no name the Dashboard offers "Add your name" again')
  await openAppSettings(page)
  await T('display-name-input').fill('Sam')
  await T('display-name-input').press('Enter')
  await sleep(500)
  await gotoProjects(page)
  check(!!(await until(async () => (await salutationText()).endsWith(', Sam'), 5000)), 'A7 typing the name in Settings shows it in the greeting', await salutationText())
  // Clear from the popover ("Remove name").
  await T('dash-name-edit').click()
  await nameInputFocused()
  await T('dash-name-input').selectText()
  await page.keyboard.press('Backspace')
  check(clean(await T('dash-name-save').innerText()) === 'Remove name', 'A7 emptying a saved name offers "Remove name"')
  await page.keyboard.press('Enter')
  check(!!(await until(async () => (await salutationText()) === hourWord, 5000)), 'A7 Remove name clears the name', await salutationText())
  check(!!(await until(async () => (await liveHas('Name removed.')), 3000)), 'A7 removing the name is announced', await live())
  await T('dash-name-add').click()
  await nameInputFocused()
  await page.keyboard.type('Sam')
  await page.keyboard.press('Enter')
  await until(async () => (await salutationText()).endsWith(', Sam'), 5000)

  // A3: each hour band. Date.now is faked in the page (yesterday, so last-seen never moves forward) and the Dashboard is
  // remounted (it reads the clock at mount and every 30 s).
  const bands = [
    ['04:59', 4, 59, 'Hello'], ['05:00', 5, 0, 'Good morning'], ['11:59', 11, 59, 'Good morning'], ['12:00', 12, 0, 'Good afternoon'],
    ['16:59', 16, 59, 'Good afternoon'], ['17:00', 17, 0, 'Good evening'], ['21:59', 21, 59, 'Good evening'], ['22:00', 22, 0, 'Hello']
  ]
  const bandGot = []
  for (const [label, h, m, word] of bands) {
    await page.evaluate((expr) => {
      window.__realNow ??= Date.now.bind(Date)
      const ms = new Function(`return ${expr}`)()
      Date.now = () => ms
    }, NOW_OFFSET_DAY(h, m))
    await openProject(page, BUSY)
    await gotoProjects(page)
    const s = await salutationText()
    bandGot.push(`${label}=${s}`)
    await page.evaluate(() => {
      if (window.__realNow) Date.now = window.__realNow
    })
    if (s !== `${word}, Sam`) check(false, `A3 at ${label} the salutation reads "${word}, Sam"`, s)
  }
  check(bandGot.length === 8, `A3 all eight hour edges were walked with a name (${bandGot.join('; ')})`)
  check(!/jsmith|admin|chapp/i.test(await salutationText()), 'A3 the OS account name never appears')
  await openProject(page, BUSY)
  await gotoProjects(page)

  // ---------------------------------------------------------------- A20 pins and A21 customise (no runs yet: empty sections are rows)
  // Pin from the tile's More menu.
  await tileOf(PINNED).locator('[data-testid=project-tile-more]').click()
  await T('project-tile-pin-item').waitFor({ state: 'visible', timeout: t(5000) })
  check(/Pin to top/.test(await text('project-tile-pin-item')), 'A20 the More menu offers "Pin to top"')
  await T('project-tile-pin-item').click()
  await sleep(500)
  check((await page.locator('[data-testid=project-tile]').first().getAttribute('data-name')) === PINNED, 'A20 pinning from More moves the tile first')
  check((await liveHas(`Pinned ${PINNED}.`)), 'A20 pinning from More announces "Pinned ..."', await live())
  check((await layoutOf())?.pinned?.includes(pinId), 'A20 the pin is stored in orgai.dashboardLayout')
  await until(async () => (await activeInfo()).testid === 'project-tile-more', 5000, 50)
  check(((await activeInfo()).testid === 'project-tile-more'), 'A20 focus returns to the same tile control after pinning', JSON.stringify(await activeInfo()))
  check((await tileOf(PINNED).getAttribute('data-pinned')) !== null && (await tileOf(WAIT).getAttribute('data-pinned')) === null, 'PR a pinned tile carries data-pinned (its accent edge) and an unpinned one does not')
  const pinToggle = tileOf(PINNED).locator('[data-testid=project-tile-pin]')
  check((await pinToggle.getAttribute('aria-pressed')) === 'true' && (await pinToggle.getAttribute('aria-label')) === `Pin ${PINNED}`, 'PR the pin toggle keeps one name ("Pin <name>") and says its state with aria-pressed', `${await pinToggle.getAttribute('aria-pressed')} ${await pinToggle.getAttribute('aria-label')}`)
  check((await T('tile-pinned-glyph').count()) === 0 && (await T('tile-run').count()) === 0, 'PR no pin glyph and no tile-run')
  await page.mouse.move(1, 1)
  const edgeOf = (name) => tileOf(name).evaluate((el) => getComputedStyle(el).borderTopColor + '|' + getComputedStyle(el).backgroundImage)
  const pinEdge = await edgeOf(PINNED)
  const plainEdge = await edgeOf(WAIT)
  check(pinEdge !== plainEdge, 'PR a pinned tile draws an accent edge an unpinned tile does not', `${pinEdge} vs ${plainEdge}`)
  check((await T('dash-resume-row').count()) === 0, 'WK a pinned project with no runs is not a Pick up row (Pick up lists runs only)')
  check(!!(await until(async () => (await text('home-target')).includes(PINNED), 5000)), 'BR the ask box starts on the pinned project (the old Continue button\'s job)', await text('home-target'))

  // Customise: entry, bar, controls, empty rows, full width.
  const customise = T('dash-customise')
  check((await customise.getAttribute('aria-expanded')) === 'false', 'A21 dash-customise starts collapsed (aria-expanded=false)')
  await customise.click()
  await T('dash-customise-bar').waitFor({ timeout: t(5000) })
  check((await customise.getAttribute('aria-expanded')) === 'true' && clean(await customise.innerText()) === 'Done', 'A21 Customise becomes Done with aria-expanded=true')
  check((await slotOrder()).join() === DEFAULT_ORDER.join(), 'CU customise lists all six arrangeable sections in the default order', (await slotOrder()).join())
  const states = await page.locator('[data-testid=dash-section]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-section'), e.getAttribute('data-state')])))
  check(states.projects === 'shown' && ['week', 'pickup', 'upnext', 'todos'].every((id) => states[id] === 'empty') && !('now' in states), 'EM empty sections show as empty rows only while customising', JSON.stringify(states))
  check(/Up next: nothing to show right now\./.test(clean(await page.locator('[data-testid=dash-section][data-section=upnext]').innerText())), 'EM an empty section reads "Up next: nothing to show right now." in customise mode')
  check((await page.locator('[data-testid=dash-section-controls][data-section=now], [data-testid=dash-section-controls][data-section=needs]').count()) === 0 && (await page.locator('[data-testid=dash-section-controls]').count()) === DEFAULT_ORDER.length, 'CU Needs you and Working now have no controls (the six arrangeable sections do)', String(await page.locator('[data-testid=dash-section-controls]').count()))
  const focusPick = await page.getByRole('radiogroup', { name: 'Lead figure in Your week' }).first().innerText().catch(() => '')
  check(/Spend/.test(focusPick) && /Runs/.test(focusPick) && /Agent time/.test(focusPick) && /Decisions/.test(focusPick), 'CU Customise offers the focus figure choice (Spend, Runs, Agent time, Decisions)', clean(focusPick))
  // The group has a visible caption, and a figure Your week does not draw is disabled with its reason in view (no runs carry decision counts yet).
  const leadCaption = clean(await T('dash-lead-caption').innerText().catch(() => ''))
  check(leadCaption === 'Lead figure in Your week' && (await T('dash-lead-caption').isVisible()), 'CU the focus figure group has the visible caption "Lead figure in Your week"', leadCaption)
  check((await page.getByRole('radio', { name: 'Decisions' }).isDisabled()) && (await T('dash-lead-reason').isVisible()) && /no run this week has decision counts/.test(await T('dash-lead-reason').innerText()), 'CU Decisions is disabled with its reason while no run carries decision counts', clean(await T('dash-lead-reason').innerText().catch(() => '')))
  check(!(await page.getByRole('radio', { name: 'Spend' }).isDisabled()) && !(await page.getByRole('radio', { name: 'Runs' }).isDisabled()) && !(await page.getByRole('radio', { name: 'Agent time' }).isDisabled()), 'CU the figures Your week draws stay selectable')
  const widths = await page.locator('[data-testid=dash-section]').evaluateAll((els) => els.map((e) => [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().width), e.getAttribute('data-span')]))
  check(widths.every((w) => w[0] === widths[0][0] && w[1] === widths[0][1] && w[2] === '12'), 'A22 in customise mode every section takes the full row at 1600x1000', JSON.stringify(widths))
  // Pin toggle on a tile, in customise mode.
  const pinBtn = tileOf(WAIT).locator('[data-testid=project-tile-pin]')
  check((await pinBtn.getAttribute('aria-pressed')) === 'false', 'PR the pin toggle is aria-pressed=false while unpinned')
  // Keyboard: the pin is the next Tab stop after the tile's Open button.
  await tileOf(WAIT).locator('[data-testid=project-tile-main]').focus()
  await page.keyboard.press('Tab')
  check((await activeInfo()).testid === 'project-tile-pin', 'PR the pin toggle is the next Tab stop after the tile Open button', JSON.stringify(await activeInfo()))
  await page.keyboard.press('Enter')
  await sleep(300)
  check((await liveHas(`Pinned ${WAIT}.`)) && (await pinBtn.getAttribute('aria-pressed')) === 'true' && (await pinBtn.getAttribute('aria-label')) === `Pin ${WAIT}`, 'PR Enter on the pin toggle pins, announces and keeps its name', await live())
  check((await liveMatch(/It is pin 2 of 2\./)), 'PR the announcement says where a second pin went', await live())
  check((await layoutOf())?.pinned?.join() === `${pinId},${waitId}`, 'A20 pins are stored in the order they were pinned', JSON.stringify((await layoutOf())?.pinned))
  await until(async () => (await activeInfo()).testid === 'project-tile-pin', 5000, 50)
  check(((await activeInfo()).testid === 'project-tile-pin'), 'A20 focus stays on the pin toggle after pinning', JSON.stringify(await activeInfo()))

  // The focus a pin hands back runs two animation frames later. A busy or throttled window (the macOS CI runner: the focus
  // landed on the pin after the check had moved on to Move up) runs those frames late; the person has moved on by then and
  // must not be pulled back. Hold the frames for a second, unpin, move to Move up, wait the frames out, pin again.
  await page.evaluate(() => {
    const real = window.requestAnimationFrame.bind(window)
    window.__realRaf = real
    window.requestAnimationFrame = (cb) => real(() => void setTimeout(() => real(cb), 1000))
  })
  await pinBtn.focus()
  await page.keyboard.press('Enter')
  await ctl('week', 'dash-section-up').focus()
  await sleep(2600)
  const lateFocus = await activeInfo()
  check(lateFocus.testid === 'dash-section-up' && lateFocus.section === 'week', 'PR a pin\'s late focus hand-back does not pull focus off the control the person moved to', JSON.stringify(lateFocus))
  await page.evaluate(() => {
    window.requestAnimationFrame = window.__realRaf
  })
  await pinBtn.focus()
  await page.keyboard.press('Enter')
  await sleep(300)
  check((await layoutOf())?.pinned?.join() === `${pinId},${waitId}`, 'PR the pin is back after the late-focus check', JSON.stringify((await layoutOf())?.pinned))

  // Keyboard-only path: Tab from the Customise button to Reset, then the first section's controls.
  await customise.focus()
  const tabPath = []
  for (let i = 0; i < 28; i++) {
    await page.keyboard.press('Tab')
    const a = await activeInfo()
    tabPath.push(`${a.testid}${a.section ? `@${a.section}` : ''}`)
    if (a.testid === 'dash-section-hide') break
  }
  check(tabPath.includes('dash-customise-reset') && tabPath.slice(-3).join() === 'dash-section-up@week,dash-section-down@week,dash-section-hide@week', 'CU Tab reaches Reset layout, then each section\'s up, down, Hide in order', tabPath.join(' > '))
  // The first section's up button is aria-disabled at the top: Enter announces and keeps focus.
  await ctl('week', 'dash-section-up').focus()
  check((await ctl('week', 'dash-section-up').getAttribute('aria-disabled')) === 'true' && (await ctl('week', 'dash-section-up').getAttribute('disabled')) === null, 'CU the first section\'s Move up is aria-disabled (not disabled)')
  await page.keyboard.press('Enter')
  await sleep(300)
  check((await liveHas('Your week is already first.')) && (await activeInfo()).testid === 'dash-section-up', 'CU at the top, Move up says "is already first." and keeps focus', `${await live()} ${JSON.stringify(await activeInfo())}`)
  await ctl('projects', 'dash-section-down').focus()
  await page.keyboard.press('Enter')
  await sleep(300)
  check((await ctl('projects', 'dash-section-down').getAttribute('aria-disabled')) === 'true' && (await liveHas('Projects is already last.')), 'CU at the bottom, Move down says "is already last."', await live())
  // Move down: focus stays on the pressed button.
  await ctl('week', 'dash-section-down').focus()
  await page.keyboard.press('Enter')
  await sleep(400)
  let ai = await activeInfo()
  check((await slotOrder()).join() === 'commits,week,pickup,todos,upnext,projects', 'CU Move down moves the section one place', (await slotOrder()).join())
  check(ai.testid === 'dash-section-down' && ai.section === 'week', 'CU after Move down focus stays on the pressed button', JSON.stringify(ai))
  check((await liveHas('Your week moved down. Position 2 of 6.')), 'CU Move down announces "moved down. Position 2 of 6."', await live())
  await ctl('week', 'dash-section-up').focus()
  await page.keyboard.press('Enter')
  await sleep(400)
  ai = await activeInfo()
  check((await slotOrder()).join() === DEFAULT_ORDER.join() && ai.testid === 'dash-section-up' && ai.section === 'week', 'CU Move up restores the order and keeps focus on the pressed button', `${(await slotOrder()).join()} ${JSON.stringify(ai)}`)
  check((await liveHas('moved up. Position 1 of 6.')), 'CU Move up announces "moved up. Position 1 of 6."', await live())
  check((await page.locator('[data-testid=dash-section][data-section=week].motion-ring').count()) <= 1, 'a moved section carries at most one ring')
  // Hide and Show move focus to each other.
  await ctl('upnext', 'dash-section-hide').focus()
  await page.keyboard.press('Enter')
  await sleep(400)
  ai = await activeInfo()
  check(ai.testid === 'dash-section-show' && ai.section === 'upnext', 'CU Hide moves focus to that section\'s Show', JSON.stringify(ai))
  check((await liveHas('Up next hidden.')) && (await page.locator('[data-testid=dash-section][data-section=upnext]').getAttribute('data-state')) === 'hidden', 'CU Hide announces "Up next hidden." and collapses the section', await live())
  check(/Up next, hidden/.test(clean(await page.locator('[data-testid=dash-section][data-section=upnext]').innerText())), 'CU a hidden section reads "Up next, hidden"')
  check((await layoutOf())?.hidden?.join() === 'upnext', 'CU the hidden list is stored')
  await page.keyboard.press('Enter')
  await sleep(400)
  ai = await activeInfo()
  check(ai.testid === 'dash-section-hide' && ai.section === 'upnext' && (await liveHas('Up next shown.')), 'CU Show moves focus back to Hide and announces "Up next shown."', `${JSON.stringify(ai)} ${await live()}`)
  // The focus figure: a radio group; the choice is stored and announced.
  await page.getByRole('radio', { name: 'Runs' }).check({ force: true })
  await sleep(300)
  check((await layoutOf())?.focus === 'runs' && (await liveHas('Your week now leads with runs.')), 'CU choosing the Runs focus figure stores it and announces', `${JSON.stringify(await layoutOf())} ${await live()}`)
  await page.getByRole('radio', { name: 'Spend' }).check({ force: true })
  await sleep(200)
  // Esc leaves customise mode and returns focus to the Customise button.
  await page.keyboard.press('Escape')
  await sleep(300)
  check((await customise.getAttribute('aria-expanded')) === 'false' && (await T('dash-customise-bar').count()) === 0, 'A21 Esc leaves customise mode', String(await customise.getAttribute('aria-expanded')))
  await until(async () => (await activeInfo()).testid === 'dash-customise', 5000, 50)
  check((await activeInfo()).testid === 'dash-customise', 'A21 Esc returns focus to dash-customise', JSON.stringify(await activeInfo()))
  check((await T('dash-section-controls').count()) === 0, 'A21 the control rows go with customise mode')
  // Reset restores order and hidden and keeps pins; focus stays on Reset.
  await customise.click()
  await ctl('projects', 'dash-section-up').click()
  await ctl('week', 'dash-section-hide').click()
  await page.getByRole('radio', { name: 'Agent time' }).check({ force: true })
  await sleep(300)
  const messy = await layoutOf()
  check(messy?.order?.join() === 'week,commits,pickup,todos,projects,upnext' && messy?.hidden?.join() === 'week' && messy?.focus === 'time', 'CU a move, a hide and a focus figure are stored', JSON.stringify(messy))
  await T('dash-customise-reset').click()
  await sleep(300)
  const reset = await layoutOf()
  check(reset?.order?.join() === DEFAULT_ORDER.join() && reset?.hidden?.length === 0 && reset?.focus === 'spend' && reset?.pinned?.join() === `${pinId},${waitId}`, 'CU Reset layout restores order, hidden and the focus figure and keeps pins', JSON.stringify(reset))
  await until(async () => (await activeInfo()).testid === 'dash-customise-reset', 5000, 50)
  check((await activeInfo()).testid === 'dash-customise-reset' && (await liveHas('Layout reset to the default.')), 'CU Reset layout keeps focus on itself and announces', `${JSON.stringify(await activeInfo())} ${await live()}`)
  // Reload keeps the layout, the focus figure and Pause motion.
  await ctl('projects', 'dash-section-up').click()
  await ctl('upnext', 'dash-section-hide').click()
  // Decisions cannot be picked while no run carries decision counts (it is disabled), so the stored choice is written directly.
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), focus: 'decisions' })), LAYOUT_KEY)
  await sleep(300)
  await page.reload()
  await page.waitForSelector('#sidebar', { timeout: t(60_000) })
  await gotoProjects(page)
  await T('dash-customise').click()
  await T('dash-customise-bar').waitFor({ timeout: t(5000) })
  check((await slotOrder()).join() === 'week,commits,pickup,todos,projects,upnext' && (await page.locator('[data-testid=dash-section][data-section=upnext]').getAttribute('data-state')) === 'hidden', 'CU a reload keeps the order and the hidden section', (await slotOrder()).join())
  check(await page.getByRole('radio', { name: 'Decisions' }).isChecked(), 'CU a reload keeps the focus figure (Decisions)')
  await T('dash-customise-reset').click()
  await T('dash-customise').click()
  check(!!(await until(async () => (await T('dash-customise-bar').count()) === 0, 5000, 50)), 'CU Done leaves customise mode')
  // All seven hidden, customise closed: one quiet line and a button that opens customise.
  await T('dash-customise').click()
  await T('dash-customise-bar').waitFor({ timeout: t(5000) })
  for (const id of DEFAULT_ORDER) {
    const hide = ctl(id, 'dash-section-hide')
    if ((await hide.count()) > 0) await hide.click()
  }
  check(!!(await until(async () => ((await layoutOf())?.hidden ?? []).length === DEFAULT_ORDER.length, 5000, 50)), 'CU all six sections can be hidden', JSON.stringify((await layoutOf())?.hidden))
  await T('dash-customise').click()
  check(!!(await until(async () => (await T('dash-customise-bar').count()) === 0 && (await visible('[data-testid=dash-all-hidden]')), 5000, 50)), 'A21 with all six hidden and customise closed "All sections are hidden." shows')
  check(/^All sections are hidden\./.test(await text('dash-all-hidden')) && (await visible('[data-testid=dash-all-hidden-show]')), 'A21 the line has a Show sections button', await text('dash-all-hidden'))
  await T('dash-all-hidden-show').click()
  check(!!(await until(async () => (await T('dash-customise-bar').count()) === 1 && (await T('dash-all-hidden').count()) === 0, 5000, 50)), 'A21 Show sections opens customise mode and the line goes')
  check(!!(await until(async () => (await activeInfo()).testid === 'dash-customise', 5000, 50)), 'A21 Show sections moves focus to the Customise (Done) button', JSON.stringify(await activeInfo()))
  await T('dash-customise-reset').click()
  await T('dash-customise').click()
  await until(async () => (await T('dash-customise-bar').count()) === 0, 5000, 50)
  // Corrupt storage loads a valid layout and raises no error.
  const errorsBefore = pageErrors.length
  const corrupt = [
    ['a string', '"x"', DEFAULT_ORDER.join()],
    ['a wrong version', '{"v":3,"order":["projects"]}', DEFAULT_ORDER.join()],
    ['not JSON', 'not json{', DEFAULT_ORDER.join()],
    ['unknown and duplicate ids', '{"v":2,"order":["upnext","bogus","upnext","projects"],"hidden":["nope","upnext","upnext"],"pinned":[7,"x","x"]}', null],
    ['a version 1 layout in the old default order', '{"v":1,"order":["resume","today","working","week","engagements","projects"],"hidden":[],"pinned":[]}', DEFAULT_ORDER.join()],
    ['a version 1 layout with its own order', '{"v":1,"order":["projects","resume","today","working","week","engagements"],"hidden":["working","week"],"pinned":[]}', null]
  ]
  for (const [label, raw, want] of corrupt) {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [LAYOUT_KEY, raw])
    await page.reload()
    await page.waitForSelector('#sidebar', { timeout: t(60_000) })
    await gotoProjects(page)
    await T('dash-customise').click()
    await T('dash-customise-bar').waitFor({ timeout: t(5000) })
    const order = await slotOrder()
    const valid = order.length === DEFAULT_ORDER.length && new Set(order).size === DEFAULT_ORDER.length && order.every((o) => DEFAULT_ORDER.includes(o))
    check(valid && (want === null || order.join() === want), `A21 corrupt storage (${label}) loads a valid layout`, order.join())
    await T('dash-customise').click()
  }
  check(pageErrors.length === errorsBefore, 'A21 corrupt storage raises no page error', pageErrors.slice(errorsBefore).join(' | '))
  await page.evaluate((k) => localStorage.removeItem(k), LAYOUT_KEY)
  await page.reload()
  await page.waitForSelector('#sidebar', { timeout: t(60_000) })
  await gotoProjects(page)
  // Re-pin: the default layout held no pins; the rest of the run needs the pinned project first.
  await tileOf(PINNED).locator('[data-testid=project-tile-more]').click()
  await T('project-tile-pin-item').click()
  await sleep(400)
  check((await page.locator('[data-testid=project-tile]').first().getAttribute('data-name')) === PINNED, 'A20 the project is pinned again after the storage tests')

  // ---------------------------------------------------------------- Runs: a permission card, a deep tree, a schedule proposal
  await openProject(page, WAIT)
  await startRun('First task')
  await page.locator('[data-testid=decisions] article.decision-card[data-kind="permission"]').first().waitFor({ timeout: t(20_000) })
  await openProject(page, BUSY)
  // The deep tree plays 12 steps at the script's pace (400 ms: about 5 s end to end). A slow runner needs longer than that
  // between "Send" and the Home page drawing its rows, and the band then shows the tree already settled and folded
  // ("3 done", run Idle). The script is read per run, so this run plays at 2 s a step (the working agents stay up for
  // about 20 s) and the pace goes back once its agents are on the page.
  fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 2000 }))
  await startRun('Deep tree [mock:deep-tree]')
  // While the tree runs: its row in Working now (one row per run; the per-agent strip is the row's tooltip, Main.md).
  await gotoProjects(page)
  const workingEarly = await until(async () => (await page.locator('[data-testid=dash-now] [data-testid=dash-running-row][data-group=working]').count()) >= 1, 15_000, 150)
  check(
    !!workingEarly,
    'RN Working now lists the deep tree run as working while it runs',
    workingEarly
      ? ''
      : JSON.stringify(
          await page.evaluate(() => ({
            runs: [...document.querySelectorAll('[data-testid=dash-now] [data-testid=dash-running-row]')].map((r) => `${r.getAttribute('data-status')}/${r.getAttribute('data-group')}`),
            text: (document.querySelector('[data-testid=dash-now]')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 300)
          }))
        )
  )
  // The run has started (its agents are on the page), so the adapter has read the script: back to the usual pace.
  fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 400 }))
  const rowFacts = await page.locator('[data-testid=dash-now] [data-testid=dash-running-row]').first().evaluate((r) => ({
    tag: r.tagName,
    title: r.querySelector('.ui-row-title')?.textContent ?? '',
    meta: r.querySelector('.ui-row-meta')?.textContent ?? '',
    tip: r.getAttribute('title') ?? '',
    name: r.getAttribute('aria-label') ?? '',
    elapsed: r.querySelector('.hp-mono')?.textContent ?? ''
  }))
  check(rowFacts.tag === 'BUTTON' && rowFacts.title.length > 0 && rowFacts.meta.includes(' · ') && /\d/.test(rowFacts.elapsed) && rowFacts.name.length > rowFacts.title.length, 'RN a Working now row is one button: title, project and activity, elapsed time, a full accessible name', JSON.stringify(rowFacts))
  // Pause motion lives in the Customise bar now (OPEN-QUESTIONS 50).
  await T('dash-customise').click()
  await T('dash-customise-bar').waitFor({ timeout: t(5000) })
  check((await T('dash-pause-motion').getAttribute('aria-pressed')) === 'false' && (await page.locator('.hp-page[data-motion-paused]').count()) === 0, 'BR Pause motion (in Customise) starts unpressed and the page is not marked paused')
  const loops = () =>
    page.evaluate(() => ({
      infinite: document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming?.().iterations === Infinity && !!a.effect?.target?.closest?.('[data-testid=dashboard]')).length
    }))
  const loopsNormal = await loops()
  log(`MO (control) looping animations with motion on: ${JSON.stringify(loopsNormal)}`)
  await T('dash-pause-motion').click()
  await sleep(300)
  const loopsPaused = await loops()
  check((await T('dash-pause-motion').getAttribute('aria-pressed')) === 'true' && (await page.locator('.hp-page[data-motion-paused]').count()) === 1 && clean(await text('dash-pause-motion')) === 'Pause motion', 'BR Pause motion pressed: aria-pressed true, the name stays "Pause motion" and the page carries data-motion-paused')
  check(loopsPaused.infinite === 0, 'MO Pause motion stops every looping animation on Home', JSON.stringify(loopsPaused))
  check((await layoutOf())?.motionPaused === true, 'BR Pause motion is saved in the layout', JSON.stringify(await layoutOf()))
  check((await liveHas('Motion paused.')), 'BR Pause motion announces "Motion paused."', await live())
  await T('dash-pause-motion').click()
  await sleep(300)
  check((await T('dash-pause-motion').getAttribute('aria-pressed')) === 'false' && (await page.locator('.hp-page[data-motion-paused]').count()) === 0, 'BR Pause motion pressed again resumes the page')
  await T('dash-customise').click()
  await until(async () => (await T('dash-customise-bar').count()) === 0, 5000, 50)
  // Reduced motion (Appearance), then the OS switch: no looping animation runs on Home.
  await setAppearance({ reduceMotion: 'on' })
  const loopsReduced = await loops()
  check(loopsReduced.infinite === 0, 'MO reduced motion: no infinite animation runs on Home', JSON.stringify(loopsReduced))
  await setAppearance({ reduceMotion: 'system' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await sleep(500)
  const loopsOs = await loops()
  check(loopsOs.infinite === 0, 'MO prefers-reduced-motion: no infinite animation runs on Home', JSON.stringify(loopsOs))
  await page.emulateMedia({ reducedMotion: null })
  const schedProject = await createProject(page, { path: repoS, name: SCHED })
  check(!!schedProject, 'fourth project created for the schedule proposal')
  await openProject(page, SCHED)
  await startRun('Please schedule a check [mock:schedule]')
  await page.locator('[data-testid=decisions] article.decision-card').first().waitFor({ timeout: t(20_000) })

  // Today's data: a schedule due later, open and done to-dos, one assistant to-do from a Chat run.
  const later = await page.evaluate(() => {
    const d = new Date(Date.now() + 20 * 60_000)
    const sameDay = d.getDate() === new Date().getDate()
    return { sameDay, time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
  })
  // Up next lists the next firing whatever the day, so a daily schedule 20 minutes ahead always shows (it may wrap past midnight).
  const scheduleId = await page.evaluate(([pid, time]) => window.orgai.schedules.save({ name: 'E2E dash check', prompt: 'Nothing.', target: { kind: 'team', projectId: pid }, timing: { kind: 'daily', time }, enabled: true }).then((s) => s.id), [pinId, later.time])
  const LONG_TITLE = 'Prepare the quarterly planning document with the budget notes and the hiring plan and the risks and send it to the whole leadership group before the end of the month'
  await page.evaluate(
    async ([pid, long]) => {
      await window.orgai.todos.save({ scope: { kind: 'project', projectId: pid }, title: 'Draft the project brief' })
      await window.orgai.todos.save({ scope: { kind: 'chat' }, title: long })
      const done = await window.orgai.todos.save({ scope: { kind: 'chat' }, title: 'Already finished thing' })
      await window.orgai.todos.save({ id: done.id, scope: { kind: 'chat' }, status: 'done' })
    },
    [pinId, LONG_TITLE]
  )
  let chatTodo = false
  try {
    await app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.click(), 'ask-about-orgai')
    const field = page.locator('[data-testid=assistant-start-quick] .composer textarea')
    await field.waitFor({ timeout: t(10_000) })
    await field.fill('Please remember this [mock:todo]')
    await field.press('Enter')
    chatTodo = !!(await until(async () => (await store({ kind: 'chat' })).some((i) => i.createdBy === 'agent'), 30_000))
    await endSession(page)
  } catch (e) {
    log('chat to-do run failed:', e.message.slice(0, 160))
  }
  check(chatTodo, 'A14 [mock:todo] in a Chat run adds an assistant to-do')

  await gotoProjects(page)
  await T('dash-needs-row').first().waitFor({ timeout: t(15_000) })

  // ---------------------------------------------------------------- A8 / A10 / A11 Waiting on you, band and tiles
  // Rows drawn plus "Show N more" are every open decision; the heading's count span and the Briefing's sentence say the same number.
  const rows = await T('dash-needs-row').count()
  const bell = await bellCount()
  const moreN = Number(/(\d+)/.exec(await text('dash-needs-more').catch(() => ''))?.[1] ?? 0)
  const countN = Number(/^(\d+)$/.exec(await text('dash-needs-count'))?.[1] ?? -1)
  check(rows >= 2 && rows + moreN === bell, 'NY dash-needs-row count (plus Show N more) equals the sidebar bell count', `${rows} + ${moreN} vs ${bell}`)
  check(countN === bell, 'NY the Needs you count is the bell count', `${await text('dash-needs-count')} vs ${bell}`)
  check(new RegExp(`(^| )${bell} decisions? needs? you\\.`).test(await briefText()), 'NY the Briefing status sentence says the same decision count', await briefText())
  const kinds = await needsKinds()
  check(kinds.includes('permission') && kinds.length >= 2 && new Set(kinds).size >= 2, 'A10 two kinds of decision wait (permission and the schedule proposal)', kinds.join())
  check(weightsAscend(kinds), 'A10 Waiting on you is ordered by kind weight (permission before proposal)', kinds.join())
  const keysBefore = await needsKeys()
  await sleep(2500)
  check((await needsKeys()).join('|') === keysBefore.join('|'), 'A10 a row does not move while other events arrive', `${keysBefore.join('|')} -> ${(await needsKeys()).join('|')}`)
  check((await visible('[data-testid=dash-open-inbox]')) && (await T('dash-open-inbox').innerText()).trim() === 'Open all', 'HM with decisions waiting Needs you offers Open all')
  check(/^\d+$/.test(await text('dash-now-totals')) && Number(await text('dash-now-totals')) >= 1, 'HM Working now counts its runs', await text('dash-now-totals'))
  check((await T('home-empty-now').count()) === 0, 'HM with a run open Working now shows no quiet state')
  check((await text('dash-needs-you')).startsWith('Needs you'), 'NY the card is called "Needs you"', (await text('dash-needs-you')).slice(0, 40))
  check((await page.locator('[data-testid=dash-needs-you]').evaluate((el) => !el.closest('[data-testid=dash-section]'))) && (await page.locator('[data-testid=dash-now]').evaluate((el) => !el.closest('[data-testid=dash-section]'))), 'NY Needs you and Working now are fixed regions outside the arrangeable slots')
  const present = await page.evaluate(() => ['dash-needs-you', 'dash-now', 'dash-stat', 'dash-todos'].filter((id) => !!document.querySelector(`[data-testid="${id}"]`)))
  check(present.length === 4, 'EM with data Needs you, Working now, Your week and To-dos render', JSON.stringify(present))
  // Pick up lists ended and paused runs only (the stopped Chat run may be there); a run that is still live is Right now's.
  const liveProjects = [waitId, busy?.id, schedProject?.id]
  const pickProjects = await T('dash-resume-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-project')))
  check(!pickProjects.some((p) => liveProjects.includes(p)), 'WK Pick up never lists a run that is still live (those are in Right now)', JSON.stringify(pickProjects))
  await checkHeadings('with data at 1600x1000')
  // Right now.
  check((await page.locator('[data-testid=dash-now] [data-testid=dash-running-row][data-status]').count()) >= 1, 'RN a live run appears in Right now (dash-now > dash-running-row)')
  check((await T('dash-now-empty').count()) === 0, 'RN there is no dash-now-empty while runs are live')
  check((await text('dash-now')).startsWith('Working now'), 'RN the band is called "Working now"', (await text('dash-now')).slice(0, 30))
  const runIds = await T('dash-running-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-run')))
  check(new Set(runIds).size === runIds.length, 'each run appears once in the band', JSON.stringify(runIds))
  const waitGroup = page.locator(`[data-testid=dash-now] [data-testid=dash-running-row][data-project="${waitId}"]`)
  const needsMarked = await page.locator(`[data-testid=dash-now] [data-testid=dash-running-row][data-project="${waitId}"][data-needs]`).first().waitFor({ timeout: t(5000) }).then(() => true, () => false)
  check(needsMarked && (await waitGroup.count()) === 1, 'A11 the waiting run is one Working now row marked data-needs')
  const waitBand = clean(await waitGroup.innerText().catch(() => ''))
  check(/Waiting on you/.test(waitBand) && !/\bcd /.test(waitBand), 'A11 the band run says "Waiting on you" and carries no raw command', waitBand)
  const bandText = await text('dash-now')
  check(!/\bcd /.test(bandText), 'A11 no band text contains the mock command', bandText.slice(0, 200))
  const tilesText = clean(await page.locator('[data-testid=dash-projects]').innerText())
  check(!/\bcd /.test(tilesText) && (await T('tile-run').count()) === 0, 'A11 no project tile text contains the mock command and no tile has tile-run')
  // Tiles.
  const tiles = await page.locator('[data-testid=project-tile]').evaluateAll((els) => els.map((e) => e.getAttribute('data-name')))
  // Pinned first, then by last activity (newest run start first); a decision never reshuffles the tiles.
  check(tiles.join('|') === [PINNED, SCHED, BUSY, WAIT].join('|'), 'PR the pinned tile is first, then the projects by newest run (a decision never reorders them)', JSON.stringify(tiles))
  const tileText = clean(await tileOf(WAIT).innerText())
  const waitName = (await tileOf(WAIT).locator('[data-testid=project-tile-main]').getAttribute('aria-label')) ?? ''
  check(/Needs you/.test(tileText) && /\b1 decision waiting\b/.test(waitName), 'A11 the waiting tile says "Needs you" and its Open name the count ("1 decision waiting")', `${tileText} / ${waitName}`)
  const team = await tileOf(BUSY).evaluate((li) => ({ kind: li.querySelector('[data-testid=tile-kind]')?.textContent ?? '', name: li.querySelector('[data-testid=project-tile-main]')?.getAttribute('aria-label') ?? '' }))
  check(/· 4 roles$/.test(team.kind.trim()), 'the deep-tree project tile says "4 roles" in its kind line', team.kind)
  check(/team of 4: [^,]+, [^,]+, [^,]+ and 1 more/.test(team.name), 'the Open name says "team of 4: ..."', team.name)
  const folder = tileOf(WAIT).locator('[data-testid=tile-folder]')
  check((await folder.count()) === 1 && ((await folder.getAttribute('title')) ?? '').length > clean(await folder.innerText()).length, 'the tile folder is a name with the full path as its title')
  await page.mouse.move(1, 1)
  await sleep(200)
  const bgs = await page.evaluate(([w, b]) => {
    const bg = (name) => {
      const li = document.querySelector(`[data-testid=project-tile][data-name="${name}"]`)
      return li ? { state: li.getAttribute('data-state'), bg: getComputedStyle(li).backgroundColor, img: getComputedStyle(li).backgroundImage } : null
    }
    return { wait: bg(w), busy: bg(b) }
  }, [WAIT, BUSY])
  check(bgs.wait?.state === 'decisions' && bgs.wait.bg === bgs.busy?.bg && bgs.wait.img === 'none', 'a [data-state=decisions] tile has no amber background (one tinted block)', JSON.stringify(bgs))
  check((await tileOf(WAIT).locator(':scope > .hp-tile-tools [data-testid=project-tile-more]').count()) === 1, 'More sits in the tile\'s corner tools, a direct child of the tile li')
  // Waiting rows: permission rows offer Allow once and Deny, never a wider scope.
  const permRow = page.locator('[data-testid=dash-needs-row][data-kind=permission]').first()
  check((await permRow.getAttribute('data-inline')) === 'allow', 'a short permission row offers inline Allow', String(await permRow.getAttribute('data-inline')))
  check((await permRow.locator('[data-testid=dash-needs-allow]').count()) === 1 && (await permRow.locator('[data-testid=dash-needs-deny]').count()) === 1, 'the permission row has Allow once and Deny')
  const dashText = await T('dashboard').innerText()
  check(!/Allow for session|Always allow/i.test(dashText), 'A8 the Dashboard never offers Allow for session or Always allow')
  check((await T('tile-chip').count()) === 0, 'no tile chip shows when nothing is pending')
  // The setup line is one quiet button in the Briefing; its rows live in a popover (only drawn when something needs setting up).
  if (await T('dash-setup-line').count()) {
    check((await T('dash-setup').count()) === 0, 'BR the setup rows stay in the popover until the line is opened')
    await T('dash-setup-line').click()
    await T('dash-setup').waitFor({ timeout: t(5000) })
    const setupKinds = await T('dash-setup-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-kind')))
    const lineText = clean(await text('dash-setup-line'))
    check(setupKinds.length >= 1 && new RegExp(`^${setupKinds.length} things? to set up`).test(lineText), 'BR the setup line counts the rows its popover holds', `${lineText} / ${setupKinds.length}`)
    check((await T('dash-setup-action').first().getAttribute('aria-label')) !== null && (await T('dash-setup-action').count()) === setupKinds.length, 'BR every setup row has an action named with its line')
    await page.keyboard.press('Escape')
    await T('dash-setup').waitFor({ state: 'detached', timeout: t(5000) }).catch(() => {})
    check((await T('dash-setup').count()) === 0 && (await activeInfo()).testid === 'dash-setup-line', 'BR Esc closes the setup popover and returns focus to the line', JSON.stringify(await activeInfo()))
  } else log('note: no setup rows on this machine, so the setup line is not drawn (it only exists when something needs setting up)')
  check((await T('plan-gauges').count()) === 0 && (await T('plan-gauge').count()) === 0, 'BR plan gauges are absent under the mock adapter')
  const removed = await page.evaluate((ids) => ids.filter((id) => document.querySelector(`[data-testid="${id}"]`)), REMOVED_IDS)
  check(removed.length === 0, 'the removed test ids are not on the page', removed.join())
  await checkBrief('with decisions waiting')
  const brief1 = await briefText()
  check(/(^| )2 decisions need you\./.test(brief1) && (brief1.match(/\./g) ?? []).length <= 3, 'BR the visible status sentence says the decisions and stays short', brief1)
  const workingNow = await page.locator('[data-testid=dash-running-row][data-group=working]').count()
  check(workingNow > 0 ? /agents? (is|are) working in \d+ runs?\./.test(brief1) : !/working in/.test(brief1), 'BR the status sentence says what is working, and only when something is', `${workingNow} working: ${brief1}`)
  const statusAttn = await page.locator('[data-testid=dash-greeting-brief] .hp-attn').innerText().catch(() => '')
  check(/decisions? need you/.test(statusAttn), 'BR the decision sentence is the one emphasised part of the status', statusAttn)

  // ---------------------------------------------------------------- A14 Today
  const todosSection = T('dash-todos')
  await todosSection.waitFor({ timeout: t(10_000) })
  check((await todosSection.locator('h2').innerText()).trim() === 'To-dos', 'WK the to-do section is called "To-dos" (own section, not part of Up next)')
  const todoRows = await T('dash-today-todo').evaluateAll((els) => els.map((e) => e.textContent ?? ''))
  check(todoRows.length >= 2 && !todoRows.some((t) => /Already finished thing/.test(t)), 'WK open to-dos from two lists show and a done to-do never does', JSON.stringify(todoRows).slice(0, 300))
  check((await todosSection.locator('[data-testid=dash-today-todo]').count()) === todoRows.length && (await T('dash-upnext').locator('[data-testid=dash-today-todo]').count()) === 0, 'WK the to-do rows live inside dash-todos, not inside Up next')
  const todayTodos = clean(await T('dash-today-todos').evaluate((el) => el.textContent ?? ''))
  check(/Draft the project brief/.test(todayTodos) && todayTodos.includes(PINNED), 'WK a to-do row names its list (for screen readers; the badge says it)', todayTodos.slice(0, 200))
  if (chatTodo) check(/Added by an assistant/.test(todayTodos), 'WK an assistant-added to-do says "Added by an assistant"', todayTodos.slice(0, 300))
  const longRow = page.locator('[data-testid=dash-today-todo]', { has: page.locator('.ui-row-title', { hasText: 'Prepare the quarterly planning' }) })
  const longFacts = await longRow.evaluate((li) => {
    const name = li.querySelector('.ui-row-title')
    const btn = li.querySelector('[data-testid=dash-today-start]')
    return { clipped: name.scrollWidth > name.clientWidth, title: name.getAttribute('title') === name.textContent, btnInside: btn.getBoundingClientRect().right <= li.getBoundingClientRect().right + 1 }
  })
  check(longFacts.clipped && longFacts.title && longFacts.btnInside, 'A6 a long to-do title clips with an ellipsis and a title and the button stays in its row', JSON.stringify(longFacts))
  {
    // Up next: a firing is a row whose one button is named with its name, day, time, target, kind and how far away it is.
    await T('dash-upnext').waitFor({ timeout: t(10_000) })
    check((await T('dash-upnext').locator('h2').innerText()).trim() === 'Up next', 'WK the schedule section is called "Up next"')
    const sRow = page.locator(`[data-testid=dash-upnext-row][data-id="${scheduleId}"]`)
    const sBtn = sRow.locator('[data-testid=dash-upnext-open]')
    const sText = clean((await sBtn.getAttribute('aria-label').catch(() => '')) ?? '')
    const timeWords = clean(await page.evaluate((t) => { const [h, m] = t.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }, later.time))
    check((await sRow.count()) === 1 && sText.includes(timeWords) && sText.includes('E2E dash check') && sText.includes(PINNED) && /Team run\. In \d+ min\. Open schedule$/.test(sText), 'WK Up next shows the firing with its time, project, kind and how far away it is', `${sText} (wanted ${timeWords})`)
    check(/\d\d:\d\d/.test(clean(await sRow.locator('.hp-mono').innerText())) && (await T('dash-upnext-pause').count()) === 1, 'WK Up next shows the firing time in mono and offers Pause all')
    // Pause all (the Schedules page's own setting): rows give way to one line with the way back.
    await T('dash-upnext-pause').click()
    check(!!(await until(async () => (await T('dash-upnext-paused').count()) === 1, 5000)) && (await T('dash-upnext-row').count()) === 0 && (await T('dash-upnext-pause').count()) === 0, 'WK Pause all swaps the rows for the paused line', await text('dash-upnext'))
    // The pressed button unmounts: focus goes to its counterpart, never to the body.
    check(!!(await until(async () => (await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'dash-upnext-resume', 3000, 50)), 'WK after Pause all focus moves to Resume schedules', String(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName)))
    check(/Schedules are paused\. Nothing starts until you resume them\./.test(await text('dash-upnext-paused')), 'WK the paused line reads "Schedules are paused. Nothing starts until you resume them."')
    check((await page.evaluate(async () => (await window.orgai.settings.get()).schedulesPaused)) === true && (await liveHas('All schedules paused.')), 'WK Pause all saves the same schedulesPaused setting and announces', await live())
    await T('dash-upnext-resume').click()
    check(!!(await until(async () => (await T('dash-upnext-row').count()) === 1, 5000)) && (await T('dash-upnext-paused').count()) === 0, 'WK Resume schedules brings the row back')
    check(!!(await until(async () => (await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'dash-upnext-pause', 3000, 50)), 'WK after Resume schedules focus moves back to Pause all', String(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName)))
    // The row opens its schedule on the Schedules page.
    await sBtn.click()
    const onSchedules = await page.getByRole('heading', { level: 1, name: /Schedules/ }).waitFor({ timeout: t(8000) }).then(() => true, () => false)
    check(onSchedules, 'WK a row opens the Schedules page')
    await gotoProjects(page)
    await setSettings({ schedulesPaused: false })
  }
  // Start session fills the composer and starts no run.
  const runsBefore = (await runsOf(pinId)).length
  const startBtn = page.getByRole('button', { name: 'Start session for Draft the project brief' })
  await startBtn.click()
  await page.locator('.composer textarea').first().waitFor({ timeout: t(10_000) })
  await sleep(500)
  const draft = await page.locator('.composer textarea').first().inputValue()
  check(/Draft the project brief/.test(draft), 'A14 Start session fills the message box with the to-do', draft.slice(0, 120))
  check((await runsOf(pinId)).length === runsBefore, 'A14 Start session starts no run', `${runsBefore} -> ${(await runsOf(pinId)).length}`)
  check((await page.locator('main .topbar h1').first().innerText()).trim() === PINNED, 'A14 Start session opens the project it belongs to')
  check((await activeInfo()).inComposer, 'A14 focus is in the composer after Start session', JSON.stringify(await activeInfo()))
  await gotoProjects(page)

  // ---------------------------------------------------------------- A17 / A18 Your week
  const week = T('dash-week')
  await week.waitFor({ timeout: t(10_000) })
  check((await week.locator('h2').first().innerText()).trim() === 'Your week', 'WK the section is called "Your week"')
  // The stat cards: Spend leads by default, each card is one native button, none of them reads $0.00 or a bare zero cost.
  const cardFacts = await T('dash-stat').evaluateAll((els) =>
    els.map((li) => {
      // The kit's StatTile: a counted figure is drawn aria-hidden with its final text in sr-only beside it.
      const v = li.querySelector('.chart-stat-value')
      const shown = v?.querySelector('[aria-hidden=true]') ?? v
      return { stat: li.getAttribute('data-stat'), focus: li.hasAttribute('data-focus'), buttons: li.querySelectorAll('button, a, [role=button]').length, tag: li.querySelector('button')?.tagName ?? '', name: li.querySelector('button')?.getAttribute('aria-label') ?? '', described: (document.getElementById(li.querySelector('button')?.getAttribute('aria-describedby') ?? '')?.textContent ?? '').trim(), value: shown?.textContent?.trim() ?? '', move: li.querySelector('.chart-delta')?.textContent?.trim() ?? '' }
    })
  )
  check(cardFacts.length >= 3 && cardFacts[0].stat === 'spend' && cardFacts[0].focus && cardFacts.filter((c) => c.focus).length === 1, 'WK the focus figure (Spend by default) leads Your week and is the one marked card', JSON.stringify(cardFacts.map((c) => [c.stat, c.focus])))
  check(cardFacts.every((c) => c.buttons === 1 && c.tag === 'BUTTON' && !/Opens Usage/.test(c.name) && c.name.startsWith(c.stat === 'time' ? 'Agent time' : c.stat[0].toUpperCase() + c.stat.slice(1))), 'WK each stat card is one native button named with its figure and movement only (no instruction in the name)', JSON.stringify(cardFacts.map((c) => c.name)))
  check(cardFacts.every((c) => /^Opens Usage for the same 7 days\./.test(c.described)), 'WK the instruction "Opens Usage for the same 7 days" is each card\'s description (aria-describedby), not its name', JSON.stringify(cardFacts.map((c) => c.described)))
  check(cardFacts.every((c) => c.value.length > 0 && (c.move.length > 0 || !/\d/.test(c.value))) &&!/\$0\.00/.test(cardFacts.map((c) => c.value).join(' ')), 'WK every card has a figure and a movement line and never reads $0.00', JSON.stringify(cardFacts.map((c) => [c.value, c.move])))
  const runsCard = cardFacts.find((c) => c.stat === 'runs')
  const timeCard = cardFacts.find((c) => c.stat === 'time')
  check(Number(runsCard?.value) >= 3, 'WK the Runs card counts the runs of the week', JSON.stringify(runsCard))
  check(/^(\d+h )?\d+m|^\d+s|^Not measured/.test(timeCard?.value ?? ''), 'WK the Agent time card shows a duration or "Not measured"', JSON.stringify(timeCard))
  // Each card opens Usage on Week (the last 7 days): Spend with the Cost metric chosen, Runs with the Runs metric, Agent
  // time on the period alone. App redesign P2: the period is Today / Week / Month / Last month and the metric is the
  // Spend over time card's "Chart shows" control.
  const usageFacts = () =>
    page.evaluate(() => ({
      period: [...document.querySelectorAll('[data-testid=usage-period] input[type=radio]')].find((i) => i.checked)?.parentElement?.textContent?.trim() ?? '',
      pressed: [...document.querySelectorAll('[data-testid=usage-spend-metric] input[type=radio]')].filter((i) => i.checked).map((i) => i.value),
      h1: document.querySelector('[data-testid=usage-view] .ui-top h1')?.textContent?.trim() ?? ''
    }))
  const openCard = async (stat, wantPressed) => {
    await gotoProjects(page)
    await T(`dash-stat-${stat}`).waitFor({ timeout: t(10_000) })
    await T(`dash-stat-${stat}`).click()
    await T('usage-period').waitFor({ timeout: t(15_000) })
    await until(async () => (await usageFacts()).period === 'Week' && (wantPressed === null || (await usageFacts()).pressed.join() === wantPressed), 8000, 100)
    return usageFacts()
  }
  const usTime = await openCard('time', null)
  check(usTime.h1 === 'Usage' && usTime.period === 'Week', 'WK the Agent time card opens Usage on Week', JSON.stringify(usTime))
  const usSpend = await openCard('spend', 'cost')
  check(usSpend.period === 'Week' && usSpend.pressed.join() === 'cost', 'WK the Spend card opens Usage on Week with the Cost metric chosen', JSON.stringify(usSpend))
  const usRuns = await openCard('runs', 'runs')
  check(usRuns.period === 'Week' && usRuns.pressed.join() === 'runs', 'WK the Runs card opens Usage on Week with the Runs metric chosen', JSON.stringify(usRuns))
  // Keyboard: a card is a native button, Enter opens it.
  await gotoProjects(page)
  await T('dash-stat-spend').focus()
  await page.keyboard.press('Enter')
  await T('usage-period').waitFor({ timeout: t(15_000) })
  check((await usageFacts()).period === 'Week', 'WK Enter on a stat card opens Usage')
  // The activity grid (kit ActivityGrid): 14 local days across, six blocks down, a text alternative, today's column marked.
  await gotoProjects(page)
  await T('dash-heat').waitFor({ timeout: t(10_000) })
  const heat = await page.evaluate(() => {
    const root = document.querySelector('[data-testid=dash-heat]')
    const grid = root?.matches('[role=grid]') ? root : root?.querySelector('[role=grid]')
    const cells = [...(root?.querySelectorAll('[role=gridcell]') ?? [])]
    const dates = [...new Set(cells.map((c) => c.getAttribute('data-date')))].sort()
    const total = cells.reduce((a, c) => a + Number(c.getAttribute('data-runs') || 0), 0)
    const d = new Date()
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return {
      cols: dates.length,
      cells: cells.length,
      total,
      todayCols: new Set(cells.filter((c) => c.classList.contains('is-now')).map((c) => c.getAttribute('data-date'))).size,
      lastKey: dates[dates.length - 1] ?? '',
      key,
      states: [...new Set(cells.map((c) => c.getAttribute('data-state')))].sort().join(),
      role: grid?.getAttribute('role') ?? '',
      alt: grid?.getAttribute('aria-label') ?? '',
      totalText: document.querySelector('[data-testid=dash-activity-total]')?.textContent?.trim() ?? '',
      todayText: document.querySelector('[data-testid=dash-activity-today]')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    }
  })
  check(heat.cols === 14 && heat.cells === 84 && heat.todayCols === 1 && heat.lastKey === heat.key, 'WK the activity grid has 14 days of 6 blocks and today is the last, marked column', JSON.stringify(heat))
  check(heat.role === 'grid' && /^Runs started per four-hour block over the last 14 days\. \d+ runs? in all\. Busiest: /.test(heat.alt), 'WK the activity grid is named by a text alternative naming the busiest blocks (each cell has its own sentence)', heat.alt)
  check(heat.total >= 3 && heat.totalText === `${heat.total} runs · 14 days` && heat.states.includes('some') && /^Today · \d+ runs? started today\./.test(heat.todayText), 'WK the grid total, cell counts and the "Today" line agree', JSON.stringify(heat))
  check(Number(runsCard?.value) === heat.total, 'WK on a one-day history the Runs card equals the grid total', `${runsCard?.value} vs ${heat.total}`)
  check((await T('dash-week-usage').count()) === 0, 'WK the stat tiles are the one route to Usage (no second link on the activity card)')
  await shot('week-1600x1000')

  // ---------------------------------------------------------------- A22 spans outside customise mode
  const slots = await page.locator('[data-testid=dash-section]').evaluateAll((els) =>
    els.map((e) => ({ id: e.getAttribute('data-section'), span: e.getAttribute('data-span'), x: Math.round(e.getBoundingClientRect().left), y: Math.round(e.getBoundingClientRect().top), w: Math.round(e.getBoundingClientRect().width), state: e.getAttribute('data-state') }))
  )
  check(slots.map((s) => s.id).join() === DEFAULT_ORDER.filter((id) => slots.some((s) => s.id === id)).join() && slots.every((s) => s.state === 'shown'), 'EM outside customise only the shown cards are slots, in the saved order', JSON.stringify(slots))
  const lists = slots.filter((s) => ['pickup', 'todos', 'upnext'].includes(s.id))
  const listSpan = lists.length >= 3 ? '4' : lists.length === 2 ? '6' : '12'
  check(lists.every((s) => s.span === listSpan) && new Set(lists.map((s) => s.y)).size === 1, 'SZ the list cards share one row (4 + 4 + 4 for three) at 1600x1000', JSON.stringify(lists))
  check(slots.find((s) => s.id === 'projects')?.span === '12', 'SZ Projects takes the row')
  const commitsSlot = slots.find((s) => s.id === 'commits')
  if (commitsSlot) {
    const act = await T('dash-activity').evaluate((e) => ({ y: Math.round(e.getBoundingClientRect().top), right: Math.round(e.getBoundingClientRect().right) }))
    check(commitsSlot.span === '6' && commitsSlot.y === act.y && commitsSlot.x > act.right, 'SZ Commits this week sits beside the activity grid (6 + 6)', JSON.stringify({ commitsSlot, act }))
  } else log('note: no commits this week in the fixture repos, so the Commits card is not drawn')

  // ---------------------------------------------------------------- A25 reduced motion
  await setAppearance({ reduceMotion: 'on' })
  const motion = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.className = 'motion-enter'
    document.querySelector('[data-testid=dashboard]').appendChild(probe)
    const all = [...document.querySelectorAll('.motion-enter')].map((e) => getComputedStyle(e).animationDuration)
    probe.remove()
    const ms = (v) => v.split(',').map((x) => (x.trim().endsWith('ms') ? parseFloat(x) : parseFloat(x) * 1000))
    return { count: all.length, max: Math.max(...all.flatMap(ms)) }
  })
  check(motion.count >= 1 && motion.max <= 0.011, 'A25 under reduced motion no .motion-enter has a duration above 0.01 ms', JSON.stringify(motion))
  await setAppearance({ reduceMotion: 'system' })
  check((await page.locator('.motion-ring').count()) === 0, 'A25 no ring is left on the page at rest')

  // ---------------------------------------------------------------- More menu, delete confirm, New run
  // A trace of what could close the menu or take its focus: window blur, resize, wheel, focus leaving, the menu mounting or
  // going, and re-sorts of the tiles. It only feeds the check details below; no assertion depends on it. CI failed these
  // three checks once the MO block's emulateMedia({ reducedMotion: null }) handed the page from Playwright's default
  // no-preference to the runner's own setting, evidently reduce: the menu items then transitioned their inherited
  // visibility as the panel unhid, so focus() did nothing (fixed in the kit's .ctx-menu rules; e2e/context-menus.mjs checks both
  // reduced-motion paths).
  await page.evaluate(() => {
    const t0 = performance.now()
    const tr = (window.__menuTrace = [])
    const add = (what) => tr.push(`${Math.round(performance.now() - t0)}ms ${what}`)
    const d = (el) => (el ? `${el.tagName}${el.dataset?.testid ? '[' + el.dataset.testid + ']' : ''}` : 'null')
    window.addEventListener('blur', () => add('window blur'), true)
    window.addEventListener('resize', () => add('window resize'))
    window.addEventListener('wheel', () => add('wheel'), true)
    document.addEventListener('focusout', (e) => add(`focusout ${d(e.target)} -> ${d(e.relatedTarget)}`), true)
    document.addEventListener('focusin', (e) => add(`focusin ${d(e.target)}`), true)
    new MutationObserver((ms) => {
      for (const m of ms) {
        for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches?.('[role=menu]') || n.querySelector?.('[role=menu]'))) add('menu added')
        for (const n of m.removedNodes) if (n.nodeType === 1 && (n.matches?.('[role=menu]') || n.querySelector?.('[role=menu]'))) add('menu removed')
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
  await tileOf(WAIT).locator('[data-testid=project-tile-more]').click()
  await T('project-tile-open-folder').waitFor({ state: 'visible', timeout: t(5000) }).catch(() => {})
  const menu = clean(await page.getByRole('menu').last().innerText().catch(() => ''))
  const menuTrace = await page.evaluate(() => `${(window.__menuTrace ?? []).join(' | ')} | active=${document.activeElement?.tagName}${document.activeElement?.dataset?.testid ? '[' + document.activeElement.dataset.testid + ']' : ''} hasFocus=${document.hasFocus()}`)
  check((await visible('[data-testid=project-tile-open-folder]')) && (await visible('[data-testid=project-tile-delete]')) && /Open folder/.test(menu) && /Delete project/.test(menu), 'the More menu offers Open folder and Delete', `${menu} -- trace: ${menuTrace}`)
  check((await visible('[data-testid=project-tile-new-run]')) && /New run/.test(menu) && (await visible('[data-testid=project-tile-pin-item]')) && /Pin to top/.test(menu), 'the More menu offers New run and Pin to top', `${menu} -- trace: ${menuTrace}`)
  check(await page.evaluate(() => !!document.activeElement?.closest?.('[role=menu]')), 'opening the More menu moves focus into it', menuTrace)
  await T('project-tile-delete').click()
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).last()
  await dlg.waitFor({ timeout: t(5000) })
  const body = clean(await dlg.innerText())
  check(/Ends 1 open run/.test(body), 'the delete confirm names the open run', body.slice(0, 240))
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await sleep(300)
  // A Waiting row opens the card.
  await page.locator('[data-testid=dash-needs-row]').first().locator('[data-row-main]').click()
  await page.locator('[data-testid=decisions] article.decision-card').first().waitFor({ timeout: t(10_000) })
  check(true, 'the Waiting on you row opens the decision card')
  await gotoProjects(page)
  // New run from the tile menu: a draft with focus on the page, not on the body.
  await tileOf(BUSY).locator('[data-testid=project-tile-more]').click()
  await T('project-tile-new-run').click()
  await sleep(900)
  const newRunLanded = await page.evaluate(() => ({
    h1: document.querySelector('main .topbar h1')?.textContent?.trim() ?? '',
    focusOk: document.activeElement !== document.body && !document.activeElement?.closest?.('[data-testid=dashboard]'),
    composer: !!document.querySelector('.composer textarea')
  }))
  check(newRunLanded.h1 === BUSY && newRunLanded.focusOk && newRunLanded.composer, 'New run in the tile menu opens a draft with focus on a real element', JSON.stringify(newRunLanded))
  await gotoProjects(page)

  // ---------------------------------------------------------------- Working now: Enter on a run row opens that run
  const nowRow = page.locator('[data-testid=dash-now] [data-testid=dash-running-row]').first()
  if (await nowRow.count()) {
    const runId = await nowRow.getAttribute('data-run')
    await nowRow.focus()
    await page.keyboard.press('Enter')
    const opened = await until(async () => (await page.evaluate(() => document.querySelector('[data-testid=tab-live]')?.getAttribute('aria-selected'))) === 'true', 10_000, 100)
    check(!!opened, 'Enter on a Working now row opens that run in Live', String(runId))
    await gotoProjects(page)
  } else check(false, 'Working now lists a run row to open')

  // Keyboard: Enter on Open lands on the heading.
  await tileOf(BUSY).locator('[data-testid=project-tile-main]').focus()
  await page.keyboard.press('Enter')
  await sleep(600)
  check((await activeInfo()).inMainTopbarH1, 'Enter on a tile Open leaves focus on the topbar heading', JSON.stringify(await activeInfo()))
  await gotoProjects(page)

  // Escape on the New project dialog.
  await T('new-project').click()
  await T('new-project-dialog').waitFor({ timeout: t(5000) })
  await page.keyboard.press('Escape')
  await T('new-project-dialog').waitFor({ state: 'detached', timeout: t(5000) }).catch(() => {})
  await sleep(200)
  check((await activeInfo()).testid === 'new-project', 'Escape on the New project dialog returns focus to New project', JSON.stringify(await activeInfo()))

  // ---------------------------------------------------------------- Sizes and themes (SZ)
  await setName('Bartholomew-Maximilian Featherstonehaugh')
  for (const [w, h] of [[1024, 640], [1600, 1000]]) {
    await setSize(w, h)
    for (const theme of ['dark', 'light']) {
      const tag = `at ${w}x${h} ${theme}`
      await setTheme(theme)
      await gotoProjects(page)
      await T('dash-needs-you').waitFor({ timeout: t(10_000) })
      const m = await page.evaluate(() => {
        const n = document.querySelector('[data-testid=dash-needs-you]').getBoundingClientRect()
        const now = document.querySelector('[data-testid=dash-now]')?.getBoundingClientRect()
        const hero = document.querySelector('[data-testid=dashboard-hero]').getBoundingClientRect()
        const sal = document.querySelector('[data-testid=dash-greeting-salutation]')
        const actions = document.querySelector('[data-testid=dashboard-hero] .ui-ctx-actions')?.getBoundingClientRect()
        const pageW = document.querySelector('.hp-page')?.clientWidth ?? 0
        // An inner scroller: a descendant of the page that scrolls on its own (the Dashboard has one page scroll).
        const inner = [...document.querySelectorAll('[data-testid=dashboard] *')]
          .filter((e) => {
            const cs = getComputedStyle(e)
            return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 1 && e.clientHeight > 0
          })
          .map((e) => `${e.tagName}.${String(e.className).slice(0, 30)}`)
        return {
          theme: document.documentElement.dataset.theme,
          vh: window.innerHeight,
          heroBottom: hero.bottom,
          heroRight: hero.right,
          salInside: sal.getBoundingClientRect().right <= hero.right + 1,
          actionsBottom: actions ? actions.bottom : -1,
          pageW,
          needsRight: n.right,
          needsLeft: n.left,
          needsTop: n.top,
          nowLeft: now ? now.left : -1,
          nowTop: now ? now.top : -1,
          inner
        }
      })
      const o = await overflowFacts()
      check(m.theme === theme, `theme is ${theme} ${tag}`)
      check(o.over <= 1 && o.docOver <= 1, `SZ the dashboard has no horizontal overflow ${tag}`, JSON.stringify({ ...m, ...o }))
      check(o.winTop === 0, `SZ the window does not scroll ${tag}`, JSON.stringify(o))
      check(m.inner.length === 0, `SZ the Dashboard has no inner scrolling column (one page scroll) ${tag}`, m.inner.join(' | '))
      // A Working now row (and every child) stays inside its card (the document-level check misses a clipped card).
      const rowsFit = await page.evaluate(() => {
        const now = document.querySelector('[data-testid=dash-now]')?.getBoundingClientRect()
        const bad = []
        let n = 0
        for (const row of document.querySelectorAll('[data-testid=dash-now] [data-testid=dash-running-row]')) {
          n += 1
          const r = row.getBoundingClientRect()
          if (now && r.right > now.right + 1) bad.push(`row ${Math.round(r.right)}>${Math.round(now.right)}`)
          for (const c of row.children) {
            const cr = c.getBoundingClientRect()
            if (cr.width > 0 && cr.right > r.right + 1) bad.push(`${c.className} ${Math.round(cr.right)}>${Math.round(r.right)}`)
          }
        }
        return { n, bad }
      })
      check(rowsFit.bad.length === 0, `SZ every Working now row stays inside its card ${tag}`, JSON.stringify(rowsFit))
      check(m.salInside, `SZ a 40-character name stays inside the context row ${tag}`, JSON.stringify(m))
      await visualPassChecks(tag)
      // Above a 760 px window the grid has columns: Needs you left, Working now right on the same row; one column below that.
      const twoCols = m.pageW > 700
      check(m.nowLeft > 0 && (twoCols ? m.nowLeft > m.needsLeft && Math.abs(m.needsTop - m.nowTop) <= 2 : m.needsLeft <= m.nowLeft + 1 && m.nowTop > m.needsTop), `SZ the work area is ${twoCols ? 'two columns' : 'one column'} at a ${m.pageW} px page ${tag}`, JSON.stringify(m))
      await checkHeadings(tag)
      check(m.heroBottom > 0 && m.actionsBottom > 0 && m.actionsBottom <= m.vh, `SZ the greeting, status and quick actions sit above the fold ${tag}`, JSON.stringify(m))
      if (h === 640) {
        const scrolled = await page.evaluate(() => {
          const d = document.querySelector('[data-testid=dashboard]')
          d.scrollTop = 300
          return { dashTop: d.scrollTop, winTop: document.scrollingElement?.scrollTop ?? 0, canScroll: d.scrollHeight > d.clientHeight }
        })
        check(scrolled.canScroll && scrolled.dashTop > 0 && scrolled.winTop === 0, `SZ .dashboard is the one page scroll and the window does not scroll ${tag}`, JSON.stringify(scrolled))
        await page.evaluate(() => (document.querySelector('[data-testid=dashboard]').scrollTop = 0))
      }
      if (!twoCols) {
        const col = await page.locator('[data-testid=dash-section]').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().left))).size)
        check(col === 1, `SZ every section shares one column at ${w}x${h} ${tag}`, String(col))
      }
      await screenshot(page, `dashboard-${w}x${h}-${theme}`)
    }
  }
  await setTheme('dark')
  await setSize(1600, 1000)
  await setName('Sam')
  await page.evaluate(() => (document.querySelector('[data-testid=dashboard]').scrollTop = 0))
  await page.evaluate(() => (document.querySelector('[data-testid=dashboard]').scrollTop = 0))

  // ---------------------------------------------------------------- Inline Allow once (its own project; WAIT keeps waiting for the relaunch)
  const inline = await createProject(page, { path: repoC, name: INLINE })
  check(!!inline, 'fifth project created for the inline answer')
  await openProject(page, INLINE)
  await startRun('Inline task')
  await page.locator('[data-testid=decisions] article.decision-card[data-kind="permission"]').first().waitFor({ timeout: t(20_000) })
  await gotoProjects(page)
  const inlineRow = page.locator('[data-testid=dash-needs-row][data-kind=permission]', { hasText: INLINE })
  await inlineRow.first().waitFor({ timeout: t(15_000) })
  check((await inlineRow.first().getAttribute('data-inline')) === 'allow', 'the new permission row offers inline Allow')
  const orderKinds = await needsKinds()
  check(weightsAscend(orderKinds), 'A10 a permission that arrives after the proposal still sorts before it', orderKinds.join())
  const before = await bellCount()
  const rowsBefore = await T('dash-needs-row').count()
  await inlineRow.first().locator('[data-testid=dash-needs-allow]').click()
  await page.locator('[data-testid=dash-needs-row]', { hasText: INLINE }).first().waitFor({ state: 'detached', timeout: t(15_000) }).catch(() => {})
  check((await page.locator('[data-testid=dash-needs-row]', { hasText: INLINE }).count()) === 0, 'A8 Allow once removes the row')
  await sleep(500)
  const after = await bellCount()
  check(after === before - 1 && (await T('dash-needs-row').count()) === rowsBefore - 1, 'A8 the bell and the rows drop by one', `${before} -> ${after}`)
  const focusAfter = await page.evaluate(() => {
    const a = document.activeElement
    return { ok: !!a?.matches?.('[data-testid=dash-needs-you] [data-row-main], [data-testid=dash-needs-you] h2'), tag: a?.tagName ?? '', testid: a?.getAttribute?.('data-testid') ?? '' }
  })
  check(focusAfter.ok, 'A8 focus lands on another Waiting row or the heading, not the body', JSON.stringify(focusAfter))
  check((await liveMatch(/Allowed once: /)), 'A8 dashboard-live reads "Allowed once: ..."', await live())
  await openProject(page, INLINE)
  await sleep(800)
  check((await page.locator('[data-testid=decisions] article.decision-card[data-kind="permission"]').count()) === 0, 'the run no longer shows the permission card')
  await endSession(page)

  // A compound command answered inline ([mock:fatigue]: `cd <worktree> && npm test`).
  const compound = await createProject(page, { path: repoD, name: COMPOUND })
  check(!!compound, 'sixth project created for the compound command')
  await openProject(page, COMPOUND)
  await startRun('Compound [mock:fatigue]')
  await page.locator('[data-testid=decisions] article.decision-card[data-kind="permission"]').first().waitFor({ timeout: t(20_000) })
  await gotoProjects(page)
  const cRow = page.locator('[data-testid=dash-needs-row][data-kind=permission]', { hasText: 'agent-x' })
  await cRow.first().waitFor({ timeout: t(15_000) })
  const cInfo = await cRow.first().evaluate((row) => ({
    inline: row.getAttribute('data-inline'),
    lines: (row.querySelector('.hp-needs-code')?.textContent ?? '').split('\n'),
    allow: row.querySelector('[data-testid=dash-needs-allow]')?.getAttribute('aria-label') ?? '',
    deny: row.querySelector('[data-testid=dash-needs-deny]')?.getAttribute('aria-label') ?? ''
  }))
  check(cInfo.inline === 'allow', 'a compound `cd x && npm test` row offers inline Allow', JSON.stringify(cInfo))
  check(cInfo.lines.length === 2 && /^cd .*agent-x$/.test(cInfo.lines[0]) && cInfo.lines[1] === '&& npm test', 'each step is shown whole on its own line with its operator', JSON.stringify(cInfo.lines))
  check(/^Allow once: .* wants to run cd .*agent-x && npm test/.test(cInfo.allow) && /^Deny: .*agent-x && npm test/.test(cInfo.deny), 'Allow once and Deny name the whole command', JSON.stringify(cInfo))
  // A11 while that command waits, the band and the tile still show no raw command.
  const bandCompound = clean(await page.locator(`[data-testid=dash-now] [data-testid=dash-running-row][data-project="${compound.id}"]`).innerText().catch(() => ''))
  check(bandCompound !== '' && /Waiting on you/.test(bandCompound) && !/\bcd /.test(bandCompound), 'A11 the band run of the compound command says "Waiting on you" and not the command', bandCompound)
  check(!/\bcd /.test(clean(await tileOf(COMPOUND).innerText())), 'A11 the compound project tile carries no command')
  // A12 a held Enter on the row's main button (the Needs-you jump) never answers the decision it opens: while the key is
  // down focus is not on a button of the card; after the key-up the primary button has focus and nothing was answered.
  await cRow.first().locator('[data-row-main]').focus()
  await page.keyboard.down('Enter')
  for (let i = 0; i < 14; i++) {
    await sleep(50)
    await page.keyboard.down('Enter')
  }
  const heldOnRow = await page.evaluate(() => {
    const a = document.activeElement
    return { onButton: !!a?.closest?.('button'), card: document.querySelectorAll('[data-testid=decisions] article.decision-card[data-kind="permission"]').length }
  })
  await page.keyboard.up('Enter')
  await sleep(400)
  const releasedOnRow = await page.evaluate(() => ({ onPrimary: !!document.activeElement?.matches?.('.decision-footer .btn.primary'), card: document.querySelectorAll('[data-testid=decisions] article.decision-card[data-kind="permission"]').length }))
  check(!heldOnRow.onButton && heldOnRow.card === 1 && releasedOnRow.onPrimary && releasedOnRow.card === 1, 'A12 a held Enter on the Waiting-on-you row opens the decision without answering it: no button has focus until key-up, then the primary does', JSON.stringify({ heldOnRow, releasedOnRow }))
  await gotoProjects(page)
  await cRow.first().waitFor({ timeout: t(15_000) })
  await cRow.first().locator('[data-testid=dash-needs-allow]').click()
  await cRow.first().waitFor({ state: 'detached', timeout: t(15_000) }).catch(() => {})
  check((await cRow.count()) === 0, 'Allow once answers the compound command and removes its row')
  check((await liveMatch(/Allowed once: /)), 'dashboard-live reads "Allowed once: ..." for the compound command', await live())
  const editRow = page.locator('[data-testid=dash-needs-row][data-kind=permission]', { hasText: 'README.md' })
  if (await editRow.first().waitFor({ timeout: t(15_000) }).then(() => true, () => false)) {
    check((await editRow.first().getAttribute('data-inline')) === 'none', 'an edit outside the project is not offered inline', String(await editRow.first().getAttribute('data-inline')))
  } else log('SKIP outside-edit row check: the second fatigue card did not arrive')
  await openProject(page, COMPOUND)
  await endSession(page)
  await gotoProjects(page)

  // ---------------------------------------------------------------- Relaunch: runs cut by quit (A7, A13)
  // ---------------------------------------------------------------- A13 a paused run resumes; a run with an output offers Open output
  // Both runs start through the IPC in the INLINE project ([mock:model-switch-limit] pauses 24 h ahead; [mock:outputs] writes one output).
  const pausedRun = await page.evaluate((id) => window.orgai.runs.start({ projectId: id, prompt: 'Limit test [mock:model-switch-limit]' }), inline.id)
  const wasPaused = await until(async () => (await page.evaluate((id) => window.orgai.runs.get(id), pausedRun.id))?.summary?.status === 'paused', 20_000)
  const outRun = await page.evaluate((id) => window.orgai.runs.start({ projectId: id, prompt: 'Produce the deliverables [mock:outputs]' }), inline.id)
  const madeOutput = await until(async () => (await page.evaluate((id) => window.orgai.outputs.list(id), inline.id)).length >= 1, 30_000)
  await until(async () => ['idle', 'finished'].includes((await page.evaluate((id) => window.orgai.runs.get(id), outRun.id))?.summary?.status), 20_000)
  await page.evaluate((id) => window.orgai.runs.stop(id), outRun.id).catch(() => {})
  await until(async () => (await page.evaluate((id) => window.orgai.runs.get(id), outRun.id))?.summary?.status === 'finished', 20_000)
  if (!wasPaused || !madeOutput) log('SKIP part of the paused / output rows:', JSON.stringify({ wasPaused, madeOutput }))
  await gotoProjects(page)
  // Pick up: each row is a state word, the run's title and one small button (Continue or Open) named with that title.
  const pausedRow = page.locator(`[data-testid=dash-resume-row][data-kind=paused][data-run="${pausedRun.id}"]`)
  await T('dash-resume').waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await T('dash-resume').locator('h2').innerText().catch(() => '')).trim() === 'Pick up', 'WK the section is called "Pick up"')
  if (wasPaused && (await pausedRow.waitFor({ timeout: t(10_000) }).then(() => true, () => false))) {
    const pAction = pausedRow.locator('[data-testid=dash-resume-action]')
    check((await pausedRow.getAttribute('data-status')) === 'Paused' && /Paused/.test(clean(await pausedRow.locator('.hp-pick-word').innerText())), 'WK a paused run row leads with the state word "Paused"', clean(await pausedRow.innerText()))
    const pName = (await pAction.getAttribute('aria-label')) ?? ''
    check((await pAction.getAttribute('data-action')) === 'resume' && clean(await pAction.innerText()) === 'Continue' && /^Continue .*Limit test.* now$/.test(pName), 'WK a paused row offers Continue, named with the run title ("Continue <title> now")', pName)
    await pAction.click()
    check(!!(await until(async () => (await pausedRow.count()) === 0, 15_000)), 'WK Continue resumes the paused run and its row leaves Pick up')
  } else check(false, 'WK a paused run shows a Pick up row', String(wasPaused))
  await gotoProjects(page)
  const outRow = page.locator(`[data-testid=dash-resume-row][data-run="${outRun.id}"]`)
  if (madeOutput && (await outRow.waitFor({ timeout: t(15_000) }).then(() => true, () => false))) {
    const oAction = outRow.locator('[data-testid=dash-resume-action]')
    const oName = (await oAction.getAttribute('aria-label')) ?? ''
    check(/^(Finished|Stopped|Ended)/.test((await outRow.getAttribute('data-status')) ?? '') || (await outRow.getAttribute('data-status')) !== null, 'WK an ended run row carries a state word', String(await outRow.getAttribute('data-status')))
    check(['continue', 'open'].includes((await oAction.getAttribute('data-action')) ?? '') && new RegExp(`^(Continue|Open) .*Produce the deliverables`).test(oName), 'WK the ended run offers Continue or Open named with its title', oName)
    await outRow.locator('[data-testid=dash-resume-main]').click()
    const opened = await page.locator('main .topbar h1').first().innerText().then((t) => t.trim() === INLINE, () => false)
    check(opened || !!(await until(async () => (await page.locator('main .topbar h1').first().innerText()).trim() === INLINE, 8000, 100)), 'WK a Pick up row opens its run in its project')
    await gotoProjects(page)
  } else check(false, 'WK an ended run with an output shows a Pick up row', String(madeOutput))
  const pickRows = await T('dash-resume-row').count()
  check((await T('dash-resume-row').evaluateAll((els) => els.every((e) => e.querySelectorAll('button').length === 2))), 'WK every Pick up row is two native buttons: the row (opens the run) and its Continue / Open')
  log(`note: Pick up lists ${pickRows} row(s)`)

  // Several outputs, files that are gone and the cap with "Show N more" are covered by the unit tests (resumeRows).

  // A second window follows a change in the layout (the storage event).
  await T('dash-customise').click()
  const storedLayout = await layoutOf()
  await page.evaluate(([k, cur]) => window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: JSON.stringify({ ...cur, v: 2, order: ['todos', 'week', 'commits', 'pickup', 'upnext', 'projects'], hidden: [] }) })), [LAYOUT_KEY, storedLayout])
  await sleep(300)
  check((await slotOrder()).join() === 'todos,week,commits,pickup,upnext,projects', 'CU a storage event from another window changes the order here', (await slotOrder()).join())
  await T('dash-customise-reset').click()
  await T('dash-customise').click()

  // The last visit was before this script began, so what ended since then is "since" (a relaunch never advances it).
  await page.evaluate(([k, t]) => localStorage.setItem(k, String(t)), [LAST_SEEN_KEY, T0 - 60_000])
  log('relaunching')
  ;({ app, page, shot } = await relaunch(app, { shotPrefix: 'dashboard' }))
  log('relaunched')
  watchErrors(page)
  await gotoProjects(page)
  await T('dash-resume-row').first().waitFor({ timeout: t(15_000) }).catch(() => {})
  await sleep(600)
  check((await salutationText()).endsWith(', Sam'), 'A7 the name survives a relaunch', await salutationText())
  check((await text('dash-resume')).startsWith('Pick up'), 'WK after a relaunch the section is called "Pick up"', (await text('dash-resume')).slice(0, 40))
  const resumeFacts = await T('dash-resume-row').evaluateAll((els) => els.map((e) => ({ kind: e.getAttribute('data-kind'), run: e.getAttribute('data-run'), project: e.getAttribute('data-project'), status: e.getAttribute('data-status'), since: e.hasAttribute('data-since'), text: (e.textContent ?? '').replace(/\s+/g, ' ').trim() })))
  const closedWait = resumeFacts.find((r) => r.kind === 'closed' && r.text.includes(WAIT))
  check(!!closedWait && /waiting on you when OrgAI closed/i.test(closedWait.text), 'WK a run ended by quit while waiting says it was waiting on you when OrgAI closed', JSON.stringify(resumeFacts).slice(0, 500))
  const waitResumeRow = page.locator('[data-testid=dash-resume-row][data-kind=closed]', { hasText: WAIT })
  check((await waitResumeRow.locator('[data-testid=dash-resume-action][data-action=continue]').count()) === 1, 'WK that row offers Continue')
  check((await waitResumeRow.locator('[data-testid=dash-resume-action]').getAttribute('aria-label'))?.startsWith('Continue ') === true && (await waitResumeRow.getAttribute('data-since')) !== null && (await waitResumeRow.locator('[data-testid=dash-resume-new]').count()) === 1, 'WK the Continue button is named with the run title and the row carries the "ended since your last visit" marker', String(await waitResumeRow.locator('[data-testid=dash-resume-action]').getAttribute('aria-label')))
  const runKeys = resumeFacts.filter((r) => r.run).map((r) => r.run)
  check(new Set(runKeys).size === runKeys.length, 'WK each chain appears once in Pick up', JSON.stringify(runKeys))
  check((await T('dash-resume-row').locator('[data-action=new-run]').count()) === 0 && !resumeFacts.some((r) => r.kind === 'pinned'), 'WK a pinned project with no runs is not a Pick up row after a relaunch either')
  check((await T('dash-now').count()) === 1 && (await T('dash-now-empty').count()) === 0 && (await T('home-empty-now').count()) === 1, 'RN with nothing running Working now is one muted line (a fixed region) and there is no dash-now-empty')
  // The since line: what ended after the last visit (a relaunch keeps the stored last-seen time, so the cut runs count).
  // The since line is the context row sentence's last part (Main.md: folded into the sentence), one plain sentence.
  const sinceLine = await T('dash-since').first().evaluate((el) => ({ sr: (el.textContent ?? '').replace(/\s+/g, ' ').trim() })).catch(() => null)
  check(!!sinceLine && /^Since .+: \d+ .+\.$/.test(sinceLine.sr), 'BR after a relaunch the status sentence ends with what ended since the last visit', JSON.stringify(sinceLine))
  check(!!sinceLine && /was waiting on you when OrgAI closed|were waiting on you when OrgAI closed/.test(sinceLine.sr), 'BR the since line says a run was waiting on you when OrgAI closed, so "Nothing needs you." never stands alone above it', JSON.stringify(sinceLine))
  check((await page.locator('[data-testid=project-tile]').first().getAttribute('data-name')) === PINNED, 'A20 the pin survives a relaunch (the pinned tile is first)')
  const goneIds = await page.evaluate((ids) => ids.filter((id) => document.querySelector(`[data-testid="${id}"]`)), REMOVED_IDS)
  check(goneIds.length === 0, 'the removed test ids are absent after the relaunch too', goneIds.join())
  check(/Nothing needs you\./.test(await briefText()) && !/working/.test(await briefText()), 'BR after a relaunch (no live run, no decision) the status says "Nothing needs you."', await briefText())
  await checkBrief('after the relaunch')
  await checkHeadings('after the relaunch')
  await shot('relaunch')
  // Tiles of ended projects: "Last run <time> ago".
  const endedStatus = clean((await tileOf(BUSY).locator('.hp-tile-status').getAttribute('title')) ?? '')
  check(/^Last run \S/.test(endedStatus), 'an ended project tile reads "Last run <time> ago"', endedStatus)
  // Continue from Pick up opens the run with the cursor in the composer.
  await tileOf(BUSY).locator('[data-testid=project-tile-main]').click()
  await sleep(600)
  await gotoProjects(page)
  const waitRow = page.locator('[data-testid=dash-resume-row]', { hasText: WAIT })
  await waitRow.first().waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await waitRow.locator('[data-testid=dash-resume-action][data-action=continue]').count()) === 1, 'A13 the Continue row survives a trip to a project and back')
  await waitRow.locator('[data-testid=dash-resume-action][data-action=continue]').click()
  await page.locator('.composer textarea').waitFor({ timeout: t(15_000) })
  await sleep(500)
  const landed = await page.evaluate(() => ({
    h1: document.querySelector('main .topbar h1')?.textContent?.trim() ?? '',
    tabs: document.querySelectorAll('.run-tab[aria-selected=true]').length,
    inComposer: !!document.activeElement?.closest?.('.composer') && document.activeElement?.tagName === 'TEXTAREA'
  }))
  check(landed.h1 === WAIT && landed.tabs === 1, 'A13 Continue on a Pick up row opens the run in its project', JSON.stringify(landed))
  check(landed.inComposer, 'A13 Continue puts the cursor in the composer', JSON.stringify(landed))
  // A plain row click opens the run and focus does not fall to the body.
  await gotoProjects(page)
  await page.locator('[data-testid=dash-resume-row]', { hasText: WAIT }).first().locator('[data-testid=dash-resume-main]').click().catch(() => {})
  await sleep(800)
  const rowLanded = await page.evaluate(() => ({ h1: document.querySelector('main .topbar h1')?.textContent?.trim() ?? '', body: document.activeElement === document.body }))
  check(rowLanded.h1 === WAIT && !rowLanded.body, 'a row click opens the run and focus stays on a real element', JSON.stringify(rowLanded))
  await gotoProjects(page)

  // ---------------------------------------------------------------- The last decision, answered by keyboard: focus never falls to the body
  {
    const lastRun = await page.evaluate((id) => window.orgai.runs.start({ projectId: id, prompt: 'First task' }), inline.id)
    await gotoProjects(page)
    const lastRows = page.locator('[data-testid=dash-needs-row][data-kind=permission]')
    if ((await lastRows.first().waitFor({ timeout: t(20_000) }).then(() => true, () => false)) && (await T('dash-needs-row').count()) === 1) {
      await lastRows.first().locator('[data-testid=dash-needs-allow]').focus()
      await page.keyboard.press('Enter')
      await until(async () => (await T('dash-needs-you').count()) === 0, 15_000, 100)
      await sleep(500)
      const landed = await page.evaluate(() => {
        const a = document.activeElement
        return { body: !a || a === document.body || a === document.documentElement, testid: a?.getAttribute?.('data-testid') ?? '', id: a?.id ?? '', tag: a?.tagName ?? '', visible: !!a && a.getClientRects().length > 0 }
      })
      check(!landed.body && landed.visible && (landed.id === 'dash-h-now' || landed.testid === 'dash-greeting-brief'), 'A8 after the last decision is answered the Needs you section is gone and focus lands on the Right now heading or the status sentence, not the body', JSON.stringify(landed))
      check((await liveHas('Nothing else needs you.')), 'A8 dashboard-live says "Nothing else needs you." once', await live())
    } else log('SKIP last-decision focus check: the single permission row did not appear', await T('dash-needs-row').count())
    await page.evaluate((id) => window.orgai.runs.stop(id), lastRun.id).catch(() => {})
    await gotoProjects(page)

    // An unpriced run with usage says "Not priced" in Pick up, as a priced row shows its figure (never a blank).
    const noPrice = await page.evaluate((id) => window.orgai.runs.start({ projectId: id, prompt: 'Unpriced run [mock:no-price]' }), inline.id)
    await until(async () => ['idle', 'finished', 'error'].includes((await page.evaluate((id) => window.orgai.runs.get(id), noPrice.id))?.summary?.status), 20_000)
    await page.evaluate((id) => window.orgai.runs.stop(id), noPrice.id).catch(() => {})
    await until(async () => (await page.evaluate((id) => window.orgai.runs.get(id), noPrice.id))?.summary?.status === 'finished', 20_000)
    await gotoProjects(page)
    const unpricedRow = page.locator(`[data-testid=dash-resume-row][data-run="${noPrice.id}"]`)
    if (await unpricedRow.waitFor({ timeout: t(15_000) }).then(() => true, () => false)) {
      const unpriced = await unpricedRow.locator('[data-testid=dash-resume-unpriced]').innerText().catch(() => '')
      check(clean(unpriced) === 'Not priced', 'WK an unpriced run row in Pick up says "Not priced" instead of nothing', clean(await unpricedRow.innerText()))
    } else log('SKIP unpriced Pick up row: the [mock:no-price] run did not list')
  }

  // ---------------------------------------------------------------- MO page arrival (motion.md "Page arrival")
  const arrivalFacts = () =>
    page.evaluate(() => ({
      hero: false,
      bands: document.querySelectorAll('[data-testid=dashboard] .motion-arrive-band').length,
      draw: document.querySelectorAll('[data-testid=dashboard] .chart-plot.is-draw, [data-testid=dashboard] .chart-meter.is-draw').length,
      flag: document.querySelector('.hp-page')?.hasAttribute('data-arriving') ?? false
    }))
  // The first navigation (a reload starts the session's arrival memory afresh): the cards rise in reading order, then rest.
  await page.reload()
  const arrived = await page.waitForSelector('[data-testid=dashboard] .motion-arrive-band', { timeout: t(20_000) }).then(() => true, () => false)
  check(arrived, 'MO on first navigation the cards carry motion-arrive-band while the page arrives')
  await sleep(1800)
  const rested = await arrivalFacts()
  check(!rested.hero && rested.bands === 0 && rested.draw === 0 && !rested.flag, 'MO the arrival classes are gone once the page has rested (about 800 ms)', JSON.stringify(rested))
  // Away and back with no data change: no arrival classes at all.
  await page.locator('[data-testid=nav-usage]').click()
  await T('usage-period').waitFor({ timeout: t(15_000) })
  await sleep(300)
  await gotoProjects(page)
  const back = await arrivalFacts()
  check(!back.hero && back.bands === 0 && back.draw === 0 && !back.flag, 'MO returning to the Dashboard with no data change shows no arrival classes', JSON.stringify(back))
  // Pause motion (saved in the layout) also stops the page arrival, not only the loops.
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), motionPaused: true })), LAYOUT_KEY)
  await page.reload()
  await page.waitForSelector('[data-testid=dashboard-hero]', { timeout: t(20_000) })
  const pausedArrival = await page.evaluate(() => ({
    hero: false,
    bands: document.querySelectorAll('[data-testid=dashboard] .motion-arrive-band').length,
    flag: document.querySelector('.hp-page')?.hasAttribute('data-arriving') ?? false,
    paused: document.querySelector('.hp-page')?.hasAttribute('data-motion-paused') ?? false,
    trace: document.querySelectorAll('.plan-gauge-fill.motion-draw-trace').length
  }))
  check(pausedArrival.paused && !pausedArrival.hero && pausedArrival.bands === 0 && !pausedArrival.flag && pausedArrival.trace === 0, 'MO with Pause motion saved, the page stages no arrival (no hero rise, no band rise, no gauge trace)', JSON.stringify(pausedArrival))
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), motionPaused: false })), LAYOUT_KEY)
  await page.reload()
  await page.waitForSelector('[data-testid=dashboard-hero]', { timeout: t(20_000) })
  // Reduced motion (Appearance): no arrival, no running animation on the page.
  await setAppearance({ reduceMotion: 'on' })
  await page.reload()
  await page.waitForSelector('[data-testid=dashboard-hero]', { timeout: t(20_000) })
  const reducedFacts = await page.evaluate(() => ({
    hero: false,
    bands: document.querySelectorAll('[data-testid=dashboard] .motion-arrive-band').length,
    running: document.getAnimations().filter((a) => a.playState === 'running' && !!a.effect?.target?.closest?.('[data-testid=dashboard]')).length
  }))
  await sleep(300)
  const reducedRun = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && !!a.effect?.target?.closest?.('[data-testid=dashboard]') && (a.effect.getComputedTiming().activeDuration ?? 0) > 20).length)
  check(!reducedFacts.hero && reducedFacts.bands === 0 && reducedRun === 0, 'MO with Appearance Reduce motion on, no arrival is staged and no Dashboard animation runs', JSON.stringify({ ...reducedFacts, reducedRun }))
  await setAppearance({ reduceMotion: 'system' })
  await page.reload()
  await page.waitForSelector('[data-testid=dashboard-hero]', { timeout: t(20_000) })

  // ---------------------------------------------------------------- MD multi-day history (seeded in this script's own data dir)
  // The mock puts every run on one day. Close the app, move some run records back whole days (the files of this script's
  // throwaway ORGAI_DATA_DIR only; no source is touched), start again and read the map, the movement lines and the since line.
  {
    const DAY = 24 * 60 * 60 * 1000
    await page.evaluate(([k, t]) => localStorage.setItem(k, String(t)), [LAST_SEEN_KEY, T0 - 60_000])
    await app.close().catch(() => {})
    const dir = runRecordsDir()
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : []
    const recs = files
      .map((f) => {
        try {
          return { file: path.join(dir, f), rec: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) }
        } catch {
          return null
        }
      })
      .filter((r) => r && r.rec?.summary && typeof r.rec.summary.startedAt === 'number' && (r.rec.summary.kind === undefined || r.rec.summary.kind === 'work'))
      .sort((a, b) => a.rec.summary.startedAt - b.rec.summary.startedAt)
    const shifts = [3, 3, 5, 9]
    const moved = []
    // The run list is read from the index `<data>/runs.json` (a record's summary comes from it), so patch it and the records alike.
    const indexFile = path.join(path.dirname(dir), 'runs.json')
    const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
    recs.slice(0, shifts.length).forEach((r, i) => {
      const by = shifts[i] * DAY
      for (const s of [r.rec.summary, index.runs.find((x) => x.id === r.rec.summary.id)].filter(Boolean)) {
        s.startedAt -= by
        if (typeof s.endedAt === 'number') s.endedAt -= by
      }
      fs.writeFileSync(r.file, JSON.stringify(r.rec))
      moved.push({ id: r.rec.summary.id, days: shifts[i], from: r.rec.summary.startedAt + by, to: r.rec.summary.startedAt })
    })
    fs.writeFileSync(indexFile, JSON.stringify(index))
    log('MD shifted run records:', JSON.stringify(moved), `of ${recs.length} work records`)
    ;({ app, page, shot } = await launch({ shotPrefix: 'dashboard', clearPrefs: false }))
    watchErrors(page)
    // The map buckets by LOCAL calendar day, so a wall clock that passes midnight between the seeding above and the read
    // below moves every seeded run one column left (CI run 45512226480 started this block at 23:5x UTC and read at 00:01).
    // The expectations below are therefore computed from each seeded timestamp and the day the page reads as today, never
    // from a fixed 14 - 1 - N. `E2E_MD_FAKE_AFTER_MIDNIGHT=1` proves that: the page clock is set to 00:02 on the day after
    // the seeding, the way the failed runs saw it (Date.now only, the same way the A3 hour bands fake it).
    if (process.env.E2E_MD_FAKE_AFTER_MIDNIGHT) {
      const next = new Date()
      next.setHours(24, 2, 0, 0)
      await page.evaluate((ms) => {
        Date.now = () => ms
      }, next.getTime())
      log('MD page clock faked to', next.toString())
      await page.locator('[data-testid=nav-usage]').click()
      await T('usage-period').waitFor({ timeout: t(15_000) })
    }
    await gotoProjects(page)
    await T('dash-heat').waitFor({ timeout: t(20_000) }).catch(() => {})
    await sleep(800)
    const md = await page.evaluate((seeded) => {
      // The kit's ActivityGrid: one gridcell per day and block, each carrying its day (data-date) and runs; today is-now.
      const cells = [...document.querySelectorAll('[data-testid=dash-heat] [role=gridcell]')]
      const dateList = [...new Set(cells.map((c) => c.getAttribute('data-date')))].sort()
      const cols = dateList.map((d) => ({ date: d, cells: cells.filter((c) => c.getAttribute('data-date') === d) }))
      const sum = (cs) => cs.reduce((a, x) => a + Number(x.getAttribute('data-runs') || 0), 0)
      const withRuns = cols.map((c, i) => ({ i, runs: sum(c.cells) })).filter((c) => c.runs > 0)
      const today = cols.find((c) => c.cells.some((x) => x.classList.contains('is-now')))
      const todayRuns = today ? sum(today.cells) : -1
      // The column each seeded run belongs in: the page's own list of dates (data-date, local YYYY-MM-DD) searched for the
      // local day of the run's seeded start. -1 when no column carries that day.
      const keyOf = (ms) => {
        const d = new Date(ms)
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      }
      const dates = cols.map((c) => c.date)
      const expected = seeded.map((s) => ({ days: s.days, col: dates.indexOf(keyOf(s.to)), origCol: dates.indexOf(keyOf(s.from)) }))
      return { withRuns, todayRuns, todayCol: cols.indexOf(today), columns: cols.length, expected, total: withRuns.reduce((a, c) => a + c.runs, 0), todayText: document.querySelector('[data-testid=dash-activity-today]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '', totalText: document.querySelector('[data-testid=dash-activity-total]')?.textContent?.trim() ?? '' }
    }, moved)
    check(moved.length === 4 && md.withRuns.length >= 3, 'MD the activity map shows runs on several day columns after the history is seeded', JSON.stringify(md))
    // A column index is "that many places left of the run's original day"; the original day is wherever the page put it
    // (today, or yesterday when midnight passed in between), so the check holds on either side of midnight.
    if (md.todayCol === 13 && md.expected.some((e) => e.origCol !== 13)) log('MD the date changed between seeding and reading (original columns', JSON.stringify(md.expected.map((e) => e.origCol)), '); expected columns follow each seeded timestamp')
    const mdPlaced = md.expected.every((e) => e.col >= 0 && e.col === e.origCol - e.days && md.withRuns.some((c) => c.i === e.col && c.runs >= md.expected.filter((x) => x.col === e.col).length))
    check(mdPlaced && md.expected.some((e) => e.days === 3) && md.expected.some((e) => e.days === 5) && md.expected.some((e) => e.days === 9), 'MD runs 3, 5 and 9 days back sit in the columns that many places left of the column of their original day', JSON.stringify({ expected: md.expected, withRuns: md.withRuns, todayCol: md.todayCol }))
    check(md.todayText.includes(`${md.todayRuns} run`) || (md.todayRuns === 0 && /No runs started today yet/.test(md.todayText)), 'MD the "Today" footer reads today\'s own count, not the 14-day total', JSON.stringify(md))
    check(md.totalText === `${md.total} runs · 14 days`, 'MD the map total counts every column', JSON.stringify(md))
    const mdCards = await T('dash-stat').evaluateAll((els) =>
      Object.fromEntries(
        els.map((li) => {
          const v = li.querySelector('.chart-stat-value')
          const d = li.querySelector('.chart-delta')
          return [li.getAttribute('data-stat'), { value: (v?.querySelector('[aria-hidden=true]') ?? v)?.textContent?.trim(), dir: d ? (d.classList.contains('is-up') ? 'up' : d.classList.contains('is-down') ? 'down' : 'same') : 'none', move: d?.textContent?.replace(/\s+/g, ' ').trim() }]
        })
      )
    )
    // Runs in the last 7 days = all but the 9-days-back one; the 7 days before hold that one (1): up by (value - 1).
    const runsNow = Number(mdCards.runs?.value)
    check(runsNow === md.total - 1 && mdCards.runs?.dir === 'up' && new RegExp(`^.?\\s*${runsNow - 1} vs the 7 days before`).test(mdCards.runs?.move ?? ''), 'MD the Runs card counts the last 7 days and says how much it moved against the 7 days before', JSON.stringify(mdCards.runs))
    // The kit draws a change line only for a known figure: a lower bound ("$0.04+") or a word ("Not priced") has none.
    const spendKnown = /^\$[\d.,]+$/.test(mdCards.spend?.value ?? '')
    check(spendKnown ? /vs the 7 days before|No change|Not compared|No prior data/.test(mdCards.spend?.move ?? '') : mdCards.spend?.dir === 'none', 'MD the Spend card has a movement line when its figure is known (none for a lower bound or a word)', JSON.stringify(mdCards.spend))
    check(Object.values(mdCards).every((c) => c.dir === 'none' || (c.move ?? '').length > 0), 'MD a rise or fall is a change line in words (the kit draws the arrow before them)', JSON.stringify(mdCards))
    const sinceMd = await T('dash-since').first().evaluate((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()).catch(() => '')
    const endedAfter = await page.evaluate(async (t0) => {
      const projects = await window.orgai.projects.list()
      let n = 0
      for (const p of projects) for (const r of await window.orgai.runs.list(p.id)) if ((r.kind === undefined || r.kind === 'work') && (r.endedAt ?? 0) > t0 - 60_000) n++
      return n
    }, T0).catch(() => -1)
    const sinceBody = sinceMd.replace(/^Since .+?: (?=\d)/, '')
    const sinceCount = [...sinceBody.matchAll(/(\d+) (?:runs? finished|failed|stopped)/g)].map((m) => Number(m[1])).reduce((a, b) => a + b, 0)
    // With the page clock faked up to a day ahead (E2E_MD_FAKE_AFTER_MIDNIGHT) the last visit is a day old and the line is not
    // the one this check describes, so the proof run leaves it out; every other MD check runs.
    if (process.env.E2E_MD_FAKE_AFTER_MIDNIGHT) log('MD skipped the since line check: the page clock is faked a day ahead')
    else check(/^Since .+: \d+ .+\.$/.test(sinceMd) && sinceCount >= 1 && sinceCount <= endedAfter, 'MD the since line counts only runs that ended after the last visit (the seeded older ones are not in it)', `${sinceMd} (${endedAfter} work runs ended after the last visit)`)
    await shot('multi-day')
  }

  // Deleting a project removes its rows and its pin.
  const left = await deleteProject(page, WAIT)
  check(left === 0, 'the project is deleted')
  await gotoProjects(page)
  await sleep(500)
  check((await page.locator('[data-testid=dash-resume-row]', { hasText: WAIT }).count()) === 0, 'a deleted project leaves no Pick up row')
  const leftPinned = await deleteProject(page, PINNED)
  check(leftPinned === 0, 'the pinned project is deleted')
  await sleep(500)
  check(!((await layoutOf())?.pinned ?? []).includes(pinId), 'A20 deleting a pinned project prunes its pin', JSON.stringify((await layoutOf())?.pinned))
  if (scheduleId) await page.evaluate((id) => window.orgai.schedules.remove(id), scheduleId).catch(() => {})
} catch (e) {
  check(false, 'dashboard script ran to the end', e.stack ?? e.message)
  await screenshot(page, 'dashboard-failure').catch(() => {})
} finally {
  try {
    if (page && !page.isClosed()) {
      await setSettings({ schedulesPaused: false, displayName: undefined }).catch(() => {})
      for (const n of [WAIT, BUSY, PINNED, SCHED, INLINE, COMPOUND]) {
        const left = await deleteProject(page, n)
        check(left === 0, `project "${n}" deleted`, `${left} tile(s) left`)
      }
    }
  } catch (e) {
    check(false, 'projects deleted', e.message)
  }
  await app?.close().catch(() => {})
  for (const r of [repoA, repoB, repoP, repoS, repoC, repoD]) removeFixture(r)
  finish('dashboard')
}
log('done')

/** Set (or clear) the saved display name straight through settings (the long-name size checks). */
async function setName(name) {
  await setSettings({ displayName: name })
  await sleep(300)
}

// ================================================================ inboxChecks (Inbox view, UI overhaul; owner: sh-inbox)
// Appended block, its own launch (the Dashboard run above has finished and closed its app). Token-free, mock adapter.
//  IB  the Inbox opened from the sidebar: the waiting number is the sidebar badge and the Needs-you popover number, oldest
//      first, the selected decision is the run view's own card, J / K / Home / End, Enter goes to the main action and Esc
//      back to the list, an answer selects the next item and says so, a failed run is listed as finished until it is
//      cleared or marked read, the chips and the project filter, "Answer in order", the empty state, both themes and sizes.
// Not covered here: a run that finished successfully (the mock ends sessions only by stop, which is not news; unit tests
// cover it), a question, proposal, merge or install card in the Inbox, screen-reader speech.
{
  const IB_A = 'E2E inbox alpha (orgai test)'
  const IB_B = 'E2E inbox beta (orgai test)'
  const ibRepoA = makeFixtureRepo('inbox-a')
  const ibRepoB = makeFixtureRepo('inbox-b')
  let ibApp
  const ibClean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
  const ibUntil = async (fn, ms = 20_000, every = 200) => {
    const end = Date.now() + t(ms)
    for (;;) {
      const v = await fn().catch(() => null)
      if (v) return v
      if (Date.now() > end) return null
      await sleep(every)
    }
  }
  try {
    const launched = await launch({ shotPrefix: 'inbox' })
    ibApp = launched.app
    const ip = launched.page
    const ipErrors = []
    ip.on('pageerror', (e) => ipErrors.push(e.message))
    const I = (id) => ip.locator(`[data-testid=${id}]`)
    const rows = () => ip.locator('[data-testid=inbox-row]')
    const waitRows = () => ip.locator('[data-testid=inbox-row][data-group=waiting]')
    const rowIds = () => rows().evaluateAll((els) => els.map((e) => e.getAttribute('data-id')))
    const selectedId = () => ip.evaluate(() => document.querySelector('[data-testid=inbox-row][aria-current=true]')?.getAttribute('data-id') ?? null)
    // A short timeout: an absent badge (no waiting decision, or the rail, which has only nav-rail-count) is 0 at once, not after the 30 s default.
    const badge = async () => Number(ibClean(await I('nav-inbox-count').first().innerText({ timeout: t(1500) }).catch(() => '0')) || 0)
    const bell = async () => Number(/Needs you · (\d+)/.exec(ibClean(await I('needs-you-row').first().innerText({ timeout: t(1500) }).catch(() => '')))?.[1] ?? 0)
    const summary = async () => ({
      waiting: Number(await I('inbox-summary').getAttribute('data-waiting')),
      finished: Number(await I('inbox-summary').getAttribute('data-finished')),
      text: ibClean(await I('inbox-summary').innerText())
    })
    const focusIn = (sel) => ip.evaluate((s) => !!document.activeElement?.closest?.(s), sel)
    const focusedRowId = () => ip.evaluate(() => (document.activeElement?.matches?.('[data-testid=inbox-row]') ? document.activeElement.getAttribute('data-id') : null))
    const live = async () => ibClean(await I('inbox-live').innerText().catch(() => ''))
    const liveMatch = async (re) => !!(await until(async () => re.test(await live()), 4000, 100))
    const openInbox = async () => {
      await I('nav-inbox').click()
      await I('inbox-view').waitFor({ timeout: t(10_000) })
      await sleep(400)
    }
    const startViaIpc = (projectId, prompt) => ip.evaluate(({ id, p }) => window.orgai.runs.start({ projectId: id, prompt: p }), { id: projectId, p: prompt })
    const runStatus = (runId) => ip.evaluate((id) => window.orgai.runs.get(id).then((r) => r?.summary?.status ?? null), runId)
    const setSize = (w, h) => setWindowSize(ibApp, ip, w, h, 500)
    const setTheme = (theme) => setThemeAndWait(ip, theme, 600)
    const overflowX = () => ip.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)

    // ---- Empty first: nothing waits, nothing is working.
    await openInbox()
    check((await I('inbox-empty').count()) === 1 && /Nothing is waiting on you/.test(ibClean(await I('inbox-empty').innerText())), 'IB an empty Inbox says "Nothing is waiting on you"')
    check(/(No team has|\d+ teams? (has|have)) a run going/.test(ibClean(await I('inbox-empty').innerText())), 'IB the empty state says how many teams have a run going', ibClean(await I('inbox-empty').innerText()))
    check((await summary()).text === '0 to answer · 0 to read', 'IB the summary reads 0 to answer · 0 to read', (await summary()).text)
    check((await I('inbox-answer-order').count()) === 0 && (await I('inbox-mark-read').count()) === 0 && (await I('inbox-detail-pane').count()) === 0, 'IB no "Answer in order", no "Mark all read" and no message grid while the Inbox is empty')
    check((await ip.locator('main .ui-top h1').innerText()).trim() === 'Needs you', 'IB the page title is the h1 of the shared top bar (the page is named "Needs you")')

    {
      // M4: the team count in the empty state is the sidebar's own count of project rows with a working dot.
      const said = /(\d+) teams? (?:has|have) a run going/.exec(ibClean(await I('inbox-empty').innerText()))
      const sidebarWorking = await ip.locator('#sidebar .ui-dot.is-working').count()
      check(sidebarWorking === (said ? Number(said[1]) : 0), 'IB M4 the empty Inbox names the same number of working teams as the sidebar dots', `${said?.[0] ?? 'no teams'} / ${sidebarWorking} sidebar dots`)
    }
    await launched.shot('empty-dark-1440')
    await setTheme('light')
    await launched.shot('empty-light-1440')
    await setSize(1024, 640)
    check(!(await overflowX()), 'IB light 1024x640: the empty state has no horizontal overflow')
    await launched.shot('empty-light-1024')
    await setTheme('dark')
    await launched.shot('empty-dark-1024')
    await setSize(1440, 900)
    await I('inbox-see-running').click()
    await I('dashboard').waitFor({ timeout: t(10_000) }).catch(() => {})
    check((await I('dashboard').count()) === 1 && (await I('inbox-view').count()) === 0, 'IB "See what is running" goes to Home')

    // ---- Two projects, each with a run that asks for permission.
    const projA = await createProject(ip, { path: ibRepoA, name: IB_A })
    const projB = await createProject(ip, { path: ibRepoB, name: IB_B })
    check(!!projA && !!projB, 'IB two projects created')
    const runA = await startViaIpc(projA.id, 'Inline task')
    await sleep(700)
    const runB = await startViaIpc(projB.id, 'Compound [mock:fatigue]')
    await ibUntil(async () => (await badge()) >= 2, 25_000)
    await openInbox()
    await waitRows().first().waitFor({ timeout: t(15_000) })
    await sleep(500)

    // ---- Count consistency: the sidebar badge, the Needs-you popover and the Inbox are one number.
    const n = await waitRows().count()
    const s0 = await summary()
    check(n >= 2 && n === (await badge()) && n === (await bell()) && n === s0.waiting, 'IB the Inbox rows, its summary, the sidebar badge and the Needs-you row are the same number', `${n} rows / badge ${await badge()} / bell ${await bell()} / summary ${s0.waiting}`)
    check(/^\d+ to answer · 0 to read$/.test(s0.text), 'IB the summary reads "N to answer · M to read"', s0.text)

    // ---- Oldest first: the run that started first is first.
    const ids0 = await rowIds()
    // The Inbox orders by when each decision was raised (PermissionRequest.requestedAt), not by when its run started, so the
    // expected order is read from the runs' own open cards. The [mock:fatigue] run asks at once and can beat the inline one.
    const raisedOf = (id) =>
      ip.evaluate(async (wid) => {
        const [runId, key] = wid.slice(2).split('/')
        const cards = await window.orgai.runs.pendingCards(runId)
        return cards?.permissions?.find((p) => p.id === key)?.requestedAt ?? null
      }, id)
    const raised0 = await Promise.all(ids0.map(raisedOf))
    check(
      raised0.every((t) => typeof t === 'number') && raised0.every((t, i) => i === 0 || t >= raised0[i - 1]) && ids0.some((id) => id?.startsWith(`w:${runA.id}/`)) && ids0.some((id) => id?.startsWith(`w:${runB.id}/`)),
      'IB the longest-waiting decision (earliest requestedAt) is listed first, across both runs',
      JSON.stringify({ ids0, raised0 })
    )
    check((await selectedId()) === ids0[0], 'IB the first item is selected on arrival', String(await selectedId()))
    check(!(await focusIn('[data-testid=inbox-detail-pane]')), 'IB arriving on the Inbox does not move focus into the first card', JSON.stringify(await ip.evaluate(() => document.activeElement?.getAttribute('data-testid'))))

    // ---- The selected decision is the run view's own card.
    const card = ip.locator('[data-testid=inbox-detail-pane] article.decision-card[data-kind=permission]')
    check((await card.count()) === 1, 'IB the selected permission is the real decision card', String(await card.count()))
    check((await card.locator('.decision-footer .btn.primary').count()) === 1, 'IB the card has its own primary button')
    {
      // The message layout: "<who> to you", the subject, a reply bar (a labelled group) with the primary first and Deny last,
      // set apart; the pane bar with previous / next and the position.
      const reply = card.locator('footer.msg-reply[role=group]')
      const labels = await reply.locator('button').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))
      check((await card.locator('.msg-head .msg-to').innerText()).trim() === 'to you' && (await card.locator('h2.msg-sub').count()) === 1, 'IB the open message reads "<who> to you" with the subject as its heading')
      check((await reply.count()) === 1 && labels[0] === 'Allow once' && labels[labels.length - 1] === 'Deny' && /^Answer: /.test((await reply.getAttribute('aria-label')) ?? ''), 'IB the reply bar is a labelled group: Allow once first (primary), Deny last', JSON.stringify(labels))
      check((await I('inbox-position').innerText()).trim() === `1 of ${await rows().count()}` && (await I('inbox-prev').getAttribute('aria-disabled')) === 'true' && (await I('inbox-next').getAttribute('aria-disabled')) === null, 'IB the pane bar says "1 of N"; previous is aria-disabled at the top', await I('inbox-position').innerText())
      await I('inbox-next').click()
      check((await selectedId()) === ids0[1] && (await I('inbox-position').innerText()).trim().startsWith('2 of '), 'IB the next-message button moves the selection like J', String(await selectedId()))
      await I('inbox-prev').click()
      check((await selectedId()) === ids0[0], 'IB the previous-message button moves back', String(await selectedId()))
      // Reviewer M2: at an end the button keeps focus (aria-disabled), so a further Enter neither moves nor lands on a card's action.
      await I('inbox-prev').focus()
      await ip.keyboard.press('Enter')
      await sleep(150)
      check((await ip.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'inbox-prev' && (await selectedId()) === ids0[0] && (await waitRows().count()) === n, 'IB Enter on Previous at the top keeps focus there and answers nothing', String(await ip.evaluate(() => document.activeElement?.getAttribute('data-testid'))))
      await ip.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null))
    }
    const rowsNamed = await rows().evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
    check(rowsNamed.every((t) => /^(Permission|Question|Rule|Proposal|Review|New tool|Plan|Team files|Finished|Failed): /.test(t) && /(run started|waiting) /.test(t)), 'IB each row is named with its kind, ask, who, project and age', JSON.stringify(rowsNamed.slice(0, 2)))
    await ip.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null))
    await launched.shot('waiting-dark-1440')

    // ---- M5: arriving by the keyboard from the sidebar. Focus lands on the first row, J / K work at once, and the Enter
    // that activated the nav row (held, repeating, doubled) reaches neither a row nor a card.
    const waitingBeforeHeld = await waitRows().count()
    await I('nav-home').click()
    await I('dashboard').waitFor({ timeout: t(10_000) })
    await I('nav-inbox').focus()
    await ip.keyboard.down('Enter')
    await ip.keyboard.down('Enter')
    await ip.keyboard.down('Enter')
    await I('inbox-view').waitFor({ timeout: t(10_000) })
    await sleep(500)
    check((await focusedRowId()) === ids0[0], 'IB M5 opening the Inbox from its sidebar row moves focus to the first row', JSON.stringify(await ip.evaluate(() => document.activeElement?.getAttribute('data-testid'))))
    await ip.keyboard.down('Enter')
    await sleep(150)
    await ip.keyboard.up('Enter')
    await sleep(200)
    check((await waitRows().count()) === waitingBeforeHeld && !(await focusIn('[data-testid=inbox-detail-pane]')), 'IB M5 the held Enter that opened the Inbox answered nothing and did not enter a card', `${await waitRows().count()} of ${waitingBeforeHeld}`)
    await ip.keyboard.press('j')
    // The selection changes with the key; the row takes focus on the next animation frame (InboxView focusRow), which a busy
    // runner can deliver a moment after press() returns. Wait for the pair, bounded, instead of reading it in the same tick.
    const jLanded = await ibUntil(async () => (await selectedId()) === ids0[1] && (await focusedRowId()) === ids0[1], 3000, 50)
    check(!!jLanded, 'IB M5 J works straight after arriving by keyboard (no click first)', `selected ${await selectedId()}, focused ${await focusedRowId()}, expected ${ids0[1]}`)
    await ip.keyboard.press('k')
    check((await selectedId()) === ids0[0], 'IB M5 K works straight after arriving by keyboard')
    await ip.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null))

    // ---- Click selects and keeps focus on the list.
    await rows().nth(1).click()
    check((await selectedId()) === ids0[1], 'IB clicking a row selects it', String(await selectedId()))
    check((await focusedRowId()) === ids0[1], 'IB the clicked row keeps focus (the card does not take it)', String(await focusedRowId()))
    check((await ip.locator('[data-testid=inbox-row][aria-current=true]').count()) === 1 && (await ip.locator('[data-testid=inbox-row][tabindex="0"]').count()) === 1, 'IB exactly one row is current and one is a Tab stop')

    // ---- J / K / Home / End.
    await rows().first().click()
    await sleep(200)
    await ip.keyboard.press('j')
    await sleep(200)
    check((await selectedId()) === ids0[1], 'IB J from the first item selects the second', String(await selectedId()))
    check((await focusedRowId()) === ids0[1], 'IB J keeps focus on the selected row', String(await focusedRowId()))
    await ip.keyboard.press('k')
    check((await selectedId()) === ids0[0], 'IB K moves back up', String(await selectedId()))
    await ip.keyboard.press('k')
    check((await selectedId()) === ids0[0], 'IB K at the top stays on the first item')
    await ip.keyboard.press('End')
    check((await selectedId()) === ids0[ids0.length - 1], 'IB End selects the last item', String(await selectedId()))
    await ip.keyboard.press('Home')
    check((await selectedId()) === ids0[0], 'IB Home selects the first item')
    await ip.keyboard.press('ArrowDown')
    check((await selectedId()) === ids0[1], 'IB ArrowDown also moves down')
    await ip.keyboard.press('ArrowUp')

    // ---- No key handling while typing in a field.
    const field = ip.locator('[data-testid=inbox-detail-pane] textarea, [data-testid=inbox-detail-pane] input[type=text]').first()
    if (await field.count()) {
      const before = await selectedId()
      await field.focus()
      await ip.keyboard.type('jkjk')
      check((await selectedId()) === before && (await field.inputValue()) === 'jkjk', 'IB J and K typed into a field do not move the selection', `${before} -> ${await selectedId()}`)
      await field.fill('')
      await rows().first().focus()
    } else log('SKIP typing guard: the selected card has no text field')

    // ---- Enter goes to the main action, Esc goes back to the list.
    await rows().first().focus()
    await ip.keyboard.press('Enter')
    check(await focusIn('[data-testid=inbox-detail-pane]'), 'IB Enter on a row moves focus into the card', JSON.stringify(await ip.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120))))
    check((await selectedId()) === ids0[0] && (await waitRows().count()) === n, 'IB Enter on a row answers nothing', `${await waitRows().count()} of ${n} left`)
    await ip.keyboard.press('j')
    check((await selectedId()) === ids0[0], 'IB J does nothing while focus is inside the card')
    await ip.keyboard.press('Escape')
    await sleep(200)
    check((await focusedRowId()) === ids0[0], 'IB Esc inside the card goes back to the selected row', String(await focusedRowId()))
    check((await waitRows().count()) === n, 'IB Esc answers nothing (a decline is always a visible button)')

    // ---- A held or doubled Enter never answers a permission (the High finding): two waiting permissions, nothing answered.
    const dispatchEnter = (repeat) =>
      ip.evaluate((rep) => {
        const el = document.activeElement
        if (!el) return null
        // dispatchEvent returns false when a listener called preventDefault: the guard swallowed it before the card's button.
        return { notCancelled: el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: rep, bubbles: true, cancelable: true })), inPane: !!el.closest('[data-testid=inbox-detail-pane]') }
      }, repeat)
    await rows().first().focus()
    const heldBefore = await waitRows().count()
    for (let i = 0; i < 5; i++) await ip.evaluate(() => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })))
    await sleep(250)
    check((await waitRows().count()) === heldBefore && heldBefore >= 2 && (await selectedId()) === ids0[0] && (await focusedRowId()) === ids0[0], 'IB IBH1 a repeating Enter (keydown repeat:true) on a row moves nothing and answers nothing', `${await waitRows().count()} of ${heldBefore} waiting, focus on ${await focusedRowId()}`)
    // A real hold: the fresh Enter moves focus to the card; repeats and a second keydown without a keyup are swallowed.
    await ip.keyboard.down('Enter')
    const heldIn = await focusIn('[data-testid=inbox-detail-pane]')
    await ip.keyboard.down('Enter') // the browser marks this repeat:true
    await ip.keyboard.down('Enter')
    const rep = await dispatchEnter(true)
    const dbl = await dispatchEnter(false)
    await ip.keyboard.up('Enter')
    // A rapid second tap, inside the short dwell after the Enter that moved focus.
    await ip.keyboard.press('Enter')
    const tap = await dispatchEnter(false)
    await sleep(250)
    check(heldIn && rep?.inPane === true && rep.notCancelled === false && dbl?.notCancelled === false && tap?.notCancelled === false, 'IB IBH2 Enter held, repeated, doubled without a keyup and tapped again at once is swallowed in the card', JSON.stringify({ heldIn, rep, dbl, tap }))
    check((await waitRows().count()) === heldBefore && (await selectedId()) === ids0[0], 'IB IBH3 a held and rapidly doubled Enter answered nothing: both permissions are still waiting', `${await waitRows().count()} of ${heldBefore} waiting`)
    await ip.keyboard.press('Escape')
    await sleep(200)
    check((await focusedRowId()) === ids0[0], 'IB IBH4 Esc returns to the row after the held-Enter test', String(await focusedRowId()))

    // ---- A fresh Enter right after a move always goes into the card, however late the next animation frame is. On a busy
    // or hidden window the frame can arrive after the person's next key; the move must not depend on it (CI saw Enter land
    // on a row and then be undone by a late focus hand-back). The frame is held back 300 ms here to make that deterministic.
    await rows().nth(1).click()
    check((await selectedId()) === ids0[1] && (await focusedRowId()) === ids0[1], 'IB IBR1 (setup) the second row is selected and focused', `${await selectedId()} / ${await focusedRowId()}`)
    await ip.evaluate(() => {
      window.__rafReal = window.requestAnimationFrame
      window.requestAnimationFrame = (cb) => window.setTimeout(() => cb(performance.now()), 300)
    })
    await ip.keyboard.press('ArrowUp')
    await ip.keyboard.press('Enter')
    const lateInCard = await focusIn('[data-testid=inbox-detail-pane]')
    // Two held-back frames have run: whatever the move queued for the next frame has happened by now.
    await ip.evaluate(() => new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve(null)))))
    const lateStill = await focusIn('[data-testid=inbox-detail-pane]')
    await ip.evaluate(() => {
      window.requestAnimationFrame = window.__rafReal
    })
    check(lateInCard && lateStill && (await selectedId()) === ids0[0] && (await waitRows().count()) === heldBefore, 'IB IBR1 K then an immediate Enter moves focus into the card and a late animation frame does not undo it', JSON.stringify({ lateInCard, lateStill, selected: await selectedId(), left: await waitRows().count() }))
    await ip.keyboard.press('Escape')
    await ibUntil(async () => (await focusedRowId()) === ids0[0], 3000, 50)
    check((await focusedRowId()) === ids0[0], 'IB IBR1 Esc returns to the row', String(await focusedRowId()))

    // ---- The Show selector (replaces the chips), the search and the project filter.
    const pickShow = async (value) => {
      await I('inbox-filter').click()
      await I(`inbox-filter-${value}`).waitFor({ timeout: t(3000) })
      await I(`inbox-filter-${value}`).click()
      // Past the row press guard (a list that just changed order ignores a pointer press for ROW_SETTLE_MS, 350 ms).
      await sleep(450)
    }
    await I('inbox-filter').click()
    await I('inbox-filter-menu').waitFor({ timeout: t(3000) })
    const showOpts = await I('inbox-filter-menu').locator('[role=option]').evaluateAll((els) => els.map((e) => ({ label: (e.textContent ?? '').replace(/\s+/g, ' ').trim(), selected: e.getAttribute('aria-selected'), id: e.getAttribute('data-testid') })))
    check(
      (await I('inbox-filter').getAttribute('aria-haspopup')) === 'listbox' && (await I('inbox-filter').getAttribute('aria-expanded')) === 'true' && showOpts[0]?.selected === 'true' && /^All \(\d+\)/.test(showOpts[0].label) && showOpts.some((o) => /^To answer \(\d+\)/.test(o.label)) && showOpts.some((o) => /^To read \(0\)/.test(o.label)) && showOpts.some((o) => /^Answered \(\d+\)/.test(o.label)) && showOpts.some((o) => /^Permissions \(\d+\)/.test(o.label)),
      'IB the Show menu is a listbox: All, To answer, To read, Answered with counts, then the kinds present',
      JSON.stringify(showOpts)
    )
    await ip.keyboard.press('Escape')
    await sleep(200)
    await pickShow('permission')
    check((await rows().count()) === n && /Permissions/.test(await I('inbox-filter').innerText()), 'IB Show Permissions keeps the permission rows', await I('inbox-filter').innerText())
    await pickShow('read')
    check((await rows().count()) === 0 && (await I('inbox-hidden-waiting').count()) === 1 && /^\d+ decisions? waiting (is|are) not shown\./.test(ibClean(await I('inbox-hidden-waiting').innerText())), 'IB Show To read hides the waiting decisions and says how many are hidden', ibClean(await I('inbox-hidden-waiting').innerText().catch(() => '')))
    await I('inbox-show-all').click()
    await sleep(200)
    check((await rows().count()) === n && (await I('inbox-hidden-waiting').count()) === 0, 'IB "Show everything" brings every waiting decision back')
    // Search: plain text over sender, project, subject and preview; the counts do not change.
    const search = I('inbox-search')
    await search.fill(IB_B.slice(0, 14).toUpperCase())
    await sleep(200)
    const searched = await rowIds()
    check(searched.length >= 1 && searched.every((id) => id?.startsWith(`w:${runB.id}/`)) && (await summary()).waiting === n, 'IB the search filters rows by project name, case-insensitive, and leaves the summary alone', JSON.stringify(searched))
    check((await I('inbox-hidden-waiting').count()) === 1, 'IB a search that hides waiting decisions says how many')
    await search.fill('.*[(')
    await sleep(200)
    check((await rows().count()) === 0 && /Nothing matches these filters/.test(ibClean(await I('inbox-detail-pane').locator('xpath=..').innerText())), 'IB a search with pattern characters is plain text and can match nothing')
    await search.fill('')
    await sleep(200)
    check((await rows().count()) === n, 'IB clearing the search brings every row back')
    const select = ip.getByRole('combobox', { name: 'Project' })
    check((await select.count()) === 1, 'IB a project filter appears when two projects have items')
    const bCount = (await rowIds()).filter((id) => id?.startsWith(`w:${runB.id}/`)).length
    await select.selectOption({ label: `${IB_B} (${bCount})` })
    const onlyB = await rowIds()
    check(onlyB.length >= 1 && onlyB.every((id) => id?.startsWith(`w:${runB.id}/`)), 'IB the project filter keeps only that project\'s items', JSON.stringify(onlyB))
    check((await summary()).waiting === n, 'IB the summary and the badge ignore the filters', String((await summary()).waiting))
    {
      await I('inbox-filter').click()
      await I('inbox-filter-menu').waitFor({ timeout: t(3000) })
      const allLabel = ibClean(await I('inbox-filter-all').innerText())
      await ip.keyboard.press('Escape')
      check(allLabel === `All (${onlyB.length})`, 'IB the Show counts follow the project filter', allLabel)
    }
    await select.selectOption('all')
    check((await rows().count()) === n, 'IB "All projects" brings every item back')

    // ---- Answer in order: the oldest item, with focus on its main action.
    await rows().last().click()
    await I('inbox-answer-order').click()
    await sleep(500)
    check((await selectedId()) === ids0[0], 'IB "Answer in order" selects the oldest waiting item', String(await selectedId()))
    check(await focusIn('[data-testid=inbox-detail-pane]'), 'IB "Answer in order" moves focus into the card', JSON.stringify(await ip.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120))))

    // ---- Theme and size sweep on the filled Inbox.
    await ip.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null))
    for (const [theme, w, h] of [['dark', 1024, 640], ['light', 1440, 900], ['light', 1024, 640]]) {
      await setTheme(theme)
      await setSize(w, h)
      check(!(await overflowX()), `IB ${theme} ${w}x${h}: no horizontal overflow`)
      check((await I('inbox-detail-pane').isVisible()) && (await rows().first().isVisible()), `IB ${theme} ${w}x${h}: the list and the card are both on screen or reachable`)
      await launched.shot(`waiting-${theme}-${w}`)
    }
    // 760 px (the window cannot be narrower than 1024, so by an emulated viewport): one column, the list above the message.
    for (const theme of ['dark', 'light']) {
      await setTheme(theme)
      await ip.setViewportSize({ width: 760, height: 900 })
      await sleep(500)
      const cols = await ip.evaluate(() => {
        const list = document.querySelector('[data-testid=inbox-list]')?.getBoundingClientRect()
        const pane = document.querySelector('[data-testid=inbox-detail-pane]')?.getBoundingClientRect()
        return list && pane ? { stacked: pane.top >= list.bottom - 1, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 } : null
      })
      check(!!cols && cols.stacked && !cols.overflow, `IB ${theme} 760 px: one column, the list above the message, no horizontal overflow`, JSON.stringify(cols))
      await launched.shot(`waiting-${theme}-760`)
    }
    await ip.setViewportSize({ width: 1424, height: 881 })
    await setTheme('dark')
    await setSize(1440, 900)

    // ---- Keyboard order from the page title: Show, search, project, Answer in order, ONE row, then the pane bar.
    {
      await ip.locator('main .ui-top h1').focus()
      const stops = []
      for (let i = 0; i < 9; i++) {
        await ip.keyboard.press('Tab')
        stops.push(await ip.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName))
      }
      const want = ['inbox-filter', 'inbox-search', 'Project', 'inbox-answer-order', 'inbox-row', 'inbox-prev', 'inbox-next', 'inbox-open-run']
      check(want.every((w, i) => stops[i] === w) && stops.filter((s) => s === 'inbox-row').length === 1, 'IB Tab order: Show, search, project, Answer in order, one row stop, previous, next, Open the run', JSON.stringify(stops))
      await ip.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null))
    }

    // ---- Answer one in the Inbox: the next item is selected and announced.
    await rows().first().click()
    // Waiting rows only: an answered decision stays in the list as its own row (data-group=answered, id a:...).
    const waitIds = () => waitRows().evaluateAll((els) => els.map((e) => e.getAttribute('data-id')))
    const idsBefore = await waitIds()
    const bellBefore = await bell()
    // By keyboard, as a hold: Enter on the row moves focus to Allow once and is released; a deliberate Enter answers exactly
    // this one while the key stays down; the held Enter then repeats and answers nothing else.
    await rows().first().focus()
    await ip.keyboard.press('Enter')
    await sleep(600)
    const onPrimary = await ip.evaluate(() => !!document.activeElement?.matches?.('[data-testid=inbox-detail-pane] .decision-footer .btn.primary'))
    check(onPrimary && (await waitRows().count()) === n, 'IB IBH5 after Enter on the row and a release, focus is on the card\'s primary button and nothing is answered', String(await waitRows().count()))
    await ip.keyboard.down('Enter')
    await sleep(80)
    await ip.keyboard.down('Enter')
    await ibUntil(async () => !(await waitIds()).includes(idsBefore[0]), 15_000)
    await sleep(500)
    const heldFocus = await focusedRowId()
    for (let i = 0; i < 4; i++) {
      await ip.keyboard.down('Enter')
      await sleep(150)
    }
    await ip.keyboard.up('Enter')
    await sleep(300)
    const idsAfter = await waitIds()
    // Identify decisions by id, not by count: an answered [mock:fatigue] permission can be followed by a NEW one from the same run.
    // Exactly the selected decision is gone, every other earlier decision is still waiting (the held repeats answered nothing
    // more), and at most the one follow-up is new.
    const stillThere = idsBefore.slice(1).every((id) => idsAfter.includes(id))
    const fresh = idsAfter.filter((id) => !idsBefore.includes(id))
    check(!idsAfter.includes(idsBefore[0]) && stillThere && fresh.length <= 1, 'IB IBH6 the deliberate Enter answered exactly the selected permission and the held Enter answered nothing more', JSON.stringify({ before: idsBefore, after: idsAfter, fresh }))
    const nAfter = idsAfter.length
    check(heldFocus === idsAfter[0] && (await focusedRowId()) === idsAfter[0], 'IB IBH7 after the answer focus is on the next ROW (not the next card\'s action), also after the held Enter repeated', `${heldFocus} / ${await focusedRowId()} / ${idsAfter[0]}`)
    check(!(await focusIn('[data-testid=inbox-detail-pane]')), 'IB IBH8 no card took focus on its own after the answer')
    check(!idsAfter.includes(idsBefore[0]), 'IB answering removes the item from the list', JSON.stringify(idsAfter))
    check((await badge()) === nAfter && (await bell()) === nAfter && (await summary()).waiting === nAfter && nAfter === n - 1 + fresh.length, 'IB the badge, the Needs-you row and the summary all drop by the one answered (plus a follow-up from the same run, if any) and agree', `${await badge()} / ${await bell()} / ${(await summary()).waiting}`)
    check((await selectedId()) === idsAfter[0], 'IB the next item is selected after an answer', String(await selectedId()))
    check((await liveMatch(/^Answered\. Next: .+ \d+ of \d+\.$/)), 'IB the live region says what was answered and what is next', await live())
    const afterFocus = await ip.evaluate(() => ({ body: document.activeElement === document.body, inView: !!document.activeElement?.closest?.('[data-testid=inbox-view]') }))
    check(afterFocus.inView && !afterFocus.body, 'IB focus stays in the Inbox after an answer (not on the body)', JSON.stringify(afterFocus))
    check((await ip.locator('[data-testid=inbox-detail-pane] article.decision-card').count()) === 1, 'IB the next decision is shown as its card')
    {
      // The answered decision stays in the list as a closed record and never offers to answer again.
      const answeredId = `a:${idsBefore[0].slice(2)}`
      const answeredRow = ip.locator(`[data-testid=inbox-row][data-id="${answeredId}"]`)
      await ibUntil(async () => (await answeredRow.count()) === 1, 5000)
      check((await answeredRow.count()) === 1 && (await answeredRow.getAttribute('data-group')) === 'answered' && /✓ Allowed once/.test(await answeredRow.innerText()), 'IB the answered permission stays in the list, tagged with what was chosen', await answeredRow.innerText().catch(() => ''))
      await answeredRow.click()
      await sleep(300)
      const pane = I('inbox-detail-pane')
      check(
        (await pane.locator('[data-testid=inbox-answered-status]').innerText()).trim() === 'You: Allowed once' && (await pane.locator('article.decision-card').count()) === 0 && (await pane.getByRole('button', { name: /^(Allow|Deny|Always)/ }).count()) === 0,
        'IB an answered message shows "You: Allowed once" and no answer buttons',
        ibClean(await pane.innerText()).slice(0, 200)
      )
      await ip.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null))
      await launched.shot('answered-dark-1440')
      await pickShow('answered')
      check((await rows().count()) >= 1 && (await waitRows().count()) === 0 && (await ip.locator('[data-testid=inbox-row][data-group=answered]').count()) === (await rows().count()), 'IB Show Answered lists only answered decisions')
      await pickShow('all')
      await waitRows().first().click()
      await sleep(200)
    }

    // ---- A failed run is news until it is cleared or marked read.
    const fail1 = await startViaIpc(projA.id, 'Break it [mock:model-switch-error]')
    const failed1 = await ibUntil(async () => (await runStatus(fail1.id)) === 'error', 25_000)
    check(!!failed1, 'IB the [mock:model-switch-error] run ends in error')
    await ibUntil(async () => (await ip.locator('[data-testid=inbox-row][data-group=finished]').count()) === 1, 15_000)
    const fin = ip.locator('[data-testid=inbox-row][data-group=finished]')
    check((await fin.count()) === 1 && (await fin.first().getAttribute('data-kind')) === 'failed', 'IB a run that ended in an error is listed under "Finished since you last looked"', String(await fin.count()))
    const s1 = await summary()
    check(s1.finished === 1 && s1.waiting === nAfter && /1 to read$/.test(s1.text), 'IB the summary counts it as to read, not to answer', s1.text)
    check((await badge()) === nAfter, 'IB a finished run does not change the sidebar badge', String(await badge()))
    check(/Failed/.test(await fin.first().innerText()) && /\bis-unread\b/.test((await fin.first().getAttribute('class')) ?? ''), 'IB the failed run is an unread row tagged Failed', await fin.first().innerText())
    await pickShow('read')
    check((await rows().count()) === 1 && (await waitRows().count()) === 0, 'IB Show To read lists only finished runs')
    await pickShow('all')
    await fin.first().click()
    await sleep(200)
    check((await fin.count()) === 1 && (await summary()).finished === 0 && !/\bis-unread\b/.test((await fin.first().getAttribute('class')) ?? ''), 'IB opening an unread finished message marks it read and keeps it listed', `${await fin.count()} / ${(await summary()).finished}`)
    check((await I('inbox-finished-open').count()) === 1 && (await I('inbox-finished-clear').count()) === 1 && /Failed/.test(ibClean(await I('inbox-detail').innerText())), 'IB a finished run shows what happened with Open run and Clear', ibClean(await I('inbox-detail').innerText()).slice(0, 160))
    await launched.shot('finished-dark-1440')
    await I('inbox-finished-clear').click()
    await ibUntil(async () => (await fin.count()) === 0, 8000)
    check((await fin.count()) === 0 && (await summary()).finished === 0, 'IB Clear removes the finished run for good')
    check((await liveMatch(/^Cleared\./)), 'IB Clear is announced', await live())
    // Marked read: a second failed run, then "Mark all read".
    const fail2 = await startViaIpc(projB.id, 'Break it again [mock:model-switch-error]')
    await ibUntil(async () => (await runStatus(fail2.id)) === 'error', 25_000)
    await ibUntil(async () => (await fin.count()) === 1, 15_000)
    check((await fin.count()) === 1, 'IB a second failed run is listed')
    await I('inbox-mark-read').click()
    await ibUntil(async () => (await fin.count()) === 0, 8000)
    check((await fin.count()) === 0 && (await I('inbox-mark-read').count()) === 0, 'IB "Mark all read" empties the finished section')
    // The finished list survives leaving and coming back until read (a third run, then Home and back).
    const fail3 = await startViaIpc(projA.id, 'Break it a third time [mock:model-switch-error]')
    await ibUntil(async () => (await runStatus(fail3.id)) === 'error', 25_000)
    await ibUntil(async () => (await fin.count()) === 1, 15_000)
    await I('nav-home').click()
    await sleep(500)
    await openInbox()
    check((await fin.count()) === 1, 'IB an unread finished run is still there after leaving the Inbox and coming back')
    await fin.first().click()
    await I('inbox-finished-open').click()
    await sleep(1200)
    check((await I('inbox-view').count()) === 0, 'IB Open run leaves the Inbox for the run')
    await openInbox()
    check((await fin.count()) === 0, 'IB opening a finished run marks it read')

    // ---- Reviewer M3: a message that replaced the answered one by itself ignores a click for a moment (the click was aimed
    // at the message before it). The card is answered through IPC, as if from elsewhere; the click lands at once.
    {
      await sleep(500)
      await waitRows().first().click()
      await sleep(600)
      const before = await waitIds()
      if (before.length >= 2) {
        const [runId, key] = before[0].slice(2).split('/')
        await ip.evaluate(({ r, k }) => window.orgai.runs.decide({ runId: r, requestId: k, decision: { behavior: 'allow', scope: 'once' } }), { r: runId, k: key })
        await ibUntil(async () => !(await waitIds()).includes(before[0]) && (await ip.locator('[data-testid=inbox-detail-pane] .decision-footer .btn.primary').count()) === 1, 10_000, 20)
        const shownId = await selectedId()
        await ip.locator('[data-testid=inbox-detail-pane] .decision-footer .btn.primary').first().click()
        await sleep(700)
        const after = await waitIds()
        check(shownId === before[1] && after.includes(before[1]), 'IB a click right after the next message replaced the answered one answers nothing', JSON.stringify({ shownId, before, after }))
        await ip.locator('[data-testid=inbox-detail-pane] .decision-footer .btn.primary').first().click()
        await ibUntil(async () => !(await waitIds()).includes(before[1]), 10_000)
        check(!(await waitIds()).includes(before[1]), 'IB once settled, the same click answers it')
      } else log('SKIP settle guard: fewer than two decisions waiting')
    }

    // ---- A double click on the primary answers exactly one decision: the second click never reaches the next message.
    {
      await sleep(500)
      await waitRows().first().click()
      await sleep(500)
      const before = await waitIds()
      if (before.length >= 2) {
        await ip.locator('[data-testid=inbox-detail-pane] .decision-footer .btn.primary').first().dblclick()
        await ibUntil(async () => !(await waitIds()).includes(before[0]), 10_000)
        await sleep(900)
        const after = await waitIds()
        check(!after.includes(before[0]) && before.slice(1).every((id) => after.includes(id)), 'IB a double click on the primary answers exactly one decision', JSON.stringify({ before, after }))
      } else log('SKIP double-click guard: fewer than two decisions waiting')
    }

    // ---- Answer everything left and verify the history after a reload.
    // The mock's second card arrives a beat after the first is answered, so stop only after the list stayed empty a while.
    let quiet = 0
    for (let i = 0; i < 24 && quiet < 3; i++) {
      const before = await waitRows().count()
      if (before === 0) {
        quiet++
        await sleep(700)
        continue
      }
      quiet = 0
      // Past the guards: a list that just moved ignores a row press for 350 ms, a message that replaced the answered one
      // by itself ignores a reply press for 450 ms.
      await sleep(500)
      await waitRows().first().click()
      await sleep(200)
      const primary = ip.locator('[data-testid=inbox-detail-pane] .decision-footer .btn.primary, [data-testid=inbox-detail-pane] .inbox-main').first()
      if (!(await primary.count())) break
      await primary.click()
      await ibUntil(async () => (await waitRows().count()) < before, 12_000)
    }
    const history = ip.locator('[data-testid=inbox-row][data-group=answered]')
    check((await waitRows().count()) === 0, 'IB every waiting decision was answered from the Inbox')
    check((await badge()) === 0 && (await I('nav-inbox-count').count()) === 0, 'IB the sidebar badge is gone with the last decision')
    await history.first().waitFor({ timeout: t(10_000) })
    const historyIds = () => history.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-id')))
    const beforeReload = await historyIds()
    check(beforeReload.length >= n && (await I('inbox-empty').count()) === 0, 'IB all answered decisions remain visible by default')
    check((await history.locator('time').allTextContents()).every(age => /^(just now|\d+[mhd] ago)$/.test(age)), 'IB answered rows show compact ages')
    await setSize(1024, 640)
    check(!(await overflowX()), 'IB history fits at 1024x640')
    await launched.shot('answered-dark-1024')
    await ip.reload()
    await openInbox()
    await history.first().waitFor({ timeout: t(10_000) })
    check(JSON.stringify(await historyIds()) === JSON.stringify(beforeReload) && (await badge()) === 0, 'IB reload restores the same history without pending decisions')
    await I('nav-home').click()
    await I('dashboard').waitFor({ timeout: t(10_000) })
    check(ipErrors.length === 0, 'IB no page errors', ipErrors.join(' | ').slice(0, 300))

    for (const name of [IB_A, IB_B]) {
      const left = await deleteProject(ip, name)
      check(left === 0, `IB project "${name}" deleted`, `${left} tile(s) left`)
    }
  } catch (e) {
    check(false, 'inbox checks ran to the end', e.stack ?? e.message)
  } finally {
    await ibApp?.close().catch(() => {})
    removeFixture(ibRepoA)
    removeFixture(ibRepoB)
    finish('inbox')
  }
}
