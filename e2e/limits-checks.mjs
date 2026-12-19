// Shared checks for the Spending limits page and the empty engagement Home (UI overhaul H2 and M12). Token-free (mock
// adapter); called from maintenance.mjs so it keeps its own project, data dir and cleanup. Not a script of its own.
import { check, checkRadio, deleteProject, findProject, gotoProjects, openProject, openProjectForm, pickSetup, projectTab, sleep } from './lib.mjs'

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()

async function setSize(app, page, w, h) {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await page.waitForFunction((cw) => Math.abs(window.innerWidth - cw) <= 1, w, { timeout: 10_000 }).catch(() => {})
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await sleep(500)
}
async function setTheme(page, theme) {
  await page.evaluate(async (t) => {
    const s = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, theme: t } })
  }, theme)
  await sleep(400)
}

/** Spending limits (project Settings): every limit at rest, saved and cleared, spent figures, at-cap choice, warning range. */
export async function limitsChecks({ app, page, shot, name }) {
  const tag = 'limits'
  const reopen = async () => {
    await projectTab(page, 'Settings').click()
    await page.getByRole('tab', { name: 'Spending limits', exact: true }).click()
    await page.locator('.settings-pane-title').waitFor({ timeout: 10_000 })
    await sleep(500)
  }
  const reload = async () => {
    await page.reload()
    await page.waitForSelector('#sidebar', { timeout: 30_000 })
    await openProject(page, name)
    await reopen()
  }
  const input = (k) => page.locator(`[data-testid=limit-${k}-input]`)
  const commit = async (k, v) => {
    await input(k).fill(v)
    await input(k).press('Enter')
    await sleep(800)
  }
  const proj = () => findProject(page, name)
  const openPane = async (pane) => {
    await projectTab(page, 'Settings').click()
    await page.getByRole('tab', { name: pane, exact: true }).click()
    await page.locator('.settings-pane-title').waitFor({ timeout: 10_000 })
    await sleep(300)
  }

  await reopen()
  await sleep(200)

  // At rest: every limit a person sets is on the page; nothing is folded away (P15: no Advanced disclosure).
  const visible = async (sel) => page.locator(sel).first().isVisible().catch(() => false)
  for (const [sel, what] of [
    ['[data-testid=limit-run-input]', 'the per-run limit'],
    ['[data-testid=limit-day-input]', 'the day limit'],
    ['[data-testid=limit-month-input]', 'the month limit']
  ]) {
    check(await visible(sel), `${tag}: ${what} is visible at rest`)
  }
  check(await page.getByRole('radiogroup', { name: 'When a limit is reached' }).isVisible(), `${tag}: "When a limit is reached" is visible at rest`)
  // "Warn me at" applies to every project: it moves to App settings (P13) and this pane then only links there. Until
  // that card lands the row stays here (LimitsSection WARN_ME_AT_IN_APP_SETTINGS); either way it is reachable.
  const warnHere = (await page.getByLabel('Warn me at', { exact: true }).count()) > 0
  check(warnHere || (await visible('[data-testid=spend-warn-link]')), `${tag}: "Warn me at" is reachable (a row here or a link to App settings)`)
  if (warnHere) {
    const warn = page.getByLabel('Warn me at', { exact: true })
    const opts = await warn.locator('option').evaluateAll((os) => os.map((o) => o.value))
    check(opts.join(',') === 'off,50,80,90', `${tag}: "Warn me at" offers only off, 50, 80 and 90`, opts.join(','))
    await warn.selectOption('80')
    await sleep(800)
    const warnNow = await page.evaluate(async () => (await window.orgai.settings.get()).spendWarnPercent)
    check(warnNow === 80, `${tag}: "Warn me at" 80 saves`, String(warnNow))
    await warn.selectOption('off')
    await sleep(800)
    const warnOff = await page.evaluate(async () => (await window.orgai.settings.get()).spendWarnPercent ?? null)
    check(warnOff === null, `${tag}: "Warn me at" off clears it`, String(warnOff))
  }
  const panel = clean(await page.locator('[role=tabpanel]').innerText())
  check(!/\$\d+\.\d{5}/.test(panel), `${tag}: no five-decimal money figure on the page`, panel.slice(0, 200))
  check(/Spent in \w+/.test(panel) && /Nothing spent|Not priced|\$\d|…/.test(clean(await page.locator('[data-testid=limits-month-figure]').innerText())), `${tag}: the hero says what was spent this month`, panel.slice(0, 120))
  check((await page.locator('[data-testid=limits-month-figure]').innerText()).trim() !== '$0.00', `${tag}: the month figure is never a bare $0.00`)
  const lead = clean(await page.locator('[data-testid=limits-learn-more]').textContent())
  check(/does not start while a limit is set/.test(lead), `${tag}: "Learn more" says why an unpriced run cannot be limited`)
  // The moved switches: the most-agents switch on Runs, ask-before-stronger on Models.
  await openPane('Runs')
  check(await visible('[data-testid=agents-per-run-switch]'), `${tag}: the most-agents switch is on the Runs pane`)
  await openPane('Models')
  check(await visible('[data-testid=ask-stronger-switch]'), `${tag}: the ask-before-stronger-model switch is on the Models pane`)
  const learning = page.locator('[data-testid=learning-panel]')
  const mode = learning.getByLabel('Learn from runs', { exact:true })
  await mode.waitFor({state:'visible'})
  check(await mode.inputValue() === 'adaptive', 'Learning starts with guided use of past results')
  await shot('learning-default')
  await learning.getByText('Approvals and data sharing', { exact:true }).click()
  await learning.getByLabel('Assignment approvals', { exact:true }).selectOption('automatic')
  await learning.getByRole('button',{name:'Save learning settings'}).click()
  await learning.getByText('Learning settings saved.',{exact:true}).waitFor({timeout:5000})
  await openPane('Runs')
  await openPane('Models')
  check(await mode.inputValue() === 'adaptive', 'Adaptive mode persisted across settings navigation')
  await learning.getByText('Results and history', { exact:true }).click()
  check(await visible('[data-testid=learning-comparison]') || await learning.getByText('No matching runs in the last 60 days.').isVisible(), 'Results or an empty state are accessible')
  await learning.getByText('Approvals and data sharing', { exact:true }).click()
  await learning.getByLabel('Assignment approvals',{ exact:true }).selectOption('guided')
  await mode.selectOption('shadow')
  await learning.getByRole('button',{name:'Save learning settings'}).click()
  await learning.getByText('Learning settings saved.',{exact:true}).waitFor({timeout:5000})
  await reopen()

  // Spent so far: a figure or a stated unknown, never a bare $0.
  await page.waitForFunction(() => !/Measuring spent so far/.test(document.querySelector('[role=tabpanel]')?.textContent ?? ''), null, { timeout: 15_000 }).catch(() => {})
  const rowText = clean(await page.locator('[role=tabpanel]').innerText())
  const spentLines = [...rowText.matchAll(/Spent so far: ([^.]*(?:\.\d+)?[^.]*)\./g)].map((m) => m[1])
  check(spentLines.length === 2 && spentLines.every((s) => /^(at least )?(\$\d[\d,]*\.\d\d|<\$0\.01)$|^unknown$/.test(s)), `${tag}: "Spent so far" is a two-decimal figure or "unknown" for day and month`, JSON.stringify(spentLines))
  check(!/Spent so far: \$0(?!\.\d\d)/.test(rowText), `${tag}: spent so far never shows a bare $0`)

  // Day and month limits save, survive a reload, and clear on blank or 0.
  await commit('day', '5')
  await commit('month', '20.5')
  let p = await proj()
  check(p?.maxDailyUsd === 5 && p?.maxMonthlyUsd === 20.5, `${tag}: day and month limits save to the project`, JSON.stringify({ d: p?.maxDailyUsd, m: p?.maxMonthlyUsd }))
  await reload()
  check((await input('day').inputValue()) === '5' && (await input('month').inputValue()) === '20.5', `${tag}: both limits are still shown after a reload`)
  await commit('run', '3')
  check((await proj())?.maxBudgetUsd === 3, `${tag}: the per-run limit saves`)
  await commit('run', '0')
  check((await proj())?.maxBudgetUsd === undefined, `${tag}: 0 clears the per-run limit`)
  await commit('day', '0')
  await commit('month', '')
  p = await proj()
  check(p?.maxDailyUsd === undefined && p?.maxMonthlyUsd === undefined, `${tag}: 0 and blank clear the day and month limits`, JSON.stringify({ d: p?.maxDailyUsd, m: p?.maxMonthlyUsd }))
  await commit('day', '-4')
  check((await proj())?.maxDailyUsd === undefined, `${tag}: a negative limit is not saved`)

  // What happens at a limit persists.
  const group = page.getByRole('radiogroup', { name: 'When a limit is reached' })
  await group.locator('label', { hasText: 'Stop the run' }).click()
  await sleep(800)
  check((await proj())?.onSpendLimit === 'stop', `${tag}: "Stop the run" saves`)
  await reload()
  check(await group.locator('input[type=radio]:checked').evaluate((el) => el.closest('label')?.textContent?.includes('Stop the run') ?? false), `${tag}: "Stop the run" is still chosen after a reload`)
  await group.locator('label', { hasText: 'Pause and ask me' }).click()
  await sleep(800)
  check(['pause', undefined].includes((await proj())?.onSpendLimit), `${tag}: "Pause and ask me" saves`)

  // The monthly meter: with a monthly limit it shows the share (unknown cost never as 0%); without one, no meter.
  await commit('month', '150')
  await page.locator('[data-testid=limits-month-meter]').waitFor({ timeout: 8000 }).catch(() => {})
  const meterText = clean(await page.locator('[data-testid=limits-month-meter]').innerText().catch(() => ''))
  check(/^(At least )?\d+% of the \$150\.00 monthly limit$|^Under 1% of the \$150\.00 monthly limit|^Share of the \$150\.00 monthly limit not known/.test(meterText), `${tag}: the monthly meter says its share of the limit`, meterText)
  await commit('month', '')
  await sleep(400)
  check((await page.locator('[data-testid=limits-month-meter]').count()) === 0, `${tag}: no monthly limit, no meter`)

  // A limit lowered below what is already spent: main keeps the project as saved, refuses new runs and pauses or stops
  // live ones; the page says so. Needs some spend, which a fresh mock project does not have: checked only when there is some.
  const spend = await page.evaluate((id) => window.orgai.runInsights.projectSpend(id), (await proj()).id)
  if (spend.day.spentUsd > 0) {
    await commit('day', '0.01')
    const t = clean(await page.locator('[role=tabpanel]').innerText())
    check(/Already reached: new runs will not start until the day ends/.test(t), `${tag}: a day limit below what is spent says it is already reached`)
    await commit('day', '')
  } else {
    check(true, `${tag}: no spend yet on the fixture, the already-reached sentence is covered by limitCopy.test.ts instead`)
  }

  await shot('limits-at-rest')
  for (const [w, h] of [
    [1024, 640],
    [1600, 1000]
  ]) {
    for (const theme of ['dark', 'light']) {
      await setSize(app, page, w, h)
      await setTheme(page, theme)
      await shot(`limits-${w}x${h}-${theme}`)
    }
  }
  await setSize(app, page, 1600, 1000)
  await setTheme(page, 'dark')
}

/** Empty engagement Home: first steps with real actions, neutral wording, no hole at both sizes and themes. */
export async function engagementEmptyChecks({ app, page, shot, name, dir }) {
  const tag = 'engagement first use'
  await gotoProjects(page)
  const form = await openProjectForm(page)
  await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=engagement] input[type=radio]'), 'the Engagement kind')
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByLabel('Working folder', { exact: true }).fill(dir)
  await pickSetup(form, true)
  await form.getByRole('button', { name: 'Create project', exact: true }).click()
  await page.waitForSelector('[data-testid=dashboard]', { state: 'detached', timeout: 60_000 })
  check(!!(await findProject(page, name)), `${tag}: the engagement was created`)

  const openHome = async () => {
    await page.locator('[data-testid=tab-home]').click()
    await page.waitForSelector('[data-testid=engagement-home]', { timeout: 10_000 })
    await sleep(600)
  }
  await openHome()
  const first = page.locator('[data-testid=eng-first-steps]')
  check((await first.count()) === 1, `${tag}: an engagement with no runs shows the first steps`)
  const text = clean(await first.innerText())
  check(!/\b(client|sponsor|deliverable|stage|phase|milestone)s?\b/i.test(text), `${tag}: neutral wording`, text)
  for (const id of ['start', 'notes', 'folders']) check((await page.locator(`[data-testid=eng-first-${id}]`).count()) === 1, `${tag}: the "${id}" step is a button`)
  check((await page.locator('[data-testid=eng-first-knowledge]').count()) === 0, `${tag}: no duplicate Knowledge step (the Knowledge tile has the link)`)

  // No hole at either size in either theme (app redesign Engagement.md): the first steps sit under the purpose card, at the
  // page's left edge, and the ask box is above both.
  for (const [w, h] of [
    [1024, 640],
    [1600, 1000]
  ]) {
    await setSize(app, page, w, h)
    for (const theme of ['dark', 'light']) {
      await setTheme(page, theme)
      const g = await page.evaluate(() => {
        const q = (s) => document.querySelector(s)?.getBoundingClientRect()
        const hero = q('[data-testid=eng-about]')
        const start = q('[data-testid=eng-start]')
        const firstBox = q('[data-testid=eng-first-steps]')
        const scrollEl = document.querySelector('[data-testid=engagement-home]')
        if (!hero || !start || !firstBox || !scrollEl) return null
        return {
          leftGap: Math.round(firstBox.left - hero.left),
          belowPurpose: firstBox.top >= hero.bottom - 1,
          boxAbove: start.bottom <= hero.top + 1,
          overflowX: scrollEl.scrollWidth > scrollEl.clientWidth + 1
        }
      })
      check(!!g && Math.abs(g.leftGap) <= 2 && g.belowPurpose && g.boxAbove && !g.overflowX, `${tag}: no empty hole at ${w}x${h} ${theme}`, JSON.stringify(g))
      await shot(`engagement-first-${w}x${h}-${theme}`)
    }
  }
  await setSize(app, page, 1600, 1000)
  await setTheme(page, 'dark')

  // The steps are real actions and reachable by keyboard.
  await page.locator('[data-testid=eng-first-start]').click()
  check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'eng-start-text'), `${tag}: "Go to the box" focuses the start box`)
  await page.locator('[data-testid=eng-first-folders]').focus()
  await page.keyboard.press('Enter')
  await sleep(600)
  check((await page.locator('[data-testid=engagement-home]').count()) === 0, `${tag}: "Add folders" leaves Home for the folder settings`)
  await openProject(page, name).catch(() => {})
  await page.locator('[data-testid=tab-home]').click()
  await sleep(500)
  await page.locator('[data-testid=eng-first-notes]').click()
  await sleep(800)
  check((await page.locator('[data-testid=engagement-home]').count()) === 0 && /Context notes/i.test(clean(await page.locator('[role=tabpanel]').innerText().catch(() => ''))), `${tag}: "Add notes" opens the Context notes settings`)
  await deleteProject(page, name)
}
