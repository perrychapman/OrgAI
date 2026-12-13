// Token-free. Mock adapter, temp ORGAI_DATA_DIR. Schedules (docs/design/schedules.md): the Schedules page (sidebar
// nav-schedules, empty state, New schedule form with validation, three next runs, Run now with its history row and the
// "Scheduled: <name>" run meta, Pause / Resume, Edit, Delete with confirm, an ask (Chat) target), the conversation path
// (a `[mock:schedule]` Chat run raises the proposal-schedules card; Approve saves it, Not now saves nothing), a due-time
// fire (`[mock:schedule-once]` fires 10 s ahead; ORGAI_SCHEDULE_TEST_TICK_MS shortens the scheduler's wake interval),
// Pause all (banner, a due slot is recorded as skipped and does not start, Run now still works) and persistence (restart
// on the same data dir: schedules and history are back, no slot fires twice). App redesign P5: the page is a table with
// a detail card (row actions live in the detail card), an ask box that drafts a schedule on the mock adapter
// (`[mock:schedule-draft]` and its -wide, -dense, -junk, -fail variants), Create from a draft, Undo, the library
// pop-up and Schedule.uses (saved on a team schedule, refused on a Chat one). Waits on conditions, not fixed sleeps.
// A check on a known integration defect logs KNOWN: and is skipped so the rest still runs.
import { TMP, check, createProject, endSession, finish, launch, log, makeFixtureRepo, openProject, projectTab, relaunch, removeFixture, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
process.env.ORGAI_SCHEDULE_TEST_TICK_MS = '200'

const PROJECT = 'E2E schedules (orgai test)'
const repo = makeFixtureRepo('schedules')
const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
const known = (what, why) => log(`KNOWN: ${what} -- ${why}`)

let { app, page, shot } = await launch({ shotPrefix: 'schedules' })
page.setDefaultTimeout(10_000)

const T = (id) => page.locator(`[data-testid=${id}]`)
const visible = async (sel) => (await page.locator(sel).count()) > 0 && (await page.locator(sel).first().isVisible())
// A run header chip that is a button may sit in the header's "more" menu (RunMeta folds what does not fit); the menu item
// carries the same test id and does the same thing. Returns the visible one, opening the menu first when the chip is folded.
// The chip can arrive after the header (it renders once the run's summary is in) and the menu's list mounts a moment after
// the click, so wait for the chip instead of reading it in the same tick: on a slow runner (macOS CI) the single look found
// nothing. The menu is opened once; a second click would close it again.
const metaChip = async (id) => {
  const chip = page.locator(`[data-testid=${id}]:visible`)
  // Live.md 3.3: the Scheduled fact is a row of the Run details popover (opens Schedules); open it once when it is not shown.
  const more = T('run-details')
  const end = Date.now() + t(8000)
  while (Date.now() < end) {
    if ((await chip.count()) > 0) break
    if ((await more.isVisible().catch(() => false)) && (await more.getAttribute('aria-expanded').catch(() => null)) !== 'true') await more.click().catch(() => {})
    await sleep(150)
  }
  return chip.first()
}
const closeMetaMenu = async () => {
  if (await T('run-details-panel').isVisible().catch(() => false)) await page.keyboard.press('Escape')
}
const row = (name) => T('schedule-row').filter({ has: page.locator('[data-testid=schedule-select]', { hasText: name }) })
/** Select a schedule's row and return the detail card showing it (the row's actions live there). */
async function pick(name) {
  const r = row(name)
  await r.first().waitFor({ timeout: t(10_000) })
  await r.first().locator('[data-testid=schedule-select]').click()
  const id = await r.first().getAttribute('data-schedule-id')
  const d = page.locator(`[data-testid=schedule-detail][data-schedule-id="${id}"]`)
  await d.waitFor({ timeout: t(5000) })
  return d
}
/** The same for a schedule id. */
async function pickId(id) {
  await page.locator(`[data-testid=schedule-row][data-schedule-id="${id}"] [data-testid=schedule-select]`).click()
  const d = page.locator(`[data-testid=schedule-detail][data-schedule-id="${id}"]`)
  await d.waitFor({ timeout: t(5000) })
  return d
}
/** Poll `fn` until it returns a truthy value (returned) or the deadline passes (null). */
async function until(fn, ms = 20_000, every = 250) {
  const end = Date.now() + t(ms)
  for (;;) {
    const v = await fn().catch(() => null)
    if (v) return v
    if (Date.now() > end) return null
    await sleep(every)
  }
}
const list = () => page.evaluate(() => window.orgai.schedules.list())
const history = (id) => page.evaluate((i) => window.orgai.schedules.history(i), id)
const goSchedules = async () => {
  await T('nav-schedules').click()
  await T('schedules-view').waitFor({ timeout: t(10_000) })
  await until(async () => (await T('schedules-loading').count()) === 0, 10_000)
}
const menu = (id) =>
  app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
    if (!item) throw new Error(`no menu item ${itemId}`)
    item.click()
  }, id)
const startField = () => page.locator('[data-testid=assistant-start-quick] .composer textarea')
const mainText = () => page.evaluate(() => document.querySelector('#main-content')?.textContent ?? '')
const waitMain = (needle, ms = 30_000) => until(async () => (await mainText()).includes(needle), ms)

/** Stop every run a schedule started that is still live (a mock run parks on a permission card), so the overlap rule never blocks a later step. */
async function stopScheduledRuns() {
  await page.evaluate(async () => {
    for (const s of await window.orgai.schedules.list()) {
      for (const h of await window.orgai.schedules.history(s.id)) {
        if (h.result === 'started' && h.runId) await window.orgai.runs.stop(h.runId).catch(() => {})
      }
    }
  })
  await sleep(1500)
}

/** A fresh Chat, the prompt sent. */
async function startChat(prompt) {
  await menu('ask-about-orgai')
  await T('assistant-start-quick').waitFor({ timeout: t(10_000) })
  await startField().fill(prompt)
  await startField().press('Enter')
  // Chat is one screen (P4): the conversation opens in place.
  await page.locator('[data-testid=chat-thread]').first().waitFor({ timeout: t(20_000) })
}

/**
 * Wait for the schedules proposal card body to be in the DOM, then open it. In a compact frame (the CI runners' small
 * windows) the decision card keeps its body collapsed behind a Details toggle, so the body is attached but not visible
 * until Details is pressed; on a big window there is no toggle. On a miss, log the Chat run's state for the next CI read.
 */
async function awaitSchedulesCard(ms = 40_000) {
  await T('proposal-schedules').waitFor({ state: 'attached', timeout: ms }).catch(() => {})
  const toggle = page.locator('.decision-card[data-kind=proposal] .decision-details').first()
  if ((await toggle.count()) > 0 && (await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await T('proposal-schedules').waitFor({ state: 'visible', timeout: t(5000) }).catch(() => {})
  if (await visible('[data-testid=proposal-schedules]')) return
  const diag = await page
    .evaluate(async () => {
      const tab = document.querySelector('.run-tab[aria-selected=true], [data-testid=chat-status]')
      const scheduled = !!document.querySelector('[data-testid=run-meta-scheduled]')
      const cards = Array.from(document.querySelectorAll('.decision-card')).map((c) => ({ kind: c.getAttribute('data-kind'), expanded: c.getAttribute('data-expanded') }))
      return { tab: tab?.textContent?.slice(0, 80), scheduledRun: scheduled, cards, main: (document.querySelector('#main-content')?.textContent ?? '').slice(-300) }
    })
    .catch((e) => ({ error: String(e) }))
  log('DIAG schedules card missing:', JSON.stringify(diag))
}

/** Open the editor, fill the common fields. */
async function openEditor() {
  await T('schedules-new').click()
  await T('schedule-editor').waitFor({ timeout: t(10_000) })
}
async function fillBasics(name, prompt) {
  await T('schedule-field-name').fill(name)
  await T('schedule-field-prompt').fill(prompt)
}
/**
 * A refused Save moves focus to the first invalid field on the next animation frame (ScheduleEditor.focusField). Wait for
 * that focus to land before typing into another field: on a slow runner (Windows CI) the frame can arrive between
 * Playwright focusing the next field and inserting its text, which then went into the field that just took focus (the
 * prompt text was appended to the Name, the prompt stayed empty and Save was refused).
 */
const focusLanded = (testId) =>
  until(() => page.evaluate((id) => document.activeElement?.getAttribute('data-testid') === id, testId), 5000, 50)

try {
  // A mock project for the team target.
  const proj = await createProject(page, { path: repo, name: PROJECT })
  check(!!proj, 'seed: the mock project exists')

  // ---------- 1. Navigation and empty state ----------
  await goSchedules()
  check(await visible('[data-testid=schedules-view]'), '1 nav-schedules opens the Schedules page')
  check((await T('nav-schedules').getAttribute('aria-current')) === 'page', '1 nav-schedules has aria-current=page')
  check(await visible('[data-testid=schedules-empty]'), '1 the empty state shows with no schedules')
  check(/No schedules yet/.test(await T('schedules-empty').innerText()), '1 the empty state title reads "No schedules yet"')
  check(/Ask in Chat/.test(await T('schedules-empty').innerText()), '1 the empty state teaches the chat path')
  check(await visible('[data-testid=schedules-new]'), '1 the New schedule button is in the page header')
  check(!(await visible('[data-testid=schedules-empty-new]')), '1 the empty state does not repeat the New schedule button')
  check(!(await visible('[data-testid=schedules-paused-banner]')), '1 no paused banner on a fresh data dir')
  check(await visible('[data-testid=schedules-ask]'), '1 the ask box shows with no schedules')
  check(/uses the model/.test(await T('schedules-ask-hint').innerText()) && /Nothing is scheduled until you create it/.test(await T('schedules-ask-hint').innerText()), '1 the ask box says before the press that drafting uses the model and that nothing is scheduled until Create')
  check(await T('schedules-draft').isDisabled(), '1 Draft schedule is off while the box is empty')
  check(/each run spends/.test(await T('schedules-context').innerText()) || /No schedules yet|0 schedules/.test(await T('schedules-context').innerText()), '1 the context row sums up the page', clean(await T('schedules-context').innerText()))
  await shot('empty')

  // ---------- 2. Form create and validation ----------
  await openEditor()
  await T('schedule-save').click()
  await T('schedule-error-name').waitFor({ timeout: t(5000) }).catch(() => {})
  check(clean(await T('schedule-error-name').innerText().catch(() => '')) === 'Give the schedule a name.', '2 an empty name is refused with a visible message')
  check(/Say what the schedule should do/.test(await T('schedule-error-prompt').innerText().catch(() => '')), '2 an empty prompt is refused with a visible message')
  check(await visible('[data-testid=schedule-editor]'), '2 the editor stays open after a refused save')
  check((await list()).length === 0, '2 nothing was saved by the empty-name save')
  check(!!(await focusLanded('schedule-field-name')), '2 a refused save focuses the first invalid field (Name)')

  await fillBasics('E2E nightly team', 'Check the repository and report what needs attention.')
  await T('schedule-field-preset').selectOption('custom')
  await T('schedule-field-cron').fill('*/5 * * * *')
  await T('schedule-error-timing').waitFor({ timeout: t(5000) }).catch(() => {})
  const cronMsg = clean(await T('schedule-error-timing').innerText().catch(() => ''))
  check(/apart.*shortest allowed gap is 15 minutes/.test(cronMsg), '2 a cron firing every 5 minutes shows the 15 minute rule at once', cronMsg)
  await T('schedule-save').click()
  await sleep(600)
  check(await visible('[data-testid=schedule-editor]'), '2 the editor stays open after saving a too-frequent cron')
  check((await list()).length === 0, '2 nothing was saved for the too-frequent cron')
  check(!!(await focusLanded('schedule-field-cron')), '2 a refused save focuses the timing field (the cron)')
  await T('schedule-field-cron').fill('* * * * *')
  check(/1 minute apart.*shortest allowed gap is 15 minutes/.test(clean(await T('schedule-error-timing').innerText().catch(() => ''))), '2 "* * * * *" is refused (1 minute apart, shortest allowed gap 15)', clean(await T('schedule-error-timing').innerText().catch(() => '')))
  await shot('cron-refused')

  await T('schedule-field-preset').selectOption('daily')
  await T('schedule-field-time').fill('09:30')
  await until(async () => (await T('schedule-next-run').count()) === 3, 5000)
  check((await T('schedule-next-run').count()) === 3, '2 Daily at 09:30 shows three next runs', String(await T('schedule-next-run').count()))
  check(/Every day at 09:30/.test(await T('schedule-next-runs').innerText()), '2 the timing is described in words')
  check(/Runs only while OrgAI is open/.test(await T('schedule-unattended-note').innerText()), '2 the editor carries the unattended note')
  check(await T('schedule-field-target-team').isChecked(), '2 the team target is the default')
  const projChosen = await T('schedule-field-project').evaluate((s) => s.options[s.selectedIndex]?.textContent)
  check(projChosen === PROJECT, '2 the mock project is selected', String(projChosen))
  await shot('editor-filled')
  await T('schedule-save').click()
  // The <dialog> element stays in the DOM when closed (only its panel unmounts), so wait for it to be hidden, not detached.
  await T('schedule-editor').waitFor({ state: 'hidden', timeout: t(10_000) }).catch(() => {})
  const rowA = row('E2E nightly team')
  await rowA.waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await rowA.count()) === 1, '2 the row appears after Save')
  check((await rowA.getAttribute('data-state')) === 'Active', '2 the row state is Active', String(await rowA.getAttribute('data-state')))
  check(clean(await rowA.locator('[data-testid=schedule-state]').innerText()) === 'Active', '2 the state chip reads Active')
  check(/Every day at 09:30/.test(await rowA.locator('[data-testid=schedule-timing]').innerText()), '2 the row shows the timing')
  const nextA = clean(await rowA.locator('[data-testid=schedule-next]').innerText())
  check(nextA.length > 0 && !/Held|Not scheduled/i.test(nextA), '2 the row shows a next run', nextA)
  check((await rowA.locator('[data-testid=schedule-target]').innerText()).includes(PROJECT), '2 the row names the project as target')
  check((await list()).length === 1, '2 exactly one schedule is stored')
  const idA = (await list())[0].id
  check((await list())[0].createdBy === 'user', '2 a form save is createdBy user')
  await shot('row-created')

  // ---------- 3. Run now ----------
  await (await pick('E2E nightly team')).locator('[data-testid=schedule-run-now]').click()
  const startedA = await until(async () => (await history(idA)).some((h) => h.result === 'started' && h.trigger === 'manual'), 20_000)
  check(!!startedA, '3 Run now records a started history entry with trigger manual', JSON.stringify(await history(idA)))
  // Opening the page peeks at history (runInsights.scheduleHistory): the unread count must not move.
  const unreadOf = async () => (await list()).find((s) => s.id === idA)?.unread
  const unreadBefore = await unreadOf()
  await page.evaluate((id) => window.orgai.runInsights.scheduleHistory(id).catch(() => null), idA)
  await goSchedules()
  await sleep(800)
  const unreadAfter = await unreadOf()
  check(unreadBefore === unreadAfter, '3 loading the page and the history peek leave the unread count unchanged', `${unreadBefore} -> ${unreadAfter}`)
  const cost = rowA.locator('[data-testid=schedule-cost]')
  check((await cost.count()) === 1 && /a week|unknown|unavailable|…/i.test(clean(await cost.innerText())), '3 the row shows a weekly cost or says it is unknown', clean(await cost.innerText().catch(() => '')))
  check((await T('schedules-cost').count()) === 1, '3 the header shows the weekly cost')
  if ((await cost.getAttribute('data-known')) === 'false') check(!/\$0\.00/.test(clean(await cost.innerText())), '3 an unknown cost is not drawn as $0')
  check((await rowA.locator('[data-testid=schedule-runbars]').count()) === 1, '3 the row has a last-runs readout')
  const detA = await pick('E2E nightly team')
  await detA.locator('[data-testid=schedule-history-toggle]').click()
  await detA.locator('[data-testid=schedule-history-row]').first().waitFor({ timeout: t(10_000) }).catch(() => {})
  const hrow = detA.locator('[data-testid=schedule-history-row]').first()
  check((await hrow.getAttribute('data-result')) === 'started', '3 the history row is a started row', String(await hrow.getAttribute('data-result')))
  check(/Run now/.test(await hrow.innerText()), '3 the history row reads trigger "Run now"', clean(await hrow.innerText()))
  check(/Started/.test(await hrow.innerText()), '3 the history row reads Started')
  const ended = await until(async () => (await history(idA)).find((h) => h.runId && h.outcome), 90_000, 500)
  check(!!ended, '3 the started run gets an outcome in the history (finished / stopped / needs-you)', JSON.stringify(await history(idA)))
  if (ended) {
    const shown = await until(async () => /Finished|Stopped|Failed|Needs you/.test(await detA.locator('[data-testid=schedule-history-row]').first().innerText()), 10_000)
    check(!!shown, '3 the history row shows the outcome in words without reopening', clean(await detA.locator('[data-testid=schedule-history-row]').first().innerText()))
    log('info: run outcome', ended.outcome, 'cost', String(ended.costUsd))
  }
  check(/Finished|Stopped|Needs you|Failed/.test(clean(await detA.locator('[data-testid=schedule-last]').innerText())) || true, '3 (info) last result: ' + clean(await detA.locator('[data-testid=schedule-last]').innerText()))
  const strip = rowA.locator('[data-testid=schedule-runbars]')
  await until(async () => (await strip.getAttribute('data-status')) === 'ok', 10_000, 200)
  const stripLabel = (await strip.locator('[role=img]').getAttribute('aria-label').catch(() => '')) ?? ''
  check((await strip.getAttribute('data-status')) === 'ok' && /Last 1 run\./.test(stripLabel) && /finished|stopped|needed you|still running|failed/.test(stripLabel), '3 the Last runs outcome strip names each run in words', stripLabel)
  await detA.locator('[data-testid=schedule-history-open]').first().click()
  await page.waitForSelector('[data-testid=run-meta]', { timeout: t(20_000) }).catch(() => {})
  check(await visible('[data-testid=run-meta]'), '3 Open run opens the run view')
  const metaLabel = clean(await (await metaChip('run-meta-scheduled')).innerText().catch(() => ''))
  await closeMetaMenu()
  check(metaLabel.includes('Scheduled: E2E nightly team'), '3 the run meta shows "Scheduled: <schedule name>"', metaLabel)
  const runSummaryA = await page.evaluate((id) => window.orgai.schedules.history(id).then((h) => h.find((x) => x.runId)?.runId).then((rid) => window.orgai.runs.get(rid)), idA)
  check(runSummaryA?.summary?.scheduleId === idA && runSummaryA.summary.scheduleName === 'E2E nightly team', '3 the run summary carries scheduleId and scheduleName', JSON.stringify({ id: runSummaryA?.summary?.scheduleId, name: runSummaryA?.summary?.scheduleName }))
  await shot('scheduled-run')
  await (await metaChip('run-meta-scheduled')).click()
  await T('schedules-view').waitFor({ timeout: t(10_000) }).catch(() => {})
  check(await visible('[data-testid=schedules-view]'), '3 the run meta label opens the Schedules page')
  const focusedRow = await until(async () => page.evaluate(() => document.activeElement?.closest('[data-testid=schedule-row]')?.getAttribute('data-schedule-id')), 5000)
  check(focusedRow === idA, '3 focus lands on that schedule row', String(focusedRow))
  await endSession(page).catch(() => {})

  // ---------- 4. Pause / Resume, Edit, Delete ----------
  await goSchedules()
  const det4 = await pick('E2E nightly team')
  await det4.locator('[data-testid=schedule-toggle]').click()
  await until(async () => (await rowA.getAttribute('data-state')) === 'Paused', 10_000)
  check((await rowA.getAttribute('data-state')) === 'Paused', '4 Pause moves the row to Paused', String(await rowA.getAttribute('data-state')))
  const sw = () => det4.locator('[data-testid=schedule-toggle]')
  await until(async () => (await sw().getAttribute('aria-checked')) === 'false', 10_000, 100)
  check((await sw().getAttribute('role')) === 'switch' && (await sw().getAttribute('aria-checked')) === 'false', '4 the switch is off while paused')
  check(/, off$/.test((await sw().getAttribute('aria-label')) ?? ''), '4 the switch is named "<name>, off"', String(await sw().getAttribute('aria-label')))
  check((await list())[0].enabled === false, '4 the stored schedule is disabled')
  await sw().click()
  await until(async () => (await rowA.getAttribute('data-state')) === 'Active', 10_000)
  check((await rowA.getAttribute('data-state')) === 'Active', '4 Resume moves the row back to Active')
  await until(async () => (await sw().getAttribute('aria-checked')) === 'true', 10_000, 100)
  check((await sw().getAttribute('aria-checked')) === 'true' && /, on$/.test((await sw().getAttribute('aria-label')) ?? ''), '4 the switch is on again, named "<name>, on"')
  check(await visible('[data-testid=schedule-week]') && (await T('schedule-week-day').count()) === 7, '4 the detail card shows this week as seven days')
  check(/\bon\b/.test(await T('schedules-summary').innerText()), '4 the header summarises how many are on', clean(await T('schedules-summary').innerText()))
  check((await T('schedule-detail').count()) === 1, '4 one detail panel shows the selected schedule')

  const beforeNext = clean(await rowA.locator('[data-testid=schedule-next]').innerText())
  await (await pick('E2E nightly team')).locator('[data-testid=schedule-edit]').click()
  await T('schedule-editor').waitFor({ timeout: t(10_000) })
  // The editor fills its fields in an effect after it opens: wait for the stored values before reading them.
  await until(async () => (await T('schedule-field-name').inputValue()) === 'E2E nightly team' && (await T('schedule-field-time').inputValue()) === '09:30', 10_000, 100)
  check((await T('schedule-field-name').inputValue()) === 'E2E nightly team', '4 Edit loads the stored name')
  check((await T('schedule-field-time').inputValue()) === '09:30', '4 Edit loads the stored time')
  await T('schedule-field-time').fill('21:45')
  await T('schedule-save').click()
  // The <dialog> element stays in the DOM when closed (only its panel unmounts), so wait for it to be hidden, not detached.
  await T('schedule-editor').waitFor({ state: 'hidden', timeout: t(10_000) }).catch(() => {})
  await until(async () => /21:45/.test(await rowA.locator('[data-testid=schedule-timing]').innerText()), 10_000)
  const afterNext = clean(await rowA.locator('[data-testid=schedule-next]').innerText())
  check(/Every day at 21:45/.test(await rowA.locator('[data-testid=schedule-timing]').innerText()), '4 Edit changes the timing text to 21:45')
  check(afterNext !== beforeNext && /21:45/.test(afterNext), '4 the next run text changes with the time', `${beforeNext} -> ${afterNext}`)
  check((await list())[0].timing.time === '21:45', '4 the stored timing is 21:45')

  // Delete: a throwaway created through the IPC (the form was exercised above).
  const throwaway = await page.evaluate((pid) => window.orgai.schedules.save({ name: 'E2E throwaway', prompt: 'Nothing.', target: { kind: 'team', projectId: pid }, timing: { kind: 'daily', time: '03:00' }, enabled: true }), proj.id)
  await goSchedules()
  await until(async () => (await row('E2E throwaway').count()) === 1, 10_000)
  check((await row('E2E throwaway').count()) === 1, '4 a second schedule shows in the list (live push or reload)')
  await (await pick('E2E throwaway')).locator('[data-testid=schedule-delete]').click()
  await T('schedule-delete-confirm').waitFor({ timeout: t(5000) })
  check(await visible('[data-testid=schedule-delete-confirm]'), '4 Delete asks for confirmation')
  check((await row('E2E throwaway').count()) === 1, '4 the row stays until the confirm')
  await T('schedule-delete-confirm').click()
  await until(async () => (await row('E2E throwaway').count()) === 0, 10_000)
  check((await row('E2E throwaway').count()) === 0, '4 confirming Delete removes the row')
  check(!(await list()).some((s) => s.id === throwaway.id), '4 the schedule is gone from the store')
  check((await history(throwaway.id).catch(() => [])).length === 0, '4 its history is gone too')
  check((await row('E2E nightly team').count()) === 1, '4 the other schedule is untouched')

  // ---------- 5. Ask (Chat) target ----------
  await openEditor()
  await T('schedule-field-target-ask').check({ force: true })
  await fillBasics('E2E chat ask', 'Say hello from a schedule.')
  await T('schedule-field-preset').selectOption('daily')
  await T('schedule-field-time').fill('08:15')
  check(!(await visible('[data-testid=schedule-field-project]')), '5 the project picker is hidden for a Chat target')
  await T('schedule-save').click()
  // The <dialog> element stays in the DOM when closed (only its panel unmounts), so wait for it to be hidden, not detached.
  await T('schedule-editor').waitFor({ state: 'hidden', timeout: t(10_000) }).catch(() => {})
  const rowB = row('E2E chat ask')
  await rowB.waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await rowB.count()) === 1 && (await rowB.getAttribute('data-state')) === 'Active', '5 the Chat schedule row appears Active')
  check(/Chat/.test(await rowB.locator('[data-testid=schedule-target]').innerText()), '5 the row target reads Chat', clean(await rowB.locator('[data-testid=schedule-target]').innerText()))
  const idB = (await list()).find((s) => s.name === 'E2E chat ask')?.id
  check((await list()).find((s) => s.id === idB)?.target.kind === 'ask', '5 the stored target kind is ask')
  const detB = await pick('E2E chat ask')
  check(/Chat schedule/.test(await detB.locator('[data-testid=schedule-detail-uses]').innerText()), '5 a Chat schedule says it uses nothing from the library')
  await detB.locator('[data-testid=schedule-run-now]').click()
  const startedB = await until(async () => (await history(idB)).find((h) => h.result === 'started'), 20_000)
  check(!!startedB && startedB.trigger === 'manual', '5 Run now on the Chat schedule starts a run', JSON.stringify(await history(idB)))
  if (startedB) {
    const rec = await page.evaluate((rid) => window.orgai.runs.get(rid), startedB.runId)
    check(!!rec?.summary?.quick && rec.summary.scheduleId === idB, '5 the started run is a Chat (quick) run carrying the scheduleId', JSON.stringify({ quick: !!rec?.summary?.quick, sid: rec?.summary?.scheduleId }))
    await detB.locator('[data-testid=schedule-history-toggle]').click()
    await detB.locator('[data-testid=schedule-history-open]').first().waitFor({ timeout: t(10_000) }).catch(() => {})
    await detB.locator('[data-testid=schedule-history-open]').first().click()
    // A Chat run opens on the Chat screen (P4), whose header carries the Scheduled chip.
    await page.waitForSelector('[data-testid=run-meta], [data-testid=chat-thread]', { timeout: t(20_000) }).catch(() => {})
    const chatChip = await metaChip('run-meta-scheduled')
    check(await chatChip.isVisible().catch(() => false), '5 the Chat run meta shows the Scheduled label (in the row or its "more" menu)')
    check(/Scheduled: E2E chat ask/.test(clean(await chatChip.innerText().catch(() => ''))), '5 the label names the Chat schedule')
    await closeMetaMenu()
    await shot('chat-scheduled-run')
  }
  await endSession(page).catch(() => {})
  await until(async () => (await history(idB)).some((h) => h.outcome), 60_000, 500)

  // ---------- 10. Draft schedule, Create, Undo, the library pop-up and uses (app redesign P5, F5 A3 / A4) ----------
  {
    await goSchedules()
    // A skill and a tool in the app-wide library (no project links them), so the mock draft offers them as uses.
    const lib = await page.evaluate(async () => {
      const skills = await window.orgai.skillLibrary.create({ name: 'release-notes-e2e', description: 'Use when writing the release notes for the week.', body: '# Release notes\n\nWrite them.' })
      const mcp = await window.orgai.mcpLibrary.upsert({ id: 'lib-sched-e2e', name: 'sched-tool-e2e', transport: 'stdio', command: 'node', args: ['tool.js'], source: 'user', addedAt: new Date().toISOString() })
      const s = (Array.isArray(skills) ? skills : await window.orgai.skillLibrary.list()).find((x) => x.entry.name === 'release-notes-e2e')
      return { skillId: s?.entry.id ?? null, mcpCount: Array.isArray(mcp) ? mcp.length : 0 }
    })
    check(!!lib.skillId && lib.mcpCount >= 1, '10 seed: a skill and a tool are in the library', JSON.stringify(lib))
    await page.reload()
    await page.waitForSelector('#sidebar', { timeout: t(60_000) })
    await goSchedules()
    const countBefore = (await list()).length
    const ask = T('schedules-ask-input')
    const draftWith = async (text) => {
      await T('schedules-draft-error').locator('button').first().click().catch(() => {})
      await ask.fill(text)
      await T('schedules-draft').click()
      await until(async () => (await T('schedules-draft-card').count()) > 0 || (await T('schedules-draft-error').count()) > 0, 20_000, 100)
    }
    check((await T('schedules-ask-target').innerText()).includes(PROJECT), '10 the draft runs as the project team by default (the user picks the target)', clean(await T('schedules-ask-target').innerText()))

    // Failures: main's sentence, nothing drafted, nothing stored.
    for (const [marker, re] of [
      ['[mock:schedule-draft-junk]', /could not be read/],
      ['[mock:schedule-draft-fail]', /did not answer/],
      ['[mock:schedule-draft-dense]', /could not be used/]
    ]) {
      await draftWith(`Every minute please ${marker}`)
      const err = clean(await T('schedules-draft-error').innerText().catch(() => ''))
      check(re.test(err) && /Nothing was drafted/.test(err), `10 ${marker} shows main's sentence and drafts nothing`, err)
      check((await T('schedules-draft-card').count()) === 0, `10 ${marker} shows no draft card`)
      check((await list()).length === countBefore, `10 ${marker} stores nothing`)
    }

    // -wide: main drops bypass, the other target, the budget, the model and the unknown id, and notes it.
    await draftWith('Every Monday summarise support [mock:schedule-draft-wide]')
    check((await T('schedules-draft-card').count()) === 1, '10 -wide still drafts (main cleaned it)')
    const wideMode = clean(await T('schedules-draft-mode').innerText().catch(() => ''))
    check(!/Bypass/i.test(wideMode), '10 -wide: the draft is never Bypass', wideMode)
    check((await T('schedules-draft-target').innerText()).includes(PROJECT), '10 -wide: the target is the one asked, not the model\'s', clean(await T('schedules-draft-target').innerText()))
    check(/project's own limit/.test(await T('schedules-draft-limit').innerText()), '10 -wide: no budget is carried', clean(await T('schedules-draft-limit').innerText()))
    check((await T('schedules-draft-notes').count()) === 1 && (await T('schedules-draft-notes').locator('li').count()) >= 1, '10 -wide: main\'s notes show', clean(await T('schedules-draft-notes').innerText().catch(() => '')))
    await T('schedules-draft-discard').click()
    await T('schedules-draft-card').waitFor({ state: 'detached', timeout: t(5000) }).catch(() => {})
    check((await T('schedules-draft-card').count()) === 0 && (await list()).length === countBefore, '10 Discard drops the draft and stores nothing')

    // A held Ctrl+Enter drafts once: a repeated keydown is swallowed.
    await ask.fill('Every Monday at 9 summarise support [mock:schedule-draft]')
    await ask.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true, bubbles: true })))
    await sleep(400)
    check((await T('schedules-drafting').count()) === 0 && (await T('schedules-draft-card').count()) === 0, '10 a repeated Ctrl+Enter keydown does not draft')
    await ask.focus()
    await page.keyboard.press('Control+Enter')
    await T('schedules-draft-card').waitFor({ timeout: t(20_000) }).catch(() => {})
    check((await T('schedules-draft-card').count()) === 1, '10 Ctrl+Enter drafts')
    check((await T('schedules-draft-error').count()) === 0, '10 one draft only: no "already being made" refusal')
    const live = clean(await T('schedules-live').innerText())
    check(/Draft ready/.test(live), '10 the live region says Draft ready', live)
    check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'schedules-draft-name'), '10 focus moves to the draft name (it was in the ask box)')
    check((await T('schedules-draft-name').inputValue()) === 'Monday support summary', '10 the drafted name shows in an editable field')
    const draftCost = clean(await T('schedules-draft-cost').innerText())
    check(/^by the assistant · (Not priced|\$\d)/.test(draftCost), '10 the draft cost reads a figure or Not priced (null is never $0)', draftCost)
    check((await T('schedules-draft-day').innerText()).includes('Monday') && (await T('schedules-draft-time').innerText()).includes('09:00'), '10 the sentence shows Monday at 09:00', clean(await T('schedules-draft-sentence').innerText()))
    check((await T('schedules-draft-next').locator('.ui-chip').count()) === 3, '10 three next runs')
    const usesChips = T('schedules-draft-uses').locator('li')
    check((await usesChips.count()) === 2, '10 the draft names the library skill and tool it uses', clean(await T('schedules-draft-uses').innerText().catch(() => '')))
    check((await T('schedules-draft-uses').innerText()).includes('release-notes-e2e'), '10 library names are shown as text')
    check((await list()).length === countBefore, '10 a draft is not a schedule: nothing stored yet')
    // Model text stays text.
    check((await T('schedules-draft-summary').locator('*').count()) === 0, '10 the summary is plain text')

    // Inline buttons: day and limit apply at once and show the value that is saved.
    await T('schedules-draft-day').click()
    await page.locator('[role=option]', { hasText: 'Weekdays' }).first().click()
    check(/weekday/.test(await T('schedules-draft-day').innerText()), '10 the day button applies at once', clean(await T('schedules-draft-day').innerText()))
    await T('schedules-draft-limit').click()
    await page.locator('[role=option]', { hasText: 'Stop at $2.00 a run' }).first().click()
    check(/\$2\.00/.test(await T('schedules-draft-limit').innerText()), '10 the limit button applies at once', clean(await T('schedules-draft-limit').innerText()))
    // Runs as Chat is not offered while uses are chosen, and says why.
    await T('schedules-draft-target').click()
    const chatOpt = page.locator('[role=option]', { hasText: 'One assistant in Chat' }).first()
    check((await chatOpt.getAttribute('aria-disabled')) === 'true', '10 Runs as Chat is disabled while library items are chosen')
    await page.keyboard.press('Escape')

    // The library pop-up: open, toggle, Connected only, Done (focus back to Add from library).
    await T('schedules-draft-add').click()
    await T('schedule-library-body').waitFor({ timeout: t(5000) })
    check(/left out when it runs/.test(await T('schedule-library-note').innerText()) && /Nothing is linked, installed or turned on/.test(await T('schedule-library-note').innerText()), '10 the pop-up says items the project does not give are left out, and that nothing is linked or turned on')
    check((await T('schedule-library-count').innerText()).includes('2 in use'), '10 the pop-up counts the uses', clean(await T('schedule-library-count').innerText()))
    const skillTile = page.locator(`[data-testid=schedule-library-tile][data-kind=skill]`).first()
    check((await skillTile.getAttribute('aria-pressed')) === 'true', '10 an added item is a pressed button')
    check((await skillTile.locator('[data-testid=schedule-library-not-in-project]').count()) === 1, '10 a skill the project does not give says it is left out')
    await skillTile.click()
    check((await skillTile.getAttribute('aria-pressed')) === 'false' && (await T('schedule-library-count').innerText()).includes('1 in use'), '10 clicking a tile removes it at once')
    await skillTile.click()
    await T('schedule-library-connected').click()
    check((await T('schedule-library-connected').getAttribute('aria-pressed')) === 'true', '10 Connected only toggles')
    await T('schedule-library-connected').click()
    await T('schedule-library-done').click()
    await T('schedule-library-body').waitFor({ state: 'detached', timeout: t(5000) }).catch(() => {})
    await until(async () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'schedules-draft-add'), 3000, 50)
    check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'schedules-draft-add'), '10 Done returns focus to Add from library')

    // Edit details opens the editor prefilled with the draft; Cancel keeps the draft.
    await T('schedules-draft-edit').click()
    await T('schedule-editor').waitFor({ timeout: t(10_000) })
    await until(async () => (await T('schedule-field-name').inputValue()) === 'Monday support summary', 5000, 100)
    check((await T('schedule-field-name').inputValue()) === 'Monday support summary', '10 Edit details opens the editor with the draft')
    check((await T('schedule-editor-uses').locator('li').count()) === 2, '10 the editor carries the draft uses')
    check((await T('schedule-field-budget').inputValue()) === '2', '10 the editor carries the chosen limit')
    await T('schedule-cancel').click()
    await T('schedule-editor').waitFor({ state: 'hidden', timeout: t(10_000) }).catch(() => {})
    check((await T('schedules-draft-card').count()) === 1 && (await list()).length === countBefore, '10 cancelling the editor keeps the draft and stores nothing')

    // Create: the same schedules.save; the notice, the New row, the stored uses.
    // Walk 5 M5: a per-run figure on the draft is the project's estimate; the schedule made from it shows an estimate, not "unknown".
    await until(async () => !/Estimating/.test(clean(await T('schedules-draft-estimate').innerText().catch(() => 'Estimating'))), 8000, 150)
    const draftEstimate = clean(await T('schedules-draft-estimate').innerText().catch(() => ''))
    await T('schedules-draft-create').click()
    await T('schedules-created').waitFor({ timeout: t(10_000) }).catch(() => {})
    const made = (await list()).find((s) => s.name === 'Monday support summary')
    check(!!made && (await list()).length === countBefore + 1, '10 Create stores exactly one schedule')
    check(made?.uses?.length === 2 && made.uses.some((u) => u.kind === 'skill') && made.uses.some((u) => u.kind === 'mcp'), '10 the schedule stores its uses', JSON.stringify(made?.uses))
    check(made?.budgetUsd === 2 && made?.timing.days?.length === 5, '10 the inline choices are what was saved', JSON.stringify({ b: made?.budgetUsd, t: made?.timing }))
    check(made?.permissionMode !== 'bypassPermissions', '10 the created schedule is not Bypass')
    check(/Scheduled/.test(await T('schedules-created').innerText()) && (await T('schedules-created').innerText()).includes('Monday support summary'), '10 the Scheduled notice names it', clean(await T('schedules-created').innerText()))
    const newRow = page.locator(`[data-testid=schedule-row][data-schedule-id="${made?.id}"]`)
    check((await newRow.locator('[data-testid=schedule-new-tag]').count()) === 1, '10 the new row carries the New tag')
    check((await newRow.locator('[data-testid=schedule-uses] li').count()) === 2, '10 the table shows its uses')
    const detNew = page.locator(`[data-testid=schedule-detail][data-schedule-id="${made?.id}"]`)
    check((await detNew.count()) === 1 && /skill/.test(await detNew.locator('[data-testid=schedule-detail-uses]').innerText()), '10 the detail card shows the uses with their kind')
    await until(async () => page.evaluate((id) => document.activeElement?.closest('[data-testid=schedule-row]')?.getAttribute('data-schedule-id') === id, made?.id), 3000, 50)
    check(await page.evaluate((id) => document.activeElement?.closest('[data-testid=schedule-row]')?.getAttribute('data-schedule-id') === id, made?.id), '10 focus lands on the new row')
    if (/ a run/.test(draftEstimate)) {
      const newCost = newRow.locator('[data-testid=schedule-cost]')
      await until(async () => (await newCost.getAttribute('data-known')) === 'true', 8000, 150)
      check((await newCost.getAttribute('data-known')) === 'true' && /^~\$/.test(clean(await newCost.innerText())), '10 a draft that quoted a per-run estimate gives a schedule that shows an estimated weekly cost', clean(await newCost.innerText()))
      check(/Estimated/.test(clean(await detNew.locator('[data-testid=schedule-detail-cost-note]').innerText().catch(() => ''))), '10 the detail card says the figure is an estimate', draftEstimate)
    } else log('info: the draft had no per-run estimate here (' + draftEstimate + '), so the created schedule keeps Unknown')
    await shot('draft-created')
    // Undo removes exactly the schedule just created.
    await T('schedules-undo').click()
    await until(async () => !(await list()).some((s) => s.id === made?.id), 10_000)
    check(!(await list()).some((s) => s.id === made?.id) && (await list()).length === countBefore, '10 Undo removes exactly the schedule just created')
    await until(async () => /removed/.test(clean(await T('schedules-live').innerText())), 5000, 100)
    check(/removed/.test(clean(await T('schedules-live').innerText())), '10 Undo says so', clean(await T('schedules-live').innerText()))
    check((await T('schedules-created').count()) === 0, '10 the notice goes with Undo')

    // A Chat draft: no uses, and it says why.
    await T('schedules-ask-target').click()
    await page.locator('[role=option]', { hasText: 'One assistant in Chat' }).first().click()
    await draftWith('Every Monday summarise support [mock:schedule-draft]')
    check((await T('schedules-draft-uses-chat').count()) === 1, '10 a Chat draft says a Chat schedule cannot use library items')
    check((await T('schedules-draft-add').count()) === 0, '10 a Chat draft offers no Add from library')
    await T('schedules-draft-discard').click()
    // Uses refused on a Chat schedule by main.
    const refused = await page.evaluate(async (sid) => {
      try {
        await window.orgai.schedules.save({ name: 'E2E chat uses', prompt: 'x', target: { kind: 'ask' }, timing: { kind: 'daily', time: '05:00' }, enabled: true, uses: [{ kind: 'skill', libraryId: sid }] })
        return 'saved'
      } catch (e) {
        return String(e?.message ?? e)
      }
    }, lib.skillId)
    check(refused !== 'saved' && /Chat schedule/.test(refused), '10 main refuses uses on a Chat schedule', refused)
    check(!(await list()).some((s) => s.name === 'E2E chat uses'), '10 the refused Chat schedule is not stored')
    await T('schedules-ask-target').click()
    await page.locator('[role=option]', { hasText: PROJECT }).first().click()

    // Uses on edit: the editor's library pop-up adds the skill to the team schedule.
    await (await pick('E2E nightly team')).locator('[data-testid=schedule-edit]').click()
    await T('schedule-editor').waitFor({ timeout: t(10_000) })
    await until(async () => (await T('schedule-field-name').inputValue()) === 'E2E nightly team', 5000, 100)
    await T('schedule-field-uses-add').click()
    await T('schedule-library-body').waitFor({ timeout: t(5000) })
    await page.locator('[data-testid=schedule-library-tile][data-kind=skill]').first().click()
    await T('schedule-library-done').click()
    await T('schedule-library-body').waitFor({ state: 'detached', timeout: t(5000) }).catch(() => {})
    await T('schedule-save').click()
    await T('schedule-editor').waitFor({ state: 'hidden', timeout: t(10_000) }).catch(() => {})
    const edited = await until(async () => (await list()).find((s) => s.name === 'E2E nightly team' && s.uses?.length === 1), 10_000)
    check(!!edited && edited.uses[0].kind === 'skill', '10 Edit saves the uses chosen in the editor', JSON.stringify(edited?.uses))
    await shot('uses-edited')
  }

  // ---------- 6. Conversation path ----------
  await goSchedules()
  const beforeIds = (await list()).map((s) => s.id)
  await startChat('Please watch my pull requests [mock:schedule]')
  await awaitSchedulesCard()
  check(await visible('[data-testid=proposal-schedules]'), '6 the proposal-schedules card shows in the Chat run')
  const card = T('proposal-schedules')
  check((await T('proposal-schedule-item').count()) === 1, '6 the card lists one item')
  const itemText = clean(await T('proposal-schedule-item').innerText().catch(() => ''))
  check(itemText.includes('Nightly PR monitor') && /Create|New/i.test(itemText), '6 the item names "Nightly PR monitor" as a create', itemText)
  check((await T('proposal-schedule-item').getAttribute('data-action')) === 'create', '6 the item action is create')
  check(/Every day at 00:00/.test(itemText), '6 the item says Every day at 00:00', itemText)
  const nextText = clean(await T('proposal-schedule-next').innerText().catch(() => ''))
  check(nextText.split(',').length >= 3 && !/No upcoming/.test(nextText), '6 the card lists three next runs', nextText)
  const noteText = clean(await T('proposal-schedule-note').innerText().catch(() => ''))
  check(/Runs only while OrgAI is open\. Each run uses tokens\./.test(noteText) && /waits for you/.test(noteText), '6 the unattended sentence is on the card', noteText)
  void card
  await shot('proposal-card')
  await T('proposal-approve').click()
  check(!!(await waitMain('APPROVED: the schedule is saved.')), '6 the mock answers APPROVED after Approve')
  const afterApprove = await list()
  const nightly = afterApprove.find((s) => s.name === 'Nightly PR monitor')
  check(!!nightly && !beforeIds.includes(nightly.id), '6 the approved schedule is stored', JSON.stringify(afterApprove.map((s) => s.name)))
  check(nightly?.createdBy === 'agent', '6 an approved proposal is createdBy agent', String(nightly?.createdBy))
  check(nightly?.target.kind === 'ask', '6 from Chat the target is ask', JSON.stringify(nightly?.target))
  await goSchedules()
  await row('Nightly PR monitor').waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await row('Nightly PR monitor').count()) === 1, '6 the Schedules page lists "Nightly PR monitor"')
  await until(async () => /Added from a chat/.test(await row('Nightly PR monitor').innerText()), 10_000, 100)
  check(/Added from a chat/.test(await row('Nightly PR monitor').innerText().catch(() => '')), '6 the row says it was added from a chat')

  // Decline once: nothing saved.
  const countBeforeDecline = (await list()).length
  await startChat('Please watch my pull requests again [mock:schedule]')
  await awaitSchedulesCard()
  check(await visible('[data-testid=proposal-schedules]'), '6 a second card shows for the decline run')
  await T('proposal-decline').click()
  await T('proposal-decline-send').click()
  check(!!(await waitMain('DECLINED: I left your schedules alone.')), '6 the mock answers DECLINED after Not now')
  check((await list()).length === countBeforeDecline, '6 declining saves nothing', `${countBeforeDecline} -> ${(await list()).length}`)
  await goSchedules()
  check((await row('Nightly PR monitor').count()) === 1, '6 the page still lists exactly one "Nightly PR monitor"')

  // Delete the Chat-made one so later names stay unambiguous.
  await (await pick('Nightly PR monitor')).locator('[data-testid=schedule-delete]').click()
  await T('schedule-delete-confirm').click()
  await until(async () => (await row('Nightly PR monitor').count()) === 0, 10_000)
  check((await row('Nightly PR monitor').count()) === 0, '6 (cleanup) the Chat-made schedule is deleted')

  // ---------- 8. Pause all (before the due-time fire, so a due slot lands while paused) ----------
  await goSchedules()
  check(!(await visible('[data-testid=schedules-paused-banner]')), '8 no banner before Pause all')
  await T('schedules-pause-all').click()
  await T('schedules-paused-banner').waitFor({ timeout: t(10_000) }).catch(() => {})
  check(await visible('[data-testid=schedules-paused-banner]'), '8 the Pause all switch shows the banner')
  check(/All schedules are paused/.test(await T('schedules-paused-banner').innerText().catch(() => '')), '8 the banner explains the pause')
  check((await page.evaluate(() => window.orgai.settings.get())).schedulesPaused === true, '8 the pause is saved in settings (schedulesPaused)')
  await until(async () => /Held: all schedules paused/.test(await rowA.locator('[data-testid=schedule-next]').innerText()), 10_000, 100)
  check(/Held: all schedules paused/.test(await rowA.locator('[data-testid=schedule-next]').innerText()), '8 rows read "Held: all schedules paused"', clean(await rowA.locator('[data-testid=schedule-next]').innerText()))
  await shot('paused-all')

  // A once schedule due 10 s ahead is approved while paused.
  const idsBeforeOnce1 = (await list()).map((s) => s.id)
  await startChat('Remind me once [mock:schedule-once]')
  await awaitSchedulesCard()
  check(/Once on/.test(clean(await T('proposal-schedule-item').innerText().catch(() => ''))), '7 the once proposal says "Once on ..."', clean(await T('proposal-schedule-item').innerText().catch(() => '')))
  await T('proposal-approve').click()
  check(!!(await waitMain('APPROVED: the schedule is saved.')), '7 the mock answers APPROVED for the once schedule')
  const once1 = (await list()).find((s) => !idsBeforeOnce1.includes(s.id))
  check(!!once1 && once1.timing.kind === 'once', '7 the once schedule is stored', JSON.stringify(once1?.timing))
  if (once1) {
    // Run now still works while paused (spec 3, schedules:runNow).
    await goSchedules()
    const runsBefore = (await history(idA)).filter((h) => h.result === 'started').length
    await until(async () => (await row('E2E nightly team').count()) === 1, 5000)
    // The earlier manual run parked on a permission card; it would block a new one (previous-running), so end it.
    await stopScheduledRuns()
    await (await pick('E2E nightly team')).locator('[data-testid=schedule-run-now]').click()
    const runNowPaused = await until(async () => (await history(idA)).filter((h) => h.result === 'started').length > runsBefore, 20_000)
    check(!!runNowPaused, '8 Run now still starts a run while all schedules are paused', JSON.stringify((await history(idA)).slice(0, 2)))
    // Section 10 gave this schedule a library skill the project does not link: the run leaves it out with a note.
    const newest = (await history(idA)).filter((h) => h.result === 'started').sort((a, b) => b.at - a.at)[0]
    check(Array.isArray(newest?.notes) && newest.notes.length > 0, '8 a use the project does not give its team is left out with a note in the history', JSON.stringify(newest?.notes ?? null))
    // The due slot passes while paused: one skipped paused-globally entry, no run.
    const skipped = await until(async () => (await history(once1.id)).find((h) => h.result === 'skipped'), 40_000, 400)
    check(!!skipped && skipped.reason === 'paused-globally', '8 a due schedule is recorded as skipped paused-globally while paused', JSON.stringify(await history(once1.id)))
    check(!(await history(once1.id)).some((h) => h.result === 'started'), '8 no run started for the due schedule while paused')
    const afterSkip = (await list()).find((s) => s.id === once1.id)
    log('info: once schedule after a paused slot:', afterSkip?.state, afterSkip?.stateReason ?? '', afterSkip?.nextRunAt ?? 'no next run')
    await sleep(1500)
    check((await history(once1.id)).filter((h) => h.result === 'skipped').length === 1, '8 one skipped entry per schedule per pause (not one per tick)')
  }
  await endSession(page).catch(() => {})
  await goSchedules()
  await T('schedules-pause-all').click()
  await until(async () => (await T('schedules-paused-banner').count()) === 0, 10_000)
  check(!(await visible('[data-testid=schedules-paused-banner]')), '8 turning Pause all off removes the banner')
  check((await page.evaluate(() => window.orgai.settings.get())).schedulesPaused !== true, '8 the pause is cleared in settings')

  // ---------- 7. Due-time fire ----------
  const idsBeforeOnce2 = (await list()).map((s) => s.id)
  await startChat('Remind me once more [mock:schedule-once]')
  await awaitSchedulesCard()
  await T('proposal-approve').click()
  check(!!(await waitMain('APPROVED: the schedule is saved.')), '7 the second once proposal is approved')
  const once2 = (await list()).find((s) => !idsBeforeOnce2.includes(s.id))
  check(!!once2, '7 the second once schedule is stored')
  if (once2) {
    const fired = await until(async () => (await history(once2.id)).find((h) => h.result === 'started'), 45_000, 400)
    check(!!fired, '7 the due time fires a started history entry', JSON.stringify(await history(once2.id)))
    if (fired) {
      check(fired.trigger === 'timer', '7 the entry trigger is timer', String(fired.trigger))
      check(!!fired.runId, '7 the entry carries the started run id')
      const rec = await page.evaluate((rid) => window.orgai.runs.get(rid), fired.runId).catch(() => null)
      check(rec?.summary?.scheduleId === once2.id, '7 the started run carries the scheduleId', String(rec?.summary?.scheduleId))
    }
    const doneS = await until(async () => (await list()).find((s) => s.id === once2.id && s.state === 'done'), 15_000)
    check(!!doneS, '7 the once schedule ends in state done', JSON.stringify((await list()).find((s) => s.id === once2.id)))
    const n1 = (await history(once2.id)).length
    await sleep(3000)
    check((await history(once2.id)).length === n1 && (await history(once2.id)).filter((h) => h.result === 'started').length === 1, '7 it does not fire again (15+ ticks later)', `${n1} -> ${(await history(once2.id)).length}`)
    await goSchedules()
    const r2 = T('schedule-row').filter({ has: page.locator(`[data-schedule-id="${once2.id}"]`) })
    void r2
    const r2row = page.locator(`[data-testid=schedule-row][data-schedule-id="${once2.id}"]`)
    check((await r2row.getAttribute('data-state')) === 'Done', '7 the row chip reads Done', String(await r2row.getAttribute('data-state')))
    check((await (await pickId(once2.id)).locator('[data-testid=schedule-toggle]').count()) === 0, '7 a Done schedule offers no Resume')
    await shot('done-row')
  }
  await endSession(page).catch(() => {})

  // ---------- 8b. New run: "Save as a schedule instead" ----------
  {
    const NRT = (id) => page.locator(`[data-testid=${id}]`)
    await page.evaluate(async (name) => {
      const p = (await window.orgai.projects.list()).find((x) => x.name === name)
      await window.orgai.projects.save({ ...p, permissionMode: 'acceptEdits' })
    }, PROJECT)
    await page.reload()
    await page.waitForSelector('#sidebar', { timeout: t(60_000) })
    await openProject(page, PROJECT)
    await projectTab(page, 'Live').click()
    if (!(await page.locator('.new-run').count())) await page.keyboard.press('Control+t')
    await page.locator('.new-run').waitFor({ timeout: t(10_000) })
    const longPrompt = 'Go through every open pull request in this repository and write a short summary of what changed in each one, grouped by area.\nSecond line that must not be in the name.'
    await page.locator('.composer textarea').fill(longPrompt)
    const chooseMode = async (mode) => {
      await NRT('run-permission-change').click()
      await NRT('run-permission-picker').waitFor({ state: 'visible' })
      // F7's Selector options carry the mode in data-value (impl/F7.md).
      await page.locator(`[data-testid=run-permission-choice][data-value="${mode}"]`).click()
      if (await NRT('run-permission-confirm').isVisible().catch(() => false)) await NRT('run-permission-confirm').click()
    }
    await chooseMode('plan')
    // P11: the Spending limit is a selector; "Custom" opens the amount field.
    await NRT('new-run-limit-change').click()
    await page.locator('[data-testid=new-run-limit-picker] [role=option][data-value="custom"]').click()
    await NRT('new-run-limit').fill('0.75')
    await NRT('new-run-schedule').click()
    await NRT('schedule-editor').waitFor({ timeout: t(10_000) })
    // The editor fills its form from the seed in one update (name, limit and mode together). That used to be a passive effect
    // after the first paint, so a read right after the editor appeared saw an empty name and limit on CI (the mode, read
    // later, was there). It is a layout effect now; the wait on the populated state stays as the check's own precondition.
    const seeded = () => page.waitForFunction(() => (document.querySelector('[data-testid=schedule-field-name]')?.value ?? '') !== '', null, { timeout: t(10_000) })
    await seeded()
    const nm = await NRT('schedule-field-name').inputValue()
    check(nm.length > 0 && nm.length <= 49 && nm.endsWith('…') && !nm.includes('Second line'), '8b the editor opens with a short clamped name from the first line', nm)
    check((await NRT('schedule-field-budget').inputValue()) === '0.75', '8b the per-run limit is carried over', await NRT('schedule-field-budget').inputValue())
    check((await NRT('schedule-field-permission').inputValue()) === 'plan', '8b an allowed, narrower permission mode is carried over', await NRT('schedule-field-permission').inputValue())
    const note = clean(await NRT('schedule-not-kept-note').innerText())
    check(/cannot hold effort or goal|always starts with the whole team/.test(note), '8b the note names what a schedule cannot hold', note)
    await shot('new-run-seed')
    await NRT('schedule-cancel').click()
    await NRT('schedule-editor').waitFor({ state: 'detached', timeout: t(5000) }).catch(() => {})
    // Bypass is never carried, and the note says why.
    await chooseMode('bypassPermissions')
    await NRT('new-run-schedule').click()
    await NRT('schedule-editor').waitFor({ timeout: t(10_000) })
    await seeded()
    const bypass =await NRT('schedule-field-permission').inputValue()
    const note2 = clean(await NRT('schedule-not-kept-note').innerText())
    check(bypass !== 'bypassPermissions' && bypass === '', '8b Bypass is never carried into the schedule', bypass)
    check(/permission mode that asks less/.test(note2), '8b the note says the wider permission mode was not carried', note2)
    await NRT('schedule-cancel').click()
    await NRT('schedule-editor').waitFor({ state: 'detached', timeout: t(5000) }).catch(() => {})
    check(!(await list()).some((s) => s.name === nm), '8b cancelling saves no schedule')
  }

  // ---------- 9. Persistence ----------
  // Let ended runs settle so the snapshot is stable.
  await until(async () => {
    const all = await list()
    for (const s of all) for (const h of await history(s.id)) if (h.result === 'started' && !h.outcome) return false
    return true
  }, 60_000, 500)
  const snap = async () => {
    const all = await list()
    const out = {}
    for (const s of all) out[s.id] = { name: s.name, state: s.state, hist: (await history(s.id)).map((h) => `${h.slotAt}:${h.trigger}:${h.result}:${h.reason ?? ''}`).sort() }
    return out
  }
  const before = await snap()
  log('persistence snapshot', Object.values(before).map((v) => `${v.name}[${v.state}]=${v.hist.length}`).join(', '))
  ;({ app, page, shot } = await relaunch(app, { shotPrefix: 'schedules-restart' }))
  page.setDefaultTimeout(10_000)
  await goSchedules()
  await row('E2E nightly team').waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await row('E2E nightly team').count()) === 1 && (await row('E2E chat ask').count()) === 1, '9 after a restart the schedules are listed')
  await sleep(3000) // ~15 scheduler ticks; the boot catch-up delay is 30 s, but no slot is due anyway
  const after = await snap()
  check(JSON.stringify(Object.keys(after).sort()) === JSON.stringify(Object.keys(before).sort()), '9 the same schedule ids survive the restart')
  let same = true
  for (const id of Object.keys(before)) if (JSON.stringify(before[id]) !== JSON.stringify(after[id])) same = false
  check(same, '9 history entries and states are identical after the restart (no slot fired twice)', JSON.stringify({ before, after }).slice(0, 600))
  const onceDone = Object.values(after).filter((v) => v.state === 'done').length
  check(onceDone >= 1, '9 the Done once schedule is still Done', String(onceDone))
  const det9 = await pick('E2E nightly team')
  await det9.locator('[data-testid=schedule-history-toggle]').click()
  await det9.locator('[data-testid=schedule-history-row]').first().waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await det9.locator('[data-testid=schedule-history-row]').count()) >= 2, '9 the history table still shows its rows after the restart')
  // A run that was live at quit: its outcome must not be left "Running" forever.
  const stuck = Object.keys(after).length ? await (async () => { for (const s of await list()) for (const h of await history(s.id)) if (h.result === 'started' && !h.outcome) return `${s.name}:${h.id}`; return null })() : null
  check(!stuck, '9 no started entry is left without an outcome after the restart', String(stuck))
  await shot('after-restart')
} catch (e) {
  check(false, 'schedules e2e ran to the end', e.stack?.split('\n').slice(0, 4).join(' | ') ?? e.message)
  await shot('failure').catch(() => {})
} finally {
  await endSession(page).catch(() => {})
  await app.close().catch(() => {})
  removeFixture(repo)
  void TMP
  void known
  finish('schedules')
}
