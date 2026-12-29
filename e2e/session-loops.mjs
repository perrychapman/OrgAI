// Token-free. Run against the built desktop with a temporary project, an
// offline proxy and the real main-process specialist controller.
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { check, cleanup, finish, launch, makeFixtureRepo, openProject, projectTab, removeFixture, setReduceMotion,
  setThemeAndWait, sleep, t, until } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const engagement = process.argv.includes('--engagement')
const name = engagement ? 'Regional accounts' : 'Regional summaries'
const repo = makeFixtureRepo('session-loops', { initGit: !engagement })
const { app, page } = await launch({ shotPrefix: 'session-loops' })
const shots = process.env.ORGAI_LOOP_SHOTS === '1'
const dest = fileURLToPath(new URL('../.design/session-loops/screenshots/', import.meta.url))
const T = id => page.locator('[data-testid="' + id + '"]')
const errors = []
page.on('pageerror', e => errors.push(e.message.slice(0, 140)))
page.setDefaultTimeout(t(12000))
async function resize(width, height) {
  await app.evaluate(({ BrowserWindow }, [w,h]) => {
    const window = BrowserWindow.getAllWindows()[0]
    window.setMinimumSize(320, 560)
    window.setContentSize(w,h)
  }, [width,height])
  await page.waitForFunction(w => Math.abs(innerWidth - w) < 2, width, { timeout: t(4500) }).catch(() => {})
  await sleep(300)
}
async function shot(label) {
  if (!shots) return
  mkdirSync(dest, { recursive: true })
  await page.screenshot({ path: dest + (engagement ? 'engagement-' : '') + label + '.png', animations: 'disabled' })
}
async function openPlan() {
  await T('plan-strip').focus()
  await page.keyboard.press('Enter')
  await T('run-plan').first().waitFor()
  await T('session-specialist').first().waitFor()
}
async function inspect(index) {
  const toggle = T('session-specialist-toggle').nth(index)
  await toggle.focus()
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.press('Space')
  await T('session-specialist').nth(index).locator('[data-testid=session-specialist-details]').waitFor()
}
try {
  await setReduceMotion(page, 'on')
  const id = await page.evaluate(async ({ repo, name, engagement }) => {
    const { connection } = await window.orgai.connections.createProxy({ name: 'Regional gateway', kind: 'litellm',
      anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'mock' })
    await window.orgai.connections.connect(connection.id)
    await window.orgai.connections.setDefault(connection.id)
    const p = await window.orgai.projects.create({ name, path: repo, kind: engagement ? 'engagement' : 'code', mock: true })
    const saved = await window.orgai.projects.save({ ...p, provider: { ...p.provider, connection: connection.id },
      autoContinue: true, maxAutoContinues: 4, maxBudgetUsd: 10, isolateWriters: false })
    return saved.id
  }, { repo, name, engagement })
  await page.reload()
  await page.waitForSelector('#sidebar')
  await openProject(page, name)
  await projectTab(page, 'Live').click()
  if (!(await page.locator('.new-run').count())) await page.keyboard.press('Control+t')
  await T('new-run-who-toggle').click()
  const toggle = T('new-run-proactive')
  await toggle.waitFor({ state: 'visible' })
  check(await toggle.isChecked(), 'proactive specialists default on for a team')
  await toggle.press('Space')
  check(await toggle.evaluate(el => el === document.activeElement), 'keyboard focus is on the specialists checkbox')
  check(!await toggle.isChecked(), 'keyboard opt out')
  await toggle.press('Space')
  check(await toggle.isChecked(), 'keyboard restores specialist dispatch')
  const groups = await T('new-run-group-check').all()
  for (const group of groups) await group.press('Space')
  check(!await toggle.count(), 'no specialist option when no access roles remain')
  for (const group of groups) await group.press('Space')
  check(await toggle.isChecked(), 'restoring the team restores the run preference')
  await resize(1280,800)
  await setThemeAndWait(page,'light')
  const composer = page.locator('.new-run .composer textarea')
  await composer.fill('Reconcile the two summaries and explain any correction.')
  await toggle.focus()
  await toggle.evaluate(el => el.closest('label').scrollIntoView({block: 'nearest'}))
  await shot('start-1280')
  if (shots) {
    for (const [w, h] of [[768,1024], [375,812]]) {
      await resize(w, h)
      await toggle.evaluate(el => el.closest('label').scrollIntoView({block: 'center'}))
      await shot('start-' + w)
    }
    await resize(1280,800)
  }
  await composer.fill('Reconcile the two summaries and explain any correction. [mock:specialists]')
  await composer.press('Enter')
  const run = await until(async () => (await page.evaluate(id => window.orgai.runs.list(id), id))[0], 12000)
  if (!run) throw new Error('The new run was not created')
  const record = () => page.evaluate(id => window.orgai.runs.get(id), run.id)
  const first = await until(async () => (await record())?.sessionLoop?.specialists?.[0], 16000)
  if (!first) {
    const rec = await record()
    throw new Error('No specialist reported. ' + JSON.stringify([rec?.summary.status,rec?.summary.error,
      rec?.transcript?.filter(x => x.block.kind === 'tool_result').slice(-5).map(x => x.block.content?.slice(0,170))]))
  }
  check(first.phase === 'preparing' && first.waitingOn.includes('p1'), 'draft exists while the predecessor works')
  await openPlan()
  await inspect(0)
  check((await T('session-specialist-details').first().textContent()).includes('Locate the source tables'), 'dependency title appears')
  await shot('preparing-1280')
  await T('session-specialist-toggle').first().press('Enter')
  check(await T('session-specialist-toggle').first().evaluate(el => el === document.activeElement), 'keyboard collapse retains focus')
  const done = await until(async () => {
    const rec = await record()
    return rec?.plan?.status === 'done' && rec?.sessionLoop?.reuses === 1 && rec
  }, 26000)
  if (!done) {
    const rec = await record()
    throw new Error('No verified handoff. ' + JSON.stringify([rec?.sessionLoop,
      rec?.transcript?.filter(x => x.block.kind === 'tool_result').slice(-6).map(x => x.block.content?.slice(0,170))]))
  }
  check(done.sessionLoop.specialists.every(s => s.phase === 'accepted') && done.sessionLoop.specialists[0].attempts === 2,
    'a changed method was checked after the first mismatch')
  check(done.sessionLoop.specialists[1].reusedFrom === 's1' && done.sessionLoop.specialists[1].attempts === 1,
    'a second assignment reused that method and succeeded on its first attempt')
  check(done.sessionLoop.methods === 1 && done.sessionLoop.reuses === 1, 'a single checked method served both regions')
  check(done.summary.overrides?.proactive !== false && !done.roster, 'temporary profiles do not rewrite the roster')
  const conversationTab = page.locator('[data-testid=side-tab-transcript]:visible,[data-testid=run-tab-conversation]:visible').first()
  await conversationTab.click()
  const stream = page.locator('.live-stream:visible').first()
  const receipt = stream.locator('summary.stream-tool-line').filter({ hasText: 'Plan saved' }).first()
  if (process.env.ORGAI_HANDOFF_SHOTS === '1') {
    await stream.waitFor()
    await page.screenshot({ path: 'e2e/shots/activity-' + (engagement ? 'engagement' : 'code') + '-overview.png', animations:'disabled' })
  }
  await receipt.waitFor()
  check((await stream.locator('summary.stream-tool-line').allTextContents()).every(text =>
    !/specialist prepare|complete_plan|Start independent work|Specialist request recorded/i.test(text)),
    'Plan and specialist rows keep operating instructions in details')
  check(await stream.locator('summary.stream-tool-line').filter({ hasText: 'Specialist assignment' }).count() >= 2,
    'Each separate assignment has a readable label')
  check(await stream.locator('summary.stream-tool-line').filter({ hasText: 'Started “Southern totals”' }).count() === 1,
    'A temporary specialist uses its name once without a generated handle')
  const focusReceipt = async () => {
    await receipt.focus()
    await page.keyboard.press('Space')
    const details = await receipt.evaluate(el => ({
      shown: el.parentElement.open, labelled: !!el.innerText.trim(),
      instruction: el.parentElement.querySelector('.stream-tool-body')?.textContent.includes('complete_plan'),
      cue: el.querySelector('.stream-tool-cue svg')?.getBoundingClientRect().width > 0,
      height: el.getBoundingClientRect().height
    }))
    check(details.shown && details.labelled && details.instruction && details.cue && details.height >= 24,
      'A labelled disclosure shows original plan instructions with the keyboard', JSON.stringify(details))
    await page.keyboard.press('Enter')
    check(await receipt.evaluate(el => !el.parentElement.open && document.activeElement === el),
      'Closing the receipt returns to the same summary')
  }
  await focusReceipt()
  if (process.env.ORGAI_HANDOFF_SHOTS === '1') {
    for (const appearance of ['light','dark']) {
      await setThemeAndWait(page, appearance)
      await stream.evaluate(el => { el.style.maxInlineSize = '320px' })
      await focusReceipt()
      await receipt.evaluate(el => el.scrollIntoView({ block:'center' }))
      await sleep(160)
      const measured = await stream.evaluate(el => {
        const rows = [...el.querySelectorAll('summary.stream-tool-line')]
        const focus = rows.find(e => e === document.activeElement)
        const style = focus && getComputedStyle(focus)
        const rect = focus?.querySelector('.stream-tool-cue')?.getBoundingClientRect()
        return {
          width: el.clientWidth,
          text: focus && getComputedStyle(focus.querySelector('.stream-tool-label')).color,
          ring: style?.outlineColor,
          at: rect && [Math.round(rect.left-4), Math.round(rect.top+rect.height/2)],
          visible: rect && rect.top >= el.getBoundingClientRect().top && rect.bottom <= el.getBoundingClientRect().bottom,
          scale: devicePixelRatio,
          overflow: Math.max(...rows.map(e => e.scrollWidth - e.clientWidth)),
          focus: style?.outlineStyle,
          min: Math.min(...rows.map(e => e.getBoundingClientRect().height))
        }
      })
      console.log('Transcript geometry', appearance, JSON.stringify(measured))
      check(measured.visible && measured.focus === 'solid' && measured.width > 0 && measured.width <= 320 && measured.overflow <= 1 && measured.min >= 24,
        'Tool rows fit a 320px conversation in ' + appearance, JSON.stringify(measured))
      await page.screenshot({ path: 'e2e/shots/activity-' + (engagement ? 'engagement-' : 'code-') + appearance + '.png', animations:'disabled' })
      await stream.evaluate(el => { el.style.maxInlineSize = '' })
    }
    const zoom = factor => app.evaluate(({ BrowserWindow }, value) =>
      BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(value), factor)
    try {
      await zoom(2)
      await sleep(400)
      if (!await stream.isVisible()) {
        const show = page.getByRole('button',{name:'Show run panel',exact:true})
        if (await show.isVisible()) await show.click()
        else await T('dock-show').click({timeout:t(3000)})
      }
      if (!await stream.isVisible()) await conversationTab.click({timeout:t(3000)})
      await focusReceipt()
      const fit = await receipt.evaluate(el => el.scrollWidth <= el.clientWidth + 1)
      check(fit, 'The plan receipt opens and closes at 200% zoom')
    } finally {
      await zoom(1)
      await sleep(400)
      const agents = page.getByRole('button', { name:'Show agents', exact:true })
      if (await agents.isVisible()) await agents.click()
    }
  }
  await openPlan()
  await T('session-specialist').nth(1).waitFor()
  check(await T('session-specialist').count() === 2, 'details show both assignments')
  check(await page.locator('[data-plan-step-id="p2"] [data-testid=session-specialist]').count() === 1, 'assignment is in its plan step')
  check(await T('plan-specialist-followups').count() === 1, 'new work is placed with the plan')
  check((await T('plan-specialist-summary').textContent()).includes('2 specialists · 1 retry · Method reused'),
    'the Plan counts workers separately from attempts')
  await shot('results-1280')
  await inspect(0)
  const retryDetails = await T('session-specialist-details').first().textContent()
  check(retryDetails.includes('Multi-step reasoning') && retryDetails.includes('High effort'), 'the revised task and its effort are visible together')
  check(retryDetails.includes('What changed') && retryDetails.includes('adjustments omitted'), 'correction is readable on the revised assignment')
  check(await T('session-specialist').first().locator('[data-testid=session-loop-open-agent]').count() === 2,
    'both attempts open from the revised assignment')
  await T('session-loop-open-agent').first().scrollIntoViewIfNeeded()
  await shot('revision-1280')
  await T('session-specialist-toggle').first().press('Enter')
  await T('plan-auto-continue').press('Space')
  check(await T('plan-auto-continue').getAttribute('aria-expanded') === 'true', 'automatic continuation explanation is keyboard accessible')
  await T('plan-auto-continue').press('Space')
  await inspect(1)
  check((await T('session-specialist').nth(1).textContent()).includes('Method from'), 'the method source is visible')
  if (shots) {
    await T('session-loop-open-agent').last().scrollIntoViewIfNeeded()
    await shot('reuse-1280')
  }
  await T('session-loop-open-agent').last().click()
  await T('agent-specialist-assignment').first().waitFor()
  check((await T('agent-specialist-assignment').first().textContent()).includes('southern summary'), 'View agent opens the assignment in Agents')
  await shot('agent-1280')
  await openPlan()
  await shot('summary-1280')
  if (shots) {
    for (const [w,h] of [[1024,640],[768,1024],[375,812],[1280,800]]) {
      await resize(w,h)
      if (w === 1280) await setThemeAndWait(page,'dark')
      if (!await T('session-specialist').first().isVisible()) await openPlan()
      await inspect(1)
      await T('session-loop-open-agent').last().scrollIntoViewIfNeeded()
      await shot('details-' + (w === 1280 ? 'dark-' : '') + w)
      const metrics = await T('session-specialist').nth(1).evaluate(el => {
        const b = el.getBoundingClientRect()
        return [innerWidth, innerHeight, b.left, b.right, b.top, b.bottom, el.scrollWidth - el.clientWidth]
      })
      const [width,height,left,right,top,bottom,overflow] = metrics
      check(left >= -1 && right <= width+1 && top < height && bottom > 0 && overflow <= 1,
        'details fit at ' + w, JSON.stringify(metrics))
      await T('session-specialist-toggle').last().click()
      const gap = await page.evaluate(() => {
        const chart = document.querySelector('.live-canvas').getBoundingClientRect()
        const composer = document.querySelector('.live-composer-region').getBoundingClientRect()
        return !composer.width || chart.right <= composer.left || chart.bottom <= composer.top
      })
      check(gap, 'composer clears the chart at ' + w)
      if (w !== 1280) await shot('summary-' + w)
    }
  }
  await page.evaluate(id => window.orgai.runs.stop(id),run.id)
  await page.reload()
  await page.waitForSelector('#sidebar')
  await openProject(page,name)
  await projectTab(page,'Live').click()
  if (!await T('plan-specialist-signal').count()) {
    await page.evaluate(r => window.orgai.window.openRun({ projectId: r.projectId, runId: r.id }),run)
    const viewer = await until(() => app.windows().find(w => w !== page))
    if (!viewer) throw new Error('Could not reopen recorded session')
    await viewer.waitForSelector('[data-testid="plan-specialist-signal"]')
    await viewer.close()
  }
  check((await record()).sessionLoop.reuses === 1, 'ended session retains display history')
  if (engagement) {
    await page.keyboard.press('Control+t')
    await T('new-run-who-toggle').click()
    await toggle.waitFor({ state: 'visible' })
    await toggle.press('Space')
    await composer.fill('Summarize the accounts. [mock:specialists]')
    await composer.press('Enter')
    const manual = await until(async () => (await page.evaluate(id => window.orgai.runs.list(id), id))
      .find(s => s.id !== run.id), 12000)
    if (!manual) throw new Error('Missing run with proactive specialists turned off')
    const rec = await page.evaluate(id => window.orgai.runs.get(id), manual.id)
    check(rec.summary.overrides?.proactive === false && !rec.sessionLoop, 'per-run opt out reaches the engagement runtime')
    await page.evaluate(id => window.orgai.runs.stop(id), manual.id)
  }
  check(errors.length === 0, 'renderer did not report errors', errors.join(', '))
} catch (error) {
  await shot('diagnostic')
  check(false, 'walkthrough completed', String(error).slice(0,1400))
} finally {
  if (shots) await resize(1280,800).catch(() => {})
  await cleanup(app, page, name)
  removeFixture(repo)
}
finish('session-loops')
