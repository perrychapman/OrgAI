// Token-free. Mock adapter, temp ORGAI_DATA_DIR. Back / forward history (docs/design/app-design-system/pages/Shell.md section 4,
// lib/navHistory.ts and lib/useNavHistory.ts): Back is disabled at the start; Home -> Usage -> a project's History -> Live is
// walked back and forward by the buttons, Alt+Left / Alt+Right and the mouse side buttons (buttons 3 and 4); both buttons are
// disabled at the ends; a polite live region says where the move went; a mock run streaming events adds no place; closing a
// run and going Back skips it ("Skipped 1 closed."); Alt+Left in a text field does nothing.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, cleanup, createProject, finish, launch, makeFixtureRepo, openProject, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const scriptFile = path.join(fs.mkdtempSync(path.join(TMP, 'orgai-e2e-nav-script-')), 'script.json')
fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 300 }))
process.env.ORGAI_MOCK_SCRIPT = scriptFile

const NAME = 'E2E nav history (orgai test)'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-nav-'))
const repo = path.join(base, 'repo')
makeFixtureRepo('nav', { at: repo })

const { app, page, shot } = await launch({ shotPrefix: 'nav-history' })
page.setDefaultTimeout(t(10_000))

/** Back and Forward: the interim group on app-level pages (nav-*), F2's TopBar on a project page (topbar-*). */
const backBtn = () => page.locator('[data-testid=nav-back], [data-testid=topbar-back]').first()
const fwdBtn = () => page.locator('[data-testid=nav-forward], [data-testid=topbar-forward]').first()
const announce = async () => ((await page.locator('[data-testid=nav-announce]').innerText()) || '').replace(/ /g, '').trim()
/** Waits out the settle window (a place is recorded once the state is quiet) and the move itself. */
const settle = () => sleep(900)
const selectedTab = async () => ((await page.locator('[role=tablist][aria-label="Project sections"] [role=tab][aria-selected=true]').first().innerText().catch(() => '')) || '').replace(/\s+\d+$/, '').trim()
const headingFocused = () => page.evaluate(() => !!document.activeElement?.closest('main') && document.activeElement?.tagName === 'H1')
const until = async (fn, ms = 8000) => {
  const end = Date.now() + t(ms)
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true
    await sleep(120)
  }
  return false
}

try {
  // ---- The start: nothing behind, nothing ahead ----
  await settle()
  check(await backBtn().isDisabled(), 'Back is disabled at the start')
  check(await fwdBtn().isDisabled(), 'Forward is disabled at the start')
  check((await page.locator('[data-testid=nav-announce]').count()) === 1 && (await page.locator('[data-testid=nav-announce]').getAttribute('aria-live')) === 'polite', 'a polite live region is mounted')

  const project = await createProject(page, { mode: 'existing', path: repo, name: NAME })
  check(!!project, 'project created on the mock adapter')
  await settle()

  // ---- Visit: Home -> Usage -> the project's History -> Live ----
  await page.locator('[data-testid=nav-home]').click()
  await page.waitForSelector('[data-testid=dashboard]')
  await settle()
  check(!(await backBtn().isDisabled()), 'Back is enabled once a second place was visited')
  await page.locator('[data-testid=nav-usage]').click()
  await page.locator('[data-testid=usage-view]').waitFor()
  await settle()
  await openProject(page, NAME)
  await settle()
  await page.locator('[data-testid=tab-history]').click()
  await settle()
  await page.locator('[data-testid=tab-live]').click()
  await settle()
  check((await page.locator('[data-testid=topbar-back]').count()) === 1 && (await page.locator('[data-testid=topbar-forward]').count()) === 1, 'the project top bar carries Back and Forward')
  check((await page.locator('main .ui-top h1').innerText()).trim() === NAME && (await page.locator('main .topbar h1').count()) === 1, 'the project name is the one h1, inside the legacy .topbar wrapper')
  check((await page.locator('[data-testid=tab-settings]').count()) === 1 && (await page.locator('[data-testid=project-settings-button]').count()) === 0, 'the Project settings button is gone; the Settings tab stays')

  // ---- Back by the button, then Forward by Alt+Right ----
  await backBtn().click()
  await settle()
  check(/^Back to .*History\.$/.test(await announce()), 'Back by the button says where it went', await announce())
  check((await selectedTab()) === 'History', 'Back returns to the History tab', await selectedTab())
  check(await headingFocused() || (await page.evaluate(() => document.activeElement?.matches?.('[data-testid=topbar-back]'))), 'focus stays on the Back button or lands on the page heading')
  await page.keyboard.press('Alt+ArrowRight')
  await settle()
  check(/^Forward to .*Live/.test(await announce()), 'Alt+Right goes Forward and says so', await announce())
  check((await selectedTab()) === 'Live', 'Forward returns to the Live tab', await selectedTab())
  check(await headingFocused(), 'after a key move focus lands on the page heading')
  check(await fwdBtn().isDisabled(), 'Forward is disabled at the end of the history')

  // ---- Alt+Left; the mouse side buttons ----
  await page.keyboard.press('Alt+ArrowLeft')
  await settle()
  check((await selectedTab()) === 'History', 'Alt+Left goes Back', await selectedTab())
  await page.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 4, cancelable: true })))
  await settle()
  check((await selectedTab()) === 'Live', 'mouse button 4 goes Forward', await selectedTab())
  await page.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 3, cancelable: true })))
  await settle()
  check((await selectedTab()) === 'History', 'mouse button 3 goes Back', await selectedTab())
  await page.keyboard.press('Alt+ArrowRight')
  await settle()

  // ---- A text field keeps Alt+Left ----
  const composer = page.locator('.composer textarea')
  await composer.waitFor()
  await composer.focus()
  const before = await announce()
  await page.keyboard.press('Alt+ArrowLeft')
  await settle()
  check((await selectedTab()) === 'Live' && (await announce()) === before, 'Alt+Left inside a text field does nothing')

  // ---- On the project tab strip Alt+Left is Back, not "previous tab" (the tablist leaves modified arrows alone) ----
  await page.locator('[data-testid=tab-live]').focus()
  await page.keyboard.press('Alt+ArrowLeft')
  await settle()
  check(/^Back to /.test(await announce()) && (await announce()) !== before, 'Alt+Left on the focused tab strip goes Back', await announce())
  await page.keyboard.press('Alt+ArrowRight')
  await settle()
  check((await selectedTab()) === 'Live' && /^Forward to /.test(await announce()), 'Alt+Right from there comes Forward to Live', `${await selectedTab()} ${await announce()}`)
  check(await fwdBtn().isDisabled(), 'the tab strip keys left no extra place')

  // ---- Walk back to Usage and the very start, then forward to the end ----
  await page.locator('main h1').first().focus().catch(() => {})
  let sawUsage = false
  for (let i = 0; i < 12 && !(await backBtn().isDisabled()); i++) {
    await backBtn().click()
    await settle()
    if ((await page.locator('[data-testid=usage-view]').count()) > 0) {
      sawUsage = true
      check(/^Back to Usage\.$/.test(await announce()), 'Back to the Usage page says "Back to Usage."', await announce())
    }
  }
  check(sawUsage, 'walking Back passes through Usage')
  check(await backBtn().isDisabled(), 'Back is disabled at the first place')
  check(!(await fwdBtn().isDisabled()), 'Forward is enabled at the first place')
  for (let i = 0; i < 12 && !(await fwdBtn().isDisabled()); i++) {
    await fwdBtn().click()
    await settle()
  }
  check(await fwdBtn().isDisabled(), 'Forward is disabled at the last place')
  check((await selectedTab()) === 'Live', 'walking Forward ends on the Live tab', await selectedTab())

  // ---- A mock run streaming events adds no place ----
  await page.locator('.new-run, .composer textarea').first().waitFor()
  const ta = page.locator('.composer textarea')
  await ta.fill('Nav history run')
  await page.locator('.composer .btn.primary').click()
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(20_000) })
  await until(async () => (await page.locator('.agent-node').count()) > 0, 15_000)
  await sleep(2500)
  await settle()
  check(!(await backBtn().isDisabled()), 'Back is enabled after the run started')
  await backBtn().click()
  await settle()
  const afterStream = await announce()
  check(/^Back to /.test(afterStream) && !/Live/.test(afterStream), 'the streaming run added no place: Back leaves the Live tab', afterStream)
  await fwdBtn().click()
  await settle()
  check(/Live, R\d+/.test(await announce()), 'Forward names the run by its tag', await announce())
  check(await fwdBtn().isDisabled(), 'the run left exactly one place on the stack')
  // A run view keeps closed popover menus mounted (the canvas toolbar's theme menu): they must not switch the keys off.
  await page.locator('main h1').first().focus().catch(() => {})
  const onRun = await announce()
  await page.keyboard.press('Alt+ArrowLeft')
  await settle()
  check((await announce()) !== onRun && /^Back to /.test(await announce()), 'Alt+Left works on a run view with its closed toolbar menus mounted', await announce())
  await page.keyboard.press('Alt+ArrowRight')
  await settle()
  check(/Live, R\d+/.test(await announce()), 'Alt+Right returns to the run', await announce())

  // ---- Closing a run: Back skips it ----
  await page.locator('[data-testid=tab-history]').click()
  await settle()
  const runRow = page.locator('#sidebar [data-testid=nav-run]').first()
  await runRow.waitFor()
  await runRow.click({ button: 'right' })
  await page.locator('[data-testid=nav-run-menu-close]').click()
  // A run that still has a session asks before it ends; a finished one closes at once.
  const confirmClose = page.locator('[data-testid=nav-run-close-confirm]')
  if (await confirmClose.waitFor({ timeout: t(1500) }).then(() => true, () => false)) await confirmClose.click()
  await until(async () => (await page.locator('#sidebar [data-testid=nav-run]').count()) === 0, 10_000)
  await settle()
  await backBtn().click()
  await settle()
  const skipped = await announce()
  check(/Skipped 1 closed\.$/.test(skipped), 'Back past a closed run says it skipped it', skipped)
  check(!/Live, R\d+/.test(skipped), 'the closed run is not shown again', skipped)
  await shot('after-skip')
} catch (e) {
  check(false, 'nav-history e2e ran without throwing', e.stack ?? String(e))
  await shot('error').catch(() => {})
} finally {
  await cleanup(app, page, NAME)
  fs.rmSync(base, { recursive: true, force: true })
}
finish('e2e/nav-history')
