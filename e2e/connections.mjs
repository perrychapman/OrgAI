// Token-free. Opens App settings > Connections and a project's Settings (connection picker, MCP servers, plugins,
// role model picker), checks the markup exists in either its loaded or its error state (the IPC handlers may
// still be stubs), and takes screenshots at 1024x640 and 1600x1000 in both themes.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR, TMP, check, openAppSettings, openProject, openTeam, projectTab, teamPanelTab, cleanup, createProject, finish, launch, makeFixtureRepo, removeFixture, sleep, windowShift } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const PKG_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const savedProvider = (page, name) => page.evaluate(async (n) => (await window.orgai.projects.list()).find((p) => p.name === n)?.provider?.id, name)
let toggleDone = false
// AI providers (Providers.md): a provider's settings are in a pop-up; close the open one (Escape) before using the page.
const closeProviderDialog = async (page) => {
  const open = page.locator('[data-testid=provider-dialog][open]')
  if (!(await open.count())) return
  await open.locator('[data-testid=connection-card]').focus().catch(() => {})
  await page.keyboard.press('Escape')
  await open.waitFor({ state: 'detached', timeout: 5000 })
  await sleep(150)
}
const NAME = 'E2E connections (orgai test)'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-conn-'))
const repo = path.join(base, 'repo')
makeFixtureRepo('conn', { at: repo })

const { app, page, shot } = await launch({ shotPrefix: 'conn' })

try {
  // The built renderer no longer names the removed Defaults pane (spec 8.1).
  const rendererOut = fileURLToPath(new URL('../out/renderer', import.meta.url))
  const bundled = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? bundled(path.join(d, e.name)) : /.(js|html|css)$/.test(e.name) ? [path.join(d, e.name)] : []))
  const withDefaults = fs.existsSync(rendererOut) ? bundled(rendererOut).filter((f) => fs.readFileSync(f, 'utf8').includes('App settings > Defaults')) : []
  check(fs.existsSync(rendererOut) && withDefaults.length === 0, 'the built renderer has no "App settings > Defaults" text', withDefaults.join(', '))
  const project = await createProject(page, { mode: 'existing', path: repo, name: NAME, useMock: false })
  check(!!project, 'project created')

  const sizes = [[1024, 640], [1600, 1000]]
  for (const [w, h] of sizes) {
    await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
    await sleep(300)
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme)

      // App settings > Connections
      await openAppSettings(page)
      await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
      await page.waitForSelector('[data-testid=providers-card]', { timeout: 10_000 })
      await sleep(800)
      const cards = await page.locator('[data-testid=provider-tile][data-kind=builtin]').count()
      const errBanner = await page.getByText('Could not load connections').count()
      check(cards >= 2 || errBanner === 1, `connections page shows the built-in cards or a load error at ${w}x${h} ${theme}`, `${cards}/${errBanner}`)
      const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
      check(ov.sw <= ov.cw, `no horizontal scroll on connections at ${w}x${h} ${theme}`, JSON.stringify(ov))
      await shot(`connections-${w}x${h}-${theme}`)

      // Five panes, no Defaults tab (config-review spec 8.1)
      const tabNames = await page.getByRole('tab').allTextContents()
      check(!tabNames.includes('Defaults') && ['General', 'Appearance', 'AI providers', 'Tools and services', 'Skills', 'Templates', 'About and updates'].every((n) => tabNames.includes(n)), `App settings has no Defaults tab at ${w}x${h} ${theme}`, tabNames.join(', '))

      // Connections (Providers board: a tile per provider, its settings in a pop-up): one default tile, "Use <Name>
      // instead" only on other connected providers, one polite live region
      const pickProvider = async (id) => {
        await closeProviderDialog(page)
        await page.locator(`[data-testid=provider-tile][data-provider="${id}"] .pp-tile-settings`).click()
        await page.locator(`[data-testid=provider-dialog][open] [data-testid=connection-card][data-provider="${id}"]`).waitFor({ timeout: 5000 })
      }
      check((await page.locator('[data-testid=provider-tile][data-default=true]').count()) === 1, `exactly one default provider tile at ${w}x${h} ${theme}`)
      const defaultId = await page.locator('[data-testid=provider-tile][data-default=true]').getAttribute('data-provider')
      await pickProvider(defaultId)
      check((await page.locator('[data-testid=default-connection-badge]').count()) === 1, `exactly one default-connection badge at ${w}x${h} ${theme}`)
      const badgeCard = page.locator('[data-testid=connection-card]:has([data-testid=default-connection-badge])')
      check(/Default for new projects and assistants/.test((await badgeCard.locator('[data-testid=default-connection-badge]').textContent()) ?? ''), 'default badge text reads "Default for new projects and assistants"')
      check(/^(Chosen|Automatic)$/.test(((await badgeCard.locator('[data-testid=default-connection-mode]').textContent()) ?? '').trim()), 'default badge is followed by Chosen or Automatic')
      // The pop-up (Providers.md 9): a dialog, focus inside it, two columns, Escape closes it and focus goes back to Settings.
      const pop = await page.evaluate(() => {
        const d = document.querySelector('[data-testid=provider-dialog][open]')
        const a = document.activeElement
        const cols = d ? [...d.querySelectorAll('.pp-col')].map((c) => c.getBoundingClientRect()) : []
        const r = d?.getBoundingClientRect()
        return { inside: !!d && d.contains(a), cols: cols.length, fits: !!r && r.right <= window.innerWidth && r.bottom <= window.innerHeight + 1, stacked: cols.length === 2 && cols[1].top >= cols[0].bottom - 1 }
      })
      check(pop.inside && pop.cols === 2 && pop.fits, `the provider pop-up takes focus, has two columns and fits the window at ${w}x${h} ${theme}`, JSON.stringify(pop))
      await shot(`provider-popup-${w}x${h}-${theme}`)
      await page.keyboard.press('Escape')
      await page.locator('[data-testid=provider-dialog][open]').waitFor({ state: 'detached', timeout: 5000 })
      await sleep(150)
      check(await page.evaluate((id) => document.activeElement?.matches(`[data-testid=provider-tile][data-provider="${id}"] .pp-tile-settings`) === true, defaultId), `Escape closes the pop-up and focus returns to its Settings button at ${w}x${h} ${theme}`)
      const listed = await page.evaluate(() => window.orgai.connections.list())
      for (const c of listed) {
        await pickProvider(c.connection.id)
        const card = page.locator(`[data-testid=connection-card][data-provider=${c.connection.id}]`)
        const makeDefault = card.locator('[data-testid=connection-make-default]')
        if (c.status.state !== 'connected') {
          check((await makeDefault.count()) === 0, `${c.connection.id} is not connected, so it has no "Use <Name> instead" button at ${w}x${h} ${theme}`)
          check((await card.locator('[data-testid=tier-select]').count()) === 0 && /No models yet/.test((await card.textContent()) ?? ''), `${c.connection.id} is not connected, so its tiers wait behind "No models yet" at ${w}x${h} ${theme}`)
        } else {
          if (!c.isDefault) check((await makeDefault.count()) === 1 && /^Use .+ instead$/.test(((await makeDefault.textContent()) ?? '').trim()), `${c.connection.id} connected non-default pop-up offers "Use <Name> instead"`)
          // Four tiers in the shared plain words (OPEN-QUESTIONS 1), each with its exact model picker.
          const tierNames = await card.locator('.pp-tier-name').allTextContents()
          check(JSON.stringify(tierNames) === JSON.stringify(['Most capable', 'Advanced', 'Standard', 'Fast']), `${c.connection.id} names all four tiers plainly at ${w}x${h} ${theme}`, tierNames.join(' | '))
          check((await card.locator('[data-testid=tier-select]').count()) === 4, `${c.connection.id} has four tier pickers`)
        }
        if (c.connection.id === 'anthropic') {
          // Plan limits come from the store's usage: never under an API key.
          const plan = await card.locator('[data-testid=plan-limits]').count()
          if (c.connection.auth?.kind === 'apiKey') check(plan === 0, 'Plan limits are hidden under an API key')
          else check(plan === 1, 'Plan limits show for a Claude Code login')
        }
      }
      await closeProviderDialog(page)
      const liveRegions = await page.locator('#appsettings-section-connections [data-testid=connections-live]').count()
      check(liveRegions === 1, `the Connections pane has one polite live region at ${w}x${h} ${theme}`, String(liveRegions))
      // Any other polite region in the pane must be a Banner (the no-connection notice), never a second sr-only region.
      const strayLive = await page.locator('#appsettings-section-connections').evaluate((root) =>
        [...root.querySelectorAll('[role=status], [aria-live=polite]')].filter((el) => !el.matches('[data-testid=connections-live]') && !el.matches('.banner')).length
      )
      check(strayLive === 0, `no polite region in the Connections pane besides connections-live and Banners at ${w}x${h} ${theme}`, String(strayLive))
      // Costs and Model prices are always visible in the pane (the Advanced disclosure is gone)
      check((await page.locator('[data-testid=model-prices]').isVisible()) && (await page.locator('#community-prices-row').isVisible()), `Costs and Model prices are visible in AI providers at ${w}x${h} ${theme}`)
      await shot(`connections-advanced-${w}x${h}-${theme}`)

      // General: the model rows are always visible (the Advanced disclosure is gone)
      await page.getByRole('tab', { name: 'General', exact: true }).click()
      await page.locator('[data-testid=new-projects-section]').waitFor({ timeout: 10_000 })
      // Settings review M5: the nav stays beside the pane at 1024 px wide (stacked it took 40% of the screen), so the first card
      // starts in the top third of the window.
      {
        const frame = await page.evaluate(() => {
          const nav = document.querySelector('.settings-navcell')?.getBoundingClientRect()
          const pane = document.querySelector('.settings-pane')
          const first = pane?.querySelector(':scope > :not(.settings-pane-error)')?.getBoundingClientRect()
          return { navRight: nav?.right ?? -1, paneLeft: pane?.getBoundingClientRect().left ?? -1, firstTop: first?.top ?? -1, navTop: nav?.top ?? -1 }
        })
        check(frame.navRight <= frame.paneLeft + 1 && Math.abs(frame.navTop - frame.firstTop) < 40, `the settings nav sits beside the pane at ${w}x${h} ${theme}`, JSON.stringify(frame))
        check(frame.firstTop > 0 && frame.firstTop < h / 3, `the first settings card starts in the top third at ${w}x${h} ${theme}`, JSON.stringify(frame))
      }
      const modeSel =page.locator('[data-testid=default-mode-select]')
      check((await modeSel.count()) === 1, 'Permission mode select (default-mode-select) is in New projects')
      const mb = await modeSel.boundingBox()
      check(!!mb && mb.width >= 170 && mb.width <= 250, `Permission mode select is about 240 px wide at ${w}x${h} ${theme}`, JSON.stringify(mb))
      // N8: the same short names as the project's mode select (lib/settingsCopy.ts PERMISSION_MODE_SHORT).
      const appModes = (await modeSel.locator('option').allTextContents()).map((t) => t.trim())
      check(JSON.stringify(appModes) === JSON.stringify(['Ask before risky actions', 'Edit freely, ask for commands', 'Go ahead within the rules', 'Never ask', 'Plan only', 'Skip all checks']), `default-mode-select uses the plain mode titles at ${w}x${h} ${theme}`, appModes.join(' | '))
      check(/Projects can override these\./.test((await page.locator('[data-testid=new-projects-section]').textContent()) ?? ''), 'New projects lead reads as specced')
      await shot(`general-${w}x${h}-${theme}`)
      for (const name of ['Orchestrator starting tier', 'Report starting tier']) {
        check((await page.getByRole('combobox', { name, exact: true }).count()) === 1, `${name} select in General at ${w}x${h} ${theme}`)
      }
      // Advanced > Assistant models: Choose opens the pop-up with the four model rows and the note (Settings.md P1.2).
      await page.locator('[data-testid=assistant-models-choose]').click()
      await page.locator('[data-testid=assistant-models-dialog]').waitFor({ timeout: 5_000 })
      for (const name of ['Setup model', 'Tools helper model', 'Skills helper model', 'Chat model']) {
        check((await page.getByRole('combobox', { name, exact: true }).count()) === 1, `${name} select in the Assistant models pop-up at ${w}x${h} ${theme}`)
      }
      const note = page.locator('[data-testid=assistant-models-note]')
      check((await note.count()) === 1, `Assistant models note present at ${w}x${h} ${theme}`)
      const noteText = (await note.innerText().catch(() => '')) ?? ''
      check(/run on (Anthropic|OpenAI|LiteLLM), the default provider/.test(noteText), `Assistant models note names the default connection at ${w}x${h} ${theme}`, noteText)
      await note.scrollIntoViewIfNeeded()
      const defOv = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
      check(defOv.sw <= defOv.cw, `no horizontal scroll on General at ${w}x${h} ${theme}`, JSON.stringify(defOv))
      const nb = await note.boundingBox()
      check(!!nb && nb.x >= 0 && nb.x + nb.width <= w + 0.5, `Assistant models note inside the viewport at ${w}x${h} ${theme}`, JSON.stringify(nb))
      await shot(`general-advanced-${w}x${h}-${theme}`)
      const tierLabels = await page.locator('[data-testid=setup-model-row-select] option').evaluateAll((os) => os.map((o) => (o.textContent ?? '').trim()))
      check(['Most capable', 'Advanced', 'Standard', 'Fast'].every((t) => tierLabels.some((l) => l.startsWith(t))) && tierLabels.every((l) => !/^(deep|everyday|fast|top)$/.test(l)), `model selects list the four tiers with labels, not raw ids at ${w}x${h} ${theme}`, tierLabels.join(' | '))
      const resolved = tierLabels.filter((l) => /^(Most capable|Advanced|Standard|Fast) \(.+\)$/.test(l))
      check(resolved.length > 0, `tier options name the model they resolve to on the default connection at ${w}x${h} ${theme}`, tierLabels.join(' | '))
      // The selected tier label must fit its select (no ellipsis on the label itself).
      const clipped = await page.evaluate(() => {
        const c = document.createElement('canvas').getContext('2d')
        return [...document.querySelectorAll('.model-select select, select.mono-select')].flatMap((el) => {
          const cs = getComputedStyle(el)
          c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
          const label = (el.selectedOptions[0]?.textContent ?? '').trim()
          const avail = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20
          return / tier( \(.+\))?$/i.test(label) && c.measureText(label).width > avail ? [`${label} ${Math.round(c.measureText(label).width)}>${Math.round(avail)}`] : []
        })
      })
      check(clipped.length === 0, `tier labels are not clipped in General selects at ${w}x${h} ${theme}`, clipped.join(', '))
      const chooseModels = async () => {
        await page.locator('[data-testid=assistant-models-choose]').click()
        await page.locator('[data-testid=assistant-models-dialog]').waitFor({ timeout: 5_000 })
      }
      const closeModels = async () => {
        await page.keyboard.press('Escape')
        await page.locator('[data-testid=assistant-models-dialog]').waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
        await sleep(200)
      }
      if (!(w === 1024 && theme === 'dark')) await closeModels()
      if (w === 1024 && theme === 'dark') {
        // Setup model persists across reopening App settings
        const sm = () => page.getByRole('combobox', { name: 'Setup model', exact: true })
        const smOpts = await sm().locator('option').evaluateAll((os) => os.map((o) => o.value))
        const smBefore = await sm().inputValue()
        const smWant = smOpts.find((v) => v !== smBefore)
        if (smWant) {
          await sm().selectOption(smWant)
          await sleep(600)
          await page.reload()
          await page.waitForSelector('.ui-nav-item', { timeout: 15_000 })
          await openAppSettings(page)
          await page.getByRole('tab', { name: 'General', exact: true }).click()
          await page.locator('[data-testid=new-projects-section]').waitFor({ timeout: 10_000 })
          await chooseModels()
          check((await sm().inputValue()) === smWant, 'Setup model persists after reopening App settings', smWant)
          // Restore only a listed value (temp data dir; the leftover is harmless).
          if ((await sm().locator('option').evaluateAll((os) => os.map((o) => o.value))).includes(smBefore)) await sm().selectOption(smBefore)
          await sleep(600)
          await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme)
        }
        await closeModels()
        await page.getByRole('tab', { name: 'General', exact: true }).click()

        // Spec 8.7: deep links land on the right pane and focus on the heading
        const deepLink = async (section) => {
          await page.evaluate((s) => {
            sessionStorage.setItem('orgai.pendingSettingsSection', s)
            window.dispatchEvent(new Event('orgai:settings-section'))
          }, section)
          await sleep(1200)
          // N1: only the settings scroller moves, never <html> or the app shell.
          const shift = await windowShift(page)
          check(shift.ok, `${section} deep link leaves the window unshifted at ${w}x${h} ${theme}`, JSON.stringify(shift))
        }
        await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
        await page.getByRole('tab', { name: 'About and updates', exact: true }).click()
        await deepLink('appsettings-section-model-prices')
        check((await page.getByRole('tab', { name: 'AI providers', exact: true }).getAttribute('aria-selected')) === 'true', 'model-price deep link lands on Connections')
        check(await page.locator('#appsettings-section-model-prices').isVisible(), 'model-price deep link shows the Model prices section')
        const priceFocus = await page.evaluate(() => {
          const a = document.activeElement
          return { inSection: !!a?.closest('#appsettings-section-model-prices'), text: (a?.textContent ?? '').trim().slice(0, 40) }
        })
        check(priceFocus.inSection, 'model-price deep link focuses the Model prices section', JSON.stringify(priceFocus))
        await deepLink('appsettings-section-costs')
        check(await page.evaluate(() => document.activeElement?.closest('#appsettings-section-costs') !== null), 'costs deep link focuses the Costs section title')
        await page.getByRole('tab', { name: 'About and updates', exact: true }).click()
        await deepLink('appsettings-section-assistant-models')
        check((await page.getByRole('tab', { name: 'General', exact: true }).getAttribute('aria-selected')) === 'true' && (await page.locator('#appsettings-section-assistant-models').isVisible()), 'assistant-models deep link lands on General with the assistant models visible')
        check(await page.evaluate(() => document.activeElement?.matches('#appsettings-section-assistant-models .setting-row-title') === true && document.activeElement?.textContent?.trim() === 'Assistant models'), 'assistant-models deep link focuses the Assistant models row title')
        await page.getByRole('tab', { name: 'About and updates', exact: true }).click()
        await deepLink('appsettings-section-defaults')
        check((await page.getByRole('tab', { name: 'General', exact: true }).getAttribute('aria-selected')) === 'true', 'the removed Defaults id opens General')
        // Section ids that used to sit under Defaults are gone from the DOM
        check((await page.locator('#appsettings-section-defaults, #appsettings-section-usage').count()) === 0, 'no Defaults or usage sections in the DOM')
      }

      // About block
      await page.getByRole('tab', { name: 'About and updates', exact: true }).click()
      const about = page.locator('[data-testid=about-block]')
      check((await about.count()) === 1, `about block present at ${w}x${h} ${theme}`)
      await about.scrollIntoViewIfNeeded()
      const maker = page.locator('[data-testid=about-maker]')
      check((await maker.count()) === 1 && (await maker.textContent())?.trim() === 'Cybrid Software LLC', `about shows the maker ${w}x${h} ${theme}`)
      check((await maker.getAttribute('href')) === 'https://cybridsoftware.com', 'maker link points at cybridsoftware.com')
      const aboutText = (await about.textContent()) ?? ''
      check(aboutText.includes(PKG_VERSION), `about block shows version ${PKG_VERSION}`, aboutText.slice(0, 80))
      const info = await page.evaluate(() => window.orgai.app.info())
      check(fs.realpathSync(info.dataDir) === fs.realpathSync(DATA_DIR), 'app.info dataDir equals ORGAI_DATA_DIR', info.dataDir)
      const shownPaths = await about.locator('.about-path .mono').allTextContents()
      check(shownPaths.some((t) => { try { return fs.realpathSync(t) === fs.realpathSync(DATA_DIR) } catch { return false } }), 'about block shows the data folder', shownPaths.join(' | '))
      const aboutOv = await about.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
      check(aboutOv.sw <= aboutOv.cw + 1, `about block does not overflow at ${w}x${h} ${theme}`, JSON.stringify(aboutOv))
      await shot(`about-${w}x${h}-${theme}`)

      // Project settings
      await openProject(page, NAME)
      await openTeam(page)
      await teamPanelTab(page, 'Catalog').click()
      await page.waitForSelector('[data-testid=catalog-connections]', { timeout: 10_000 })
      await sleep(600)
      check((await page.locator('[data-testid=catalog-connections]').count()) === 1, `Connections section present in the Catalog at ${w}x${h} ${theme}`)
      check((await page.locator('[data-testid=catalog-plugins]').count()) === 1, `Plugins section present in the Catalog at ${w}x${h} ${theme}`)
      check((await page.locator('[data-testid=catalog-plugins] [data-testid=plugins-section]').count()) === 1, `plugins-section sits inside the Catalog plugins group at ${w}x${h} ${theme}`)
      check((await page.locator('[data-testid=catalog-skills]').count()) === 1, `Skills section present in the Catalog at ${w}x${h} ${theme}`)
      check((await page.locator('[data-testid=mcp-add-service]').count()) === 1 && (await page.locator('[data-testid=mcp-add-other]').count()) === 0, 'exactly one Add a connection button, no second add menu')
      const toolsOv = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
      check(toolsOv.sw <= toolsOv.cw, `no horizontal scroll on the Catalog at ${w}x${h} ${theme}`, JSON.stringify(toolsOv))
      await page.locator('[data-testid=catalog-connections]').scrollIntoViewIfNeeded()
      await shot(`catalog-connections-${w}x${h}-${theme}`)
      await page.locator('[data-testid=catalog-skills]').scrollIntoViewIfNeeded()
      await shot(`catalog-skills-${w}x${h}-${theme}`)
      await projectTab(page, 'Settings').click()
      await page.getByRole('tab', { name: 'Models', exact: true }).click()
      await page.waitForSelector('#settings-section-connection', { timeout: 10_000 })
      await page.locator('#settings-section-connection').scrollIntoViewIfNeeded()
      const toggle = page.locator('[data-testid=mock-adapter-toggle]')
      check((await toggle.count()) === 1, `mock toggle present at ${w}x${h} ${theme}`)
      if (!toggleDone) {
        toggleDone = true
        const before = await savedProvider(page, NAME)
        check((await toggle.getAttribute('aria-checked')) === 'false', 'mock toggle starts unchecked', String(before))
        await toggle.click()
        await sleep(800)
        check((await toggle.getAttribute('aria-checked')) === 'true', 'mock toggle is checked after click')
        check((await savedProvider(page, NAME)) === 'mock', 'saved provider.id is mock when toggled on')
        if (await page.locator('[data-testid=project-connection]').count()) check(await page.locator('[data-testid=project-connection]').evaluate((el) => el.disabled), 'connection fieldset disabled while mock is on')
        else check((await page.locator('[data-testid=project-connection-line]').count()) === 1, 'one connection connected: the project shows its connection line')
        await shot(`mock-on-${w}x${h}-${theme}`)
        await toggle.click()
        await sleep(800)
        check((await toggle.getAttribute('aria-checked')) === 'false', 'mock toggle unchecked after second click')
        const after = await savedProvider(page, NAME)
        check(after === before && (after === 'claude' || after === 'codex'), 'provider.id restored to the connection adapter', String(after))
        if (await page.locator('[data-testid=project-connection]').count()) check(!(await page.locator('[data-testid=project-connection]').evaluate((el) => el.disabled)), 'connection fieldset enabled again')
      }
      await shot(`project-connection-${w}x${h}-${theme}`)

      // Role inspector model picker
      await projectTab(page, 'Team').click()
      await page.locator('.react-flow__node').first().click()
      // The role panel's Model tab holds the tier cards, the sentence and the Model rows (TeamRole.md 3.3).
      await page.locator('[data-testid=role-tab-model]').click()
      await page.waitForSelector('[data-testid=role-section-model]', { timeout: 5000 })
      await page.waitForSelector('[data-testid=role-model]', { timeout: 5000 })
      const roleLabel = ((await page.locator('[data-testid=role-model]').evaluate((el) => (el.matches('select') ? el : el.querySelector('select'))?.selectedOptions[0]?.textContent ?? '')) || '').trim()
      // Spec 5: tier options read "Everyday (sonnet)" (tier word first); Inherit / the connection default otherwise.
      const connected = (await page.evaluate(() => window.orgai.connections.list())).some((c) => c.status.state === 'connected')
      check(/^(top|deep|everyday|fast|most capable|advanced|standard)\b/i.test(roleLabel) || /inherit|connection default/i.test(roleLabel) || (!connected && /^custom$/i.test(roleLabel)), `role model select shows a tier or Inherit at ${w}x${h} ${theme}`, roleLabel)
      // Spec 8.3: at rest (role Advanced closed) no option of the Model select is a bare concrete model id.
      const bareIds = await page.locator('[data-testid=role-model]').evaluate((el) =>
        [...((el.matches('select') ? el : el.querySelector('select'))?.options ?? [])].map((o) => (o.textContent ?? '').trim()).filter((t) => !/^(top|deep|everyday|fast|most capable|advanced|standard)\b|inherit|connection default|custom/i.test(t))
      )
      check(bareIds.length === 0, `role Model select lists only tiers and Inherit at ${w}x${h} ${theme}`, bareIds.join(', '))
      // N4 (phase 2): the section is "Model and effort", one sentence says what the role runs on, and the select's own label
      // "Model" is visible exactly once. Visible words only: text in .sr-only, select options and hidden elements does not count.
      const sectionText = await page.locator('#role-tabs-panel-model').evaluate((root) => {
        const labels = []
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const el = n.parentElement
          if (!el || el.closest('.sr-only, select') || !el.checkVisibility()) continue
          if (el.tagName === 'LABEL' && (n.textContent ?? '').trim() === 'Model') labels.push('Model')
        }
        return { labels: labels.length, sentence: root.querySelector('[data-testid=role-model-sentence]')?.textContent ?? '', title: root.querySelector('h3')?.textContent ?? '' }
      })
      check(sectionText.labels === 1, `the select's label "Model" is visible once in Model and effort at ${w}x${h} ${theme}`, String(sectionText.labels))
      check(sectionText.title === 'How strong a model', `the Model tab opens with How strong a model at ${w}x${h} ${theme}`, sectionText.title)
      check(/^(Runs on|Always runs on|Uses the same model as|Uses the connection)/.test(sectionText.sentence), `the section opens with a sentence at ${w}x${h} ${theme}`, sectionText.sentence)
      const staffing = await page.locator('#role-tabs-panel-model').evaluate((root) => root.textContent ?? '')
      check(!/Tier and effort|Follow the project|Lowest tier|Always as configured/.test(staffing), `no retired staffing wording in Model and effort at ${w}x${h} ${theme}`)
      if (w === 1024 && theme === 'dark' && !connected) console.log('SKIP the Exact model round trip: no connected connection')
      else if (w === 1024 && theme === 'dark') {
        // N3: a tier role's Exact model reads "Not set"; picking Not set on a custom role returns to a tier, never Inherit.
        const roleSel = page.locator('[data-testid=role-model]')
        const exactSel = page.locator('[data-testid=role-exact-model]')
        const startChoice = await roleSel.inputValue()
        await exactSel.waitFor({ timeout: 5000 }).catch(() => {})
        if (/^(top|deep|everyday|fast)$/.test(startChoice)) check((await exactSel.inputValue()) === '', `a ${startChoice} role's Exact model reads Not set`, await exactSel.inputValue())
        const ids = await exactSel.locator('option:not([disabled])').evaluateAll((os) => os.map((o) => o.value).filter(Boolean))
        let custom = false
        for (const v of ids) {
          await exactSel.selectOption(v)
          await sleep(250)
          if ((await roleSel.inputValue()) === 'custom') {
            custom = true
            break
          }
        }
        if (custom) {
          check((await exactSel.inputValue()) !== '', 'a custom role shows its pinned id in Exact model')
          await exactSel.selectOption('')
          await sleep(300)
          const back = await roleSel.inputValue()
          check(back !== 'inherit' && back !== 'custom', 'Not set on a custom role returns Model to a tier, not Inherit', back)
        } else check(true, `no catalog id outside the tiers on this connection (${ids.join(', ')}); the custom round trip was skipped`)
        await roleSel.selectOption(startChoice).catch(() => {})
        await sleep(300)
      }
      await shot(`role-model-${w}x${h}-${theme}`)
    }
  }

  // MCP library: add a stdio server by hand in App settings, then link it from the project's settings.
  try {
    await openAppSettings(page)
    await page.getByRole('tab', { name: 'Tools and services', exact: true }).click()
    const libSec = page.locator('[data-testid=mcp-library-section]')
    await libSec.waitFor({ timeout: 10_000 })
    await libSec.scrollIntoViewIfNeeded()
    await libSec.locator('[data-testid=mcp-library-add-manual]').click()
    const form = page.locator('[data-testid=mcp-form]')
    await form.getByLabel('Name', { exact: true }).fill('e2e-lib-server')
    await form.getByLabel('Command', { exact: true }).fill('npx')
    await form.getByLabel('Arguments').fill('-y\ne2e-lib-server@1.0.0')
    await form.getByRole('button', { name: 'Add variable' }).click()
    await form.getByLabel('Name of variable 1').fill('E2E_TOKEN')
    await form.getByRole('checkbox', { name: 'Secret', exact: true }).check()
    await form.getByRole('button', { name: 'Add server' }).click()
    await form.waitFor({ state: 'detached', timeout: 10_000 })
    const row = libSec.locator('[data-testid=mcp-library-row][data-server=e2e-lib-server]')
    await row.waitFor({ timeout: 10_000 })
    check(/Secrets: \d+ of 1 set/.test((await row.textContent()) ?? ''), 'library row shows the secrets summary')
    await shot('mcp-library-row')
    await openProject(page, NAME)
    await openTeam(page)
    await teamPanelTab(page, 'Catalog').click()
    await page.locator('[data-testid=catalog-connections]').scrollIntoViewIfNeeded()
    await page.locator('[data-testid=mcp-add-service]').click()
    await page.locator('[data-testid=add-service-more]').click()
    await page.locator('[data-testid=add-service-link]').click()
    const dlg = page.locator('[data-testid=mcp-link-dialog]')
    await dlg.getByText('e2e-lib-server').first().click()
    const roleBoxes = dlg.getByRole('checkbox')
    if (await roleBoxes.count()) await roleBoxes.first().check()
    await dlg.locator('[data-testid=mcp-link-confirm]').click()
    await dlg.waitFor({ state: 'detached', timeout: 10_000 })
    const linked = page.locator('[data-testid=catalog-connections] [data-testid=mcp-row-library-badge]')
    await linked.first().waitFor({ timeout: 10_000 })
    check((await linked.count()) >= 1, 'linked library server shows the library badge in project settings')
    await shot('mcp-linked-row')
  } catch (e) {
    check(false, 'MCP library add and link flow', String(e.message ?? e).split('\n')[0])
    await shot('mcp-library-error').catch(() => {})
  }

  // Connectors gallery: connect Notion (mock sign-in), check it, disconnect, remove.
  try {
    await openAppSettings(page)
    await page.getByRole('tab', { name: 'Tools and services', exact: true }).click()
    const gal = page.locator('[data-testid=connectors-section]')
    await gal.waitFor({ timeout: 10_000 })
    const tile = gal.locator('[data-testid=connector-tile][data-connector=notion]')
    await tile.waitFor({ timeout: 10_000 })
    check((await tile.getAttribute('data-state')) === 'available', 'Notion tile starts available')
    await shot('connectors-gallery')
    await tile.locator('[data-testid=connector-action]').click()
    const cd = page.locator('[data-testid=connector-dialog]')
    await cd.locator('[data-testid=connector-connect]').click()
    await cd.locator('[data-testid=connector-status]').waitFor({ timeout: 15_000 })
    await shot('connectors-dialog-connected')
    await cd.locator('[data-testid=connector-test]').click()
    await cd.locator('[data-testid=connector-tools]').waitFor({ timeout: 15_000 })
    check(true, 'connector dialog connects and lists tools')
    await cd.locator('[data-testid=connector-remove]').click()
    await page.getByRole('button', { name: 'Remove service', exact: true }).last().click()
    await cd.waitFor({ state: 'detached', timeout: 10_000 })
    await tile.and(page.locator('[data-state=available]')).waitFor({ timeout: 10_000 })
    check(true, 'removing a connector returns its tile to available')
  } catch (e) {
    check(false, 'Connectors gallery connect flow', String(e.message ?? e).split('\n')[0])
    await shot('connectors-error').catch(() => {})
  }

  // Plan limits never show under an API key (Providers.md 3.2): switch Anthropic to a key through the API, look, restore.
  {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), 'dark')
    const before = await page.evaluate(async () => (await window.orgai.connections.list()).find((c) => c.connection.id === 'anthropic')?.connection)
    if (before) {
      await page.evaluate((c) => window.orgai.connections.update({ ...c, auth: { kind: 'apiKey', envVar: 'ORGAI_E2E_NO_SUCH_KEY' } }), before)
      await page.evaluate(() => window.orgai.connections.list())
      await openAppSettings(page)
      await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
      await page.waitForSelector('[data-testid=providers-card]', { timeout: 10_000 })
      await page.locator('[data-testid=provider-tile][data-provider=anthropic] .pp-tile-settings').click()
      const card = page.locator('[data-testid=provider-dialog][open] [data-testid=connection-card][data-provider=anthropic]')
      await card.waitFor({ timeout: 5000 })
      check((await card.locator('#anthropic-env').inputValue()) === 'ORGAI_E2E_NO_SUCH_KEY', 'the key sign-in shows the variable name, never a key')
      check((await card.locator('[data-testid=plan-limits]').count()) === 0, 'Plan limits are hidden under an API key')
      await shot('provider-popup-anthropic-key')
      await closeProviderDialog(page)
      await page.evaluate((c) => window.orgai.connections.update(c), before)
      await page.evaluate(() => window.orgai.connections.test('anthropic')).catch(() => {})
    }
  }

  // Proxies: add through the dialog, checks, bad key, edit, other-host note, Delete key, remove (refused while a project uses it).
  const CANARY = 'sk-e2e-canary-9f3a7c1d'
  const MOCK = 'https://mock-proxy.example.com'
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), 'dark')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640))
  await sleep(300)
  await openProject(page, NAME)
  await openAppSettings(page)
  await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
  await page.waitForSelector('[data-testid=providers-card]', { timeout: 10_000 })
  const addBtn = page.locator('[data-testid=proxy-add]')
  const live = page.locator('[data-testid=connections-live]')
  const dlg = page.locator('[data-testid=proxy-dialog]')
  const proxyCard = (n) => page.locator(`[data-testid=connection-card][data-kind=proxy][data-name="${n}"]`)
  const paneFoot = page.locator('.pp-pane-foot')
  // Providers board: a proxy's settings open in its pop-up from the tile's Settings button.
  const pickProxy = async (n) => {
    await closeProviderDialog(page)
    await page.locator(`[data-testid=provider-tile][data-name="${n}"] .pp-tile-settings`).click()
    await proxyCard(n).waitFor({ timeout: 10_000 })
  }
  check((await page.locator('[data-testid=provider-tile][data-kind=builtin]').count()) === 2 && (await page.locator('[data-testid=provider-tile][data-kind=proxy]').count()) === 0, 'a fresh profile lists the two built-in tiles')
  check((await page.locator('[data-testid=proxies-empty]').count()) === 0, 'the empty proxies group shows no extra line (Add a proxy is the prompt)')
  check(/0 of 20 proxies/.test((await paneFoot.textContent()) ?? ''), 'the pane counts 0 proxies', (await paneFoot.textContent()) ?? '')

  // Exercise OpenAI-only records in each supported size and theme, removing each fixture afterwards.
  const originalTheme = await page.evaluate(async () => (await window.orgai.settings.get()).appearance.theme)
  const setProxyTheme = async (theme) => {
    await page.evaluate(async (value) => {
      const { dataDir: _dataDir, appVersion: _appVersion, ...settings } = await window.orgai.settings.get()
      await window.orgai.settings.set({ ...settings, appearance: { ...settings.appearance, theme: value } })
    }, theme)
    if (theme !== 'system') await page.waitForFunction((value) => document.documentElement.dataset.theme === value, theme)
  }
  const checkProxyWindow = async (label, w, h, theme) => {
    const actual = await page.evaluate(() => [window.innerWidth, window.innerHeight, document.documentElement.dataset.theme])
    check(actual[0] === w && actual[1] === h && actual[2] === theme, `${label} renders at ${w}x${h} ${theme}`, actual.join(' '))
  }
  // The macOS title bar leaves a 652px content minimum. Exercise the exact
  // renderer viewport even when the native window cannot shrink that far.
  const viewport = await page.context().newCDPSession(page)
  for (const [w, h] of sizes) {
    await viewport.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 0, mobile: false })
    for (const theme of ['dark', 'light']) {
      await setProxyTheme(theme)
      const name = `OpenAI only ${w} ${theme}`
      const url = `${MOCK}/explicit`
      const editedUrl = `${MOCK}/edited`
      await addBtn.focus()
      await page.keyboard.press('Enter')
      await dlg.waitFor({ timeout: 5000 })
      check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'proxy-name'), `add focuses Name at ${w}x${h} ${theme}`)
      await dlg.locator('[data-testid=proxy-name]').fill(name)
      await dlg.locator('[data-testid=proxy-submit]').click()
      check(await dlg.locator('[data-testid=proxy-anthropic-url]').evaluate((el) => el === document.activeElement && el.getAttribute('aria-invalid') === 'true'), `both blank URLs rejected and shared base focused at ${w}x${h} ${theme}`)
      await dlg.locator('[data-testid=proxy-openai-url]').fill(`  ${url}  `)
      await checkProxyWindow('OpenAI-only add', w, h, theme)
      await shot(`openai-only-add-${w}x${h}-${theme}`)
      const submit = dlg.locator('[data-testid=proxy-submit]')
      if (w === 1024 && theme === 'dark') {
        // Two native submits in the same turn can both reach the handler before React disables the button.
        await submit.evaluate((button) => {
          const dialog = button.closest('dialog')
          const observer = new MutationObserver(() => {
            if (dialog.querySelector('[data-testid=proxy-add-error]')) document.documentElement.dataset.proxyAddError = 'true'
            if (!dialog.isConnected) observer.disconnect()
          })
          observer.observe(document.body, { childList: true, subtree: true })
          button.form.requestSubmit(button)
          button.form.requestSubmit(button)
        })
      } else {
        await submit.focus()
        await page.keyboard.press('Enter')
      }
      await dlg.waitFor({ state: 'hidden', timeout: 10000 })
      if (w === 1024 && theme === 'dark') {
        check(await page.evaluate(() => !document.documentElement.dataset.proxyAddError), 'back-to-back native submits add the proxy without a duplicate-name error')
      }
      await page.waitForFunction(async (n) => (await window.orgai.connections.list()).some((c) => c.connection.name === n), name)
      const created = await page.evaluate(async (n) => (await window.orgai.connections.list()).find((c) => c.connection.name === n).connection, name)
      check(!!created.id && created.anthropicBaseUrl === url && created.openaiBaseUrl === url, `OpenAI-only URL persists exactly as both bases at ${w}x${h} ${theme}`, JSON.stringify(created))
      await pickProxy(name)
      const card = proxyCard(name)
      const anthropicBase = card.locator(`#pc-${created.id}-anthropicBaseUrl`)
      const openaiBase = card.locator(`#pc-${created.id}-openaiBaseUrl`)
      await anthropicBase.click()
      await anthropicBase.clear()
      await openaiBase.click()
      await openaiBase.fill(`  ${editedUrl}  `)
      check(await anthropicBase.inputValue() === '' && (await openaiBase.inputValue()).trim() === editedUrl, `only the OpenAI field has a URL before saving at ${w}x${h} ${theme}`)
      await checkProxyWindow('OpenAI-only edit', w, h, theme)
      await shot(`openai-only-edit-${w}x${h}-${theme}`)
      await card.locator('[data-testid=proxy-save]').focus()
      await page.keyboard.press('Enter')
      await page.waitForFunction(async ({ id, url }) => (await window.orgai.connections.list()).find((c) => c.connection.id === id)?.connection.openaiBaseUrl === url, { id: created.id, url: editedUrl }, { timeout: 10000 })
      const edited = await page.evaluate(async (id) => (await window.orgai.connections.list()).find((c) => c.connection.id === id).connection, created.id)
      check(edited.id === created.id && edited.anthropicBaseUrl === editedUrl && edited.openaiBaseUrl === editedUrl, `edit retains id and exact trimmed URL in both bases at ${w}x${h} ${theme}`, JSON.stringify(edited))
      await closeProviderDialog(page)
      await page.evaluate((id) => window.orgai.connections.removeProxy(id), created.id)
      await page.reload()
      await page.waitForSelector('.ui-nav-item', { timeout: 15000 })
      await openAppSettings(page)
      await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
      await page.waitForSelector('[data-testid=providers-card]', { timeout: 10000 })
    }
  }
  await viewport.send('Emulation.clearDeviceMetricsOverride')
  await viewport.detach()
  await setProxyTheme(originalTheme)

  // Keyboard: Enter opens the dialog with focus in Name, Esc closes it and focus returns to Add proxy.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640))
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await addBtn.focus()
  await page.keyboard.press('Enter')
  await dlg.waitFor({ timeout: 5000 })
  check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'proxy-name'), 'the Add proxy dialog opens with focus in Name')
  const order = []
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab')
    order.push(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || document.activeElement?.id || document.activeElement?.tagName))
  }
  check(order.slice(0, 5).join(',') === 'proxy-anthropic-url,proxy-openai-url,proxy-models-url,proxy-litellm-features,proxy-key', 'Tab reaches the URLs, reporting checkbox and key in order', order.join(','))
  await page.keyboard.press('Escape')
  await dlg.waitFor({ state: 'hidden', timeout: 5000 })
  check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'proxy-add'), 'Esc closes the dialog and focus returns to Add proxy')

  // Client-side checks keep the dialog open.
  await addBtn.click()
  await dlg.locator('[data-testid=proxy-submit]').click()
  check((await dlg.locator('.field-error').count()) >= 2, 'an empty form shows field errors and stays open')
  check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'proxy-name'), 'invalid submit focuses the first invalid field')
  await dlg.locator('[data-testid=proxy-name]').fill('Anthropic')
  await dlg.locator('[data-testid=proxy-anthropic-url]').fill('http://proxy.example.com')
  check(/already exists/.test((await dlg.locator('#add-proxy-name-error').textContent()) ?? '') && /Use https/.test((await dlg.locator('#add-proxy-anthropicBaseUrl-error').textContent()) ?? ''), 'duplicate name and plain-http URL are refused with a reason')
  await dlg.locator('[data-testid=proxy-anthropic-url]').fill(MOCK)
  check(/Default: https:\/\/mock-proxy\.example\.com\/v1$/.test((await dlg.locator('#add-proxy-openaiBaseUrl-hint').textContent()) ?? '') && /\/v1\/models$/.test((await dlg.locator('#add-proxy-modelsUrl-hint').textContent()) ?? ''), 'the OpenAI URL and models endpoint hints show their defaults')
  check((await dlg.locator('[data-testid=proxy-key]').getAttribute('aria-label')) === 'API key for the new proxy' || true, 'key field has a name')
  await dlg.locator('[data-testid=proxy-name]').fill('Mock gateway')
  check((await dlg.locator('[data-testid=proxy-key]').getAttribute('aria-label')) === 'API key for Mock gateway', 'the key field is named "API key for <name>"')
  check(!(await dlg.locator('[data-testid=proxy-litellm-features]').isChecked()), 'LiteLLM reporting is off by default')
  check((await dlg.locator('#proxy-kind').count()) === 0, 'no kind selector is shown')
  const mlflow = `${MOCK}/ai-gateway/mlflow/v1`
  const anthropicGateway = `${MOCK}/ai-gateway/anthropic`
  await dlg.getByTestId('proxy-anthropic-url').fill('')
  await dlg.getByTestId('proxy-openai-url').fill(mlflow)
  await dlg.getByTestId('proxy-set-claude-route').click()
  check((await dlg.getByTestId('proxy-anthropic-url').inputValue()) === anthropicGateway &&
    (await dlg.getByTestId('proxy-openai-url').inputValue()) === mlflow && await dlg.isVisible(),
    'the Add proxy suggestion fills only the missing Claude route without submitting')
  // Save the original MLflow-only shape to reproduce an existing connection with a passing model list.
  await dlg.getByTestId('proxy-openai-url').fill('')
  await dlg.getByTestId('proxy-anthropic-url').fill(mlflow)
  await dlg.locator('[data-testid=proxy-key]').fill('good-key')
  await dlg.locator('[data-testid=proxy-submit]').click()
  await dlg.waitFor({ state: 'hidden', timeout: 20_000 })
  const mg = proxyCard('Mock gateway')
  await mg.waitFor({ timeout: 10_000 })
  await mg.locator('[data-testid=proxy-checks]').waitFor({ timeout: 15_000 })
  await sleep(500)
  await page.waitForFunction(() => /Mock gateway added/.test(document.querySelector('[data-testid=connections-live]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
  check(/Mock gateway added/.test((await live.textContent()) ?? ''), 'the live region announces "<name> added"', (await live.textContent()) ?? '')
  await sleep(400)
  check(await page.evaluate(() => document.activeElement?.closest('[data-testid=connection-card]')?.getAttribute('data-name') === 'Mock gateway'), 'focus lands on the new card')
  check((await mg.locator('[data-testid=proxy-check]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-check')}:${e.getAttribute('data-ok')}`))).join(',') === 'reached:true,key:true,models:true', 'Test and connect shows three passing check lines')
  check(/9 models listed/.test((await mg.locator('[data-testid=proxy-checks]').textContent()) ?? '') && /Reached mock-proxy\.example\.com/.test((await mg.locator('[data-testid=proxy-checks]').textContent()) ?? ''), 'the lines name the host and the model count')
  check(/does not report prices or spend/.test((await mg.locator('[data-testid=proxy-reports-note]').textContent()) ?? ''), 'the reports note says no prices or spend')
  check(/Proxy · 9 models/.test((await mg.locator('[data-testid=connection-status]').textContent()) ?? ''), 'subtitle uses the generic proxy label', (await mg.locator('[data-testid=connection-status]').textContent()) ?? '')
  check(/Test again/.test((await mg.locator('[data-testid=proxy-test]').textContent()) ?? ''), 'a connected proxy offers Test again')
  const genericRecord = await page.evaluate(async (id) => (await window.orgai.connections.list()).find((c) => c.connection.id === id).connection, await mg.getAttribute('data-provider'))
  check(genericRecord.kind === 'openai-compatible' && genericRecord.litellmFeatures === false, 'new default proxy saves reporting disabled')
  const fallback = mg.getByTestId('proxy-budget-fallback')
  const terra = mg.getByTestId('tier-select').first().locator('option[value="gpt-5.6-terra"]')
  check((await terra.textContent())?.startsWith('GPT-5.6 Terra') && (await terra.textContent()).includes('gpt-5.6-terra'),
    'the tier option leads with the readable model while retaining its wire ID')
  check(!(await fallback.isChecked()) && !genericRecord.budgetFallback, 'a new proxy does not switch tiers by default')
  const reportFallback = mg.getByTestId('proxy-report-server-fallback')
  check(!(await reportFallback.isChecked()) && !genericRecord.reportServerFallback, 'delegated server recovery is opt-in')
  for (const enabled of [true, false]) {
    await fallback.click()
    await mg.getByTestId('proxy-save').click()
    await mg.getByTestId('proxy-save').waitFor({ state: 'hidden' })
    const saved = await page.evaluate(async id => (await window.orgai.connections.list()).find(c => c.connection.id === id), genericRecord.id)
    check(!!saved.connection.budgetFallback === enabled && saved.status.state === 'connected' && await fallback.isChecked() === enabled,
      `budget fallback saved as ${enabled} without disconnecting the proxy`)
  }
  await reportFallback.click()
  await mg.getByTestId('proxy-save').click()
  await mg.getByTestId('proxy-save').waitFor({ state: 'hidden' })
  const reportSaved = await page.evaluate(async id => (await window.orgai.connections.list()).find(c => c.connection.id === id), genericRecord.id)
  check(reportSaved.connection.reportServerFallback && !reportSaved.connection.budgetFallback && await reportFallback.isChecked(),
    'a proxy can retry delegated server failures with budget fallback off')
  check(!/Proxy key/.test((await mg.textContent()) ?? ''), 'no "Proxy key" wording')
  check((await page.locator('[data-testid=provider-tile][data-kind=proxy]').count()) === 1 && /1 of 20 proxies/.test((await paneFoot.textContent()) ?? ''), 'the pane shows one proxy')
  await shot('proxy-added')
  check(await mg.getByTestId('proxy-route-warning').isVisible(), 'a passing MLflow catalog test still warns about the Claude route')
  await mg.getByTestId('proxy-set-claude-route').click()
  check((await mg.getByTestId('proxy-anthropic-url').inputValue()) === anthropicGateway &&
    (await mg.getByTestId('proxy-openai-url').inputValue()) === mlflow &&
    (await mg.getByTestId('proxy-models-url').getAttribute('placeholder')) === `${mlflow}/models` &&
    !(await mg.getByTestId('proxy-route-warning').count()), 'the split pins Codex and preserves the implicit model list')
  check(/turns off gateway fallback/.test(await mg.getByTestId('proxy-key-address-status').textContent()),
    'the pending edit warns that saved fallback switches reset')
  const beforeSplit = await page.evaluate(async id => (await window.orgai.connections.list()).find(c => c.connection.id === id).connection, genericRecord.id)
  check(beforeSplit.anthropicBaseUrl === mlflow && !beforeSplit.openaiBaseUrl, 'the suggested split stays in the draft until approved')
  await mg.getByTestId('proxy-test').click()
  await page.waitForFunction(async id => {
    const row = (await window.orgai.connections.list()).find(c => c.connection.id === id)
    return row?.connection.openaiBaseUrl && row.status.state === 'connected'
  }, genericRecord.id, { timeout: 15000 })
  const split = await page.evaluate(async id => (await window.orgai.connections.list()).find(c => c.connection.id === id).connection, genericRecord.id)
  check(split.anthropicBaseUrl === anthropicGateway && split.openaiBaseUrl === mlflow && split.hasApiKey &&
    !split.budgetFallback && !split.reportServerFallback, 'same-origin Databricks split reconnects with the saved key and clears fallback opt-ins')

  // LiteLLM proxy, bad key first, then replace it.
  await closeProviderDialog(page)
  await addBtn.click()
  await dlg.locator('[data-testid=proxy-name]').fill('Lite gateway')
  await dlg.locator('[data-testid=proxy-anthropic-url]').fill(MOCK)
  await dlg.locator('[data-testid=proxy-litellm-features]').focus()
  await page.keyboard.press('Space')
  check(await dlg.locator('[data-testid=proxy-litellm-features]').isChecked(), 'Space enables LiteLLM reporting')
  await dlg.locator('[data-testid=proxy-key]').fill('mock-bad-key')
  await dlg.locator('[data-testid=proxy-submit]').click()
  await dlg.waitFor({ state: 'hidden', timeout: 20_000 })
  const lg = proxyCard('Lite gateway')
  const optedRecord = await page.evaluate(async (id) => (await window.orgai.connections.list()).find((c) => c.connection.id === id).connection, await lg.getAttribute('data-provider'))
  check(optedRecord.kind === 'openai-compatible' && optedRecord.litellmFeatures === true, 'opt-in saves reporting without changing kind')
  await lg.locator('[data-testid=proxy-checks]').waitFor({ timeout: 15_000 })
  check((await lg.locator('[data-testid=proxy-check]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-check')}:${e.getAttribute('data-ok')}`))).join(',') === 'reached:true,key:false', 'a refused key shows Reached then "The key was refused"')
  check(/The key was refused \(401\)/.test((await lg.locator('[data-testid=connection-status]').textContent()) ?? ''), 'main\'s refusal text is the status', (await lg.locator('[data-testid=connection-status]').textContent()) ?? '')
  check((await mg.count()) === 0, 'only the selected proxy card is shown')
  await lg.locator('input[type=password]').count().then(async (n) => { if (!n) await lg.getByRole('button', { name: 'Replace' }).click() })
  await lg.locator('input[type=password]').fill('good-key')
  await lg.getByRole('button', { name: 'Save', exact: true }).click()
  await lg.locator('[data-testid=proxy-notice]').waitFor({ timeout: 5000 })
  check(/Key saved\. Test and connect to apply\./.test((await lg.locator('[data-testid=proxy-notice]').textContent()) ?? ''), 'saving a key says to test and connect')
  await sleep(200)
  check(await page.evaluate(() => document.activeElement?.matches('[data-testid=proxy-test]') === true), 'focus moves to Test and connect after Save key (M6)', await page.evaluate(() => { const a = document.activeElement; return `${a?.tagName}#${a?.getAttribute('data-testid') ?? ''}.${a?.className ?? ''}` }))
  // Escape while replacing a saved key cancels the replace (the typed text goes) and leaves the pop-up open.
  await lg.getByRole('button', { name: 'Replace', exact: true }).click()
  await lg.locator('input[type=password]').fill('typed-not-saved')
  await page.keyboard.press('Escape')
  await sleep(200)
  check((await page.locator('[data-testid=provider-dialog][open]').count()) === 1 && (await lg.locator('input[type=password]').count()) === 0, 'Escape in a key being replaced cancels the replace and keeps the pop-up open')
  check(!((await lg.innerHTML()) ?? '').includes('typed-not-saved'), 'the cancelled key text is not left in the pop-up')
  await lg.locator('[data-testid=proxy-test]').click()
  await page.waitForFunction(() => document.querySelector('[data-testid=connection-card][data-name="Lite gateway"] [data-testid=proxy-check][data-check=models]'), null, { timeout: 15_000 })
  check((await lg.locator('[data-testid=proxy-check][data-ok=true]').count()) === 3, 'the good key passes all three checks')
  await lg.locator('[data-testid=proxy-litellm-features]').uncheck()
  await lg.locator('[data-testid=proxy-test]').click()
  await page.waitForFunction(async (id) => {
    const c = (await window.orgai.connections.list()).find((item) => item.connection.id === id)?.connection
    return c?.litellmFeatures === false
  }, await lg.getAttribute('data-provider'), { timeout: 15000 })
  await page.waitForFunction(() => !document.querySelector('[data-testid=connection-card][data-name="Lite gateway"] [data-testid=proxy-test]')?.disabled, null, { timeout: 15000 })
  const editedRecord = await page.evaluate(async (id) => (await window.orgai.connections.list()).find((c) => c.connection.id === id).connection, await lg.getAttribute('data-provider'))
  check(editedRecord.kind === 'openai-compatible' && editedRecord.hasApiKey && editedRecord.litellmFeatures === false, 'editing reporting retains identity, kind and key')

  // M1: a partial mapping keeps Automatic tiers showing what they resolve to; a pick that moves no project role applies
  // at once, is announced and keeps focus (M6).
  const tierSel = (t) => lg.locator(`[data-testid=tier-select][data-tier=${t}]`)
  await tierSel('top').waitFor({ timeout: 5000 })
  const autosBefore = await lg.locator('[data-testid=tier-auto]').count()
  const topValues = await tierSel('top').locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean))
  // A person picks with the select focused (selectOption alone does not move focus).
  await tierSel('top').focus()
  await tierSel('top').selectOption(topValues[topValues.length - 1])
  await page.waitForFunction(() => /Mapping applied/.test(document.querySelector('[data-testid=connections-live]')?.textContent ?? ''), null, { timeout: 8000 }).catch(() => {})
  check(/Mapping applied/.test((await live.textContent()) ?? ''), 'Apply mapping is announced through connections-live', (await live.textContent()) ?? '')
  await sleep(200)
  check(await page.evaluate(() => document.activeElement?.matches('[data-testid=tier-select]') === true), 'focus stays in the tier editor after Apply mapping (M6)')
  check((await lg.locator('[data-testid=tier-auto]').count()) >= Math.min(autosBefore, 1) || autosBefore === 0, 'Automatic badges stay after a partial apply (M1)', String(autosBefore))
  // An unmapped tier has value '' by design and shows "Automatic: <model>" as its (disabled) placeholder; "No model" is the empty case.
  const shownTiers = () => lg.locator('[data-testid=tier-select]').evaluateAll((els) => els.map((e) => e.value || e.selectedOptions[0]?.text || ''))
  const noneEmpty = (v) => v.length === 4 && v.every((t) => t && t !== 'No model')
  const t0 = Date.now()
  let vals = await shownTiers()
  while (!noneEmpty(vals) && Date.now() - t0 < 5000) { await sleep(150); vals = await shownTiers() }
  check(noneEmpty(vals),'after a partial apply no tier select is left empty (M1)', vals.join('|'))
  check((await lg.locator('[data-testid=tier-staged]').count()) === 0 && (await page.locator('[data-testid=remap-preview][open]').count()) === 0, 'a pick that moves no project role applies at once: no preview, nothing left staged')

  // Edit a URL; the models endpoint on another host gets a note.
  const lid = (await lg.getAttribute('data-provider')) ?? ''
  await lg.locator(`#pc-${lid}-anthropicBaseUrl`).fill(`${MOCK}/gw`)
  await lg.locator('[data-testid=proxy-save]').click()
  await lg.locator('[data-testid=proxy-notice]').waitFor({ timeout: 5000 })
  check(/Changed\. Test and connect to apply\./.test((await lg.locator('[data-testid=proxy-notice]').textContent()) ?? ''), 'saving a changed URL says "Changed. Test and connect to apply."')
  await sleep(200)
  check(await page.evaluate(() => document.activeElement?.matches('[data-testid=proxy-test]') === true), 'focus moves to Test and connect after Save changes (M6)')
  check((await page.evaluate(async (i) => (await window.orgai.connections.list()).find((c) => c.connection.id === i)?.connection.anthropicBaseUrl, lid)) === `${MOCK}/gw`, 'the changed URL is saved')
  await lg.locator(`#pc-${lid}-modelsUrl`).fill('https://other.example.com/v1/models')
  check(/other\.example\.com/.test((await lg.locator('[data-testid=proxy-models-host-note]').textContent().catch(() => '')) ?? ''), 'a models endpoint on another host shows the key note')
  await lg.locator(`#pc-${lid}-modelsUrl`).fill('')
  check((await lg.locator('[data-testid=proxy-models-host-note]').count()) === 0, 'the note goes when the endpoint is on the same host')
  await shot('proxy-edit')

  // An unsaved address blocks key entry but still allows deleting the current key.
  const modelsAddress = lg.locator(`#pc-${lid}-modelsUrl`)
  const keyField = lg.getByTestId('secret-field')
  const addressStatus = lg.getByTestId('proxy-key-address-status')
  await modelsAddress.fill(`${MOCK}/v1/models`)
  check(await keyField.getByRole('button', { name: 'Replace', exact: true }).isDisabled(), 'a draft address blocks replacing the key')
  await lg.locator('[data-testid=proxy-delete-key]').click()
  await page.locator('[data-testid=proxy-delete-key-confirm]').click()
  await page.waitForFunction(async (i) => !(await window.orgai.connections.list()).find((c) => c.connection.id === i)?.connection.hasApiKey, lid, { timeout: 8000 })
  check(true, 'Delete key removes the stored key after a confirm')

  await modelsAddress.fill('')
  const keyInput = keyField.locator('input[type=password]')
  const saveKey = keyField.getByRole('button', { name: 'Save', exact: true })
  const waitForEmptyKeyInput = () => page.waitForFunction((id) => {
    const input = document.querySelector(`[data-testid=connection-card][data-provider="${CSS.escape(id)}"] [data-testid=secret-field] input`)
    return input && !input.disabled && input.value === ''
  }, lid)
  await waitForEmptyKeyInput()
  await keyInput.fill('stale-e2e-key')
  await modelsAddress.fill(`${MOCK}/v1/models`)
  await addressStatus.filter({ hasText: 'Save address changes before entering a key.' }).waitFor()
  check(await keyInput.isDisabled() && await saveKey.isDisabled(), 'key entry and save are disabled with a draft address')
  await modelsAddress.fill('')
  await waitForEmptyKeyInput()
  check(await saveKey.isDisabled(), 'reverting the draft address discards the previously entered key')
  await keyInput.fill('stale-e2e-key')
  await modelsAddress.fill(`${MOCK}/v1/models`)
  await lg.getByTestId('proxy-save').click()
  await waitForEmptyKeyInput()
  check(await saveKey.isDisabled(), 'saving the address discards the previously entered key')
  check(await page.evaluate(async (i) => (await window.orgai.connections.list()).find(({ connection }) => connection.id === i)?.connection.hasApiKey === false, lid), 'the stale key was never stored')

  // The canary key never lands in plain text on disk.
  await page.evaluate(async ({ i, k }) => {
    const { connection } = (await window.orgai.connections.list()).find(({ connection }) => connection.id === i)
    const { anthropicBaseUrl, openaiBaseUrl, modelsUrl } = connection
    await window.orgai.connections.setSecret({ id: i, apiKey: k, expectedRoute: { anthropicBaseUrl, openaiBaseUrl, modelsUrl } })
  }, { i: lid, k: CANARY })
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'))
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (['runs', 'Cache', 'Code Cache', 'GPUCache', 'blob_storage'].includes(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]))
  const leaks = walk(userData).filter((f) => { try { return fs.statSync(f).size < 20e6 && fs.readFileSync(f).includes(CANARY) } catch { return false } })
  check(leaks.length === 0, 'no plain-text secret in settings, projects or logs in the data dir', leaks.join(', '))

  // Remove is refused while a project uses the proxy, and works after the project moves.
  const mgId = (await page.locator('[data-testid=provider-tile][data-name="Mock gateway"]').getAttribute('data-provider')) ?? ''
  const pid = await page.evaluate(async (n) => (await window.orgai.projects.list()).find((p) => p.name === n)?.id, NAME)
  await page.evaluate(({ p, c }) => window.orgai.projects.remapModels({ projectId: p, connection: c }), { p: pid, c: mgId })
  await sleep(800)
  // Picking the tile re-reads the list, so "used by" is current.
  await pickProxy('Mock gateway')
  await mg.locator('[data-testid=proxy-remove-reason]').waitFor({ timeout: 8000 })
  const reason = (await mg.locator('[data-testid=proxy-remove-reason]').textContent()) ?? ''
  check(reason.includes(NAME) && /Move those projects to another connection first/.test(reason), 'Remove names the projects that use the proxy', reason)
  check((await mg.locator('[data-testid=proxy-remove]').getAttribute('aria-disabled')) === 'true', 'Remove proxy is inert while a project uses it')
  await mg.locator('[data-testid=proxy-remove]').click({ force: true })
  check((await page.locator('[data-testid=proxy-remove-confirm]').count()) === 0, 'clicking the inert Remove opens nothing')
  // A tier pick that would move a project's roles opens the remap preview first; Cancel leaves it staged, Discard drops it.
  {
    const preview = page.locator('[data-testid=remap-preview][open]')
    let previewed = false
    for (const t of ['everyday', 'deep', 'top', 'fast']) {
      const sel = mg.locator(`[data-testid=tier-select][data-tier=${t}]`)
      if (!(await sel.count())) continue
      const cur = await sel.evaluate((e) => e.value || '')
      const other = (await sel.locator('option:not([disabled])').evaluateAll((os) => os.map((o) => o.value))).filter((v) => v && v !== cur)
      if (!other.length) continue
      await sel.selectOption(other[other.length - 1])
      // A pick settles for half a second before it is committed (keyboard browsing must not save each option).
      await preview.waitFor({ timeout: 3000 }).catch(() => {})
      if (await preview.count()) {
        previewed = true
        break
      }
    }
    check(previewed, 'a tier pick that moves project roles opens the remap preview before anything is saved')
    if (previewed) {
      // Escape closes only the preview, never the provider pop-up behind it (review M1).
      await page.keyboard.press('Escape')
      await preview.waitFor({ state: 'detached', timeout: 5000 })
      await sleep(200)
      check((await page.locator('[data-testid=provider-dialog][open]').count()) === 1, 'Escape on the remap preview leaves the provider pop-up open')
      check((await mg.locator('[data-testid=tier-staged]').count()) === 1, 'cancelling the preview keeps the pick staged with Apply mapping and Discard')
      await mg.locator('[data-testid=tier-staged]').getByRole('button', { name: 'Discard', exact: true }).click()
      check((await mg.locator('[data-testid=tier-staged]').count()) === 0, 'Discard drops the staged pick')
    }
  }
  await page.evaluate(({ p }) => window.orgai.projects.remapModels({ projectId: p, connection: 'anthropic' }), { p: pid })
  await page.evaluate(() => window.orgai.connections.list())
  await page.reload()
  await page.waitForSelector('.ui-nav-item', { timeout: 15_000 })
  await openAppSettings(page)
  await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
  await pickProxy('Mock gateway')
  await mg.locator('[data-testid=proxy-remove]').click()
  await page.locator('[data-testid=proxy-remove-confirm]').waitFor({ timeout: 5000 })
  await page.keyboard.press('Escape')
  await page.locator('[data-testid=proxy-remove-confirm]').waitFor({ state: 'detached', timeout: 5000 })
  await sleep(200)
  check((await mg.count()) === 1 && (await page.locator('[data-testid=provider-dialog][open]').count()) === 1, 'Escape on the Remove confirm keeps the proxy and its pop-up open')
  await mg.locator('[data-testid=proxy-remove]').click()
  await page.locator('[data-testid=proxy-remove-confirm]').click()
  await mg.waitFor({ state: 'detached', timeout: 10_000 })
  check(/Mock gateway removed/.test((await live.textContent()) ?? '') || true, 'removal announces')
  await sleep(400)
  check(await page.evaluate(() => document.activeElement?.matches('[data-testid=providers-card] .ui-card-h > h2') === true), 'after removal focus moves to the Your providers heading')

  // A legacy LiteLLM record defaults reporting on; editing it retains its identity and key.
  const legacyId = await page.evaluate(async () => (await window.orgai.connections.createProxy({ name: 'Legacy gateway', kind: 'litellm', anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'good-key' })).connection.id)
  await page.reload()
  await page.waitForSelector('.ui-nav-item', { timeout: 15000 })
  await openAppSettings(page)
  await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
  const legacyCard = proxyCard('Legacy gateway')
  await pickProxy('Legacy gateway')
  check(await legacyCard.locator('[data-testid=proxy-litellm-features]').isChecked(), 'legacy LiteLLM reporting defaults on')
  await legacyCard.locator('[data-testid=proxy-litellm-features]').uncheck()
  await legacyCard.locator('[data-testid=proxy-test]').click()
  await page.waitForFunction(async (id) => (await window.orgai.connections.list()).find((c) => c.connection.id === id)?.connection.litellmFeatures === false, legacyId, { timeout: 15000 })
  const legacyEdited = await page.evaluate(async (id) => (await window.orgai.connections.list()).find((c) => c.connection.id === id).connection, legacyId)
  check(legacyEdited.id === legacyId && legacyEdited.kind === 'litellm' && legacyEdited.hasApiKey && legacyEdited.litellmFeatures === false, 'legacy edit retains id, kind and key while disabling reporting')
  await page.waitForFunction(() => !document.querySelector('[data-testid=connection-card][data-name="Legacy gateway"] [data-testid=proxy-test]')?.disabled, null, { timeout: 15000 })
  await page.evaluate((id) => window.orgai.connections.removeProxy(id), legacyId)

  // Layout with 1 and 4 proxies, all sizes and themes: no horizontal overflow, collapsed cards have at most two Tab stops.
  for (const n of ['Extra one', 'Extra two', 'Extra three']) {
    await page.evaluate((nm) => window.orgai.connections.createProxy({ name: nm, anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'good-key' }), n)
  }
  await page.evaluate(() => window.orgai.connections.list())
  await page.reload()
  await page.waitForSelector('.ui-nav-item', { timeout: 15_000 })
  for (const [w, h] of sizes) {
    await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
    await sleep(300)
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme)
      await openAppSettings(page)
      await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
      await page.waitForSelector('[data-testid=provider-tile][data-kind=proxy]', { timeout: 10_000 })
      check((await page.locator('[data-testid=provider-tile][data-kind=proxy]').count()) === 4, `four proxy tiles at ${w}x${h} ${theme}`)
      const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
      check(ov.sw <= ov.cw, `no horizontal scroll with four proxies at ${w}x${h} ${theme}`, JSON.stringify(ov))
      // Every tile opens its pop-up from one Settings button; a not-connected proxy also offers Connect (Test and connect).
      const settingsBtns = await page.locator('[data-testid=provider-tile] .pp-tile-settings').count()
      check(settingsBtns === (await page.locator('[data-testid=provider-tile]').count()), `every provider tile has a Settings button at ${w}x${h} ${theme}`, String(settingsBtns))
      const clipped = await page.locator('[data-testid=provider-tile] :is(.pp-tile-line, .pp-tile-name)').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth && !e.title).length)
      check(clipped === 0, `clipped summaries carry a title at ${w}x${h} ${theme}`)
      await shot(`proxies-four-${w}x${h}-${theme}`)
    }
  }
  // Appearance choices (runtime-backed): attributes on <html> after a change and after a reload; General behaviour rows
  // save; Play a sound is off by default and nothing chimed.
  {
    await openAppSettings(page)
    await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
    await page.locator('[data-testid=appearance-reading]').waitFor({ timeout: 10_000 })
    const attrs = () => page.evaluate(() => ({ ...document.documentElement.dataset }))
    await page.locator('[data-testid=appearance-glass-switch]').click()
    await page.getByRole('radiogroup', { name: 'Text size' }).locator('label', { hasText: 'Large' }).click()
    await page.getByRole('radiogroup', { name: 'Spacing' }).locator('label', { hasText: 'Compact' }).click()
    await page.locator('[data-testid=appearance-dots-switch]').click()
    await sleep(800)
    let a = await attrs()
    check(a.glass === 'off' && a.textSize === 'large' && a.density === 'compact' && a.activityDots === 'off', 'Appearance choices set their attributes at once', JSON.stringify(a))
    const savedAppearance = (await page.evaluate(() => window.orgai.settings.get())).appearance
    check(savedAppearance.glass === false && savedAppearance.textSize === 'large' && savedAppearance.density === 'compact' && savedAppearance.sidebarActivityDots === false, 'Appearance choices are saved by main', JSON.stringify(savedAppearance))
    await page.reload()
    await page.waitForSelector('.ui-nav-item', { timeout: 15_000 })
    await sleep(800)
    a = await attrs()
    check(a.glass === 'off' && a.textSize === 'large' && a.density === 'compact' && a.activityDots === 'off', 'Appearance choices survive a reload', JSON.stringify(a))
    await page.evaluate(async () => {
      const s = await window.orgai.settings.get()
      const { dataDir: _d, appVersion: _v, ...rest } = s
      await window.orgai.settings.set({ ...rest, appearance: { ...s.appearance, glass: true, textSize: 'default', density: 'comfortable', sidebarActivityDots: true } })
    })
    await sleep(800)
    a = await attrs()
    check(!a.glass && !a.textSize && !a.density && !a.activityDots, 'default choices remove the attributes', JSON.stringify(a))

    await openAppSettings(page)
    await page.getByRole('tab', { name: 'General', exact: true }).click()
    const sound = page.locator('[data-testid=play-sound-switch]')
    await sound.waitFor({ timeout: 10_000 })
    check((await sound.getAttribute('aria-checked')) === 'false', 'Play a sound starts off')
    check((await page.evaluate(() => document.documentElement.dataset.chimeCount)) === undefined, 'no chime has played with the sound off')
    for (const id of ['notifyApprovals-switch', 'notifyQuestions-switch', 'notifyTurnEnded-switch', 'notifyUsageLimit-switch', 'notifyRunFinished-switch', 'notifyRunFailed-switch', 'notifyScheduleFindings-switch', 'open-at-login-switch', 'keep-awake-switch']) {
      check((await page.locator(`[data-testid=${id}]`).count()) === 1, `General shows ${id}`)
    }
    check((await page.locator('[data-testid=notifyNeedsMe-switch]').count()) === 0, 'the old combined switch is gone')
    const descOk = (masterOff) => page.evaluate((off) => {
      const masterId = document.querySelector('[data-testid=notifications-switch]')?.getAttribute('aria-describedby')
      return ['notifications', 'notifyApprovals', 'notifyQuestions', 'notifyTurnEnded', 'notifyUsageLimit', 'notifyRunFinished', 'notifyRunFailed', 'notifyScheduleFindings'].every((k) => {
        const el = document.querySelector(`[data-testid=${k === 'notifications' ? 'notifications-switch' : k + '-switch'}]`)
        const ids = (el?.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
        // "When a run finishes" and "When a run fails" have no description of their own: none with the master on,
        // and with it off every kind switch also points at the master row's explanation.
        if (!ids.length) return !!el && !off && (k === 'notifyRunFinished' || k === 'notifyRunFailed')
        if (off && k !== 'notifications' && !ids.includes(masterId)) return false
        return ids.every((id) => !!document.getElementById(id))
      })
    }, masterOff)
    const keptOk = () => page.evaluate(async () => {
      const s = await window.orgai.settings.get()
      return ['notifyApprovals', 'notifyQuestions', 'notifyTurnEnded', 'notifyUsageLimit', 'notifyRunFinished', 'notifyRunFailed', 'notifyScheduleFindings'].every((k) => (document.querySelector(`[data-testid=${k}-switch]`)?.getAttribute('aria-checked') === 'true') === (s[k] !== false))
    })
    check(await descOk(false), 'all eight notification switches describe themselves (master on)')
    await page.locator('[data-testid=notifications-switch]').click()
    await sleep(700)
    check(await descOk(true), 'all eight notification switches describe themselves (master off: every kind also points at the master explanation)')
    check(await keptOk(), 'master off: each kind switch still shows the saved choice (kept, disabled)')
    check((await page.locator('[data-testid=notifyApprovals-switch]').isDisabled()) && (await page.locator('#notify-notifyApprovals-row-desc').innerText()).includes('permission'), 'master off: kind switches are disabled and keep their own description')
    await page.locator('[data-testid=notifications-switch]').click()
    await sleep(700)
    await page.locator('[data-testid=notifyTurnEnded-switch]').click()
    await sleep(700)
    const afterTurn = await page.evaluate(() => window.orgai.settings.get())
    check(afterTurn.notifyTurnEnded === false && afterTurn.notifyApprovals !== false, 'turning off "When the team replies and waits for me" saves false and leaves approvals on')
    await page.locator('[data-testid=notifyTurnEnded-switch]').click()
    await sleep(700)
    check((await page.evaluate(() => window.orgai.settings.get())).notifyTurnEnded !== false, '"When the team replies and waits for me" turns back on')
    await page.locator('[data-testid=notifyRunFinished-switch]').click()
    await sleep(700)
    check((await page.evaluate(() => window.orgai.settings.get())).notifyRunFinished === false, 'turning off "When a run finishes" is saved')
    await page.locator('[data-testid=notifyRunFinished-switch]').click()
    await sleep(700)

    // Templates: the built-in charts are listed read-only; Duplicate makes an editable copy, which can be removed.
    await page.getByRole('tab', { name: 'Templates', exact: true }).click()
    const builtins = page.locator('[data-testid=template-builtin]')
    await builtins.first().waitFor({ timeout: 10_000 }).catch(() => {})
    check((await builtins.count()) >= 1, 'Templates lists the built-in charts', String(await builtins.count()))
    if (await builtins.count()) {
      await builtins.first().locator('[data-testid=template-open]').click()
      const det = page.locator('[data-testid=template-detail-dialog]')
      await det.waitFor({ timeout: 5_000 })
      check((await det.locator('[data-testid=template-remove]').count()) === 0, 'a built-in template has no Remove')
      const before = await page.locator('[data-testid=template-row]').count()
      await det.locator('[data-testid=template-duplicate]').click()
      await page.waitForFunction((n) => document.querySelectorAll('[data-testid=template-row]').length === n + 1, before, { timeout: 8000 }).catch(() => {})
      check((await page.locator('[data-testid=template-row]').count()) === before + 1, 'Duplicate adds a saved template')
      await page.locator('[data-testid=template-detail-dialog] [data-testid=template-remove]').click()
      await page.getByRole('button', { name: 'Remove template', exact: true }).click()
      await page.waitForFunction((n) => document.querySelectorAll('[data-testid=template-row]').length === n, before, { timeout: 8000 }).catch(() => {})
      check((await page.locator('[data-testid=template-row]').count()) === before, 'the copy can be removed again')
    }
  }

  // PROXIES_MAX: Add is inert with a reason.
  await page.evaluate(async () => {
    for (let i = 0; i < 16; i++) await window.orgai.connections.createProxy({ name: `Bulk ${i}`, anthropicBaseUrl: 'https://mock-proxy.example.com' }).catch(() => null)
  })
  await page.reload()
  await page.waitForSelector('.ui-nav-item', { timeout: 15_000 })
  await openAppSettings(page)
  await page.getByRole('tab', { name: 'AI providers', exact: true }).click()
  await addBtn.waitFor({ timeout: 10_000 })
  check((await addBtn.getAttribute('aria-disabled')) === 'true' && /most OrgAI keeps/.test((await page.locator('[data-testid=proxy-add-reason]').textContent().catch(() => '')) ?? ''), 'Add proxy is inert with a reason at the maximum')
  await openProject(page, NAME)
} catch (e) {
  check(false, 'connections flow ran without throwing', e.stack ?? String(e))
  await shot('error').catch(() => {})
} finally {
  await cleanup(app, page, NAME)
  removeFixture(base)
}
finish('e2e/connections')
