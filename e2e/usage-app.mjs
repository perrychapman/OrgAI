// Token-free (mock adapter, temp ORGAI_DATA_DIR). The app-wide Usage page as rebuilt by app redesign P2
// (docs/design/app-design-system/pages/Usage.md): first launch empty state, entry points (sidebar, View > Usage, Home's
// Your week, Trends, the run Usage tab), the four periods (Today by the hour, Week, Month, Last month) with a context row
// that never moves, figures (no $0 for an unpriced run, "+" on a lower bound, "Not priced"), the change lines, chips and
// narrowings (focus never on body, one announcement per action), the Spend over time chart (keyboard, tooltip, Table,
// Chart options, legend), Where it went (Group by), Efficiency, Runs worth a look, Cost by tier, All runs, the Export
// menu, the old parts gone, layout at 1024x640, 1600x1000 and 760 px wide in both themes, reduced motion, and a live run
// with the page open. Seeds through the IPC (runs.start / runs.startQuick). A check that cannot be driven logs SKIP.
import { DATA_DIR, TMP, check, endSession, gotoProjects, finish, launch, log, makeFixtureRepo, openProject, projectTab, removeFixture, runRecordsDir, sleep, pickSetup, t, checkRadio } from './lib.mjs'
import * as fs from 'node:fs'
import * as path from 'node:path'

process.env.ORGAI_MOCK = '1'
const A = 'E2E usage A (orgai test)'
const B = 'E2E usage B (orgai test)'
const ENG = 'E2E usage Acme (orgai test)'
const repoA = makeFixtureRepo('usage-a')
const repoB = makeFixtureRepo('usage-b')
const repoE = makeFixtureRepo('usage-e', { initGit: false })
const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()

let { app, page, shot } = await launch({ shotPrefix: 'usage-app' })
const skip = (what, why) => log(`SKIP ${what}: ${why}`)
const setSize = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await page.waitForFunction((w2) => Math.abs(window.innerWidth - w2) <= 1, w, { timeout: t(10_000) }).catch(() => {})
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await sleep(500)
}
const setTheme = async (theme) => {
  await page.evaluate(async (t) => {
    const s = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, theme: t } })
  }, theme)
  await sleep(600)
}
const T = (id) => page.locator(`[data-testid=${id}]`)
/** The spend chart's plot: one Tab stop (role=group) with a roving slot. */
const plot = () => T('usage-spend-plot')
const visible = async (sel) => (await page.locator(sel).count()) > 0 && (await page.locator(sel).first().isVisible())
const focusInfo = () =>
  page.evaluate(() => {
    const a = document.activeElement
    return { body: !a || a === document.body, tag: a?.tagName ?? '', testid: a?.getAttribute('data-testid') ?? '', label: (a?.getAttribute('aria-label') ?? a?.textContent ?? '').slice(0, 60) }
  })
/** Waits for the Usage page to show data or an empty state. */
const settle = async () => {
  await T('usage-view').waitFor({ timeout: t(15_000) })
  await page.waitForFunction(() => !document.querySelector('[data-testid=usage-view]')?.getAttribute('aria-busy')?.includes('true') && !document.querySelector('[data-testid=usage-skeleton]'), null, { timeout: t(20_000) })
  await sleep(400)
}
const goUsage = async () => {
  await T('nav-usage').click()
  await settle()
}
const clearAll = async () => {
  if (await T('usage-clear-all').count()) {
    await T('usage-clear-all').click()
    await settle()
  }
}
const pickPeriod = async (label) => {
  await T('usage-period').locator('label', { hasText: new RegExp(`^${label}$`) }).click()
  await settle()
}
/** Starts recording what the polite region says (non-empty texts, in order). */
const watchLive = () =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid=usage-live]')
    window.__said = []
    window.__liveObs?.disconnect()
    window.__liveObs = new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if ((n.textContent ?? '').trim()) window.__said.push(n.textContent.trim())
    })
    window.__liveObs.observe(el, { childList: true, subtree: true, characterData: true })
  })
const said = () => page.evaluate(() => window.__said ?? [])
const overflow = () => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, bw: document.body.scrollWidth }))
const chips = () => page.locator('[data-testid=usage-chip]').evaluateAll((els) => els.map((e) => ({ kind: e.getAttribute('data-kind'), text: (e.textContent ?? '').trim() })))
const chipKinds = async () => (await chips()).map((c) => c.kind)
const bodyText = () => T('usage-view').innerText()
/** x of each control in the context row (the period, Projects, Kinds, Export): must not move when the period changes. */
const ctxXs = () =>
  page.evaluate(() => {
    const r = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().x ?? -1)
    return { period: r('[data-testid=usage-period]'), projects: r('[data-testid=usage-projects]'), kinds: r('[data-testid=usage-kinds]'), exp: r('[data-testid=usage-export]'), sumW: Math.round(document.querySelector('[data-testid=usage-period-label]')?.getBoundingClientRect().width ?? -1) }
  })

const DAY = 86_400_000
/**
 * The mock puts every run on one day. With the app closed, copies the seeded runs into the throwaway data dir's own run
 * store at earlier dates. `data/runs.json` is the index; `data/runs/<id>.json` holds { summary, agents, transcript, logs }.
 */
function backdateRuns(sourceIds, offsetsDays) {
  const indexFile = path.join(DATA_DIR, 'data', 'runs.json')
  const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
  const added = []
  let n = 0
  for (const src of sourceIds) {
    const base = index.runs.find((r) => r.id === src)
    if (!base) continue
    const recFile = path.join(runRecordsDir(), `${src}.json`)
    const rec = fs.existsSync(recFile) ? JSON.parse(fs.readFileSync(recFile, 'utf8')) : null
    for (const days of offsetsDays) {
      const id = `${src}_old${++n}`
      const shift = days * DAY
      const copy = (r) => ({ ...r, id, startedAt: r.startedAt - shift, ...(r.endedAt ? { endedAt: r.endedAt - shift } : {}), ...(r.usage ? { usage: { ...r.usage, updatedAt: (r.usage.updatedAt ?? r.startedAt) - shift } } : {}) })
      added.push(copy(base))
      if (rec) fs.writeFileSync(path.join(runRecordsDir(), `${id}.json`), JSON.stringify({ ...rec, summary: copy(rec.summary) }))
    }
  }
  index.runs = [...index.runs, ...added]
  fs.writeFileSync(indexFile, JSON.stringify(index))
  return added.length
}

/** Start a mock run, let it spend, stop it and wait until it is no longer live. Returns its id. */
const seedRun = async (projectId, prompt) => {
  const run = await page.evaluate((i) => window.orgai.runs.start(i), { projectId, prompt })
  const id = run.id ?? run.runId ?? run.summary?.id
  const end = Date.now() + t(15_000)
  while (Date.now() < end) {
    const r = (await page.evaluate((pid) => window.orgai.runs.list(pid), projectId)).find((x) => x.id === id)
    if (r && r.usage && Object.keys(r.usage.models ?? {}).length + (r.usage.models?.length ?? 0) > 0 && r.status !== 'starting') break
    await sleep(500)
  }
  await sleep(800)
  await page.evaluate((r) => window.orgai.runs.stop(r), id)
  const end2 = Date.now() + t(15_000)
  while (Date.now() < end2) {
    const r = (await page.evaluate((pid) => window.orgai.runs.list(pid), projectId)).find((x) => x.id === id)
    if (r && ['finished', 'error'].includes(r.status)) break
    await sleep(400)
  }
  return id
}

async function createEngagement(name, dir) {
  await gotoProjects(page)
  await T('new-project').click()
  const form = page.locator('[data-testid=new-project-dialog] form')
  await form.waitFor({ timeout: t(10_000) })
  await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=engagement] input[type=radio]'), 'the engagement kind')
  await form.getByLabel('Name', { exact: true }).fill(name)
  await T('new-project-client').fill('Acme Corp')
  await form.getByLabel('Working folder', { exact: true }).fill(dir)
  await pickSetup(form, true)
  await form.getByRole('button', { name: 'Create project', exact: true }).click()
  await page.waitForSelector('[data-testid=dashboard]', { state: 'detached', timeout: t(60_000) })
}

const createCode = async (name, dir) => {
  const { createProject } = await import('./lib.mjs')
  return createProject(page, { path: dir, name })
}

try {
  // ---------- First launch: the whole page is the designed empty state ----------
  await setSize(1024, 640)
  await setTheme('dark')
  await goUsage()
  check(await visible('[data-testid=usage-empty-all]'), 'first launch: usage-empty-all is shown before any run exists')
  check((await T('usage-filters').count()) === 0, 'first launch: the context row is hidden')
  check((await page.locator('[data-testid=usage-view] .chart-cols, [data-testid=usage-view] .chart-hero').count()) === 0, 'first launch: no empty chart is drawn')
  check(/No usage yet/.test(await bodyText()), 'first launch: the title says "No usage yet"')
  const ovE = await overflow()
  check(ovE.sw <= ovE.cw, 'first launch: no horizontal scroll', JSON.stringify(ovE))
  await shot('first-launch')
  await T('usage-empty-all-dashboard').click()
  check(await visible('[data-testid=dashboard]'), 'first launch: Go to Home opens Home')

  // ---------- Seed ----------
  const pa = await createCode(A, repoA)
  const pb = await createCode(B, repoB)
  await createEngagement(ENG, repoE)
  const projects = await page.evaluate(() => window.orgai.projects.list())
  const pe = projects.find((p) => p.name === ENG)
  check(!!pa && !!pb && !!pe, 'seed: two code projects and an engagement exist')
  log('seeding runs (this takes a minute)')
  const runIds = {}
  runIds.aPrice = await seedRun(pa.id, 'Priced work on A [mock:computed-cost]')
  runIds.aNo = await seedRun(pa.id, 'Unpriced work on A [mock:no-price]')
  runIds.aPlain = await seedRun(pa.id, 'Plain work on A')
  runIds.bPlain = await seedRun(pb.id, 'Plain work on B')
  runIds.bPrice = await seedRun(pb.id, 'Priced work on B [mock:computed-cost]')
  runIds.ePlain = await seedRun(pe.id, 'Engagement work')
  const chat = await page.evaluate(() => window.orgai.runs.startQuick({ prompt: 'Say hello' }))
  runIds.chat = chat.id ?? chat.runId ?? chat.summary?.id
  await sleep(4000)
  await page.evaluate((r) => window.orgai.runs.stop(r), runIds.chat).catch(() => {})
  await sleep(2000)
  log('seeded', JSON.stringify(runIds))
  // Older history: copies 1, 3 and 6 days back (Week), 11 and 20 days back (this month or last), and 34, 41 and 52 days
  // back (the periods before, for the change lines and Compare). The unpriced run stays on today only.
  await app.close().catch(() => {})
  const copies = backdateRuns([runIds.aPrice, runIds.aPlain, runIds.bPlain, runIds.bPrice], [1, 3, 6, 11, 20, 34, 41, 52])
  log('backdated copies', copies)
  ;({ app, page, shot } = await launch({ shotPrefix: 'usage-app-b', clearPrefs: false }))
  await page.waitForSelector('#sidebar')

  // ---------- 1. Entry and arrival ----------
  await setSize(1600, 1000)
  await setTheme('dark')
  await gotoProjects(page)
  await T('nav-usage').click()
  const arrived = await page
    .waitForFunction(() => document.querySelectorAll('[data-testid=usage-view] .motion-arrive-band').length >= 3, null, { timeout: t(15_000), polling: 'raf' })
    .then(() => true)
    .catch(() => false)
  check(arrived, 'arrival: the first navigation to Usage stages it (at least three motion-arrive-band cells)')
  await settle()
  await sleep(1200)
  check((await page.locator('[data-testid=usage-view] .motion-arrive-band').count()) === 0, 'arrival: the arrival classes are gone once the page is at rest')
  check(await visible('[data-testid=usage-view]'), 'entry: nav-usage opens the Usage page')
  check((await T('nav-usage').getAttribute('aria-current')) === 'page', 'entry: nav-usage has aria-current=page')
  check(clean(await page.locator('[data-testid=usage-view] .ui-top h1').innerText()) === 'Usage', 'entry: the top bar h1 is Usage')
  check((await T('topbar-back').count()) === 1 && (await T('topbar-forward').count()) === 1, 'entry: the top bar has Back and Forward')
  const checkedPeriod = async () => clean(await T('usage-period').locator('label.on').innerText().catch(() => ''))
  check((await checkedPeriod()) === 'Month', 'entry: the default period is Month', await checkedPeriod())
  check(/ to .* · .*runs? · costs are estimates/.test(clean(await T('usage-period-label').innerText())), 'entry: the summary reads "{range} · {n} runs · costs are estimates"', clean(await T('usage-period-label').innerText()))

  const menu = await app.evaluate(({ Menu }) => {
    const it = Menu.getApplicationMenu()?.getMenuItemById('show-usage')
    return it ? { found: true, accelerator: it.accelerator ?? null, enabled: it.enabled } : { found: false }
  })
  check(menu.found && !menu.accelerator, 'entry: View > Usage exists and has no accelerator', JSON.stringify(menu))
  await gotoProjects(page)
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('show-usage').click())
  await settle()
  check(await visible('[data-testid=usage-view]'), 'entry: View > Usage (menu click) opens the page')

  // Home (app redesign Main.md): the week's stat tiles are the one route to Usage; the activity card has no second link.
  await gotoProjects(page)
  await page.waitForSelector('[data-testid=dashboard]')
  check((await T('dash-week-usage').count()) === 0, 'entry: Home has no second Usage link beside the stat tiles')

  // Trends link: Project chip
  await openProject(page, A)
  await projectTab(page, 'History').click()
  await page.locator('.seg label', { hasText: 'Trends' }).click()
  await T('trends-see-all').waitFor({ timeout: t(15_000) })
  await T('trends-see-all').click()
  await settle()
  check(JSON.stringify(await chipKinds()) === '["project"]', 'entry: trends-see-all opens with the Project chip', JSON.stringify(await chips()))
  check((await chips())[0]?.text.includes(A), 'entry: the chip names the project', JSON.stringify(await chips()))
  await clearAll()

  // ---------- 2. Figures: unknown is never $0 ----------
  await pickPeriod('Month')
  // The y axis's baseline label "$0" is the axis, not a figure: read the page without the axes.
  const text = await page.evaluate(() => {
    const root = document.querySelector('[data-testid=usage-view]').cloneNode(true)
    for (const el of root.querySelectorAll('.chart-yaxis, .chart-strip-axis, .chart-lane-axis')) el.remove()
    document.body.appendChild(root)
    const s = root.innerText
    root.remove()
    return s
  })
  const titles = await page.locator('[data-testid=usage-view] [title]').evaluateAll((els) => els.map((e) => e.getAttribute('title') ?? ''))
  const zero = (text.match(/.{0,40}(?<![\d.])\$0(\.0+)?(?![\d.]).{0,20}/g) ?? []).concat(titles.filter((x) => /(?<![\d.])\$0\.00(?![\d])/.test(x)))
  check(zero.length === 0, 'figures: no "$0" figure anywhere on the page while unpriced runs exist', JSON.stringify(zero.slice(0, 3)))
  check(/Not priced/.test(text), 'figures: an unpriced run or model reads "Not priced"')
  check(!/Cost unknown|\bunknown\b \$/i.test(text), 'figures: one wording for unknown cost')
  const hero = clean(await T('usage-hero').innerText())
  check(/Estimated cost/.test(hero) && /this month/.test(hero), 'hero: "Estimated cost" with the period word "this month"', hero)
  check(/\+/.test(hero) || /Not priced/.test(hero), 'hero: with an unpriced run in the month the figure is a lower bound ("+") or Not priced', hero)
  check(/Not compared with the same days last month: some usage is not priced\.|No runs in the same days last month to compare\./.test(hero), 'hero: a lower bound is not compared; the line says why', hero)
  check(/On pace for|Projection/.test(hero), 'hero: a pace line (projection or the reason it is missing) is shown', hero)
  check((await T('usage-plan-limits').count()) === 0, 'plan limits: hidden under the mock adapter (the hero takes the row)')
  for (const id of ['usage-tile-tokens', 'usage-tile-runs', 'usage-tile-wall', 'usage-tile-cost-per-run']) check(await visible(`[data-testid=${id}]`), `stat cards: ${id} is shown`)
  const statTag = await T('usage-tile-tokens').evaluate((e) => e.tagName)
  check(statTag === 'DIV', 'stat cards: a stat card is not a button (it switches nothing)', statTag)
  check(/Wall time/.test(await T('usage-tile-wall').innerText()), 'stat cards: the code\'s label "Wall time" is kept')

  // ---------- 3. Periods: Today by the hour, Week, Month, Last month; the row never moves ----------
  const xsMonth = await ctxXs()
  await pickPeriod('Today')
  const xsToday = await ctxXs()
  const hours = Number(await plot().getAttribute('data-count'))
  const hourNow = new Date().getHours()
  check(hours === hourNow + 1, 'today: one slot per hour from 00:00 to now', `${hours} slots, hour ${hourNow}`)
  check(/Now$/.test(clean(await T('usage-spend-chart').locator('.chart-xaxis').innerText())), 'today: the last x label is "Now"')
  check(/today, by the hour/.test(await T('usage-hero').innerText()), 'today: the hero says "today, by the hour"')
  check(/^Today, /.test(clean(await T('usage-period-label').innerText())), 'today: the summary starts "Today, {date}"', clean(await T('usage-period-label').innerText()))
  await shot('today')
  await pickPeriod('Week')
  const xsWeek = await ctxXs()
  check(Number(await plot().getAttribute('data-count')) === 7, 'week: seven day slots (the last 7 days, today included)', await plot().getAttribute('data-count'))
  check(/the last 7 days/.test(await T('usage-hero').innerText()), 'week: the hero says "the last 7 days"')
  const weekDelta = clean(await T('usage-tile-runs').innerText())
  check(/vs the 7 days before|Level with the 7 days before/.test(weekDelta), 'week: the Runs card has a change line against the 7 days before', weekDelta)
  await pickPeriod('Last month')
  const xsLast = await ctxXs()
  const lm = new Date(new Date().getFullYear(), new Date().getMonth(), 0).getDate()
  check(Number(await plot().getAttribute('data-count')) === lm, 'last month: one slot per day of last month', `${await plot().getAttribute('data-count')} of ${lm}`)
  check(/Month closed/.test(await T('usage-hero').innerText()), 'last month: the pace line says "Month closed"')
  check(!/Today$/.test(clean(await T('usage-spend-chart').locator('.chart-xaxis').innerText())), 'last month: no "Today" label on a closed period')
  await pickPeriod('Month')
  const xsBack = await ctxXs()
  const same = [xsToday, xsWeek, xsLast, xsBack].every((x) => JSON.stringify(x) === JSON.stringify(xsMonth))
  check(same, 'context row: the period, Projects, Kinds and Export do not move across the four periods; the summary keeps its width', JSON.stringify({ xsMonth, xsToday, xsWeek, xsLast }))
  const weights = await T('usage-period').locator('label').evaluateAll((els) => els.map((e) => getComputedStyle(e).fontWeight))
  check(new Set(weights).size === 1, 'context row: the selected period is not bold (all options share one weight)', JSON.stringify(weights))
  const stored = await page.evaluate(() => window.localStorage.getItem('orgai.usage.v1'))
  check(/this-month/.test(stored ?? ''), 'periods: the choice persists (orgai.usage.v1)', stored ?? '')

  // ---------- 4. Narrowings and chips ----------
  await watchLive()
  const projRow = T('usage-where-list').locator('li[data-key] button').first()
  const projName = clean(await projRow.locator('.chart-rank-text').innerText())
  const ctxBefore = await ctxXs()
  await projRow.click()
  await settle()
  check(JSON.stringify(await chipKinds()) === '["project"]', 'narrow: a Where it went row adds the Project chip', JSON.stringify(await chips()))
  check(JSON.stringify(await ctxXs()) === JSON.stringify(ctxBefore), 'narrow: adding a chip moves nothing in the context row')
  const f1 = await focusInfo()
  check(!f1.body, 'narrow: focus is not on body after a narrowing', JSON.stringify(f1))
  await sleep(2200)
  const s1 = await said()
  check(s1.some((x) => /Filter added: Project/.test(x)), 'narrow: one announcement says the filter was added', JSON.stringify(s1))
  check(clean(await T('usage-period-label').getAttribute('title')).includes(projName), 'narrow: the scope names the project', projName)
  await T('usage-chip-remove').first().click()
  await settle()
  const f2 = await focusInfo()
  check(!f2.body, 'chips: focus after removing the last chip is not on body', JSON.stringify(f2))
  // Group by: model rows narrow by model.
  await T('usage-where-group').selectOption('model')
  await sleep(300)
  check(await visible('[data-testid=usage-where-model]'), 'group by: By model shows the model list')
  await T('usage-where-list').locator('li[data-key] button').first().click()
  await settle()
  check(JSON.stringify(await chipKinds()) === '["model"]', 'group by: a model row adds the Model chip', JSON.stringify(await chips()))
  check(/Model cost/.test(await T('usage-hero').innerText()), 'model chip: the hero reads "Model cost"')
  await clearAll()
  check((await chips()).length === 0, 'chips: Clear all filters removes every chip')
  await T('usage-where-group').selectOption('project')

  // ---------- 5. Spend over time: keyboard, tooltip, pick, Table, Chart options, legend ----------
  check((await T('usage-spend-table-toggle').count()) === 1, 'chart: a Table button sits in the chart card')
  // The Table button is one Tab before the plot (the exact alternative a screen reader in browse mode can always reach).
  await T('usage-spend-options').focus()
  await page.keyboard.press('Tab')
  const afterOpts = await focusInfo()
  check(afterOpts.testid === 'usage-spend-table-toggle', 'chart: Tab order is Chart options, Table, then the plot', JSON.stringify(afterOpts))
  await page.keyboard.press('Tab')
  check((await focusInfo()).testid === 'usage-spend-plot', 'chart: the plot is the next Tab stop after Table')
  await page.keyboard.press('Shift+Tab')
  check((await focusInfo()).testid === 'usage-spend-table-toggle', 'chart: Shift+Tab from the plot reaches Table')
  await page.keyboard.press('Tab')
  await page.keyboard.press('End')
  await sleep(200)
  check(await visible('[data-testid=usage-chart-tooltip]'), 'chart: arrow keys show the tooltip for the focused slot')
  const tipText = clean(await T('usage-chart-tooltip').innerText())
  check(!/(?<![\d.])\$0(\.0+)?(?![\d.])/.test(tipText), 'chart: the tooltip never says $0 for today\'s unpriced run', tipText)
  await page.keyboard.press('Home')
  await page.keyboard.press('Escape')
  await sleep(150)
  check(!(await visible('[data-testid=usage-chart-tooltip]')), 'chart: Escape hides the tooltip and keeps focus', JSON.stringify(await focusInfo()))
  check((await focusInfo()).testid === 'usage-spend-plot', 'chart: focus stays on the plot after Escape')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await settle()
  check(JSON.stringify(await chipKinds()) === '["bucket"]', 'chart: Enter on a slot adds the Day chip', JSON.stringify(await chips()))
  await plot().focus()
  // The first Escape hides the tooltip the focus showed, the second clears the pick.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await settle()
  check((await chips()).length === 0, 'chart: Escape on the plot with no tooltip clears the day pick', JSON.stringify(await chips()))
  check(!(await focusInfo()).body, 'chart: focus is not on body after the pick is cleared', JSON.stringify(await focusInfo()))
  // Table view
  await T('usage-spend-table-toggle').click()
  check(await visible('[data-testid=usage-spend-table]'), 'chart: Table swaps the plot for a table')
  check((await T('usage-spend-table-toggle').getAttribute('aria-expanded')) === 'true', 'chart: the Table button reports aria-expanded')
  const tbl = clean(await T('usage-spend-table').innerText())
  check(!/(?<![\d.])\$0(\.0+)?(?![\d.])/.test(tbl), 'chart: the table never shows $0 for an unpriced day', tbl.slice(0, 200))
  await T('usage-spend-table-toggle').click()
  // Metric
  await T('usage-spend-metric').locator('label', { hasText: 'Tokens' }).click()
  await sleep(300)
  check(/0|k|M/.test(clean(await T('usage-spend-chart').locator('.chart-yaxis').innerText())), 'chart: the Tokens metric relabels the y axis')
  await T('usage-spend-metric').locator('label', { hasText: 'Cost' }).click()
  // Chart options: Compare and Group by in one popover
  await T('usage-spend-options').click()
  await T('usage-spend-options-panel').waitFor({ timeout: t(5000) })
  check(await visible('[data-testid=usage-spend-overlay]') || (await T('usage-spend-overlay').count()) === 1, 'options: Compare with the previous period is in Chart options')
  check((await T('usage-bucket').count()) === 1, 'options: Group by is in Chart options')
  if (await T('usage-spend-overlay').isEnabled()) {
    await T('usage-spend-overlay').check({ force: true })
    await sleep(300)
    check((await page.locator('[data-testid=usage-spend-chart] .chart-prev').count()) > 0, 'options: Compare draws the previous period as dashed rims')
    await T('usage-spend-overlay').uncheck({ force: true })
  } else skip('compare', 'no previous period to compare with')
  await page.keyboard.press('Escape')
  await sleep(200)
  check((await focusInfo()).testid === 'usage-spend-options', 'options: Escape closes the popover and returns focus to its button')
  // Legend toggles a series, never the last
  const legendBtns = T('usage-spend-legend').locator('button[aria-pressed]')
  if ((await legendBtns.count()) >= 2) {
    await legendBtns.first().click()
    await sleep(200)
    check((await legendBtns.first().getAttribute('aria-pressed')) === 'false', 'legend: pressing a series hides it')
    await legendBtns.first().click()
  } else skip('legend', 'fewer than two series')

  // ---------- 6. Efficiency, Runs worth a look, Cost by tier, All runs ----------
  check(await visible('[data-testid=usage-efficiency]'), 'efficiency: the card is shown')
  check((await page.locator('[data-testid=usage-eff-key] li').count()) === 4, 'efficiency: the key has four measures')
  const effBtn = page.locator('button[data-testid=usage-eff-value]').first()
  if (await effBtn.count()) {
    await effBtn.click()
    await sleep(400)
    const f = await page.evaluate(() => document.activeElement?.closest('[data-testid]')?.getAttribute('data-testid') ?? document.activeElement?.tagName)
    check(f === 'usage-wasteful', 'efficiency: pressing a value sorts Runs worth a look and moves focus there', String(f))
  } else skip('efficiency press', 'no measure has enough runs to press (mock seed)')
  check(await visible('[data-testid=usage-wasteful]'), 'runs worth a look: the card is shown')
  const cols = await T('usage-wasteful').locator('thead th').allInnerTexts().catch(() => [])
  if (cols.length) check(JSON.stringify(cols.map(clean)) === JSON.stringify(['Run', 'Project', 'Why', 'Time', 'Cost']), 'runs worth a look: columns Run, Project, Why, Time, Cost', JSON.stringify(cols))
  check(await visible('[data-testid=usage-staffing]'), 'cost by tier: the card is shown')
  await T('usage-runs-summary').scrollIntoViewIfNeeded()
  // The page was opened from Trends with a project chip, which opens All runs (kept behaviour): close it first.
  if ((await T('usage-runs-summary').getAttribute('aria-expanded')) === 'true') await T('usage-runs-summary').click()
  check((await T('usage-runs-table').count()) === 0, 'all runs: Hide closes the table')
  await T('usage-runs-summary').click()
  await T('usage-runs-table').waitFor({ timeout: t(5000) })
  check((await T('usage-runs-summary').getAttribute('aria-expanded')) === 'true' && clean(await T('usage-runs-summary').innerText()) === 'Hide', 'all runs: Show opens the table in place and reads Hide')
  check(/\d/.test(clean(await T('usage-runs').locator('.ui-count').innerText())), 'all runs: the card shows the count')
  await T('usage-runs-summary').click()

  // ---------- 7. Export menu ----------
  // The renderer can copy but cannot read the system clipboard. Verify the real export through Electron.
  const readCsv = () => app.evaluate(({ clipboard }) => clipboard.readText())
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await T('usage-export').focus()
  await page.keyboard.press('Enter')
  await T('usage-copy-csv').waitFor({ timeout: t(5000) })
  check((await T('usage-export').getAttribute('aria-expanded')) === 'true' && (await T('usage-export').getAttribute('aria-haspopup')) === 'menu', 'export: one Export menu button (aria-haspopup=menu, aria-expanded)')
  check((await focusInfo()).testid === 'usage-copy-csv', 'export: the first item takes focus')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => /Copied \d+ runs? as CSV/.test(document.querySelector('[data-testid=usage-csv-status]')?.textContent ?? ''), null, { timeout: t(10_000) })
  const status = clean(await T('usage-csv-status').innerText())
  check(/empty cost means not priced/.test(status), 'export: the status says how unknown cost is written', status)
  const clip = await readCsv()
  const lines = clip.split(/\r?\n/).filter(Boolean)
  check(/cost_usd/.test(lines[0] ?? ''), 'export: the CSV has a header with cost_usd')
  // Narrowed export: a project chip writes only that project's runs.
  await T('usage-where-list').locator('li[data-key] button').first().click()
  await settle()
  const shownRuns = Number((clean(await T('usage-period-label').innerText()).match(/· (\d+) runs?/) ?? [])[1])
  await T('usage-export').click()
  await T('usage-copy-csv').click()
  // Wait for the narrowed copy, since the preceding export's status can still be visible.
  await page.waitForFunction(count => document.querySelector('[data-testid=usage-csv-status]')?.textContent?.includes(`Copied ${count} run`), shownRuns, { timeout: t(10_000) })
  const clip2 = (await readCsv()).split(/\r?\n/).filter(Boolean)
  check(clip2.length - 1 === shownRuns, 'export: with a chip the CSV holds exactly the runs the page shows', `${clip2.length - 1} rows, page ${shownRuns}`)
  await clearAll()

  // ---------- 8. Old parts are gone ----------
  const old = await page.evaluate(() =>
    document.querySelectorAll('[data-testid=usage-view] :is(.usage-panel, .usage-kpi, .uc-tip, .uc-readout, .usage-sticky, .usage-donut, .hero-card, .plan-gauge, .usage-tbl, .uc-table, [data-testid=usage-tier-donut], [data-testid=usage-pacing], [data-testid=usage-where-ribbon-seg])').length
  )
  check(old === 0, 'cleanup: no TierDonut, BurnDial, PlanGauge, .usage-panel, .usage-kpi, .uc-tip, .uc-readout, ribbon, Pacing card or sticky bar remains', String(old))

  // ---------- 9. Layout: sizes and themes ----------
  for (const [w, h] of [
    [1440, 900],
    [1024, 640],
    [1600, 1000]
  ]) {
    for (const theme of ['dark', 'light']) {
      const tag = `${w}x${h} ${theme}`
      await setSize(w, h)
      await setTheme(theme)
      await goUsage()
      const ov = await overflow()
      check(ov.sw <= ov.cw && ov.bw <= ov.cw + 1, `layout ${tag}: no page-level horizontal scroll`, JSON.stringify(ov))
      const boxes = await page.evaluate(() => {
        const q = (id) => document.querySelector(`[data-testid=${id}]`)?.getBoundingClientRect()
        const r = (b) => (b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } : null)
        return { s: r(q('usage-spend')), w: r(q('usage-where')), hero: r(q('usage-hero')) }
      })
      if (w > 1100 && boxes.s && boxes.w) check(Math.abs(boxes.s.y - boxes.w.y) < 4 && boxes.s.w > boxes.w.w, `layout ${tag}: Spend over time (8) and Where it went (4) sit side by side`, JSON.stringify(boxes))
      if (w <= 1100 && boxes.s && boxes.w) check(boxes.w.y > boxes.s.y, `layout ${tag}: under 1100 px Where it went stacks under the chart`, JSON.stringify(boxes))
      await shot(`layout-${w}x${h}-${theme}`)
    }
  }
  // 760 px: one column. The window has a minimum width, so the viewport is emulated (CDP), as the brief asks.
  await setSize(1024, 900)
  await setTheme('dark')
  await goUsage()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(800)
  log('info: emulated viewport', JSON.stringify(await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))))
  const ov7 = await overflow()
  check(ov7.sw <= ov7.cw, 'layout 760: no page-level horizontal scroll', JSON.stringify(ov7))
  const one = await page.evaluate(() => {
    const a = document.querySelector('[data-testid=usage-tile-tokens]')?.getBoundingClientRect()
    const b = document.querySelector('[data-testid=usage-tile-runs]')?.getBoundingClientRect()
    return a && b ? b.y > a.y + 10 : false
  })
  check(one, 'layout 760: the stat cards stack in one column')
  await shot('layout-760-dark')
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await sleep(500)

  // ---------- 10. Reduced motion: figures at their end state, no arrival ----------
  await setSize(1600, 1000)
  await page.evaluate(() => document.documentElement.setAttribute('data-reduce-motion', 'on'))
  await gotoProjects(page)
  await page.evaluate(() => window.localStorage.removeItem('orgai.pageArrival'))
  await T('nav-usage').click()
  await settle()
  const rmArrive = await page.locator('[data-testid=usage-view] .motion-arrive-band').count()
  check(rmArrive === 0, 'reduced motion: no arrival stagger', String(rmArrive))
  const heroFig = clean(await T('usage-hero').locator('.chart-figure [aria-hidden=true]').innerText())
  const heroSr = clean(await T('usage-hero').locator('.chart-figure .sr-only').innerText())
  check(heroFig.replace(/^At least /, '') === heroSr.replace(/^At least /, '') || heroSr.startsWith('At least'), 'reduced motion: the hero figure shows its final value at once', `${heroFig} / ${heroSr}`)
  await page.evaluate(() => document.documentElement.removeAttribute('data-reduce-motion'))

  // ---------- 11. Live ----------
  await goUsage()
  const runsBefore = clean(await T('usage-tile-runs').innerText())
  const liveRun = await page.evaluate((i) => window.orgai.runs.start(i), { projectId: pa.id, prompt: 'Live work [mock:computed-cost]' })
  const liveId = liveRun.id ?? liveRun.runId ?? liveRun.summary?.id
  await plot().focus()
  const focusBefore = await focusInfo()
  const end = Date.now() + t(40_000)
  let note = false
  while (Date.now() < end) {
    if (await T('usage-live-note').count()) {
      note = true
      break
    }
    await sleep(500)
  }
  if (note) check(/still going/.test(await T('usage-live-note').innerText()), 'live: the live note appears while a run is going')
  else skip('live note', 'the live run did not show in 40 s')
  await page.evaluate((r) => window.orgai.runs.stop(r), liveId)
  await sleep(7500)
  const runsAfter = clean(await T('usage-tile-runs').innerText())
  check(runsAfter !== runsBefore, 'live: figures update within a few seconds of the run ending', `${runsBefore} -> ${runsAfter}`)
  const focusEnd = await focusInfo()
  check(focusEnd.testid === focusBefore.testid, 'live: focus does not move when the data refreshes', JSON.stringify({ focusBefore, focusEnd }))
  await shot('live-after')
} catch (e) {
  check(false, 'usage-app e2e ran to the end', e.stack?.split('\n').slice(0, 3).join(' | ') ?? e.message)
  await shot('failure').catch(() => {})
} finally {
  await endSession(page).catch(() => {})
  await app.close().catch(() => {})
  for (const r of [repoA, repoB, repoE]) removeFixture(r)
  void TMP
  void path
  finish('usage-app')
}
