// Throwaway look script for F8 (not committed): screenshots and a keyboard pass of both settings areas.
import { check, cleanup, createProject, finish, launch, log, makeFixtureRepo, openAppSettings, projectTab, removeFixture, sleep } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const repo = makeFixtureRepo('f8look')
const { app, page, shot } = await launch({ shotPrefix: 'f8' })
page.setDefaultTimeout(8000)
const setSize = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await sleep(500)
}
const cdp = await page.context().newCDPSession(page)
const emulate = async (w, h) => {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
  await sleep(500)
}
const clearEmu = async () => {
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await sleep(300)
}
const setTheme = async (theme) => {
  await page.evaluate(async (t) => {
    const s = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, theme: t } })
  }, theme)
  await sleep(600)
}
const overflow = () => page.evaluate(() => ({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: (() => { const m = document.querySelector('.settings-scroll'); return m ? m.scrollWidth - m.clientWidth : -1 })() }))
const active = () => page.evaluate(() => ({ id: document.activeElement?.id ?? '', tid: document.activeElement?.getAttribute('data-testid') ?? '', cls: String(document.activeElement?.className ?? ''), text: (document.activeElement?.textContent ?? '').slice(0, 60) }))

try {
  await createProject(page, { path: repo, name: 'F8 look project' })
  await setSize(1440, 900)
  for (const theme of ['dark', 'light']) {
    await setTheme(theme)
    await openAppSettings(page)
    await page.locator('.settings-pane-title').waitFor()
    await shot(`app-general-1440-${theme}`)
    log('overflow app 1440', theme, JSON.stringify(await overflow()))
    await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
    await sleep(500)
    await shot(`app-providers-1440-${theme}`)
    await page.getByRole('tab', { name: 'Tools and services', exact: true }).click()
    await sleep(800)
    await shot(`app-tools-1440-${theme}`)
  }
  await setTheme('dark')
  // Project tab
  await page.locator('[data-testid=nav-project]').first().click().catch(() => {})
  await projectTab(page, 'Settings').click()
  await page.locator('[data-testid=settings-tab-project-general]').waitFor()
  check((await page.locator('[data-testid^=settings-tab-app-]').count()) === 0, 'project tab shows no App tabs')
  check((await page.locator('[data-testid=save-indicator]:visible').count()) === 1, 'one save indicator on the project Settings tab', String(await page.locator('.settings-saved').count()))
  await shot('project-basics-1440-dark')
  await page.getByRole('tab', { name: 'Permissions', exact: true }).click()
  await sleep(500)
  await shot('project-permissions-1440-dark')
  // Saved note after an edit
  await page.getByRole('tab', { name: 'Basics', exact: true }).click()
  await page.getByLabel('Project brief').fill('A brief for the look script.')
  await sleep(150)
  log('save note while typing:', await page.locator('.settings-saved').innerText())
  await sleep(900)
  log('save note after save:', await page.locator('.settings-saved').innerText())
  await shot('project-saved-note')
  await sleep(2700)
  log('save note after 3 s:', JSON.stringify(await page.locator('.settings-saved').innerText()))
  await setTheme('light')
  await shot('project-basics-1440-light')
  await setTheme('dark')

  // Keyboard pass on the project nav
  await page.locator('[data-testid=settings-tab-project-general]').focus()
  await page.keyboard.press('ArrowDown')
  await sleep(300)
  log('after ArrowDown', JSON.stringify(await active()))
  await page.keyboard.press('End')
  await sleep(300)
  log('after End', JSON.stringify(await active()))
  await page.keyboard.press('Tab')
  log('Tab from nav lands on', JSON.stringify(await active()))
  // Search from the project tab: an app setting
  await page.getByTestId('settings-search-input').fill('warn')
  await sleep(300)
  const hits = await page.locator('[data-testid=settings-search-hit]').allInnerTexts()
  log('hits for "warn":', JSON.stringify(hits))
  await page.getByTestId('settings-search-input').fill('notifications')
  await sleep(300)
  log('hits for "notifications":', JSON.stringify(await page.locator('[data-testid=settings-search-hit]').allInnerTexts()))
  await page.keyboard.press('ArrowDown')
  log('ArrowDown into list', JSON.stringify(await active()))
  await page.keyboard.press('Enter')
  await sleep(1200)
  log('after Enter: view', await page.evaluate(() => (window).__orgaiView ?? ''), 'selected tab', await page.locator('[role=tab][aria-selected=true]').first().innerText(), 'focus', JSON.stringify(await active()))
  await shot('search-to-app')

  // Sizes
  for (const [w, h] of [[1024, 640], [1600, 1000]]) {
    await setSize(w, h)
    await shot(`app-${w}x${h}`)
    log('overflow', w, JSON.stringify(await overflow()))
  }
  await setSize(1440, 900)
  await emulate(760, 900)
  await shot('app-760-dark')
  log('overflow 760', JSON.stringify(await overflow()))
  await page.getByRole('tab', { name: 'About and updates', exact: true }).click()
  await sleep(400)
  log('active tab in view at 760', await page.evaluate(() => { const t = document.querySelector('[role=tab][aria-selected=true]'); const l = t?.parentElement; if (!t || !l) return 'none'; const a = t.getBoundingClientRect(), b = l.getBoundingClientRect(); return `${Math.round(a.left)}..${Math.round(a.right)} in ${Math.round(b.left)}..${Math.round(b.right)} orient=${l.getAttribute('aria-orientation')}` }))
  await shot('app-760-about')
  await setTheme('light')
  await shot('app-760-light')
  await setTheme('dark')
  await projectTab(page, 'Settings').click().catch(async () => {
    await page.locator('[data-testid=nav-project]').first().click()
    await projectTab(page, 'Settings').click()
  })
  await sleep(500)
  await shot('project-760-dark')
  await clearEmu()
  // Reduced motion: pick a pane, the body shows at once
  await page.evaluate(() => document.documentElement.setAttribute('data-reduce-motion', 'on'))
  await page.getByRole('tab', { name: 'Models', exact: true }).click()
  await sleep(50)
  log('pane opacity right after pick (reduced motion)', await page.evaluate(() => getComputedStyle(document.querySelector('[role=tabpanel]')).opacity))
} catch (e) {
  check(false, 'look script', e.message)
} finally {
  await app.close().catch(() => {})
  removeFixture(repo)
  cleanup()
  finish()
}
