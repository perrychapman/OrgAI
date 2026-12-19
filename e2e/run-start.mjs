// Token-free (mock adapter, temp ORGAI_DATA_DIR, two mock-proxy connections). The run settings row: Model, Effort,
// Permission and Goal chips on the New run page (data-surface=start) and above the live composer (data-surface=live).
// docs/design/ux-review-run-start-pre.md. Check names carry a tag where a check needs more than this tree always has:
//   (live row)    needs the live composer's settings row (RunSettingsRow surface=live, run-permission-note, run-meta-permission)
//   (merged mock) needs the mock adapter that applies runs:setPermissionMode and the [mock:mode-refuse] /
//                 [mock:mode-reports-unchanged] markers
// Sections:
//   1 defaults   2 pick model / effort / permission / goal then Start   3 a start refusal keeps the draft
//   4 widening on the start page   5 mid-run narrowing   6 mid-run widening, confirm and cancel
//   7 ended run: saved for the next message   8 mock markers   9 keyboard pass   V sizes x themes
import { check, cleanup, finish, launch, log, makeFixtureRepo, openAppSettings, openProject, openTeam, projectTab, removeFixture, setReduceMotion, sleep, t, until } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const NAME = 'E2E run start (orgai test)'
const repo = makeFixtureRepo('run-start')
const { app, page, shot } = await launch({ shotPrefix: 'run-start' })

const T = (id) => `[data-testid=${id}]`
const START_ROW = `${T('run-settings')}[data-surface=start]`
const LIVE_ROW = `${T('run-settings')}[data-surface=live]`
// The Permissions selector shows the mode's full title (F7); the exact mode name and the help are in its title, its name and the options.
const MODE_TITLE = { auto: 'Go ahead within the rules', acceptEdits: 'Edit freely, ask for commands', default: 'Ask before risky actions', dontAsk: 'Never ask', plan: 'Plan only', bypassPermissions: 'Skip all checks' }
const MODE_NAME = MODE_TITLE
// The live dock shows the same title as the menu (walk M2: one name per mode); a narrow chip truncates it with an ellipsis.
const LIVE_MODE = MODE_TITLE
// A selector's options (F7): the listbox options of its menu, picked by value.
const OPT = (value) => `[role=option][data-value="${value}"]`
const IDLE_MARK = '[mock:model-switch]'

let gatewayA = ''
let gatewayB = ''
let project

// ---------- helpers ----------

async function section(name, fn) {
  try {
    await fn()
  } catch (e) {
    check(false, `${name} runs to the end`, String(e.message ?? e).split('\n')[0])
    await shot(`failure-${name.replace(/\W+/g, '-')}`).catch(() => {})
  }
}

const mainSize = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => {
    const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/run/'))
    win.setContentSize(cw, ch)
  }, [w, h])
  await page.waitForFunction((cw) => Math.abs(window.innerWidth - cw) <= 1, w, { timeout: t(10_000) }).catch(() => {})
  // The height may not be granted exactly (macOS): wait until it is stable across two reads instead.
  let last = -1
  for (let i = 0; i < 20; i++) {
    const cur = await page.evaluate(() => window.innerHeight)
    if (cur === last) break
    last = cur
    await sleep(150)
  }
  await sleep(250)
  const real = await page.evaluate(() => `${window.innerWidth}x${window.innerHeight}`)
  console.log(`viewport requested ${w}x${h}, actual ${real}`)
}
const setTheme = (theme) =>
  page.evaluate(async (t) => {
    const s = await window.orgai.settings.get()
    const { dataDir: _d, appVersion: _v, ...rest } = s
    await window.orgai.settings.set({ ...rest, appearance: { ...rest.appearance, theme: t } })
  }, theme)

/** Reload the renderer (the store re-reads projects), open the project's New run page. */
async function reopen() {
  await page.reload()
  await page.waitForSelector('#sidebar', { timeout: t(60_000) })
  await openProject(page, NAME)
  await projectTab(page, 'Live').click()
  if (!(await page.locator('.new-run').count())) await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(10_000) })
  await page.locator(START_ROW).waitFor({ timeout: t(10_000) })
  // The default model needs the project's connection catalog.
  await page.waitForFunction(() => !/Project default/.test(document.querySelector('[data-testid=run-model-current]')?.textContent ?? ''), null, { timeout: t(10_000) }).catch(() => {})
}

const saveProject = (patch) =>
  page.evaluate(async ({ id, patch }) => {
    const p = (await window.orgai.projects.list()).find((x) => x.id === id)
    const root = p.roles.find((r) => r.reportsTo === null)
    const { rootEffort, ...rest } = patch
    return window.orgai.projects.save({
      ...p,
      ...rest,
      roles: p.roles.map((r) => (r.id === root.id && 'rootEffort' in patch ? { ...r, effort: rootEffort } : r))
    })
  }, { id: project.id, patch })

const runsOf = () => page.evaluate((id) => window.orgai.runs.list(id), project.id)
const getRun = (id) => page.evaluate((rid) => window.orgai.runs.get(rid), id)
async function newestRunAfter(count) {
  for (let i = 0; i < 100; i++) {
    const list = await runsOf()
    if (list.length > count) return [...list].sort((a, b) => b.startedAt - a.startedAt)[0]
    await sleep(100)
  }
  return undefined
}
const waitStatus = (id, statuses, timeout = 25_000) =>
  page.waitForFunction(async ({ id, statuses }) => statuses.includes((await window.orgai.runs.get(id))?.summary.status), { id, statuses }, { timeout: t(timeout), polling: 200 })
const startViaApi = async (prompt, extra = {}) => {
  const run = await page.evaluate((a) => window.orgai.runs.start(a), { projectId: project.id, prompt, ...extra })
  await waitStatus(run.id, ['idle'])
  return run
}

let view
async function openRunWindow(run, size) {
  for (const w of app.windows()) if (w !== page) await w.close().catch(() => {})
  view = undefined
  await page.evaluate((r) => window.orgai.window.openRun({ projectId: r.projectId, runId: r.id }), run)
  for (let i = 0; i < 60 && !view; i++) {
    view = app.windows().find((w) => w !== page)
    if (!view) await sleep(100)
  }
  if (!view) throw new Error('Run window did not open')
  view.setDefaultTimeout(10_000)
  await view.waitForSelector('.composer textarea', { timeout: t(20_000) })
  if (size) {
    await app.evaluate(({ BrowserWindow }, { id, w, h }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(id))?.setContentSize(w, h), { id: run.id, w: size[0], h: size[1] })
    await sleep(300)
  }
  return view
}

/** Pick a mode in the permission popover of `p` (page or window): one click on the option applies it. */
async function chooseMode(p, mode) {
  await p.locator(T('run-permission-change')).click()
  await p.locator(T('run-permission-picker')).waitFor({ state: 'visible' })
  await p.locator(`${T('run-permission-choice')}[data-value="${mode}"]`).click()
}
/** What the live permission status region (polite, screen-reader only) says: a success leaves no visible line. */
const statusText = async (p) => ((await p.locator(T('run-permission-status')).textContent({ timeout: t(5000) }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
const waitStatusText = (p, re) => p.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-testid=run-permission-status]')?.textContent ?? ''), re.source, { timeout: t(8000) }).catch(() => {})
/** The live bar's geometry that must not depend on how the run got there: its height and each item's offset inside it. */
const rowGeometry = (p) =>
  p.evaluate(() => {
    const row = document.querySelector('[data-testid=run-settings][data-surface=live]')
    const rr = row.getBoundingClientRect()
    return {
      height: Math.round(rr.height),
      noteBlock: document.querySelectorAll('[data-testid=run-settings] > .run-settings-note, [data-testid=run-settings] > .run-permission-note').length,
      // The bar never scrolls sideways (the old row did): nothing is hidden behind a scrollbar at 1024 px.
      scrolls: row.scrollWidth > row.clientWidth + 1,
      chips: [...row.children].map((c) => `${c.getAttribute('data-testid') ?? c.className.split(' ')[0]}@${Math.round(c.getBoundingClientRect().left - rr.left)}`)
    }
  })
const activeTestId = (p) =>
  p.evaluate(() => {
    const el = document.activeElement
    return el?.getAttribute('data-testid') ?? (el?.tagName === 'TEXTAREA' ? 'TEXTAREA' : (el?.getAttribute('aria-label') ?? el?.tagName))
  })
const text = async (p, sel) => ((await p.locator(sel).first().innerText({ timeout: t(5000) }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
/** Text inside an open menu: a panel is hidden until it is placed, and hidden text reads as '' (innerText), so wait for it to show. */
const menuText = async (p, sel) => {
  await p.locator(sel).first().waitFor({ state: 'visible', timeout: t(5000) }).catch(() => {})
  return text(p, sel)
}

/**
 * Move keyboard focus to `selector` inside an open popover (a radio other than the one the Popover focused first),
 * retrying briefly while the panel finishes opening.
 */
async function focusInside(selector, p = page) {
  for (let i = 0; i < 40; i++) {
    const ok = await p.evaluate((sel) => {
      const el = document.querySelector(sel)
      el?.focus()
      return !!el && document.activeElement === el
    }, selector)
    if (ok) return
    await sleep(50)
  }
  throw new Error(`could not focus ${selector}`)
}

async function pickStartModel(modelId, connection) {
  await page.locator(T('run-model-change')).click()
  await page.locator(T('run-model-picker')).waitFor({ state: 'visible' })
  const choice = page.locator(`${T('run-model-choice')}[value="${modelId}"][data-connection="${connection}"]`)
  await choice.waitFor({ timeout: t(15_000) })
  // The Popover is placed once; a catalog that loads after that can grow the panel past the window edge (see the V check).
  // Place it again so the option is reachable.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await sleep(100)
  // One click picks it and closes the picker.
  await choice.click()
  await page.locator(T('run-model-picker')).waitFor({ state: 'hidden' })
}

/** P11: the Spending limit is a selector; "Custom" opens the amount field (`new-run-limit`) beside it, focused. */
async function openCustomLimit() {
  if (await page.locator(`input${T('new-run-limit')}`).count()) return
  await page.locator(T('new-run-limit-change')).click()
  await page.locator(T('new-run-limit-picker')).waitFor({ state: 'visible' })
  await page.locator(`${T('new-run-limit-picker')} [role=option][data-value="custom"]`).click()
  await page.locator(`input${T('new-run-limit')}`).waitFor({ state: 'visible', timeout: t(5000) })
}

try {
  await setReduceMotion(page, 'on')

  // ---------- setup: two mock gateways, a mock project on the first ----------
  const setup = await page.evaluate(async (repo) => {
    const a = await window.orgai.connections.createProxy({ name: 'Start gateway', kind: 'litellm', anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'mock-key' })
    await window.orgai.connections.connect(a.connection.id)
    await window.orgai.connections.setDefault(a.connection.id)
    const b = await window.orgai.connections.createProxy({ name: 'Spare gateway', kind: 'openai-compatible', anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'mock-key' })
    await window.orgai.connections.connect(b.connection.id)
    const created = await window.orgai.projects.create({ path: repo, name: 'E2E run start (orgai test)', mock: true })
    const saved = await window.orgai.projects.save({ ...created, autoContinue: false, provider: { ...created.provider, connection: a.connection.id } })
    return { a: a.connection.id, b: b.connection.id, project: saved }
  }, repo)
  gatewayA = setup.a
  gatewayB = setup.b
  project = setup.project
  check(project.provider.id === 'mock' && project.provider.connection === gatewayA, 'fixture project is a mock project on the first gateway')
  await reopen()

  // ---------- 1. defaults ----------
  await section('defaults', async () => {
    check((await page.locator(START_ROW).count()) === 1, '1 the start page has one run settings row')
    check((await page.locator(T('run-settings-note')).count()) === 1, '1 run-settings-note appears once')
    const order = await page.evaluate(() => [...document.querySelectorAll('[data-testid=run-settings] .popover-wrap > button')].map((b) => b.getAttribute('data-testid')))
    check(JSON.stringify(order) === JSON.stringify(['run-model-change', 'run-effort-change', 'run-permission-change', 'run-planning-change', 'run-goal-change', 'new-run-limit-change']), '1 chips are Model, Effort, Permission, Planning, Goal, Spending limit in that order', order.join(','))
    // P11: the banner ends with Reset; the spending limit starts on the project's own limit.
    check((await page.locator(`${START_ROW} ${T('new-run-reset')}`).count()) === 1, '1 the banner ends with Reset')
    check((await page.locator(T('new-run-limit-change')).getAttribute('data-default')) === 'true', '1 the Spending limit selector starts on the project default')
    check((await text(page, T('run-planning-current'))) === 'Quick plan', '1 Planning chip says Quick plan by default', await text(page, T('run-planning-current')))
    const model = await text(page, T('run-model-current'))
    check(/opus/i.test(model) && /Start gateway/.test(model), '1 Model chip shows the root model on the project connection', model)
    check((await text(page, T('run-effort-current'))) === 'Model default', '1 Effort chip says Model default while the root role sets none', await text(page, T('run-effort-current')))
    // Fresh mock projects start in Unattended (auto): a permissive default shows the warning tone, still the default.
    check((await text(page, T('run-permission-current'))) === MODE_NAME.auto, '1 Permission chip shows the project mode (Unattended)', await text(page, T('run-permission-current')))
    check((await page.locator(T('run-permission-change')).getAttribute('data-tone')) === 'warning', '1 a permissive project mode carries data-tone=warning')
    // F7: the value is the mode's full title; the exact mode name rides in the accessible name and the tooltip.
    const permName = (await page.locator(T('run-permission-change')).getAttribute('aria-label')) ?? ''
    check(permName.startsWith(`Permissions: ${MODE_TITLE.auto}, mode name `), '1 (e) the Permissions selector is named by its full title and the exact mode name', permName)
    check(((await page.locator(T('run-permission-change')).getAttribute('aria-haspopup')) === 'listbox'), '1 every selector is a listbox trigger')
    check((await text(page, T('run-goal-current'))) === 'Balanced', '1 Goal chip shows Balanced', await text(page, T('run-goal-current')))
    for (const id of ['run-model-change', 'run-effort-change', 'run-permission-change', 'run-planning-change', 'run-goal-change']) {
      check((await page.locator(T(id)).getAttribute('data-default')) === 'true', `1 ${id} is data-default=true`)
    }

    // Now set a root effort and a plain project mode through the app and look again.
    await saveProject({ rootEffort: 'high', permissionMode: 'default' })
    await reopen()
    check((await text(page, T('run-effort-current'))) === 'High', '1 Effort chip shows the root role effort', await text(page, T('run-effort-current')))
    check((await page.locator(T('run-effort-change')).getAttribute('data-default')) === 'true', '1 the root role effort is still the default')
    check((await text(page, T('run-permission-current'))) === MODE_NAME.default, '1 Permission chip follows the saved project mode', await text(page, T('run-permission-current')))
    check((await page.locator(T('run-permission-change')).getAttribute('data-tone')) === null, '1 a plain project mode has no warning tone')

    // Copy that moved with this change.
    check((await page.locator('.composer textarea').getAttribute('placeholder')) === 'What should the team do?', '1 the placeholder is "What should the team do?" (P11 board)')
    check((await page.locator('.composer textarea').getAttribute('aria-label')) === 'Task', '1 the task box is named "Task"')
    check((await page.locator('.composer-mode-label').textContent())?.trim() === 'New run', '1 the composer label is "New run" (kept for assistive tech)')
    check((await page.locator(T('new-run-mode-desc')).count()) === 0, '1 the Ask page duplicate line (new-run-mode-desc) is gone')
    await page.locator(T('run-goal-change')).click()
    await page.locator(T('run-goal-picker')).waitFor({ state: 'visible' })
    const goals = await page.locator(`${T('run-goal-picker')} [role=option] .ui-opt-name`).allTextContents()
    check(JSON.stringify(goals.map((g) => g.trim())) === JSON.stringify(['Balanced', 'Finish sooner', 'Spend less']), '1 goal options are Balanced / Finish sooner / Spend less', goals.join('|'))
    const goalSel = await menuText(page, `${T('run-goal-picker')} [role=option][aria-selected=true] .ui-opt-name`)
    const goalFoot = await menuText(page, T('new-run-goal-help'))
    check(goalSel === 'Balanced' && goalFoot.includes('project default'), '1 the shown goal is the selected option and the footer says it is the project default', `${goalSel} | ${goalFoot}`)
    // Effort: Model default plus the levels, least first, none of them selected twice.
    await page.keyboard.press('Escape')
    await page.locator(T('run-goal-picker')).waitFor({ state: 'hidden' })
    await saveProject({ rootEffort: undefined })
    await reopen()
    await page.locator(T('run-effort-change')).click()
    await page.locator(T('run-effort-picker')).waitFor({ state: 'visible' })
    const effortOpts = await page.locator(`${T('run-effort-picker')} [role=option] .ui-opt-name`).allTextContents()
    check(JSON.stringify(effortOpts.map((g) => g.trim())) === JSON.stringify(['Model default', 'Low', 'Medium', 'High', 'Extra high', 'Max']), '1 effort options are Model default then the levels, least first', effortOpts.join('|'))
    check((await menuText(page, `${T('run-effort-picker')} .ui-pop-foot`)).includes('How hard the lead agent thinks'), '1 the effort menu footer carries the help line')
    await page.keyboard.press('Escape')
    await page.locator(T('run-effort-picker')).waitFor({ state: 'hidden' })
    await saveProject({ rootEffort: 'high', permissionMode: 'default' })
    await reopen()
    await page.locator(T('run-goal-change')).click()
    await page.locator(T('run-goal-picker')).waitFor({ state: 'visible' })
    await page.keyboard.press('Escape')
    await page.locator(T('run-goal-picker')).waitFor({ state: 'hidden' })

    // Ask mode: lead line and the same settings row, goal hidden (it only shapes a team).
    await page.locator('[data-testid=new-run-mode] label', { hasText: 'Ask' }).click()
    check((await page.locator(T('new-run-ask-lead')).count()) === 1, '1 Ask page shows new-run-ask-lead')
    check((await page.locator(START_ROW).count()) === 1 && (await page.locator(T('run-goal-change')).count()) === 0, '1 Ask page keeps the settings row without the Goal chip')
    check((await page.locator(T('run-planning-change')).count()) === 0, '1 Ask page has no Planning chip')
    await page.locator('[data-testid=new-run-mode] label', { hasText: 'Team' }).click()
    await page.locator(T('run-goal-change')).waitFor()
  })

  // ---------- 4. widening on the start page ----------
  await section('start-widening', async () => {
    await chooseMode(page, 'bypassPermissions')
    await page.locator(T('run-permission-confirm')).waitFor({ state: 'visible' })
    check(true, '4 choosing Bypass opens the confirmation')
    await shot('widen-confirm')
    const fitsDialog = () =>
      page.evaluate(() => {
        const d = document.querySelector('dialog[open]')
        const foot = d?.querySelector('.dialog-foot')
        if (!d || !foot) return 'no dialog'
        const dr = d.getBoundingClientRect()
        const inside = (r, o) => r.left >= o.left - 1 && r.right <= o.right + 1 && r.top >= o.top - 1 && r.bottom <= o.bottom + 1
        const win = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
        const bad = [d, ...foot.querySelectorAll('button')].filter((el) => {
          const r = el.getBoundingClientRect()
          return !inside(r, win) || (el !== d && !inside(r, dr))
        })
        return bad.length || foot.scrollWidth > foot.clientWidth ? `overflow: ${bad.length} boxes, foot ${foot.scrollWidth}/${foot.clientWidth}` : 'ok'
      })
    check((await fitsDialog()) === 'ok', '4 the Bypass confirmation and its buttons stay inside the dialog and window', await fitsDialog())
    await page.getByRole('button', { name: 'Keep current', exact: true }).click()
    await page.locator(T('run-permission-confirm')).waitFor({ state: 'hidden' })
    await chooseMode(page, 'auto')
    await page.locator(T('run-permission-confirm')).waitFor({ state: 'visible' })
    check((await fitsDialog()) === 'ok', '4 the Auto confirmation and its buttons stay inside the dialog and window', await fitsDialog())
    await page.getByRole('button', { name: 'Keep current', exact: true }).click()
    await page.locator(T('run-permission-confirm')).waitFor({ state: 'hidden' })
    check((await text(page, T('run-permission-current'))) === MODE_NAME.default, '4 "Keep current" keeps the old mode', await text(page, T('run-permission-current')))
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'run-permission-change', null, { timeout: t(3000) }).catch(() => {})
    check((await activeTestId(page)) === 'run-permission-change', '4 focus returns to the permission chip after Keep current', await activeTestId(page))
    await chooseMode(page, 'bypassPermissions')
    await page.locator(T('run-permission-confirm')).click()
    await page.waitForFunction(() => document.querySelector('[data-testid=run-permission-current]')?.textContent === 'Skip all checks', null, { timeout: t(5000) }).catch(() => {})
    check((await text(page, T('run-permission-current'))) === MODE_NAME.bypassPermissions, '4 confirming sets Bypass', await text(page, T('run-permission-current')))
    const chip = page.locator(T('run-permission-change'))
    check((await chip.getAttribute('data-tone')) === 'danger' && (await chip.getAttribute('data-default')) === 'false', '4 Bypass shows data-tone=danger (not the warning amber) and data-default=false')
    await shot('widen-bypass')
    // Back to the project's mode: that is the default again and is not a widening.
    await chooseMode(page, 'default')
    await page.waitForFunction(() => document.querySelector('[data-testid=run-permission-change]')?.getAttribute('data-default') === 'true', null, { timeout: t(5000) }).catch(() => {})
    check((await chip.getAttribute('data-default')) === 'true' && (await chip.getAttribute('data-tone')) === null, '4 choosing the project mode again is the default without a confirmation')
  })

  // ---------- E. Enter must not send on key repeat or on a press that began outside the field ----------
  await section('enter-guard', async () => {
    await mainSize(1600, 1000)
    await reopen()
    const before = (await runsOf()).length
    const ta = page.locator('.composer textarea')
    const draft = `${IDLE_MARK} the repeat guard draft`
    await ta.fill(draft)
    await ta.focus()
    // A held Enter and a held Ctrl+Enter arrive as repeat keydowns: nothing is sent.
    await ta.evaluate((el) => {
      for (const ctrlKey of [false, true]) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey, repeat: true, bubbles: true, cancelable: true }))
    })
    await sleep(700)
    check((await runsOf()).length === before, 'E Enter and Ctrl+Enter with repeat: true send nothing')
    check((await ta.inputValue()) === draft, 'E the draft is still in the box after repeated Enter')
    // An Enter that went down elsewhere (a button, the page) before the box had focus does not send when focus lands here.
    await ta.evaluate((el) => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      el.focus()
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    await sleep(700)
    check((await runsOf()).length === before, 'E an Enter that began before the box had focus sends nothing')
    // Once that key is released a fresh Enter is allowed again (checked without sending: only the guard state is read).
    await ta.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })))
    check((await ta.inputValue()) === draft, 'E the draft is kept')
    await ta.fill('')
  })

  // ---------- P. images pasted on the New run page ----------
  // In the box, and anywhere on the page while no other text field has focus (Composer pasteAnywhere); a paste into
  // another text field and a text-only paste are never taken.
  await section('paste', async () => {
    await mainSize(1600, 1000)
    await reopen()
    const ta = page.locator('.new-run .composer textarea')
    const thumbsNow = () => page.locator('.new-run .attach-thumb').count()
    const paste = (sel, withImage, txt = '') =>
      page.evaluate(
        ([s, img, tx]) => {
          const el = s ? document.querySelector(s) : document.activeElement ?? document.body
          const dt = new DataTransfer()
          if (img) dt.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], 'shot.png', { type: 'image/png' }))
          if (tx) dt.setData('text/plain', tx)
          const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
          el.dispatchEvent(ev)
          return ev.defaultPrevented
        },
        [sel, withImage, txt]
      )
    await ta.waitFor({ state: 'visible', timeout: t(10_000) })
    await paste('.new-run .composer textarea', true)
    await until(async () => (await thumbsNow()) === 1, 5000)
    check((await thumbsNow()) === 1, 'P a screenshot pasted into the New run box shows a thumbnail')
    // Focus on a setting (a button, not a text field): the image still joins the draft.
    await page.locator(`${START_ROW} button`).first().focus()
    await paste(null, true)
    await until(async () => (await thumbsNow()) === 2, 5000)
    check((await thumbsNow()) === 2, 'P an image pasted with focus on a setting button joins the draft')
    // Focus in another text field (the spending limit's Custom amount): that field keeps the paste, nothing joins the draft.
    await openCustomLimit()
    const limitField = page.locator(`input${T('new-run-limit')}`).first()
    check((await limitField.count()) === 1, 'P the page has another text field (the spending limit)')
    if (await limitField.count()) {
      await limitField.focus()
      const cancelled = await paste(null, true, '5')
      await sleep(400)
      check(cancelled === false && (await thumbsNow()) === 2, 'P a paste into another text field is left to that field')
    }
    check((await paste('.new-run .composer textarea', false, 'plain words')) === false, 'P a text-only paste into the box is not cancelled')
    await shot('new-run-pasted-images')
    while ((await page.locator('.new-run .attach-item').count()) > 0) await page.getByRole('button', { name: 'Remove image 1' }).click()
    await ta.fill('')
    // Reset clears the picks (the Custom amount closes) and not the text.
    await ta.fill('kept by Reset')
    await page.locator(T('new-run-reset')).click()
    check((await page.locator(`input${T('new-run-limit')}`).count()) === 0 && (await page.locator(T('new-run-limit-change')).getAttribute('data-default')) === 'true', 'P Reset returns the spending limit to the project default')
    check((await ta.inputValue()) === 'kept by Reset', 'P Reset keeps the task text')
    await ta.fill('')
  })

  // ---------- W. who will work on it, the spending limit, the one Start ----------
  await section('who-limit', async () => {
    await mainSize(1600, 1000)
    await setTheme('dark')
    await reopen()
    const before = (await runsOf()).length
    check((await page.locator(T('new-run-who')).isVisible()) && (await page.locator(T('new-run-start')).isVisible()), 'W the line with Start is under the box at 1600x1000')
    const under = await page.evaluate(() => {
      const box = document.querySelector('.new-run .composer-field')?.getBoundingClientRect()
      const line = document.querySelector('[data-testid=new-run-who]')?.getBoundingClientRect()
      return { boxBottom: box?.bottom ?? null, lineTop: line?.top ?? null }
    })
    check(under.boxBottom !== null && under.lineTop !== null && under.lineTop >= under.boxBottom - 1, 'W the line sits under the task box (one column)', JSON.stringify(under))
    check((await page.locator('.composer .btn.primary').count()) === 1 && (await page.locator(`.composer ${T('new-run-who')} ${T('new-run-start')}`).count()) === 1, 'W there is one Start and it is the line\'s, inside .composer')
    check(/^Start run/.test(await text(page, T('new-run-start'))), 'W the Start reads "Start run"', await text(page, T('new-run-start')))
    check((await page.locator(T('new-run-start')).isDisabled()), 'W Start is off with an empty draft')
    await page.waitForFunction(() => document.querySelector('[data-testid=new-run-estimate]')?.getAttribute('data-state') !== 'loading', null, { timeout: t(10_000) }).catch(() => {})
    const cost = await text(page, T('new-run-estimate-cost'))
    const time = await text(page, T('new-run-estimate-time'))
    check(cost === 'Unknown' || /^(about )?\$[\d.]+( to \$[\d.]+)?$/.test(cost), 'W the cost is Unknown or a real range, never invented', cost)
    check(time === 'Unknown' || /\d+ (to .*)?(min|h)/.test(time), 'W the time is Unknown or a real figure', time)
    if (cost === 'Unknown') check((await page.locator(T('new-run-estimate-note')).count()) === 1, 'W an Unknown estimate carries main\'s sentence')
    // Groups are native checkboxes; the orchestrator is on and disabled.
    check((await page.locator(`${T('new-run-role-root')}`).isDisabled()) && (await page.locator(T('new-run-role-root')).isChecked()), 'W the orchestrator checkbox is checked and disabled')
    const info = await page.evaluate(async (id) => {
      const p = (await window.orgai.projects.list()).find((x) => x.id === id)
      const root = p.roles.find((r) => r.reportsTo === null)
      return { groups: p.roles.filter((r) => r.reportsTo === root.id).map((r) => r.id), cap: p.maxBudgetUsd ?? null }
    }, project.id)
    const groupBoxes = page.locator(T('new-run-group-check'))
    check((await groupBoxes.count()) === info.groups.length, 'W one checkbox per direct report of the orchestrator', `${await groupBoxes.count()} vs ${info.groups.length}`)
    // The groups sit in the "Who works on it" disclosure, closed at first.
    check((await page.locator(T('new-run-who-toggle')).getAttribute('aria-expanded')) === 'false', 'W the group list starts closed')
    await page.locator(T('new-run-who-toggle')).click()
    check((await page.locator(T('new-run-who-toggle')).getAttribute('aria-expanded')) === 'true', 'W the group list opens')
    // The Spending limit presets: every amount offered is below the project's cap, the project default is first, and
    // "No limit" is offered only when the project has no cap.
    await page.locator(T('new-run-limit-change')).click()
    await page.locator(T('new-run-limit-picker')).waitFor({ state: 'visible' })
    const presets = await page.locator(`${T('new-run-limit-picker')} [role=option]`).evaluateAll((els) => els.map((e) => ({ v: e.getAttribute('data-value'), name: e.querySelector('.ui-opt-name')?.textContent?.trim() ?? '' })))
    check(presets[0]?.v === 'default' && presets.at(-1)?.v === 'custom', 'W the limit menu starts with the project default and ends with Custom', JSON.stringify(presets))
    check(presets.some((o) => /no limit/i.test(o.name)) === (info.cap === null), 'W "No limit" is offered only for a project without a cap', JSON.stringify(presets))
    if (info.cap !== null) check(presets.filter((o) => o.v !== 'default' && o.v !== 'custom').every((o) => Number(o.v) < info.cap), 'W every preset is below the project cap', JSON.stringify(presets))
    const preset = presets.find((o) => o.v !== 'default' && o.v !== 'custom')
    if (preset) {
      await page.locator(`${T('new-run-limit-picker')} [role=option][data-value="${preset.v}"]`).click()
      await page.locator(T('new-run-limit-picker')).waitFor({ state: 'hidden' })
      check((await text(page, T('new-run-limit-current'))) === preset.name && (await page.locator(T('new-run-limit-change')).getAttribute('data-default')) === 'false', 'W a preset shows its amount and marks the selector changed', await text(page, T('new-run-limit-current')))
      check((await page.locator(T('new-run-promise')).innerText()).includes(preset.name), 'W the line under the box says the run pauses at the preset', await page.locator(T('new-run-promise')).innerText())
    } else await page.keyboard.press('Escape')
    // The limit: higher than the project's own is refused with the reason; empty means the project default.
    await openCustomLimit()
    const limit = page.locator(T('new-run-limit'))
    const text1 = `${IDLE_MARK} who and limit`
    // Custom amount receives focus after its picker closes. Let that handoff
    // finish before typing so the draft goes to the composer on macOS too.
    await page.waitForFunction(() => document.activeElement?.dataset.testid === 'new-run-limit', null, { timeout: t(5000) })
    const draftBox = page.locator('.composer textarea')
    await draftBox.click()
    await draftBox.fill(text1)
    check(await draftBox.inputValue() === text1, 'W the task is in the composer before editing the limit')
    if (info.cap !== null) {
      await limit.fill(String(info.cap + 1))
      check((await page.locator(T('new-run-limit-error')).count()) === 1, 'W a limit above the project limit shows its reason')
      await page.locator(T('new-run-start')).click()
      await page.locator(T('composer-error')).waitFor({ state: 'visible', timeout: t(5000) })
      check((await runsOf()).length === before && (await page.locator('.composer textarea').inputValue()) === text1, 'W a refused limit sends nothing and keeps the draft')
    }
    await limit.fill('0')
    check((await page.locator(T('new-run-limit-error')).count()) === 1, 'W a limit of 0 is refused')
    await limit.fill('0.75')
    check((await page.locator(T('new-run-limit-error')).count()) === 0, 'W 0.75 is accepted')
    if (info.groups.length > 0) {
      await groupBoxes.first().uncheck()
      check((await page.locator(T('new-run-group')).first().getAttribute('data-on')) === 'false', 'W unchecking a group marks it off')
    }
    await page.locator(T('new-run-start')).click()
    const run = await newestRunAfter(before)
    check(!!run, 'W Start from the aside creates a run')
    if (run) {
      check(run.runBudgetUsd === 0.75, 'W the run records its own limit', String(run.runBudgetUsd))
      if (info.groups.length > 0) check(JSON.stringify(run.excludedRoleIds) === JSON.stringify([info.groups[0]]), 'W the run records the group left out', JSON.stringify(run.excludedRoleIds))
      await waitStatus(run.id, ['idle']).catch(() => {})
      await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
    }
    // The next draft starts clean again.
    await page.keyboard.press('Control+t')
    await page.locator(T('new-run-limit-change')).waitFor()
    check((await page.locator(`input${T('new-run-limit')}`).count()) === 0 && (await page.locator(T('new-run-limit-change')).getAttribute('data-default')) === 'true', 'W the next draft has no limit of its own')
    check((await page.locator(`${T('new-run-group')}[data-on=false]`).count()) === 0, 'W the next draft has every group on')
    // Narrow (a 1024 window at 150% zoom is about 680 CSS px wide): still one Start, on the line, nothing past the right edge.
    await mainSize(1024, 640)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/run/'))?.webContents.setZoomFactor(1.5))
    await sleep(500)
    check((await page.locator('.composer .btn.primary').count()) === 1 && (await page.locator(T('new-run-start')).count()) === 1, 'W narrow: the line keeps the one Start')
    const narrow = await page.evaluate(() => {
      const r = document.querySelector('[data-testid=new-run-start]')?.getBoundingClientRect()
      const page = document.querySelector('[data-testid=new-run-page]')
      return { right: r?.right ?? null, iw: window.innerWidth, scrolls: page ? page.scrollWidth > page.clientWidth + 1 : null }
    })
    check(narrow.right !== null && narrow.right <= narrow.iw + 0.5 && narrow.scrolls === false, 'W narrow: Start stays inside the window and the page never scrolls sideways', JSON.stringify(narrow))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/run/'))?.webContents.setZoomFactor(1))
    await sleep(300)
    await mainSize(1600, 1000)
  })

  // ---------- S. stray clicks: the banner's menus open over the line (Reviewer P11 M1, L4) ----------
  await section('stray-clicks', async () => {
    await reopen()
    const before = (await runsOf()).length
    const draft = `${IDLE_MARK} stray`
    await page.locator('.composer textarea').fill(draft)
    await page.locator('[data-testid=new-run-mode] label', { hasText: 'Ask' }).click()
    const modeIs = async () => (await page.locator('[data-testid=new-run-mode] .seg-item.on').innerText()).replace(/\s+/g, ' ').trim()
    check((await modeIs()) === 'Ask one assistant', 'S Ask is chosen')
    // A menu option is chosen (the menu closes), then the second click of that double click lands on the line.
    await page.locator(T('run-effort-change')).click()
    await page.locator(T('run-effort-picker')).waitFor({ state: 'visible' })
    // Deliver both second clicks immediately after the native close event.
    // Separate Playwright round trips can exceed the double-click interval on CI.
    await page.evaluate(() => {
      const onClose = (event) => {
        if (event.newState !== 'closed' || !event.target.closest('[data-testid=run-effort-picker]')) return
        document.removeEventListener('toggle', onClose, true)
        const team = [...document.querySelectorAll('[data-testid=new-run-mode] label')].find(el => el.textContent.includes('Team'))
        for (const el of [team, document.querySelector('[data-testid=new-run-start]')]) {
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }))
        }
        document.documentElement.dataset.strayClicksSent = 'true'
      }
      document.addEventListener('toggle', onClose, true)
    })
    await page.locator(`${T('run-effort-picker')} [role=option]`).nth(1).click()
    await page.waitForFunction(() => document.documentElement.dataset.strayClicksSent === 'true', null, { timeout: t(5000) })
    await sleep(700)
    check((await modeIs()) === 'Ask one assistant', 'S the second click of a double click on a menu option does not flip Team / Ask')
    check((await runsOf()).length === before && (await page.locator('.composer textarea').inputValue()) === draft, 'S nor does it press Start: nothing starts and the draft stays')
    // A plain click later still works.
    await page.locator('[data-testid=new-run-mode] label', { hasText: 'Team' }).click()
    check((await modeIs()) === 'Team', 'S a later click on Team works')
    await page.locator(T('new-run-reset')).click()
    await page.locator('.composer textarea').fill('')
  })

  // ---------- V. sizes x themes ----------
  await section('visual', async () => {
    for (const [w, h] of [[1600, 1000], [1024, 640]]) {
      for (const theme of ['dark', 'light']) {
        await mainSize(w, h)
        await setTheme(theme)
        await sleep(250)
        const m = await page.evaluate(() => {
          const row = document.querySelector('[data-testid=run-settings]')
          const start = document.querySelector('.composer .btn.primary')?.getBoundingClientRect()
          return {
            pageOverflow: document.documentElement.scrollWidth > innerWidth,
            // The bar wraps on the start page: nothing runs off the window or is clipped by a scrolling row.
            rowScrolls: row.scrollWidth > row.clientWidth + 1,
            chipsOut: [...row.querySelectorAll('.ui-sel')].some((c) => { const b = c.getBoundingClientRect(); return b.right > innerWidth + 1 || b.left < -1 }),
            startVisible: !!start && start.bottom <= innerHeight + 1 && start.top >= 0,
            h: innerHeight
          }
        })
        const tag = `${w}x${h} ${theme}`
        check(!m.pageOverflow, `V no horizontal overflow on the New run page ${tag}`)
        check(!m.chipsOut, `V every selector is inside the window ${tag}`)
        check(!m.rowScrolls, `V the start bar does not scroll sideways ${tag}`)
        check(m.startVisible, `V the Start button is inside the window ${tag}`)
        await shot(`start-${w}-${theme}`)
        for (const [trigger, picker] of [['run-model-change', 'run-model-picker'], ['run-permission-change', 'run-permission-picker']]) {
          await page.locator(T(trigger)).click()
          await page.locator(T(picker)).waitFor({ state: 'visible' })
          // Measure the panel with its content: the model list loads after the panel opens.
          await page.locator(`${T(picker)} [data-testid$=-choice]`).first().waitFor({ timeout: t(15_000) })
          await sleep(300)
          const box = await page.locator(T(picker)).boundingBox()
          const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))
          check(!!box && box.y >= 0 && box.y + box.height <= vp.h + 1 && box.x >= 0 && box.x + box.width <= vp.w + 1, `V ${picker} is bounded by the window ${tag}`, `${JSON.stringify(box)} viewport ${vp.w}x${vp.h}`)
          if (theme === 'dark' || w === 1024) await shot(`${picker}-${w}-${theme}`)
          await page.keyboard.press('Escape')
          await page.locator(T(picker)).waitFor({ state: 'hidden' })
        }
      }
    }
    await mainSize(1600, 1000)
    await setTheme('dark')
  })

  // ---------- 2. pick and start ----------
  await section('pick-and-start', async () => {
    await reopen()
    const before = (await runsOf()).length
    // Model by mouse.
    await pickStartModel('claude-sonnet-5-5', gatewayA)
    check((await text(page, T('run-model-current'))).includes('Claude Sonnet 5.5'), '2 Model chip shows the picked model', await text(page, T('run-model-current')))
    check((await page.locator(T('run-model-change')).getAttribute('data-default')) === 'false', '2 a picked model is data-default=false')
    // Effort by keyboard: Enter opens, the option takes Space, which chooses and closes and returns focus to the trigger.
    await page.locator(T('run-effort-change')).focus()
    await page.keyboard.press('Enter')
    await page.locator(T('run-effort-picker')).waitFor({ state: 'visible' })
    await focusInside(`${T('run-effort-picker')} ${OPT('medium')}`)
    await page.keyboard.press('Space')
    await page.locator(T('run-effort-picker')).waitFor({ state: 'hidden' })
    check((await text(page, T('run-effort-current'))) === 'Medium', '2 Effort chip shows the keyboard pick', await text(page, T('run-effort-current')))
    check((await text(page, T('run-effort-change'))).includes('Changed'), '2 a picked effort says Changed on the trigger', await text(page, T('run-effort-change')))
    check((await activeTestId(page)) === 'run-effort-change', '2 choosing an effort returns focus to its trigger', await activeTestId(page))
    // Permission (narrowing) by keyboard.
    await page.locator(T('run-permission-change')).focus()
    await page.keyboard.press('Enter')
    await page.locator(T('run-permission-picker')).waitFor({ state: 'visible' })
    await focusInside(`${T('run-permission-choice')}[data-value=plan]`)
    // Space on a focused option applies it (a native button), no apply step.
    await page.keyboard.press('Space')
    await page.locator(T('run-permission-picker')).waitFor({ state: 'hidden' })
    check((await text(page, T('run-permission-current'))) === MODE_NAME.plan, '2 narrowing to Plan only applies without a confirmation', await text(page, T('run-permission-current')))
    check((await page.locator(T('run-permission-confirm')).count()) === 0, '2 no confirmation for a narrowing mode')
    // Goal by mouse.
    await page.locator(T('run-goal-change')).click()
    await page.locator(`${T('run-goal-picker')} [role=option]`, { hasText: 'Finish sooner' }).click()
    await page.locator(T('run-goal-picker')).waitFor({ state: 'hidden' })
    check((await text(page, T('run-goal-current'))) === 'Finish sooner', '2 Goal chip shows Finish sooner', await text(page, T('run-goal-current')))
    await page.locator(T('extra-verification')).check()
    await shot('picked')

    await page.locator('.composer textarea').fill(`${IDLE_MARK} start with chosen settings`)
    await page.locator('.composer .btn.primary').click()
    const run = await newestRunAfter(before)
    check(!!run, '2 Start creates a run')
    await waitStatus(run.id, ['idle'])
    let rec = await getRun(run.id)
    for (let i = 0; i < 75 && !JSON.stringify(rec.transcript).includes('Mock root model'); i++) {
      await sleep(200)
      rec = await getRun(run.id)
    }
    const s = rec.summary
    check(s.modelSelection?.model === 'claude-sonnet-5-5' && s.modelSelection?.connection === gatewayA, '2 runs.get summary.modelSelection is the picked model', JSON.stringify(s.modelSelection))
    check(s.rootEffort === 'medium', '2 summary.rootEffort is medium', String(s.rootEffort))
    check(s.overrides?.goal === 'speed' && s.overrides?.extraVerification === true, '2 preference and extra check reach main', JSON.stringify(s.overrides))
    check(s.permissionMode === 'plan' && s.permissionModeChosen === true, '2 summary.permissionMode is plan and permissionModeChosen is true', `${s.permissionMode} ${s.permissionModeChosen}`)
    check(JSON.stringify(rec.transcript).includes('Mock root model: claude-sonnet-5-5'), '2 the mock root ran on the picked model', JSON.stringify(rec.transcript.map((t) => t.block?.text).filter(Boolean)).slice(0, 200))

    // The live row (the same page, now showing the run).
    await page.locator(T('run-meta')).waitFor({ timeout: t(15_000) })
    await sleep(500)
    check((await page.locator(LIVE_ROW).count()) === 1, '2 (live row) the live composer has the settings row')
    check(((await page.locator(T('live-model-change')).getAttribute('title').catch(() => '')) ?? '').includes('claude-sonnet-5-5'), '2 (live row) the live model chip shows the picked model')
    // A work run's effort is a selector now (LiveEffortControl); the static chip is for a headless run only.
    check((await text(page, `${LIVE_ROW} ${T('run-effort-current')}`)) === 'Medium' && (await page.locator(T('run-effort-readonly')).count()) === 0, '2 (live row) the live effort selector says Medium', await text(page, `${LIVE_ROW} ${T('run-effort-current')}`))
    check((await text(page, T('run-permission-current'))) === LIVE_MODE.plan, '2 (live row) the live permission selector says Plan', await text(page, T('run-permission-current')))
    check((await text(page, T('run-goal-readonly'))).includes('Finish sooner'), '2 (live row) run-goal-readonly says Finish sooner', await text(page, T('run-goal-readonly')))
    // RunMeta omits the mode chip while the composer's settings row shows it, so the row carries the mode.
    check((await text(page, T('run-permission-current'))) === LIVE_MODE.plan && (await page.locator(LIVE_ROW).count()) === 1, '2 (live row) the composer settings row shows Plan (RunMeta omits the mode chip there)')
    await shot('live-after-start')
    const preferences = page.locator(T('live-preferences'))
    await page.locator(T('run-goal-readonly')).click()
    await preferences.waitFor({ state: 'visible' })
    await preferences.getByRole('button', { name: 'Cancel' }).click()
    await preferences.waitFor({ state: 'hidden' })
    check((await getRun(run.id)).summary.overrides?.goal === 'speed', '2 dismissing preferences keeps the run unchanged')
    await page.locator(T('run-goal-readonly')).click()
    await preferences.getByText('Spend less', { exact: true }).click()
    await preferences.getByRole('button', { name: 'Apply and continue' }).click()
    await preferences.waitFor({ state: 'hidden' })
    const changed = (await getRun(run.id)).summary
    check(changed.overrides?.goal === 'cost' && changed.overrides?.extraVerification === true, '2 live change preserves verification')
    // The next draft starts from the defaults again.
    await page.keyboard.press('Control+t')
    await page.locator(START_ROW).waitFor()
    check((await page.locator(T('run-model-change')).getAttribute('data-default')) === 'true' && (await page.locator(T('run-permission-change')).getAttribute('data-default')) === 'true', '2 a new draft starts from the project defaults again')
    await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
  })

  // ---------- 3. a refused start keeps the draft ----------
  await section('refusal', async () => {
    await reopen()
    const before = (await runsOf()).length
    // Pick a model on the spare gateway, then remove that gateway: main's catalog check refuses the start.
    await pickStartModel('claude-haiku-4-5-20251001', gatewayB)
    await page.locator(T('run-effort-change')).click()
    await page.locator(`${T('run-effort-picker')} ${OPT('low')}`).click()
    await page.locator(T('run-effort-picker')).waitFor({ state: 'hidden' })
    await chooseMode(page, 'plan')
    await page.locator(T('run-permission-picker')).waitFor({ state: 'hidden' })
    const draft = `${IDLE_MARK} this draft must survive a refused start`
    await page.locator('.composer textarea').fill(draft)
    const removed = await page.evaluate((id) => window.orgai.connections.removeProxy(id).then(() => 'ok', (e) => String(e.message ?? e)), gatewayB)
    check(removed === 'ok', '3 the spare gateway was removed so main will refuse its model', removed)
    await page.locator('.composer .btn.primary').click()
    await page.locator(T('composer-error')).waitFor({ state: 'visible', timeout: t(10_000) })
    const err = await text(page, T('composer-error'))
    check(err.length > 0 && /model|connection/i.test(err), '3 composer-error shows main\'s refusal', err)
    check((await page.locator('.composer textarea').inputValue()) === draft, '3 the textarea keeps the draft')
    check((await text(page, T('run-model-current'))).includes('Claude Haiku 4.5'), '3 the Model chip keeps the pick', await text(page, T('run-model-current')))
    check((await text(page, T('run-effort-current'))) === 'Low' && (await text(page, T('run-permission-current'))) === MODE_NAME.plan, '3 the Effort and Permission chips keep their picks')
    check((await runsOf()).length === before && (await page.locator('.new-run').count()) === 1, '3 no run was created and the page stayed on the draft')
    await shot('refused')
    // Recovery: choose a model that exists and start the same draft.
    await pickStartModel('claude-sonnet-5-5', gatewayA)
    await page.locator('.composer .btn.primary').click()
    const run = await newestRunAfter(before)
    check(!!run && run.modelSelection?.model === 'claude-sonnet-5-5' && run.permissionMode === 'plan', '3 after choosing another model the same draft starts with the kept mode', JSON.stringify(run?.modelSelection))
    if (run) {
      await waitStatus(run.id, ['idle'])
      await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
    }
  })

  // ---------- P. planning: three keyboard choices, sent on start, shown as a chip on the run ----------
  // (main) marks checks that need runtime-plan's side: runs:start accepting `planning` and RunSummary.planning.
  await section('planning', async () => {
    await mainSize(1600, 1000)
    await setTheme('dark')
    await reopen()
    const chip = page.locator(T('run-planning-change'))
    check((await chip.count()) === 1, 'P the Planning chip is on the team start page')
    // Each choice by keyboard: Enter opens on the focused trigger, the arrows move over the options, Space chooses, closes and returns focus.
    for (const [value, label] of [['thorough', 'Plan first'], ['approve', 'Plan first, then ask me'], ['quick', 'Quick plan']]) {
      await chip.focus()
      await page.keyboard.press('Enter')
      await page.locator(T('run-planning-picker')).waitFor({ state: 'visible' })
      await focusInside(`${T('run-planning-picker')} ${OPT(value)}`)
      // The option's help says what is enforced and what is only asked, and never claims more or borrows the permission mode's words.
      const help = await menuText(page, `${T('run-planning-picker')} ${OPT(value)} .ui-opt-desc`)
      const wantHelp = {
        thorough: 'The lead is asked to read the project first and write a detailed plan.',
        approve: 'The lead is asked to only read until you approve its plan. Team members cannot start before that.',
        quick: 'The lead plans as it starts working.'
      }[value]
      check(help === wantHelp, `P ${label}: the help line is exact`, help)
      check(!/before any change|waits? for your approval|plan only|plan mode|no changes/i.test(help), `P ${label}: the help promises nothing more than is enforced`, help)
      const note = await menuText(page, T('run-planning-help'))
      check(note === 'Planning time, not a permission: the run can still make changes once it starts.', `P ${label}: the footer says planning is not a permission`, note)
      await page.keyboard.press('Space')
      await page.locator(T('run-planning-picker')).waitFor({ state: 'hidden' })
      check((await text(page, T('run-planning-current'))) === label, `P keyboard picks ${label}`, await text(page, T('run-planning-current')))
      check((await chip.getAttribute('data-default')) === (value === 'quick' ? 'true' : 'false'), `P ${label}: data-default follows the choice`)
      check((await activeTestId(page)) === 'run-planning-change', `P choosing returns focus to the Planning trigger (${label})`, await activeTestId(page))
    }
    // Escape closes without a change and returns focus too.
    await chip.focus()
    await page.keyboard.press('Enter')
    await page.locator(T('run-planning-picker')).waitFor({ state: 'visible' })
    await page.keyboard.press('Escape')
    await page.locator(T('run-planning-picker')).waitFor({ state: 'hidden' })
    check((await text(page, T('run-planning-current'))) === 'Quick plan' && (await activeTestId(page)) === 'run-planning-change', 'P Escape closes the Planning menu without a change and returns focus')
    check(!/plan only|plan mode/i.test(await text(page, T('new-run-planning'))), 'P the chip never says "plan only" or "plan mode"')
    await shot('planning-quick')
    // Switching to Ask drops a staged choice.
    await chip.focus()
    await page.keyboard.press('Enter')
    await focusInside(`${T('run-planning-picker')} ${OPT('approve')}`)
    await page.keyboard.press('Space')
    await page.locator(T('run-planning-picker')).waitFor({ state: 'hidden' })
    await shot('planning-approve')
    await page.locator('[data-testid=new-run-mode] label', { hasText: 'Ask' }).click()
    await page.locator('[data-testid=new-run-mode] label', { hasText: 'Team' }).click()
    await chip.waitFor()
    check((await text(page, T('run-planning-current'))) === 'Quick plan', 'P a choice made before switching to Ask is dropped')
    // Start with "Plan first": the run records it and its meta line shows the chip. (main) needs runs:start `planning`.
    await chip.focus()
    await page.keyboard.press('Enter')
    await focusInside(`${T('run-planning-picker')} ${OPT('thorough')}`)
    await page.keyboard.press('Space')
    await page.locator(T('run-planning-picker')).waitFor({ state: 'hidden' })
    const before = (await runsOf()).length
    await page.locator('.composer textarea').fill(`${IDLE_MARK} planning start`)
    await page.locator('.composer .btn.primary').click()
    const run = await newestRunAfter(before)
    check(!!run, 'P Start creates a run with a planning choice')
    if (run) {
      check(run.planning === 'thorough', 'P (main) the run records planning=thorough', String(run.planning))
      // P12: every RunMeta fact is a row of the context row's Run details popover.
      await page.locator(T('run-meta')).waitFor({ timeout: t(15_000) }).catch(() => {})
      await page.locator(T('run-details')).click().catch(() => {})
      await page.locator(T('run-meta-planning')).waitFor({ timeout: t(15_000) }).catch(() => {})
      check((await text(page, T('run-meta-planning'))) === 'Plan first', 'P (main) RunMeta shows the "Plan first" chip', await text(page, T('run-meta-planning')))
      await shot('planning-meta')
      await page.keyboard.press('Escape')
      await waitStatus(run.id, ['idle', 'waiting', 'finished']).catch(() => {})
      await page.evaluate((id) => window.orgai.runs.stop(id), run.id).catch(() => {})
    }
    // A quick start sends nothing and shows no chip.
    await page.keyboard.press('Control+t')
    await page.locator(START_ROW).waitFor()
    const before2 = (await runsOf()).length
    await page.locator('.composer textarea').fill(`${IDLE_MARK} quick planning start`)
    await page.locator('.composer .btn.primary').click()
    const quick = await newestRunAfter(before2)
    check(!!quick && quick.planning === undefined, 'P a quick start records no planning', String(quick?.planning))
    check((await page.locator(T('run-meta-planning')).count()) === 0, 'P a quick run shows no planning chip')
    if (quick) await page.evaluate((id) => window.orgai.runs.stop(id), quick.id).catch(() => {})

    // "Plan first, then ask me": the mock's [mock:compact] turn calls set_plan (a goal and two steps), so main asks the
    // plan on the ordinary question card. Checked: line by line, heading weight, the group's name and description, keyboard.
    await page.keyboard.press('Control+t')
    await page.locator(START_ROW).waitFor()
    await chip.focus()
    await page.keyboard.press('Enter')
    await focusInside(`${T('run-planning-picker')} ${OPT('approve')}`)
    await page.keyboard.press('Space')
    await page.locator(T('run-planning-picker')).waitFor({ state: 'hidden' })
    const before3 = (await runsOf()).length
    await page.locator('.composer textarea').fill('[mock:compact] approve the plan')
    await page.locator('.composer .btn.primary').click()
    const planned = await newestRunAfter(before3)
    check(!!planned && planned.planning === 'approve', 'P (main) a "Plan first, then ask me" start records planning=approve', String(planned?.planning))
    const card = page.locator('.decision-card.kind-question')
    await card.waitFor({ timeout: t(20_000) })
    const full = card.locator(T('question-full'))
    check((await full.count()) === 1 && (await full.getAttribute('data-multiline')) === 'true', 'P the plan approval card shows its whole question as a multi-line block')
    const shape = await page.evaluate(() => {
      const f = document.querySelector('[data-testid=question-full]')
      const head = f?.querySelector('.question-full-head')
      const rest = f?.querySelector('.question-full-rest')
      const group = document.querySelector('.decision-card.kind-question .question-options')
      const labelOf = group?.getAttribute('aria-label') ?? ''
      const described = document.getElementById(group?.getAttribute('aria-describedby') ?? '')
      const lh = rest ? parseFloat(getComputedStyle(rest).lineHeight) || 16 : 16
      return {
        headWeight: head ? Number(getComputedStyle(head).fontWeight) : 0,
        restWeight: rest ? Number(getComputedStyle(rest).fontWeight) : 0,
        whiteSpace: rest ? getComputedStyle(rest).whiteSpace : '',
        restLines: rest ? Math.round(rest.getBoundingClientRect().height / lh) : 0,
        label: labelOf,
        describedByFull: described === f,
        text: rest?.textContent ?? '',
        headText: head?.textContent ?? ''
      }
    })
    check(shape.whiteSpace === 'pre-line' && shape.restLines >= 4, 'P the goal and each step render on their own lines', JSON.stringify(shape))
    check(shape.headWeight > shape.restWeight, 'P the first line is heading weight and the rest normal weight', `${shape.headWeight} vs ${shape.restWeight}`)
    check(/Goal: Read the whole project/.test(shape.text) && /1\. Read everything/.test(shape.text) && /2\. Change it/.test(shape.text), 'P the block holds the goal and both steps', shape.text)
    check(shape.label === shape.headText && shape.label.length > 0 && shape.label.length <= 120 && shape.describedByFull, 'P the radio group is named by the first line and described by the full text', JSON.stringify({ label: shape.label, d: shape.describedByFull }))
    for (const theme of ['dark', 'light']) {
      await setTheme(theme)
      await sleep(400)
      await shot(`plan-approval-${theme}-1600`)
    }
    await mainSize(1024, 640)
    for (const theme of ['dark', 'light']) {
      await setTheme(theme)
      await sleep(400)
      await shot(`plan-approval-${theme}-1024`)
    }
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'P the approval card causes no horizontal overflow at 1024x640')
    // In the compact tray the plan sits behind Details: it must open from there, by keyboard, and be scrollable.
    const details = card.locator('.decision-details')
    if (await details.isVisible().catch(() => false)) {
      check(!(await full.isVisible()), 'P compact: the plan block is folded until Details is opened')
      await details.focus()
      await page.keyboard.press('Enter')
      await full.waitFor({ state: 'visible', timeout: t(3000) }).catch(() => {})
      check(await full.isVisible(), 'P compact: Details by keyboard shows the plan block')
      await shot('plan-approval-details-1024')
    } else {
      check(await full.isVisible(), 'P the plan block is visible at 1024x640 without Details')
    }
    // Keyboard only: "Ask for changes" with a note first (the radio, Tab to the note, Ctrl+Enter), then "Approve".
    const choose = async (label, note) => {
      const ok = await page.evaluate((l) => {
        const lab = [...document.querySelectorAll('.decision-card.kind-question .question-option')].find((x) => x.querySelector('.question-label')?.textContent === l)
        const input = lab?.querySelector('input')
        input?.focus()
        return document.activeElement === input
      }, label)
      check(ok, `P keyboard: the "${label}" radio takes focus`)
      await page.keyboard.press('Space')
      if (note) {
        await page.keyboard.press('Tab')
        check((await page.evaluate(() => document.activeElement?.tagName)) === 'TEXTAREA', `P keyboard: Tab from "${label}" reaches the note field`)
        await page.keyboard.type(note)
      } else {
        await page.keyboard.press('Tab')
      }
      await page.keyboard.press('Control+Enter')
    }
    await choose('Ask for changes', 'Add a step to run the tests')
    await page.waitForFunction(() => !document.querySelector('[data-testid=question-full][data-multiline=true]') || /tests/i.test(document.body.innerText), null, { timeout: t(15_000) }).catch(() => {})
    const afterChanges = planned ? await getRun(planned.id) : undefined
    check(!!afterChanges && !afterChanges.plan?.approvedAt, 'P (main) asking for changes does not approve the plan', JSON.stringify(afterChanges?.plan ?? null))
    if (await card.locator(T('question-full')).count()) {
      await choose('Approve')
      if (planned) await page.waitForFunction(async (id) => !!(await window.orgai.runs.get(id))?.plan?.approvedAt, planned.id, { timeout: t(8000), polling: 200 }).catch(() => {})
    }
    if (planned) {
      const done = await getRun(planned.id)
      check(!!done?.plan?.approvedAt, 'P (main) Approve by keyboard approves the plan', JSON.stringify(done?.plan ?? null))
      log(`plan run after the card: status ${done?.summary.status}, approvedAt ${done?.plan?.approvedAt ?? 'none'}`)
      await page.evaluate((id) => window.orgai.runs.stop(id), planned.id).catch(() => {})
    }
    await mainSize(1600, 1000)
    await setTheme('dark')
  })

  // ---------- 9. keyboard pass at 1024x640 ----------
  await section('keyboard', async () => {
    await mainSize(1024, 640)
    await setTheme('light')
    await reopen()
    const before = (await runsOf()).length
    await page.locator('.new-run .composer textarea').focus()
    const stops = []
    // P11: the task box, Attach, Dictate, the banner (Model, Effort, Permissions, Planning, Goal, Spending limit, Reset), then the line
    // under the box: the Team / Ask switch, "Save as a schedule" (the one Start is off with an empty draft), "Who works on it".
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab')
      stops.push(await activeTestId(page))
    }
    const order = ['Attach images', 'voice-dictate', 'run-model-change', 'run-effort-change', 'run-permission-change', 'run-planning-change', 'run-goal-change', 'new-run-limit-change', 'new-run-reset']
    check(JSON.stringify(stops.slice(0, order.length)) === JSON.stringify(order), '9 Tab order from the task is Attach, Dictate, Model, Effort, Permissions, Planning, Goal, Spending limit, Reset', stops.join(' > '))
    const afterBar = stops.slice(order.length)
    check(afterBar.includes('new-run-schedule') && afterBar.includes('new-run-who-toggle'), '9 after the banner come the line\'s controls: the Team / Ask switch, Save as a schedule, Who works on it', stops.join(' > '))
    for (const [trigger, picker] of [['run-model-change', 'run-model-picker'], ['run-effort-change', 'run-effort-picker'], ['run-permission-change', 'run-permission-picker'], ['run-planning-change', 'run-planning-picker'], ['run-goal-change', 'run-goal-picker'], ['new-run-limit-change', 'new-run-limit-picker']]) {
      await page.locator(T(trigger)).focus()
      await page.keyboard.press('Enter')
      await page.locator(T(picker)).waitFor({ state: 'visible' })
      // The shared Popover moves focus into the panel on the very first open too: to the selected option (the current
      // value; the first option when none is selected). The model picker keeps focusing its search box.
      await page.waitForFunction((p) => !!document.querySelector(`[data-testid=${p}]`)?.contains(document.activeElement), picker, { timeout: t(3000) }).catch(() => {})
      const where = await page.evaluate((p) => {
        const panel = document.querySelector(`[data-testid=${p}]`)
        const el = document.activeElement
        return { inside: !!panel?.contains(el), id: el?.getAttribute('data-testid') ?? el?.tagName, role: el?.getAttribute?.('role') ?? '', selected: el?.getAttribute?.('aria-selected') === 'true', tabs: panel ? [...panel.querySelectorAll('[role=option]')].filter((o) => o.tabIndex === 0).length : 0 }
      }, picker)
      check(where.inside, `9 opening ${picker} with Enter moves focus inside it`, JSON.stringify(where))
      if (picker === 'run-model-picker') check(where.id === 'run-model-search', '9 the model picker focuses its search box', where.id)
      else {
        check(where.role === 'option' && where.tabs === 1, `9 ${picker} focuses an option and has one tab stop among its options`, JSON.stringify(where))
        if (picker !== 'run-effort-picker') check(where.selected === true, `9 ${picker} focuses the selected option (the current value)`, JSON.stringify(where))
      }
      await page.keyboard.press('Escape')
      await page.locator(T(picker)).waitFor({ state: 'hidden' })
      check((await activeTestId(page)) === trigger, `9 Escape in ${picker} returns focus to ${trigger}`, await activeTestId(page))
    }
    await page.locator('.composer textarea').fill(`${IDLE_MARK} keyboard start`)
    await page.locator('.composer textarea').press('Enter')
    const run = await newestRunAfter(before)
    check(!!run, '9 Enter in the textarea starts the run')
    if (run) {
      await page.locator(T('run-meta')).waitFor({ timeout: t(15_000) })
      await sleep(600)
      const focus = await page.evaluate(() => {
        const el = document.activeElement
        return { tag: el?.tagName, inComposer: !!el?.closest('.composer'), name: el?.getAttribute('aria-label') || el?.getAttribute('placeholder') || '' }
      })
      check(focus.tag === 'TEXTAREA' && focus.inComposer, '9 after Start the live composer textarea has focus', JSON.stringify(focus))
      check(focus.name.length > 0, '9 that textarea has an accessible name', focus.name)
      await waitStatus(run.id, ['idle'])
      await shot('keyboard-live-1024')
      await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
    }
    await mainSize(1600, 1000)
    await setTheme('dark')
  })

  // ---------- live run windows ----------
  // 5. mid-run narrowing (applied)
  await section('mid-run-narrowing', async () => {
    const run = await startViaApi(`${IDLE_MARK} narrowing`)
    const v = await openRunWindow(run, [1024, 640])
    await v.locator(LIVE_ROW).waitFor({ timeout: t(10_000) })
    check(true, '5 (live row) the live composer has the settings row')
    check((await text(v, T('run-permission-current'))) === LIVE_MODE.default, '5 (live row) the live chip starts at the project mode', await text(v, T('run-permission-current')))
    const rowBefore = await rowGeometry(v)
    await chooseMode(v, 'plan')
    await waitStatusText(v, /Permission mode is now Plan only\./)
    // A success is said in the polite status region and leaves no line behind (it used to stay as run-permission-note).
    check((await statusText(v)).startsWith('Permission mode is now Plan only.'), '5 (merged mock) the status region says "Permission mode is now Plan only."', await statusText(v))
    check((await v.locator(T('run-permission-note')).count()) === 0, '5 a successful change leaves no persistent note line')
    // The status line is set inside onChoose; the picker closes in the same handler right after the await, so one more task
    // later (macOS CI 2026-12-08 sampled it in between). Wait for the close; a picker that stays open still fails.
    check(await v.locator(T('run-permission-picker')).waitFor({ state: 'hidden', timeout: t(5000) }).then(() => true, () => false), '5 the picker closes after one click')
    check((await activeTestId(v)) === 'run-permission-change', '5 focus returns to the permission chip', await activeTestId(v))
    check((await v.locator(T('run-permission-apply')).count()) === 0 && (await v.locator(T('run-permission-cancel')).count()) === 0, '5 there is no apply or cancel button')
    check((await text(v, T('run-permission-current'))) === LIVE_MODE.plan, '5 the dock selector value is the mode\'s title, as in the menu', await text(v, T('run-permission-current')))
    const full = (await v.locator(T('run-permission-change')).getAttribute('title')) ?? ''
    const ariaName = (await v.locator(T('run-permission-change')).getAttribute('aria-label')) ?? ''
    check(full.includes(MODE_TITLE.plan) && ariaName.includes(MODE_TITLE.plan), '5 the full title stays in the chip title and accessible name', `${full} | ${ariaName}`)
    // The row after the change is the row after a remount: same height, same chip offsets, nothing but chips in the flow.
    const rowAfter = await rowGeometry(v)
    await sleep(400)
    check(rowBefore.height === rowAfter.height && rowAfter.noteBlock === 0, '5 (a) the settings row keeps its height after a permission change', `${rowBefore.height} -> ${rowAfter.height}`)
    check(!rowAfter.scrolls && !rowBefore.scrolls, '5 (a) the live bar does not scroll sideways at 1024 px', JSON.stringify(rowAfter))
    check(!(await v.evaluate(() => [...document.querySelector('[data-testid=run-settings][data-surface=live]').children].some((c) => c.matches('dialog, [role=status], p, .run-settings-note')))), '5 (a) the row holds only chips: no status region, dialog or note in its flex layout')
    const rec = await getRun(run.id)
    check(rec.summary.permissionMode === 'plan' && rec.summary.permissionModeChosen === true, '5 (merged mock) runs.get permissionMode is plan', `${rec.summary.permissionMode}`)
    const logs = rec.logs.map((l) => l.message)
    const i = logs.findIndex((m) => m === 'Mock session permission mode: plan.')
    check(i >= 0 && logs.slice(i + 1).some((m) => /^Permission mode set to .+ for this run\.$/.test(m)), '5 (merged mock) the mock logs its mode, then "Permission mode set to <label> for this run."', logs.filter((m) => /ermission/.test(m)).join(' | '))
    check((await text(v, T('run-permission-current'))) === LIVE_MODE.plan, '5 (merged mock) the chip shows Plan', await text(v, T('run-permission-current')))
    check((await text(v, `${LIVE_ROW} ${T('run-permission-current')}`)) === LIVE_MODE.plan, '5 (merged mock) the composer settings row shows Plan (RunMeta omits the mode chip there)')
    check(await v.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '5 (live row) the live window has no horizontal overflow at 1024x640')
    await v.screenshot({ path: 'e2e/shots/run-start-live-narrowed-1024.png' })
    // (a) reopen the run (a fresh mount of the row) and compare: same height, same chip offsets.
    const reopened = await openRunWindow(run, [1024, 640])
    await reopened.locator(LIVE_ROW).waitFor({ timeout: t(10_000) })
    await sleep(500)
    const rowRemount = await rowGeometry(reopened)
    check(rowAfter.height === rowRemount.height && JSON.stringify(rowAfter.chips) === JSON.stringify(rowRemount.chips), '5 (a) after a permission change the row has the height and chip offsets of the same row after reopening the run', `${JSON.stringify(rowAfter)} vs ${JSON.stringify(rowRemount)}`)
    await reopened.screenshot({ path: 'e2e/shots/run-start-live-reopened-1024.png' })
    await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
  })

  // 6. mid-run widening
  await section('mid-run-widening', async () => {
    const run = await startViaApi(`${IDLE_MARK} widening`)
    const v = await openRunWindow(run)
    await v.locator(LIVE_ROW).waitFor({ timeout: t(10_000) })
    // (b) arrowing through the options only moves focus: no change, no dialog, the picker stays open.
    await v.locator(T('run-permission-change')).click()
    await v.locator(T('run-permission-picker')).waitFor({ state: 'visible' })
    await focusInside(`${T('run-permission-choice')}[aria-selected=true]`, v)
    const seen = []
    for (let i = 0; i < 6; i++) {
      await v.keyboard.press('ArrowDown')
      seen.push(await v.evaluate(() => document.activeElement?.getAttribute('data-value')))
    }
    check(new Set(seen).size >= 4, '6 (b) the arrow keys step focus through the options', seen.join(','))
    check((await v.locator(T('run-permission-confirm')).count()) === 0 && (await v.locator(T('run-permission-picker')).isVisible()), '6 (b) arrowing opens no confirmation and keeps the picker open')
    check((await text(v, T('run-permission-current'))) === LIVE_MODE.default && (await getRun(run.id)).summary.permissionMode === 'default', '6 (b) arrowing changes nothing (chip and runs.get keep the mode)')
    check((await v.locator(`${T('run-permission-choice')}[aria-selected=true]`).count()) === 1, '6 (b) exactly one option is marked current')
    await v.keyboard.press('Escape')
    await v.locator(T('run-permission-picker')).waitFor({ state: 'hidden' })
    check((await text(v, T('run-permission-current'))) === LIVE_MODE.default, '6 (b) Escape closes without a change')
    // (d) a widening click opens exactly one confirmation, even when activated twice in one task.
    await v.locator(T('run-permission-change')).click()
    await v.locator(T('run-permission-picker')).waitFor({ state: 'visible' })
    await v.locator(`${T('run-permission-choice')}[data-value="acceptEdits"]`).evaluate((b) => {
      b.click()
      b.click()
    })
    await v.locator(T('run-permission-confirm')).waitFor({ state: 'visible' })
    await sleep(300)
    check((await v.locator(T('run-permission-confirm')).count()) === 1, '6 (d) a widening click opens exactly one confirmation', String(await v.locator(T('run-permission-confirm')).count()))
    check(true, '6 (live row) widening a live run asks for confirmation')
    await v.getByRole('button', { name: 'Keep current', exact: true }).click()
    await v.locator(T('run-permission-confirm')).waitFor({ state: 'hidden' })
    await sleep(500)
    check((await text(v, T('run-permission-current'))) === LIVE_MODE.default, '6 (live row) cancel keeps the chip mode', await text(v, T('run-permission-current')))
    check((await getRun(run.id)).summary.permissionMode === 'default', '6 (live row) cancel leaves runs.get permissionMode unchanged')
    check((await activeTestId(v)) === 'run-permission-change', '6 (live row) cancel returns focus to the permission chip', await activeTestId(v))
    await chooseMode(v, 'acceptEdits')
    await v.locator(T('run-permission-confirm')).click()
    const acceptNote = `Permission mode is now ${MODE_TITLE.acceptEdits}.`
    await waitStatusText(v, new RegExp(acceptNote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    check((await statusText(v)).startsWith(acceptNote), '6 (merged mock) confirming applies the wider mode', await statusText(v))
    check((await getRun(run.id)).summary.permissionMode === 'acceptEdits', '6 (merged mock) runs.get permissionMode is acceptEdits')
    check((await v.locator(T('run-permission-change')).getAttribute('data-tone')) === 'warning', '6 (merged mock) a permissive live mode shows data-tone=warning')
    await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
  })

  // 7. ended run: saved for the next message
  await section('ended-run', async () => {
    const run = await startViaApi(`${IDLE_MARK} ended`)
    await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
    await waitStatus(run.id, ['finished'])
    const v = await openRunWindow(run)
    await v.locator(LIVE_ROW).waitFor({ timeout: t(10_000) })
    check(!/Next message:/.test(await text(v, T('run-permission-change'))), '7 (live row) an ended run with no pending choice shows its mode without a "Next message:" prefix', await text(v, T('run-permission-change')))
    await chooseMode(v, 'plan')
    await waitStatusText(v, /applies from your next message/)
    check((await statusText(v)).includes('Plan only applies from your next message.'), '7 (live row) the status region says "Plan only applies from your next message."', await statusText(v))
    check((await v.locator(T('run-permission-note')).count()) === 0, '7 a saved choice leaves no persistent note line')
    check((await text(v, T('run-permission-change'))) === `Next message: ${LIVE_MODE.plan}` && (await text(v, T('run-permission-current'))) === `Next message: ${LIVE_MODE.plan}`, '7 (live row) a saved choice reads "Next message: Plan"', await text(v, T('run-permission-change')))
    check(((await v.locator(T('run-permission-change')).getAttribute('aria-label')) ?? '').startsWith(`Permissions: Next message: ${MODE_TITLE.plan}, mode name `), '7 (live row) its accessible name carries the full title', (await v.locator(T('run-permission-change')).getAttribute('aria-label')) ?? '')
    const rec = await getRun(run.id)
    check(rec.summary.permissionMode === 'plan' && rec.summary.permissionModeChosen === true, '7 runs.get permissionMode is plan and permissionModeChosen is true', `${rec.summary.permissionMode} ${rec.summary.permissionModeChosen}`)
    // The next message carries it.
    await v.locator('.composer textarea').fill(`${IDLE_MARK} continue in plan mode`)
    await v.locator('.composer textarea').press('Enter')
    await page.waitForFunction(async (id) => (await window.orgai.runs.listLive()).some((r) => r.resumedFrom === id), run.id, { timeout: t(20_000) }).catch(() => {})
    const successor = await page.evaluate(async (id) => (await window.orgai.runs.listLive()).find((r) => r.resumedFrom === id), run.id)
    check(successor?.permissionMode === 'plan' && successor?.permissionModeChosen === true, '7 the continuation starts in the saved mode', JSON.stringify({ m: successor?.permissionMode, c: successor?.permissionModeChosen }))
    if (successor) await page.evaluate((id) => window.orgai.runs.stop(id), successor.id)
  })

  // 8. mock markers
  await section('mock-markers', async () => {
    const refuse = await startViaApi(`[mock:mode-refuse] ${IDLE_MARK}`)
    let v = await openRunWindow(refuse)
    await v.locator(LIVE_ROW).waitFor({ timeout: t(10_000) })
    await chooseMode(v, 'plan')
    // A provider refusal arrives either thrown (run-permission-error) or as a refused result (run-permission-note).
    const refusalSel = `${T('run-permission-error')}, ${T('run-permission-note')}`
    await v.locator(refusalSel).first().waitFor({ state: 'visible', timeout: t(8000) }).catch(() => {})
    const refusal = await text(v, refusalSel)
    check(refusal.includes('This provider applies a new permission mode from the next session.') || refusal.includes('The session could not change its permission mode now.'), "8 (merged mock) [mock:mode-refuse] shows main's refusal (the mock's sentence or the fixed one) in run-permission-error", refusal)
    check((await text(v, T('run-permission-current'))) === LIVE_MODE.default && (await getRun(refuse.id)).summary.permissionMode === 'default', '8 (merged mock) a refused change keeps the old mode on the chip and in runs.get')
    await v.screenshot({ path: 'e2e/shots/run-start-mode-refused.png' })
    await page.evaluate((id) => window.orgai.runs.stop(id), refuse.id)

    const unchanged = await startViaApi(`[mock:mode-reports-unchanged] ${IDLE_MARK}`)
    v = await openRunWindow(unchanged)
    await v.locator(LIVE_ROW).waitFor({ timeout: t(10_000) })
    await chooseMode(v, 'plan')
    await waitStatusText(v, /keeps? the earlier mode until (they|it) finish/)
    check(/keeps? the earlier mode until (they|it) finish/.test(await statusText(v)), '8 (merged mock) [mock:mode-reports-unchanged] says (status region) running reports keep the earlier mode', await statusText(v))
    await page.evaluate((id) => window.orgai.runs.stop(id), unchanged.id)
  })

  // 10. review fixes: option icons, one confirmation per double click, RunMeta on an ended run ("Interrupt and change" going stale is unit-tested: a staged refusal cannot be driven on the idle mock)
  await section('review-fixes', async () => {
    await reopen()
    await page.locator(T('run-permission-change')).click()
    await page.locator(T('run-permission-picker')).waitFor({ state: 'visible' })
    const permissive = await page.locator(`${T('run-permission-picker')} .ui-opt[data-tone]`).count()
    const icons = await page.locator(`${T('run-permission-picker')} .ui-opt[data-tone] .ui-opt-icon svg[aria-hidden=true]`).count()
    const danger = await page.locator(`${T('run-permission-picker')} .ui-opt[data-tone=danger]`).count()
    check(permissive === 3 && icons === permissive && danger === 1, '10 every permissive mode in the list carries a hidden icon (not colour alone) and only Bypass is danger', `${icons}/${permissive}, danger ${danger}`)
    // Two activations in one task (a double click, Enter twice): a real second click would land on the opened dialog.
    await page.locator(`${T('run-permission-choice')}[data-value="bypassPermissions"]`).evaluate((b) => {
      b.click()
      b.click()
    })
    await page.locator(T('run-permission-confirm')).waitFor({ state: 'visible', timeout: t(5000) })
    await sleep(300)
    check((await page.locator(T('run-permission-confirm')).count()) === 1 && (await page.locator('dialog[open], [role=dialog][aria-modal=true]').count()) <= 1, '10 a double click on a widening option opens one confirmation', String(await page.locator(T('run-permission-confirm')).count()))
    await page.getByRole('button', { name: 'Keep current', exact: true }).click()
    await page.locator(T('run-permission-confirm')).waitFor({ state: 'hidden' })

    // An ended run's RunMeta says what the chip says: "Next message: <mode>".
    const reviewed = await page.evaluate(async (id) => (await window.orgai.projects.list()).find((p) => p.id === id), project.id)
    const ended = await startViaApi(`${IDLE_MARK} meta`, { permissionMode: 'plan', expectedPermissionMode: reviewed.permissionMode, expectedProjectUpdatedAt: reviewed.updatedAt })
    await page.evaluate((id) => window.orgai.runs.stop(id), ended.id)
    await waitStatus(ended.id, ['finished'])
    const ev = await openRunWindow(ended)
    // The permission chip never folds into the "more" menu: it is visible (icon at least) at the run window's default width.
    // RunMeta omits the mode while the composer's settings row shows it, so the composer chip carries "Next message: Plan only".
    await ev.locator(T('run-permission-current')).waitFor({ state: 'visible', timeout: t(10_000) })
    const permChip = await text(ev, `${LIVE_ROW} ${T('run-permission-current')}`)
    const permRow = await text(ev, LIVE_ROW)
    check(permChip === `Next message: ${LIVE_MODE.plan}` && /Next message:\s*Plan/.test(permRow), '10 an ended run\'s composer selector reads "Next message: Plan"', permRow.slice(0, 200))

    await page.evaluate((id) => window.orgai.runs.stop(id), ended.id).catch(() => {})
  })

  // 11. the conversation dock is never hidden by the window size alone: a fresh profile shows the composer and the settings row
  // at the smallest window, an explicit Hide hides them, the Conversation button restores them, and the choice survives a reload.
  await section('dock-default', async () => {
    const KEY = 'orgai.sidePanel.run'
    const info = (p) =>
      p.evaluate(() => {
        const rect = (sel) => {
          const b = document.querySelector(sel)?.getBoundingClientRect()
          return b && { w: Math.round(b.width), h: Math.round(b.height), t: Math.round(b.top), b: Math.round(b.bottom) }
        }
        const body = document.querySelector('.live-split')
        const visible = (sel) => { const el = document.querySelector(sel); return !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' }
        return {
          dock: body?.getAttribute('data-dock'),
          bodyW: body?.clientWidth,
          frame: rect('.live-canvas'),
          composer: rect('.live-composer-region'),
          textarea: visible('.composer textarea'),
          row: visible('[data-testid=run-settings][data-surface=live]'),
          button: visible('[data-testid=dock-show]'),
          overflow: document.documentElement.scrollWidth > innerWidth || (body ? body.scrollWidth > body.clientWidth + 1 : false)
        }
      })
    const expectShown = (i, tag) => {
      check(i.textarea && i.row, `11 ${tag}: the composer and the settings row are on screen without a click`, JSON.stringify(i))
      check(!i.overflow, `11 ${tag}: no horizontal overflow`)
      check(!!i.frame && i.frame.w >= 480 && i.frame.h >= 250 && (!i.composer || i.frame.b <= i.composer.t + 1 || i.dock === 'open'), `11 ${tag}: the canvas keeps a usable area (${i.frame?.w}x${i.frame?.h}, run view ${i.bodyW}, dock ${i.dock})`, JSON.stringify(i))
    }
    const run = await startViaApi(`${IDLE_MARK} dock default`)
    // Fresh profile, smallest window, rail sidebar (run view about 968 px): the dock is open.
    await page.evaluate((k) => { localStorage.removeItem(k); localStorage.removeItem('orgai.sidebar') }, KEY)
    let v = await openRunWindow(run, [1024, 640])
    await v.locator(LIVE_ROW).waitFor({ state: 'visible', timeout: t(10_000) })
    expectShown(await info(v), 'run window 1024x640')
    await v.screenshot({ path: 'e2e/shots/run-start-dock-default-1024.png' })
    // The sidebar expanded leaves the run view under 900 px: the rail layout, composer under the canvas.
    await page.evaluate(() => localStorage.setItem('orgai.sidebar', 'expanded'))
    v = await openRunWindow(run, [1024, 640])
    await v.locator(LIVE_ROW).waitFor({ state: 'visible', timeout: t(10_000) })
    // The settings row can be visible one layout pass before the expanded sidebar moves the dock.
    await until(async () => {
      const layout = await info(v)
      return layout.dock === 'rail' && layout.frame?.w >= 480
    }, 5000)
    const narrow = await info(v)
    check(narrow.bodyW < 900 && narrow.dock === 'rail', '11 a run view under 900 px with no saved choice is the rail layout', JSON.stringify(narrow))
    expectShown(narrow, 'run window with the sidebar expanded')
    check(narrow.button, '11 the toolbar Conversation button is there in the rail layout')
    await v.screenshot({ path: 'e2e/shots/run-start-dock-rail-1024.png' })
    check((await page.evaluate((k) => localStorage.getItem(k), KEY)) === null, '11 the window size alone saved no choice')
    await page.evaluate(() => localStorage.removeItem('orgai.sidebar'))
    // Explicit Hide (the default wide case): hidden, the Conversation button restores, the choice survives a reload.
    v = await openRunWindow(run, [1600, 1000])
    await v.locator(LIVE_ROW).waitFor({ state: 'visible', timeout: t(10_000) })
    expectShown(await info(v), 'run window 1600x1000')
    await v.getByRole('button', { name: /^Hide run panel/ }).click()
    await sleep(700)
    let h = await info(v)
    check(h.dock === 'hidden' && !h.textarea && !h.row && h.button, '11 an explicit Hide hides the composer and the settings row and shows the Conversation button', JSON.stringify(h))
    check((await activeTestId(v)) === 'dock-show', '11 Hide moves focus to the Conversation button', await activeTestId(v))
    await v.reload()
    await v.waitForSelector('.live-split', { timeout: t(20_000) })
    await sleep(800)
    h = await info(v)
    check(h.dock === 'hidden' && !h.textarea && h.button, '11 the hidden choice survives a reload', JSON.stringify(h))
    await v.locator(T('dock-show')).click()
    await v.locator(LIVE_ROW).waitFor({ state: 'visible', timeout: t(5000) })
    expectShown(await info(v), 'after the Conversation button')
    await page.evaluate((k) => localStorage.removeItem(k), KEY)
    await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
  })

  // 12. live effort (F5 A2 through LiveEffortControl): choosing applies, a reply in progress asks once, an ended run saves for the
  // next message, a refusal or failure keeps the old value with a note, and nothing here ever sends a message or touches the draft.
  await section('live-effort', async () => {
    const effortLogs = (rec) => rec.logs.map((l) => l.message).filter((m) => /^Mock session root effort: /.test(m))
    const userBlocks = (rec) => rec.transcript.filter((x) => x.block?.kind === 'user').length
    const run = await startViaApi(`${IDLE_MARK} live effort`)
    const v = await openRunWindow(run, [1024, 640])
    await v.locator(LIVE_ROW).waitFor({ timeout: t(10_000) })
    const trigger = v.locator(T('run-effort-change'))
    const current = () => text(v, T('run-effort-current'))
    const status = async () => ((await v.locator(T('run-effort-status')).textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()
    const waitStatusIs = (re) => v.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-testid=run-effort-status]')?.textContent ?? ''), re.source, { timeout: t(8000) }).catch(() => {})
    const choose = async (level) => {
      await trigger.click()
      await v.locator(T('run-effort-picker')).waitFor({ state: 'visible' })
      await v.locator(`${T('run-effort-picker')} ${OPT(level)}`).click()
    }
    const draft = 'Keep this unsent message while changing effort.'
    await v.locator('.composer textarea').fill(draft)

    // The selector: a listbox trigger with the run's level, concrete levels only, a footer that says what choosing does.
    check((await trigger.getAttribute('aria-haspopup')) === 'listbox' && (await v.locator(T('run-effort-readonly')).count()) === 0, '12 a work run shows the effort as a selector, not a static chip')
    const before = await current()
    check(['Low', 'Medium', 'High', 'Extra high', 'Max'].includes(before), '12 the selector shows the run\'s level', before)
    await trigger.click()
    await v.locator(T('run-effort-picker')).waitFor({ state: 'visible' })
    const names = (await v.locator(`${T('run-effort-picker')} [role=option] .ui-opt-name`).allTextContents()).map((s) => s.trim())
    check(JSON.stringify(names) === JSON.stringify(['Low', 'Medium', 'High', 'Extra high', 'Max']), '12 the menu offers concrete levels only (no Model default)', names.join('|'))
    check((await menuText(v, `${T('run-effort-picker')} .ui-pop-foot`)).includes('applies it from the next turn'), '12 the footer says choosing applies it from the next turn')
    check((await menuText(v, `${T('run-effort-picker')} [role=option][aria-selected=true] .ui-opt-name`)) === before, '12 the current level is the selected option')
    await v.screenshot({ path: 'e2e/shots/run-start-live-effort-menu.png' })
    // Choosing the current level only closes.
    const logsBefore = effortLogs(await getRun(run.id)).length
    await v.locator(`${T('run-effort-picker')} [role=option][aria-selected=true]`).click()
    await v.locator(T('run-effort-picker')).waitFor({ state: 'hidden' })
    await sleep(300)
    check(effortLogs(await getRun(run.id)).length === logsBefore && (await status()) === '', '12 choosing the current level changes nothing and says nothing')
    check((await activeTestId(v)) === 'run-effort-change', '12 focus is back on the effort trigger after choosing the current level', await activeTestId(v))

    // An idle run: the change applies from the next turn.
    const target = before === 'Low' ? 'medium' : 'low'
    const targetLabel = target === 'low' ? 'Low' : 'Medium'
    await choose(target)
    await waitStatusIs(/Effort is now/)
    check((await status()).startsWith(`Effort is now ${targetLabel}.`), '12 the status region says the effort is now applied', await status())
    check((await current()) === targetLabel, '12 the selector shows the new level', await current())
    let rec = await getRun(run.id)
    check(rec.summary.rootEffort === target && effortLogs(rec).at(-1) === `Mock session root effort: ${target}.`, '12 runs.get rootEffort is the new level and the mock logged it', `${rec.summary.rootEffort} ${effortLogs(rec).at(-1)}`)
    check((await v.locator(T('run-effort-note')).count()) === 0, '12 a success leaves no note line behind')
    check((await activeTestId(v)) === 'run-effort-change', '12 focus returns to the effort trigger', await activeTestId(v))
    check((await v.locator('.composer textarea').inputValue()) === draft && userBlocks(rec) === 1, '12 the draft is kept and nothing was sent', `${userBlocks(rec)} user messages`)
    const rowG = await rowGeometry(v)
    check(rowG.noteBlock === 0 && !rowG.scrolls && !(await v.evaluate(() => [...document.querySelector('[data-testid=run-settings][data-surface=live]').children].some((c) => c.matches('dialog, [role=status], p, .run-settings-note')))), '12 the bar holds only selectors: no status region, dialog or note in its flex layout', JSON.stringify(rowG))

    // A double activation in one task sends one change.
    await trigger.click()
    await v.locator(T('run-effort-picker')).waitFor({ state: 'visible' })
    const n0 = effortLogs(await getRun(run.id)).length
    await v.locator(`${T('run-effort-picker')} ${OPT('high')}`).evaluate((b) => {
      b.click()
      b.click()
    })
    await waitStatusIs(/Effort is now High/)
    await sleep(400)
    check(effortLogs(await getRun(run.id)).length === n0 + 1 && (await current()) === 'High', '12 a double activation changes the effort once', `${n0} -> ${effortLogs(await getRun(run.id)).length}`)

    // A refusal keeps the old value, shows its reason as a note and in the status region, and "Try again" is the user's own click.
    await app.evaluate(({ ipcMain }) => {
      const handlers = ipcMain._invokeHandlers
      const original = handlers.get('runs:setEffort')
      globalThis.effortGate = { original, calls: 0 }
      handlers.set('runs:setEffort', async (e, input) => {
        globalThis.effortGate.calls++
        const record = await handlers.get('runs:get')(e, input.runId)
        return { run: record.summary, applied: false, reason: 'Change the effort when the reply has finished.' }
      })
    })
    await choose('medium')
    await v.locator(T('run-effort-note')).waitFor({ state: 'visible', timeout: t(8000) })
    check((await text(v, T('run-effort-note'))).includes('Change the effort when the reply has finished.'), '12 a refusal shows main\'s reason as a visible note', await text(v, T('run-effort-note')))
    check((await status()).includes('Change the effort when the reply has finished.') && (await current()) === 'High', '12 the status region says the reason and the selector keeps the old level', `${await status()} | ${await current()}`)
    check((await v.locator(T('run-effort-note')).evaluate((el) => !!el.closest('[data-testid=run-settings-notes]'))), '12 the note sits on the notes line, not in the bar')
    check((await v.locator('.composer textarea').inputValue()) === draft, '12 a refusal keeps the draft')
    await v.screenshot({ path: 'e2e/shots/run-start-live-effort-refused.png' })
    // A rejected call (the IPC throws): the old value, the error as the note.
    await app.evaluate(({ ipcMain }) => {
      ipcMain._invokeHandlers.set('runs:setEffort', async () => {
        throw new Error('Injected effort failure')
      })
    })
    await choose('low')
    await v.waitForFunction(() => /Injected effort failure/.test(document.querySelector('[data-testid=run-effort-note]')?.textContent ?? ''), null, { timeout: t(8000) }).catch(() => {})
    check((await text(v, T('run-effort-note'))).includes('Injected effort failure') && (await current()) === 'High', '12 a rejected change shows the error and keeps the old level', `${await text(v, T('run-effort-note'))} | ${await current()}`)
    // Restore main, then "Try again" asks for the same level once, by the user's own click.
    await app.evaluate(({ ipcMain }) => {
      ipcMain._invokeHandlers.set('runs:setEffort', globalThis.effortGate.original)
    })
    await v.locator(T('run-effort-retry')).click()
    await waitStatusIs(/Effort is now Low/)
    check((await current()) === 'Low' && (await v.locator(T('run-effort-note')).count()) === 0 && (await getRun(run.id)).summary.rootEffort === 'low', '12 "Try again" applies the kept choice and clears the note', await current())

    // A reply in progress: choosing asks once; Cancel leaves the reply running; confirming interrupts, waits, then changes.
    await page.evaluate((id) => window.orgai.runs.send({ runId: id, text: `A long reply to interrupt. [mock:model-switch-hold]` }), run.id)
    await v.waitForFunction(() => document.querySelector('[data-testid=run-effort-status]') !== null, null, { timeout: t(5000) }).catch(() => {})
    await waitStatus(run.id, ['running'])
    await trigger.click()
    await v.locator(T('run-effort-picker')).waitFor({ state: 'visible' })
    check((await menuText(v, `${T('run-effort-picker')} .ui-pop-foot`)).includes('asks first, then stops the current reply'), '12 a replying run says that choosing a level asks first and then stops the reply (walk M1: the footer says what really happens)')
    await v.locator(`${T('run-effort-picker')} ${OPT('max')}`).click()
    await v.locator(T('run-effort-interrupt-confirm')).waitFor({ state: 'visible', timeout: t(10_000) })
    check((await v.locator(T('run-effort-interrupt-confirm')).count()) === 1 && (await v.locator('dialog[open]').count()) === 1, '12 choosing during a reply opens one interrupt confirmation')
    check((await v.locator('dialog[open]').innerText()).includes('Interrupt the reply and change effort?'), '12 the confirmation is titled "Interrupt the reply and change effort?"')
    await v.getByRole('button', { name: 'Cancel', exact: true }).click()
    await v.locator('dialog[open]').waitFor({ state: 'hidden' })
    await sleep(300)
    check((await getRun(run.id)).summary.status === 'running' && (await current()) === 'Low', '12 cancelling the confirmation leaves the reply running and the level unchanged')
    check((await activeTestId(v)) === 'run-effort-change', '12 cancelling returns focus to the effort trigger', await activeTestId(v))
    await choose('max')
    await v.locator(T('run-effort-interrupt-confirm')).click({ timeout: t(10_000) })
    await waitStatusIs(/Effort is now Max/)
    check((await status()).startsWith('Effort is now Max.') && (await current()) === 'Max', '12 confirming interrupts the reply, waits for the idle point and applies the level', `${await status()} | ${await current()}`)
    rec = await getRun(run.id)
    check(rec.summary.rootEffort === 'max' && rec.summary.status === 'idle' && userBlocks(rec) === 2, '12 the run is idle at the new level and only the one message of the test was ever sent', `${rec.summary.rootEffort} ${rec.summary.status} ${userBlocks(rec)}`)
    check((await v.locator('.composer textarea').inputValue()) === draft, '12 the draft survived the interrupt and the change')
    await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
    await waitStatus(run.id, ['finished'])

    // An ended run: the choice is saved for the next message and the value says so; nothing continues the run.
    const ended = await openRunWindow(run, [1024, 640])
    await ended.locator(LIVE_ROW).waitFor({ timeout: t(10_000) })
    await ended.locator(T('run-effort-change')).click()
    await ended.locator(T('run-effort-picker')).waitFor({ state: 'visible' })
    check((await menuText(ended, `${T('run-effort-picker')} .ui-pop-foot`)).includes('saves it for your next message'), '12 an ended run\'s footer says choosing saves it for the next message')
    await ended.locator(`${T('run-effort-picker')} ${OPT('medium')}`).click()
    await ended.waitForFunction(() => /applies from your next message/.test(document.querySelector('[data-testid=run-effort-status]')?.textContent ?? ''), null, { timeout: t(8000) }).catch(() => {})
    const endedStatus = ((await ended.locator(T('run-effort-status')).textContent()) ?? '').replace(/\s+/g, ' ').trim()
    check(endedStatus.includes('Medium applies from your next message.'), '12 the status region says the level applies from the next message', endedStatus)
    check((await text(ended, T('run-effort-current'))) === 'Next message: Medium', '12 the value reads "Next message: Medium"', await text(ended, T('run-effort-current')))
    rec = await getRun(run.id)
    check(rec.summary.rootEffort === 'medium' && rec.summary.status === 'finished' && userBlocks(rec) === 2, '12 the ended run records the level and was not continued', `${rec.summary.rootEffort} ${rec.summary.status}`)
    check(!(await page.evaluate(async (id) => (await window.orgai.runs.listLive()).some((r) => r.resumedFrom === id), run.id)), '12 no continuation was started')
    await ended.screenshot({ path: 'e2e/shots/run-start-live-effort-ended.png' })
  })

  // ---------- H. Start run on the project home starts at once (app redesign Project.md 5.1, SPEC.md section 9) ----------
  // The owner's one exception to "an action that spends opens New run": the project home's Start run starts with the
  // project's defaults. It starts once per press, a held key and a double click start one run at most, an open decision
  // opens New run instead (nothing starts), and Configure run always opens New run. The cap and the other reasons are
  // checked in e2e/home-checks.mjs (per-project, engagement) and the unit tests.
  await section('home-start', async () => {
    const BOX = '[data-testid=home-new-run]'
    const FIELD = '[data-testid=home-new-run-text]'
    const START = '[data-testid=home-start-run]'
    const stopAll = async () => {
      await page.evaluate(async () => {
        for (const r of await window.orgai.runs.listLive()) await window.orgai.runs.stop(r.id)
      })
      await sleep(800)
    }
    const home = async () => {
      await projectTab(page, 'Home').click()
      await page.locator(BOX).waitFor({ timeout: t(10_000) })
    }
    const gate = (want) => until(async () => (await page.locator(BOX).getAttribute('data-gate')) === want, 15_000, 150)
    await stopAll()
    await home()
    check(!!(await gate('start')), 'H with nothing open the project home Start run starts at once', String(await page.locator(BOX).getAttribute('data-reason')))
    // One click: one run, Live opens.
    let before = (await runsOf()).length
    await page.locator(FIELD).fill('H one click')
    await page.locator(START).click()
    check(!!(await until(async () => (await runsOf()).length === before + 1, 10_000)), 'H a click on Start run starts one run')
    check(!!(await until(async () => (await page.locator('[data-testid=tab-live]').getAttribute('aria-selected')) === 'true', 10_000)), 'H Start run opens Live')
    await sleep(800)
    check((await runsOf()).length === before + 1, 'H no second run follows the click')
    // Its decision opens: Start run opens New run instead and starts nothing.
    await home()
    if (await gate('configure')) {
      check((await page.locator(BOX).getAttribute('data-reason')) === 'decision' && (await page.locator('[data-testid=home-start-refusal]').count()) === 1, 'H with a decision open the reason is shown and Start run opens New run')
      before = (await runsOf()).length
      await page.locator(FIELD).fill('H with a decision open')
      await page.locator(START).click()
      await page.locator('.new-run .composer textarea').waitFor({ timeout: t(10_000) })
      check((await runsOf()).length === before && (await page.locator('.new-run .composer textarea').inputValue()) === 'H with a decision open', 'H "Review and start" with a decision open hands the text to New run and starts nothing')
      await page.locator('.new-run .composer textarea').fill('')
    } else log('note: the mock run asked nothing this time, so the decision fallback was not reached here (home-checks covers it)')
    // A held Enter in the box: one run at most.
    await stopAll()
    await home()
    await gate('start')
    before = (await runsOf()).length
    await page.locator(FIELD).fill('H held key')
    await page.locator(FIELD).focus()
    await page.keyboard.down('Enter')
    for (let i = 0; i < 12; i++) {
      await sleep(50)
      await page.keyboard.down('Enter')
    }
    await page.keyboard.up('Enter')
    await sleep(1500)
    check((await runsOf()).length === before + 1, 'H a held Enter in the project home box starts exactly one run', `${before} -> ${(await runsOf()).length}`)
    // A double click: one run.
    await stopAll()
    await home()
    await gate('start')
    before = (await runsOf()).length
    await page.locator(FIELD).fill('H double click')
    await page.locator(START).dblclick()
    await sleep(1500)
    check((await runsOf()).length === before + 1, 'H a double click on Start run starts exactly one run', `${before} -> ${(await runsOf()).length}`)
    // Configure run always opens New run and starts nothing.
    await stopAll()
    await home()
    before = (await runsOf()).length
    await page.locator(FIELD).fill('H configure')
    await page.locator('[data-testid=home-configure-run]').click()
    await page.locator('.new-run .composer textarea').waitFor({ timeout: t(10_000) })
    check((await runsOf()).length === before && (await page.locator('.new-run .composer textarea').inputValue()) === 'H configure', 'H Configure run opens New run with the text and starts nothing')
    await page.locator('.new-run .composer textarea').fill('')
    await stopAll()
    await reopen()
  })
  await section('provider for new runs', async () => {
    const providers = async () => {
      await openAppSettings(page)
      await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
      return page.getByRole('combobox', { name: 'Provider for new runs' })
    }
    const choose = async (id) => {
      const select = await providers()
      await select.focus()
      await select.selectOption(id)
      check(!!(await until(() => page.evaluate(async (expected) => ((await window.orgai.settings.get()).projectRunProvider ?? '') === expected, id), 10_000)), 'run provider selection is saved', id)
      check(await select.evaluate((el) => document.activeElement === el), 'provider selection keeps keyboard focus after saving')
    }
    const startOn = async (id, override) => {
      await reopen()
      if (override) {
        await page.locator(T('new-run-provider')).waitFor()
        await page.locator(T('run-model-change')).press('Enter')
        const picker = page.locator(T('run-model-picker'))
        await picker.waitFor({ state: 'visible' })
        await page.keyboard.press('Escape')
        await picker.waitFor({ state: 'hidden' })
      }
      const before = (await runsOf()).length
      await page.locator('.new-run .composer textarea').fill(`${IDLE_MARK} provider selection`)
      await page.locator('.new-run .composer .btn.primary').click()
      const run = await newestRunAfter(before)
      check(run?.connection === id && run?.projectRunProvider === override, 'manual run starts on the chosen provider', JSON.stringify(run?.connection))
      if (run) await page.evaluate((runId) => window.orgai.runs.stop(runId), run.id)
      return run ? (await getRun(run.id))?.summary ?? run : run
    }

    // A logged-out desktop still exercises the full switch on a second connected mock gateway.
    const alternate = await page.evaluate(async () => {
      const api = window.orgai.connections
      if ((await api.list()).some((item) => item.connection.id === 'anthropic' && item.status.state === 'connected')) return 'anthropic'
      const { connection } = await api.createProxy({ name: 'Test gateway', kind: 'litellm', anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'mock-key' })
      await api.connect(connection.id)
      return connection.id
    })
    const alternateName = alternate === 'anthropic' ? 'Anthropic' : 'Test gateway'
    await choose(alternate)
    await openProject(page, NAME)
    await openTeam(page)
    const rootId = project.roles.find((r) => r.reportsTo === null).id
    const originalModel = await page.evaluate(async ({ projectId, rootId }) => (await window.orgai.projects.list()).find((p) => p.id === projectId)?.roles.find((r) => r.id === rootId)?.model, { projectId: project.id, rootId })
    const rootNode = page.locator(`.react-flow__node[data-id="${rootId}"]`)
    await rootNode.click()
    await page.getByRole('tablist', { name: 'Role settings' }).getByRole('tab', { name: 'Model' }).click()
    check((await page.locator(T('role-runs-on-root')).innerText()).includes(`${alternateName} for new team runs`), 'the existing Runs on row shows the active provider')
    check((await rootNode.locator(T('role-model-chip')).getAttribute('data-connection')) === alternate, 'the chart model chip uses the projected provider')
    for (const control of ['role-model-tiers', 'role-model', 'role-exact-model', 'role-effort', 'role-staffing-fold']) {
      check(await page.locator(T(control)).isVisible(), `${control} stays visible with an app provider selected`)
    }
    const fastTier = page.locator(T('role-model-tier-fast'))
    await fastTier.click()
    const effort = page.locator(T('role-effort'))
    if (await effort.evaluate((element) => element.tagName === 'SELECT')) await effort.selectOption('low')
    else await effort.getByRole('radio', { name: 'low', exact: true }).check()
    const fastModel = await page.evaluate(async (id) => (await window.orgai.connections.list()).find((entry) => entry.connection.id === id).connection.tierModels.fast, alternate)
    const providerPickSaved = await until(() => page.evaluate(async ({ projectId, rootId, fastModel, alternate }) => {
      const p = (await window.orgai.projects.list()).find((item) => item.id === projectId)
      const model = p?.runProviderModels?.find((item) => item.roleId === rootId && item.connection === alternate)
      return model?.model === fastModel && model?.tier === 'fast' && model?.effort === 'low'
    }, { projectId: project.id, rootId, fastModel, alternate }), 10_000)
    check(!!providerPickSaved, 'the original controls save tier and effort for the active provider')

    const oldRun = await startOn(alternate, alternate)
    check(oldRun?.modelSelection?.model === fastModel, 'the next run uses the tier set through the Team panel', JSON.stringify(oldRun?.modelSelection))
    await choose(gatewayA)
    if (oldRun) {
      await openProject(page, NAME)
      await projectTab(page, 'Live').click()
      await page.locator(`#run-tab-${oldRun.id}`).click()
      const notice = page.locator(T('run-provider-scope'))
      check((await notice.innerText()).includes(`This run uses ${alternateName}. New team runs use Start gateway`), 'an older run shows its provider and the new team provider')
      const before = (await runsOf()).length
      await notice.getByRole('button', { name: 'New team run on Start gateway' }).click()
      await page.locator('.new-run').waitFor()
      check((await runsOf()).length === before, 'the provider shortcut opens a draft without starting a run')
    }
    await startOn(gatewayA, gatewayA)
    await choose('')
    await startOn(gatewayA, undefined)
    const saved = await page.evaluate(async (id) => (await window.orgai.projects.list()).find((p) => p.id === id), project.id)
    check(saved?.provider.connection === gatewayA, 'the project kept its saved provider')
    check(!!originalModel && saved?.roles.find((role) => role.id === rootId)?.model === originalModel, 'the provider edit kept the saved project model')
    const connected = await page.evaluate(async () => (await window.orgai.connections.list()).filter((c) => c.status.state === 'connected').map((c) => c.connection.id))
    check(connected.includes(alternate) && connected.includes(gatewayA), 'both providers stayed connected')
  })
} catch (error) {
  check(false, 'run-start script completes', error.stack || String(error))
  await shot('failure').catch(() => {})
} finally {
  for (const w of app.windows()) if (w !== page) await w.close().catch(() => {})
  await cleanup(app, page, NAME)
  removeFixture(repo)
}
finish('run-start')
// A run left waiting on a card or a window the app could not close kept the process alive after the last check once;
// every run above is stopped, and this watchdog (unref'd, so a clean exit is never delayed) ends the process if not.
setTimeout(() => process.exit(process.exitCode ?? 0), 5000).unref()
