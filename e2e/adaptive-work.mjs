// Token-free desktop walkthrough through the real session-loop controller.
import { mkdirSync, writeFileSync } from 'node:fs'
import { check, cleanup, finish, launch, makeFixtureRepo, openProject, projectTab, removeFixture, setReduceMotion, setThemeAndWait, t, until } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const engagement = process.argv.includes('--engagement')
const name = engagement ? 'Adaptive evidence engagement' : 'Adaptive evidence code'
const repo = makeFixtureRepo('adaptive-work', { initGit: !engagement })
const { app, page } = await launch({ shotPrefix: 'adaptive-work' })
const T = id => page.locator('[data-testid="' + id + '"]')
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(t(12000))
try {
  await setReduceMotion(page, 'on')
  const id = await page.evaluate(async ({ repo, name, engagement }) => {
    const { connection } = await window.orgai.connections.createProxy({ name: 'Offline gateway', kind: 'litellm',
      anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'mock' })
    await window.orgai.connections.connect(connection.id)
    await window.orgai.connections.setDefault(connection.id)
    const project = await window.orgai.projects.create({ name, path: repo, kind: engagement ? 'engagement' : 'code', mock: true })
    return (await window.orgai.projects.save({ ...project, provider: { ...project.provider, connection: connection.id },
      autoContinue: true, maxAutoContinues: 4, maxBudgetUsd: 10, isolateWriters: false })).id
  }, { repo, name, engagement })
  await page.reload()
  await page.waitForSelector('#sidebar')
  await openProject(page, name)
  await setThemeAndWait(page, engagement ? 'dark' : 'light')
  await projectTab(page, 'Live').click()
  if (!(await page.locator('.new-run').count())) await page.keyboard.press('Control+t')
  await page.locator('.new-run .composer textarea').fill('Check the evidence. [mock:adaptive-work]')
  await page.locator('.new-run .composer textarea').press('Enter')
  const run = await until(async () => (await page.evaluate(id => window.orgai.runs.list(id), id))[0], 12000)
  if (!run) throw new Error('The run was not created')
  const record = () => page.evaluate(id => window.orgai.runs.get(id), run.id)
  const initial = await until(async () => (await record())?.sessionLoop?.specialists?.[0], 15000)
  check(initial?.complexity === 'simple', 'starts with a simple check')
  const changed = await until(async () => {
    const rec = await record()
    return rec?.sessionLoop?.specialists?.[0]?.adjustment === 'conflict' && rec
  }, 15000)
  if (!changed) throw new Error('The pending assignment did not adapt: ' + JSON.stringify((await record())?.sessionLoop))
  const specialist = changed.sessionLoop.specialists[0]
  check(specialist.waitingOn.includes('p1') && specialist.complexity === 'complex', 'conflicting evidence revises the waiting assignment')
  await T('plan-strip').focus()
  await page.keyboard.press('Enter')
  await T('session-specialist-toggle').first().waitFor()
  const toggle = T('session-specialist-toggle').first()
  const reason = T('session-specialist-change-reason').first()
  const panel = T('session-specialist').first().locator('.motion-collapse').first()
  check(await toggle.getAttribute('aria-expanded') === 'false' &&
    await panel.evaluate(e => e.getBoundingClientRect().height === 0), 'reason stays inside the collapsed details')
  await toggle.press('Space')
  await reason.waitFor()
  check(await toggle.getAttribute('aria-expanded') === 'true' &&
    await panel.evaluate(e => e.getBoundingClientRect().height > 0 && e.scrollWidth <= e.clientWidth + 1) &&
    (await reason.textContent()).includes('Sources disagree'), 'expanded details explain the change and fit the panel')
  check(await T('session-specialist-change-reason').count() === 1, 'one concise reason appears')
  if (process.env.ORGAI_ADAPTIVE_SHOTS === '1') {
    const dir = new URL('../.design/adaptive-work/screenshots/',import.meta.url)
    mkdirSync(dir,{ recursive:true })
    await T('session-specialist-change-reason').first().scrollIntoViewIfNeeded()
    const bytes = await page.screenshot({ animations:'disabled' })
    writeFileSync(new URL(engagement ? 'engagement-dark.png' : 'code-light.png', dir),bytes)
  }
  const finished = await until(async () => {
    const rec = await record()
    return rec?.sessionLoop?.specialists?.[0]?.phase === 'accepted' && rec
  }, 20000)
  check(!!finished, 'the revised assignment runs and is accepted')
  check(errors.length === 0, 'renderer did not report errors', errors.join(', '))
} catch (error) {
  check(false, 'adaptive work walkthrough completed', String(error).slice(0, 1400))
} finally {
  await cleanup(app, page, name)
  removeFixture(repo)
}
finish('adaptive-work')
