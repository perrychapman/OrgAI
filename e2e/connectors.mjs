// Token- and network-free (ORGAI_MOCK=1: connector sign-in, token save and "Check connection" are answered in-process).
// Walks the Connectors feature: App settings > Connectors gallery and dialog (oauth, oauthClient, token kinds), linking a
// connected service to a project from Team > Catalog, granting a role, the role inspector's Connections block,
// Disconnect and Remove confirmations that name the project, plus layout checks and screenshots at 1024x640 and
// 1600x1000 in both themes.
import * as path from 'node:path'
import * as fs from 'node:fs'
import { TMP, check, cleanup, createProject, finish, launch, makeFixtureRepo, openAppSettings, openProject, openTeam, projectTab, removeFixture, teamPanelTab, sleep } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
// The launch without the mock outcome list: GitHub lists "Sign in with GitHub" first (the shipped client id) and the mock
// sign-in answers success without any network (connectors-device.mjs sets the outcome list).
delete process.env.ORGAI_MOCK_DEVICE_SIGNIN
const NAME = 'E2E connectors (orgai test)'
const REDIRECT = 'http://127.0.0.1:38917/callback'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-cnr-'))
const repo = path.join(base, 'repo')
makeFixtureRepo('cnr', { at: repo })

const { app, page, shot } = await launch({ shotPrefix: 'cnr' })
const tile = (id) => page.locator(`[data-testid=connector-tile][data-connector=${id}]`)
const dialog = () => page.locator('[data-testid=connector-dialog]')
const noHScroll = async (what) => {
  const ov = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  check(ov.sw <= ov.cw, `no horizontal scroll: ${what}`, JSON.stringify(ov))
}
async function openGallery() {
  await openAppSettings(page)
  await page.getByRole('tab', { name: 'Tools and services', exact: true }).click()
  await page.locator('[data-testid=connectors-section]').waitFor({ timeout: 10_000 })
  await tile('notion').waitFor({ timeout: 10_000 })
}
async function openDialog(id) {
  await tile(id).locator('[data-testid=connector-action]').click()
  await dialog().waitFor({ timeout: 10_000 })
}
async function closeDialog() {
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'detached', timeout: 10_000 })
}
/** Click the confirm button of the topmost ConfirmDialog and return its text. */
async function confirmTop(label) {
  const dlg = page.getByRole('dialog').last()
  const text = (await dlg.textContent()) ?? ''
  await dlg.getByRole('button', { name: label, exact: true }).click()
  return text
}

try {
  const project = await createProject(page, { mode: 'existing', path: repo, name: NAME })
  check(!!project, 'project created')
  const roles = (await page.evaluate(async (n) => (await window.orgai.projects.list()).find((p) => p.name === n)?.roles ?? [], NAME)).map((r) => r.name)
  check(roles.length > 0, 'project has roles', roles.join(', '))
  const role = roles[0]

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800))
  await sleep(300)
  await openGallery()
  check((await tile('notion').getAttribute('data-state')) === 'available', 'Notion starts available')
  if ((await tile('gmail').count()) === 1) check((await tile('gmail').locator('.connector-logo svg').count()) >= 1, 'Gmail tile renders its brand mark svg in .connector-logo')

  // search filters the gallery
  const search = page.locator('[data-testid=connector-search]')
  await search.fill('notion')
  check((await tile('notion').count()) === 1 && (await tile('github').count()) === 0, 'search narrows the gallery to Notion')
  await search.fill('')
  check((await tile('github').count()) === 1, 'clearing the search brings every service back')

  // deep link (requestConnector): the app has no window bridge for it, so set the same key and send the same event
  await search.fill('notion')
  await page.evaluate(() => {
    sessionStorage.setItem('orgai.pendingSettingsSection', 'mcp-library')
    sessionStorage.setItem('orgai.pendingConnector', 'github')
    window.dispatchEvent(new Event('orgai:settings-section'))
  })
  await tile('github').waitFor({ timeout: 5_000 })
  await sleep(300)
  check((await tile('github').getAttribute('data-highlight')) !== null, 'a connector deep link highlights the tile')
  check(await tile('github').locator('[data-testid=connector-action]').evaluate((el) => el === document.activeElement), 'a connector deep link focuses the tile')
  check((await search.inputValue()) === '', 'a connector deep link clears the search that hid the tile')
  check(/Showing GitHub/.test((await page.locator('[data-testid=connector-announce]').textContent()) ?? ''), 'a connector deep link announces "Showing GitHub"')

  // Tools board detail panel: follows the focused tile; says what the team could do and what this setup is not for.
  const detail = page.locator('[data-testid=connector-detail]')
  check((await detail.getAttribute('data-connector')) === 'github', 'the detail panel describes the deep-linked tile')
  check(/^Selected service: GitHub$/.test((await detail.getAttribute('aria-label')) ?? ''), 'the detail panel is named for the service')
  check((await detail.locator('[data-testid=connector-detail-can] .settings-detail-label').textContent()) === 'The team could', 'a service not added yet lists what the team could do')
  check((await detail.locator('[data-testid=connector-detail-can] li').count()) >= 1, 'the could list has at least one line from the preset')
  await page.keyboard.press('ArrowRight')
  await sleep(150)
  const movedTo = await page.evaluate(() => document.activeElement?.closest('[data-testid=connector-tile]')?.getAttribute('data-connector'))
  check(!!movedTo && (await detail.getAttribute('data-connector')) === movedTo, 'arrowing to another tile moves the detail panel with it', String(movedTo))
  check((await detail.locator('[data-testid=connector-detail-action]').textContent())?.trim() === (await tile(movedTo).locator('[data-testid=connector-action]').textContent())?.trim(), 'the panel offers the same action as the tile')

  // method badge, ordering, filters, ranked search, live count, roving focus
  const easeText = async (id) => ((await tile(id).locator('[data-testid=connector-ease]').textContent()) ?? '').trim()
  check((await tile('notion').locator('[data-testid=connector-ease]').count()) === 0 && (await tile('notion').locator('[data-testid=connector-action]').textContent())?.trim() === 'Sign in', 'Notion shows the "Sign in" button and no duplicate method badge')
  if ((await tile('gmail').count()) === 1) {
    const grp = await tile('gmail').evaluate((el) => ({ group: el.closest('[data-testid=connector-group]')?.getAttribute('data-group'), title: el.closest('[data-testid=connector-group]')?.querySelector('.connector-group-title')?.textContent ?? '', badge: el.querySelectorAll('[data-testid=connector-ease]').length }))
    check(grp.group === 'ownApp' && /Needs your own app/.test(grp.title) && grp.badge === 0, 'Gmail sits under "Needs your own app" without repeating it as a tile badge', JSON.stringify(grp))
  }
  if ((await tile('deepwiki').count()) === 1) check((await easeText('deepwiki')) === 'No sign-in needed', 'DeepWiki shows "No sign-in needed"')
  check((await tile('github').locator('[data-testid=connector-action]').textContent())?.trim() === 'Sign in', 'GitHub (sign-in default, token and own-app still offered inside) says "Sign in"')
  check((await tile('github').getAttribute('data-ease')) === 'signIn', 'GitHub is an easy sign-in tile')
  const tokenTile = page.locator('[data-testid=connector-tile][data-ease=token]').first()
  if ((await tokenTile.count()) === 1) check((await tokenTile.locator('[data-testid=connector-action]').textContent())?.trim() === 'Add token', 'token tiles say "Add token"')
  check((await tile('notion').locator('[data-testid=connector-action]').textContent())?.trim() === 'Sign in', 'one-click tiles say "Sign in"')
  const eases = await page.locator('[data-testid=connector-tile]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ease')))
  const rankOf = (e) => (e === 'none' || e === 'signIn' ? 0 : e === 'token' ? 1 : 2)
  check(rankOf(eases[0]) === 0, 'the first tile is an easy sign-in, not an own-app service', eases.slice(0, 4).join(','))
  check(eases.every((e, i) => i === 0 || rankOf(eases[i - 1]) <= rankOf(e)), 'tiles run easy sign-in, then tokens, then own-app services')
  const count = async () => ((await page.locator('[data-testid=connector-results-count]').textContent()) ?? '').trim()
  const total = (await page.locator('[data-testid=connector-tile]').count())
  check((await count()) === `${total} services`, 'the live count names the number of services', await count())
  check((await page.locator('[data-testid=connector-tile] .connector-desc').first().evaluate((el) => el.getBoundingClientRect().height)) < 30, 'tile description stays on one line')
  const tileH = await tile('notion').evaluate((el) => el.getBoundingClientRect().height)
  check(tileH < 110, 'a tile is compact (under 110 px)', String(tileH))
  const tabStops = await page.locator('[data-testid=connector-action]').evaluateAll((els) => els.filter((e) => e.tabIndex === 0).length)
  check(tabStops === 1, 'the tile grid is one tab stop (roving focus)', String(tabStops))
  const easyChip = page.locator('[data-testid=connector-filter][data-filter=easy]')
  check((await easyChip.getAttribute('aria-pressed')) === 'false', 'Easy sign-in chip starts unpressed')
  await easyChip.click()
  check((await easyChip.getAttribute('aria-pressed')) === 'true', 'Easy sign-in chip is pressed after a click')
  const easyEases = await page.locator('[data-testid=connector-tile]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ease')))
  check(easyEases.length > 0 && easyEases.every((e) => e === 'signIn' || e === 'none'), 'the Easy sign-in filter shows only sign-in and no-sign-in services')
  await page.locator('[data-testid=connector-filter][data-filter=all]').click()
  // Easy sign-in combines with a category chip.
  const catChips = page.locator('[data-testid=connector-filter]:not([data-filter=all]):not([data-filter=easy]):not([data-filter=connected])')
  if ((await catChips.count()) > 0) {
    await catChips.first().click()
    const catOnly = await page.locator('[data-testid=connector-tile]').count()
    await easyChip.click()
    const bothEases = await page.locator('[data-testid=connector-tile]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ease')))
    check((await easyChip.getAttribute('aria-pressed')) === 'true' && (await catChips.first().getAttribute('aria-pressed')) === 'true', 'Easy sign-in and a category chip are pressed together')
    check(bothEases.length <= catOnly && bothEases.every((e) => e === 'signIn' || e === 'none'), 'Easy sign-in plus a category shows only easy services inside that category', `${bothEases.length}/${catOnly}`)
    await page.locator('[data-testid=connector-filter][data-filter=all]').click()
    check((await easyChip.getAttribute('aria-pressed')) === 'false', 'All resets Easy sign-in and the category')
  }
  await search.fill('postgres')
  check((await tile('neon').count()) === 1, 'search "postgres" finds Neon through its aliases')
  await search.fill('')
  await search.fill('mail')
  check((await tile('gmail').count()) === 1, 'search "mail" finds Gmail through its aliases')
  check((await page.locator('[data-testid=connector-tile]').first().getAttribute('data-connector')) === 'gmail', 'the name match ranks first')
  check(/service/.test(await count()), 'the count updates with the search', await count())
  await search.fill('zzzqqq')
  await page.locator('[data-testid=connector-empty]').waitFor({ timeout: 5_000 })
  check((await page.locator('[data-testid=connector-empty-custom]').count()) === 1, 'the no-results state offers "Add a custom server"')
  check((await count()) === 'No services', 'the count says No services', await count())
  await search.fill('')

  // ---- no sign-in kind: DeepWiki connects without a browser ----
  if ((await tile('deepwiki').count()) === 1) {
    await openDialog('deepwiki')
    check(/^Add DeepWiki/.test(((await page.getByRole('dialog').locator('h2').first().textContent()) ?? '').trim()), 'DeepWiki dialog is headed "Add DeepWiki"')
    check(/No sign-in needed/.test((await dialog().locator('[data-testid=connector-lead]').textContent()) ?? ''), 'DeepWiki dialog says no sign-in is needed')
    await dialog().locator('[data-testid=connector-connect]').click()
    await dialog().locator('[data-testid=connector-status]').waitFor({ timeout: 15_000 })
    check((await dialog().locator('[data-testid=connector-disconnect]').count()) === 0, 'a no-sign-in service has no Disconnect, only Remove')
    await closeDialog()
    check((await tile('deepwiki').getAttribute('data-state')) === 'connected', 'DeepWiki is connected after Add')
  }

  // ---- oauth kind: Notion ----
  await openDialog('notion')
  await dialog().locator('[data-testid=connector-connect]').click()
  await dialog().locator('[data-testid=connector-status]').waitFor({ timeout: 15_000 })
  check(/mock@example\.com/.test((await dialog().locator('[data-testid=connector-status]').textContent()) ?? ''), 'Notion (oauth) connects and shows mock@example.com')
  await dialog().locator('[data-testid=connector-test]').click()
  await dialog().locator('[data-testid=connector-tools]').waitFor({ timeout: 15_000 })
  check((await dialog().locator('[data-testid=connector-tools] li').count()) >= 1, 'Check connection lists tools')
  await closeDialog()
  check((await tile('notion').getAttribute('data-state')) === 'connected', 'Notion tile is connected')
  check(/mock@example\.com/.test((await tile('notion').locator('[data-testid=connector-state]').textContent()) ?? ''), 'Notion tile shows the account')

  // ---- oauthClient kind: Slack ----
  await openDialog('slack')
  const connect = dialog().locator('[data-testid=connector-connect]')
  check(await connect.isDisabled(), 'Slack: Connect is disabled without a client')
  check((await dialog().locator('[data-testid=connector-missing]').textContent())?.trim() === 'Add the Client ID and Client secret to continue.', 'Slack: the missing sentence names both fields')
  check((await dialog().locator('[data-testid=connector-redirect-uri]').textContent())?.trim() === REDIRECT, 'Slack: redirect address box shows the loopback URI')
  await dialog().getByLabel('Client ID', { exact: true }).fill('e2e-client-id')
  check((await connect.isDisabled()) && /Add the Client secret to continue\./.test((await dialog().locator('[data-testid=connector-missing]').textContent()) ?? ''), 'Slack: still disabled with only a client id')
  await dialog().getByLabel('Client secret', { exact: true }).fill('e2e-client-secret')
  check(await dialog().locator('[data-testid=connector-missing]').count() === 0 && !(await connect.isDisabled()), 'Slack: Connect enabled once both are entered')
  await connect.click()
  await dialog().locator('[data-testid=connector-status]').waitFor({ timeout: 15_000 })
  check(/mock@example\.com/.test((await dialog().locator('[data-testid=connector-status]').textContent()) ?? ''), 'Slack (oauthClient) connects')
  await closeDialog()

  // ---- token kind: GitHub ----
  await openDialog('github')
  const ghIds = await dialog().locator('[data-testid=connector-variant]').evaluateAll((els) => els.map((e) => e.getAttribute('data-variant')))
  check(JSON.stringify(ghIds) === JSON.stringify(['signin-readonly', 'signin-full', 'readonly', 'full', 'app-readonly', 'app-full']), 'the shipped catalog lists Sign in with GitHub first, then the token and own-app choices', ghIds.join(','))
  const ghHeadings = await dialog().locator('[data-testid=connector-variant-group] h3').allTextContents()
  check(JSON.stringify(ghHeadings) === JSON.stringify(['Sign in with GitHub', 'Paste a token', 'Use your own GitHub app']), 'the choices sit under three plain headings', JSON.stringify(ghHeadings))
  const gh = dialog().locator('[data-testid=connector-connect]')
  const ghVariant = (v) => dialog().locator(`[data-testid=connector-variant][data-variant=${v}] input`)
  check(await ghVariant('signin-readonly').isChecked(), 'GitHub: the read-only sign-in is preselected')
  check((await gh.textContent())?.trim() === 'Sign in with GitHub' && (await dialog().getByLabel('Personal access token', { exact: true }).count()) === 0, 'GitHub: the default is the sign-in, with no token field')
  // The token route still works end to end: pick the token choice, then the same steps as before.
  await ghVariant('readonly').check()
  check(await ghVariant('readonly').isChecked(), 'GitHub: the token choice can be picked')
  check(await gh.isDisabled(), 'GitHub: Connect is disabled without a token')
  check((await dialog().locator('[data-testid=connector-missing]').textContent())?.trim() === 'Add the Personal access token to continue.', 'GitHub: the missing sentence names the token')
  await dialog().getByLabel('Personal access token', { exact: true }).fill('ghp_e2e_fake_token')
  check(!(await gh.isDisabled()), 'GitHub: Connect enabled once a token is entered')
  await ghVariant('full').check()
  check(await ghVariant('full').isChecked(), 'GitHub: Full access can be picked before connecting')
  check(await gh.isDisabled(), 'GitHub: changing the access level clears the typed token')
  await dialog().getByLabel('Personal access token', { exact: true }).fill('ghp_e2e_fake_token')
  await gh.click()
  await dialog().locator('[data-testid=connector-status]').waitFor({ timeout: 15_000 })
  check(true, 'GitHub (token) connects')
  check((await ghVariant('full').isChecked()) && (await ghVariant('readonly').isDisabled()), 'GitHub: connected on Full access, the choice is locked')
  check((await dialog().locator('[data-testid=connector-locked]').count()) === 1, 'GitHub: the locked line shows while connected')
  await dialog().locator('[data-testid=connector-test]').click()
  await dialog().locator('[data-testid=connector-tools]').waitFor({ timeout: 15_000 })
  check(true, 'GitHub: Check connection lists tools')
  await dialog().locator('[data-testid=connector-disconnect]').click()
  await confirmTop('Disconnect')
  await dialog().locator('[data-testid=connector-connect]').waitFor({ timeout: 10_000 })
  check(true, 'GitHub: Disconnect returns the dialog to the token form')
  check(!(await ghVariant('readonly').isDisabled()) && (await dialog().locator('[data-testid=connector-locked]').count()) === 0, 'GitHub: access choice is open again after Disconnect')
  await ghVariant('readonly').check()
  check(await ghVariant('readonly').isChecked(), 'GitHub: Read-only can be picked again after Disconnect')
  // Keyboard: moving between a token and an own-app variant keeps focus on a radio in the fieldset.
  await ghVariant('full').focus()
  await page.keyboard.press('ArrowDown')
  const ghFocus = () => page.evaluate(() => ({ radio: document.activeElement?.matches('fieldset.connector-variants input[type=radio]') ?? false, variant: document.activeElement?.closest('[data-variant]')?.getAttribute('data-variant') ?? null }))
  const moved = await ghFocus()
  check(moved.radio && moved.variant === 'app-readonly', 'GitHub: ArrowDown moves focus to the own-app Read-only radio', JSON.stringify(moved))
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  const back = await ghFocus()
  check(back.radio && back.variant === 'readonly', 'GitHub: ArrowUp keeps focus on a radio after the form flips back to a token', JSON.stringify(back))
  // Rewrite end to end: token again on Read-only, connect, locked on Read-only.
  await dialog().getByLabel('Personal access token', { exact: true }).fill('ghp_e2e_fake_token_2')
  await gh.click()
  await dialog().locator('[data-testid=connector-status]').waitFor({ timeout: 15_000 })
  check((await ghVariant('readonly').isChecked()) && (await ghVariant('full').isDisabled()), 'GitHub: reconnected on Read-only, Full is locked')
  check((await dialog().locator('[data-testid=connector-locked]').count()) === 1, 'GitHub: the locked line shows after the rewrite')
  // Back to a signed-out tile for the later steps.
  await dialog().locator('[data-testid=connector-disconnect]').click()
  await confirmTop('Disconnect')
  await dialog().locator('[data-testid=connector-connect]').waitFor({ timeout: 10_000 })
  await closeDialog()
  check((await tile('github').getAttribute('data-state')) === 'needsSetup', 'GitHub tile is Not signed in after Disconnect')
  check(/Not signed in/.test((await tile('github').locator('[data-testid=connector-state]').textContent()) ?? ''), 'GitHub tile says Not signed in')

  // ---- link to a project, grant a role ----
  await openProject(page, NAME)
  await openTeam(page)
  await teamPanelTab(page, 'Catalog').click()
  await page.waitForSelector('[data-testid=catalog-connections]', { timeout: 10_000 })
  const row = page.locator('[data-testid=connected-service-row][data-connector=notion]')
  await row.waitFor({ timeout: 10_000 })
  check((await page.locator('[data-testid=connected-service-row][data-connector=slack]').count()) === 1, 'Catalog lists the connected Slack service')
  const nameBox = await row.locator('.mcp-name').boundingBox()
  check(!!nameBox && nameBox.width > 40, 'tool row server name is wider than 40px at 1280', JSON.stringify(nameBox))
  const logoBox = await row.locator('.connector-logo').first().boundingBox()
  check(!!logoBox && !!nameBox && logoBox.x + logoBox.width <= nameBox.x && Math.abs(logoBox.y - nameBox.y) < 40, 'connected service logo sits left of its name (CSS nesting regression)', JSON.stringify({ logoBox, nameBox }))
  const nameH = await row.locator('.mcp-name').evaluate((el) => ({ h: el.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(el).lineHeight) }))
  check(nameH.h <= nameH.lh * 1.5, 'tool row server name stays on one line at 1280', JSON.stringify(nameH))
  await noHScroll('Catalog at 1280')
  await row.locator('[data-testid=connector-use]').click()
  const use = page.locator('[data-testid=connector-use-dialog]')
  await use.waitFor({ timeout: 10_000 })
  check(await use.locator('[data-testid=connector-use-confirm]').isDisabled(), 'Use in this project is disabled until a role is chosen')
  check((await use.locator('[data-testid=connector-use-blocker]').count()) === 1, 'a blocker sentence explains why')
  for (const r of roles) check((await use.getByRole('checkbox', { name: r, exact: true }).count()) === 1, `role "${r}" is listed in the Use dialog`)
  await use.getByRole('checkbox', { name: role, exact: true }).check()
  check(!(await use.locator('[data-testid=connector-use-confirm]').isDisabled()), 'Use in this project is enabled once a role is chosen')
  await use.locator('[data-testid=connector-use-confirm]').click()
  await use.waitFor({ state: 'detached', timeout: 10_000 })
  await row.locator('.mcp-role-access button').first().waitFor({ timeout: 10_000 })
  check((await row.locator(`[data-testid=catalog-used-by-role]`, { hasText: role }).count()) === 1, `Catalog row shows "Used by ${role}"`, ((await row.textContent()) ?? "").slice(0, 200))
  check((await row.locator('[data-testid=connector-use]').count()) === 0, 'the Use button is gone once linked')

  // ---- Add a service: search-first picker ----
  // One saved (library) server of the user's own, to find in "Your servers".
  await page.evaluate(() =>
    window.orgai.mcpLibrary.upsert({
      id: 'mcp_e2e_idp',
      name: 'client-idp-admin',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'client-idp-admin@1.0.0'],
      description: 'Admin tools for the client identity provider'
    })
  )
  await page.locator('[data-testid=mcp-add-service]').scrollIntoViewIfNeeded()
  await page.locator('[data-testid=mcp-add-service]').click()
  const add = page.locator('[data-testid=add-service-dialog]')
  await add.waitFor({ timeout: 10_000 })
  const addSearch = add.locator('[data-testid=add-service-search]')
  check(await addSearch.evaluate((el) => el === document.activeElement), 'the picker focuses its search box on open')
  const readyIds = await add.locator('[data-testid=add-service-ready] [data-testid=add-service-option]').evaluateAll((els) => els.map((e) => e.getAttribute('data-connector')))
  check(readyIds.includes('notion') && readyIds.includes('slack'), 'connected services sit under "Ready to use"', readyIds.join(','))
  check((await add.locator('[data-testid=add-service-option][data-connector=notion]').getAttribute('data-used')) === 'true', 'a service already in the project is marked in use')
  check(/Manage roles/.test((await add.locator('[data-testid=add-service-option][data-connector=notion]').textContent()) ?? ''), 'an in-project service offers "Manage roles"')
  check(/Add to project/.test((await add.locator('[data-testid=add-service-option][data-connector=slack]').textContent()) ?? ''), 'a ready service offers "Add to project"')
  check((await add.locator('[data-testid=add-service-option][data-connector=slack]').getAttribute('aria-label')) === 'Slack, Chat, ready to use', 'option names are short (name, category, status)')
  const optionStops = await add.locator('[role=option]').evaluateAll((els) => els.filter((e) => e.tabIndex === 0).length)
  check(optionStops === 1, 'the picker list is one tab stop', String(optionStops))
  check(/services/.test((await add.locator('[data-testid=add-service-count]').textContent()) ?? ''), 'the picker announces a count')
  await addSearch.press('ArrowDown')
  check(await page.evaluate(() => document.activeElement?.getAttribute('role') === 'option'), 'ArrowDown moves from search into the list')
  await page.keyboard.press('ArrowDown')
  check(await page.evaluate(() => document.activeElement?.getAttribute('aria-selected') === 'true'), 'arrow keys select the focused option')
  await addSearch.fill('zzzqqq')
  await add.locator('[data-testid=add-service-empty]').waitFor({ timeout: 5_000 })
  check((await add.locator('[data-testid=add-service-more]').count()) === 1 && (await add.locator('[data-testid=add-service-assist]').count()) === 1, 'the other ways to add stay pinned in one footer row when nothing matches')
  await addSearch.fill('sla')
  check((await add.locator('[data-testid=add-service-option]').first().getAttribute('data-connector')) === 'slack', 'search "sla" lists Slack first')
  check((await add.locator('[data-testid=add-service-yours]').count()) === 0, 'a search that matches no saved server hides "Your servers"')
  // Your servers: first section, found by name and by description, links with the chosen roles.
  await addSearch.fill('')
  const yoursRow = add.locator('[data-testid=add-service-library-option][data-id=mcp_e2e_idp]')
  await yoursRow.waitFor({ timeout: 10_000 })
  const sectionOrder = await add.locator('.addsvc-lists > section').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  check(sectionOrder[0] === 'add-service-yours' && sectionOrder.indexOf('add-service-ready') > 0, 'Your servers is the first section, Ready to use after it', sectionOrder.join(','))
  await shot('add-service-yours')
  check(/Add/.test((await yoursRow.textContent()) ?? '') && !/Manage roles/.test((await yoursRow.textContent()) ?? ''), 'an unlinked saved server offers "Add"')
  check((await yoursRow.getAttribute('aria-label')) === 'client-idp-admin, your server, ready to add', 'the saved server option has a short name')
  const optionStops2 = await add.locator('[role=option]').evaluateAll((els) => els.filter((e) => e.tabIndex === 0).length)
  check(optionStops2 === 1, 'the picker stays one tab stop with Your servers', String(optionStops2))
  await addSearch.fill('idp')
  check((await add.locator('[data-testid=add-service-library-option]').count()) === 1, 'search "idp" finds the saved server by name')
  check(/^1 service/.test(((await add.locator('[data-testid=add-service-count]').textContent()) ?? '').trim()), 'the count includes the saved server', await add.locator('[data-testid=add-service-count]').textContent())
  await addSearch.fill('identity provider')
  check((await add.locator('[data-testid=add-service-library-option]').count()) === 1, 'search finds the saved server by description')
  await addSearch.fill('zzzqqq')
  await add.locator('[data-testid=add-service-empty]').waitFor({ timeout: 5_000 })
  check(/No service or saved server matches "zzzqqq"/.test((await add.locator('[data-testid=add-service-empty]').textContent()) ?? ''), 'the empty copy names services and saved servers')
  check((await add.locator('[data-testid=add-service-empty-custom]').count()) === 1, 'the empty state offers "Set up a custom server"')
  await addSearch.fill('idp')
  await yoursRow.focus()
  await page.keyboard.press('Enter')
  const libDlg = page.locator('[data-testid=add-service-library-dialog]')
  await libDlg.waitFor({ timeout: 10_000 })
  check(await libDlg.locator('[data-testid=add-service-library-confirm]').isDisabled(), 'Add is disabled until a role is chosen')
  await libDlg.getByRole('checkbox', { name: role, exact: true }).check()
  await libDlg.locator('[data-testid=add-service-library-confirm]').click()
  await libDlg.waitFor({ state: 'detached', timeout: 10_000 })
  const linkedRow = page.locator('[data-testid=mcp-row][data-server=client-idp-admin]')
  await linkedRow.waitFor({ timeout: 10_000 })
  check((await linkedRow.locator('[data-testid=mcp-row-library-badge]').count()) === 1, 'Add links the saved server into the project')
  await page.locator('[data-testid=mcp-add-service]').click()
  const add3 = page.locator('[data-testid=add-service-dialog]')
  await add3.waitFor({ timeout: 10_000 })
  const used = add3.locator('[data-testid=add-service-library-option][data-id=mcp_e2e_idp]')
  await used.waitFor({ timeout: 10_000 })
  check((await used.getAttribute('data-used')) === 'true' && /Manage roles/.test((await used.textContent()) ?? ''), 'a linked saved server says "Manage roles"')
  await used.click()
  await add3.waitFor({ state: 'detached', timeout: 10_000 })
  await sleep(300)
  check(await linkedRow.evaluate((el) => el.contains(document.activeElement) || el === document.activeElement), 'Manage roles jumps to the project row')

  // ---- role inspector ----
  await projectTab(page, 'Team').click()
  await page.locator('.react-flow__node', { hasText: role }).first().click()
  const svc = page.locator('[data-testid=role-services]')
  await svc.waitFor({ timeout: 10_000 })
  // The group renders ("Loading connections...") before the server list arrives; wait for the row, not the container.
  await svc.locator('[data-testid=role-service][data-name=Notion]').waitFor({ timeout: 10_000 }).catch(() => {})
  check((await svc.locator('[data-testid=role-service][data-name=Notion]').count()) === 1, 'role inspector Services lists Notion')
  check((await svc.locator('[data-testid=role-service][data-name=Slack]').count()) === 0, 'role inspector does not list a service the role cannot use')
  await shot('role-services')

  // ---- screenshots, layout ----
  for (const [w, h] of [[1024, 640], [1600, 1000]]) {
    await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
    await sleep(300)
    for (const theme of ['dark', 'light']) {
      const tag = `${w}x${h}-${theme}`
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme)
      await openGallery()
      await noHScroll(`gallery ${tag}`)
      const cols = await page.locator('.connector-grid').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
      // Tools board: the detail panel shares the row at wide sizes, so the grid is two columns there.
      check(w >= 1600 ? cols >= 2 : cols >= 1, `gallery uses ${w >= 1600 ? 'at least 2' : 'at least 1'} columns at ${tag}`, String(cols))
      if (w >= 1600) {
        const g = await page.locator('.connectors-gallery .settings-gallery-main').boundingBox()
        const d = await page.locator('[data-testid=connector-detail]').boundingBox()
        check(!!g && !!d && d.x >= g.x + g.width - 1, `the detail panel sits beside the gallery at ${tag}`, JSON.stringify({ g, d }))
      }
      await shot(`gallery-${tag}`)
      if (w < 1600) {
        // M10: stacked below the grid, the panel comes into view when a tile is picked; focus stays on the tile.
        const last = page.locator('[data-testid=connector-tile]').last()
        await last.scrollIntoViewIfNeeded()
        await last.click({ position: { x: 12, y: 12 } })
        await sleep(500)
        const seen = await page.evaluate(() => {
          const d = document.querySelector('[data-testid=connector-detail]')
          const r = d?.getBoundingClientRect()
          return { top: r?.top ?? -1, bottom: r?.bottom ?? -1, h: window.innerHeight, tileFocus: !!document.activeElement?.closest?.('[data-testid=connector-tile]'), win: document.documentElement.scrollTop }
        })
        check(seen.top >= 0 && seen.top < seen.h - 100 && seen.bottom > 100, `M10 picking a tile brings "The team can / cannot" into view at ${tag}`, JSON.stringify(seen))
        check(seen.win === 0, `M10 the window itself did not scroll at ${tag}`, JSON.stringify(seen))
        await shot(`gallery-detail-${tag}`)
      }
      await openDialog('github')
      await noHScroll(`token dialog ${tag}`)
      await shot(`dialog-token-${tag}`)
      await closeDialog()
      await openDialog('slack')
      await noHScroll(`connected dialog ${tag}`)
      await shot(`dialog-connected-${tag}`)
      await closeDialog()
      await openProject(page, NAME)
      await openTeam(page)
      await teamPanelTab(page, 'Catalog').click()
      await page.waitForSelector('[data-testid=connected-service-row][data-connector=notion]', { timeout: 10_000 })
      await noHScroll(`Catalog ${tag}`)
      const nb = await page.locator('[data-testid=connected-service-row][data-connector=notion] .mcp-name').boundingBox()
      check(!!nb && nb.width > 40, `server name is not squeezed at ${tag}`, JSON.stringify(nb))
      await shot(`catalog-${tag}`)
    }
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800))
  await sleep(300)

  // ---- disconnect and remove name the project ----
  await openGallery()
  await openDialog('notion')
  await dialog().locator('[data-testid=connector-disconnect]').click()
  const dText = await confirmTop('Sign out')
  check(dText.includes(NAME) && /will lose access/.test(dText), 'Sign out confirmation names the project', dText.slice(0, 200))
  await dialog().locator('[data-testid=connector-connect]').waitFor({ timeout: 10_000 })
  check(true, 'Notion Sign out signs out and shows Connect again')
  await dialog().locator('[data-testid=connector-remove]').click()
  const rText = await confirmTop('Remove service')
  check(rText.includes(NAME) && /will lose access/.test(rText), 'Remove confirmation names the project', rText.slice(0, 200))
  await dialog().waitFor({ state: 'detached', timeout: 10_000 })
  await page.locator('[data-testid=connector-tile][data-connector=notion][data-state=available]').waitFor({ timeout: 10_000 })
  check(true, 'removing Notion returns its tile to available')
  for (const id of ['slack', 'github', 'deepwiki']) {
    await openDialog(id)
    await dialog().locator('[data-testid=connector-remove]').click()
    await confirmTop('Remove service')
    await dialog().waitFor({ state: 'detached', timeout: 10_000 })
    await page.locator(`[data-testid=connector-tile][data-connector=${id}][data-state=available]`).waitFor({ timeout: 10_000 })
  }
  check(true, 'Slack, GitHub and DeepWiki removed')
  await openProject(page, NAME)
  await openTeam(page)
  await teamPanelTab(page, 'Catalog').click()
  await page.waitForSelector('[data-testid=catalog-connections]', { timeout: 10_000 })
  check((await page.locator('[data-testid=connected-service-row]').count()) === 0, 'Catalog no longer lists the removed services')
} catch (e) {
  check(false, 'connectors flow ran without throwing', e.stack ?? String(e))
  await shot('error').catch(() => {})
} finally {
  await cleanup(app, page, NAME)
  removeFixture(base)
}
finish('e2e/connectors')
