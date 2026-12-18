// Two mock team sessions. Exercise the actual root tool, permission card and End session path.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, cleanup, createProject, finish, launch, makeFixtureRepo, projectTab, t } from './lib.mjs'

const name = 'Peer coordination (orgai test)'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-peer-'))
const repo = path.join(base, 'repo')
makeFixtureRepo('peer', { at: repo })
const script = path.join(base, 'mock.json')
process.env.ORGAI_MOCK = '1'
process.env.ORGAI_MOCK_SCRIPT = script
const steps = work => fs.writeFileSync(script, JSON.stringify({ delayMs: 100, work }))
steps([{ type: 'text', text: 'First draft ready' }])
const { app, page, shot } = await launch({ shotPrefix: 'peer' })
const start = async text => {
  await page.locator('.new-run').waitFor({ timeout: t(10000) })
  await page.locator('.composer textarea').fill(text)
  await page.locator('.composer .btn.primary').click()
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15000) })
}
try {
  await createProject(page, { path: repo, name })
  await projectTab(page, 'Live').click()
  await start('Draft the report')
  await page.waitForFunction(async () => (await window.orgai.runs.listLive()).some(r => r.status === 'idle'))
  const [first] = await page.evaluate(() => window.orgai.runs.listLive())
  const close = reason => ({ type: 'harness', name: 'close_run', args: { runId: first.id, reason } })
  steps([close('First request'), close('Second request')])
  await page.keyboard.press('Control+t')
  await start('Coordinate the report')
  const card = page.locator('[data-testid=decisions] article.decision-card[data-kind="permission"]').first()
  await card.getByText(/First request/).first().waitFor({ timeout: t(15000) })
  const content = await card.innerText()
  check(content.includes(first.id) && content.includes('Draft the report'), 'card names the targeted run')
  check(!/Always allow|Allow for session/.test(content), 'card only grants one stop')
  await shot('approval')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640))
  await card.getByRole('button', { name: 'Deny', exact: true }).click()
  await card.getByText(/Second request/).first().waitFor({ timeout: t(15000) })
  check((await page.evaluate(() => window.orgai.runs.listLive())).length === 2, 'denial kept both sessions')
  const allow = card.getByRole('button', { name: 'Allow once', exact: true })
  check(await allow.isDisabled(), 'each new permission needs separate review')
  check(await card.locator('.decision-title').getByText(first.id, { exact: false }).count() > 0 || (await card.locator('.decision-title').innerText()).includes(first.id), 'compact header identifies the target')
  await shot('compact')
  await card.getByRole('checkbox').press('Space')
  await allow.click()
  await page.waitForFunction(async () => (await window.orgai.runs.listLive()).length === 1)
  const saved = await page.evaluate(id => window.orgai.runs.get(id), first.id)
  check(saved?.summary.status === 'finished', 'approval ended only the target and preserved history')
} catch (error) {
  check(false, 'peer walkthrough', String(error))
  await shot('error').catch(() => {})
} finally {
  await cleanup(app, page, name)
  fs.rmSync(base, { recursive: true, force: true })
}
finish('e2e/peer-coordination')
