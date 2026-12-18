// Token-free. Mock adapter, temp ORGAI_DATA_DIR. The engagement project kind (docs/design/engagement.md), renderer
// phase 1: the New project form's kind cards and initial focus, creating an engagement with a client and a reference
// folder (typed paths, real temp folders), Project settings (kind line, client field, reference folders moved to
// Allowed and back, summary count, Maintenance), and the sidebar / dashboard / topbar client display (headers with two
// clients, collapse state, rail dividers, tile and topbar client). Run at 1600x1000 and 1024x640, dark and light.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, checkRadio, createProject, findProject, finish, gotoProjects, launch, makeFixtureRepo, openProject, openProjectForm, projectTab, sleep, t, until, windowShift, pickSetup } from './lib.mjs'
import { engagementHomeChecks } from './home-checks.mjs'

process.env.ORGAI_MOCK = '1'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-eng-'))
const mk = (name) => {
  const dir = path.join(base, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
const wfAudit = mk('acme-audit')
const wfTax = mk('acme-tax')
const wfBirch = mk('birch-review')
const refFolder = mk('acme-shared-docs')
const refBirch = mk('birch-docs')
const repo = path.join(base, 'notes-app')
makeFixtureRepo('eng', { at: repo })

const AUDIT = 'E2E Acme audit (orgai test)'
const TAX = 'E2E Acme tax (orgai test)'
const BIRCH = 'E2E Birch review (orgai test)'
const CODE = 'E2E code (orgai test)'

const { app, page, shot } = await launch({ shotPrefix: 'engagement' })
page.setDefaultTimeout(8000)

const setSize = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await page.waitForFunction((cw) => Math.abs(window.innerWidth - cw) <= 1, w, { timeout: 10_000 }).catch(() => {})
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await sleep(600)
}
const setTheme = async (theme) => {
  await page.evaluate(async (t) => {
    const s = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, theme: t } })
  }, theme)
  await sleep(500)
}
const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()

/** Create an engagement through the form (first launch inline form or the dialog). Setup interview is switched off (token-free). */
async function createEngagement({ name, client, dir, refs = [] }) {
  await gotoProjects(page)
  const form = await openProjectForm(page)
  await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=engagement] input[type=radio]'), 'the Engagement kind')
  await form.getByLabel('Name', { exact: true }).fill(name)
  if (client) await form.locator('[data-testid=new-project-client]').fill(client)
  await form.getByLabel('Working folder', { exact: true }).fill(dir)
  for (const r of refs) {
    await form.locator('[data-testid=new-project-ref-input]').fill(r)
    await form.locator('[data-testid=new-project-ref-add]').click()
  }
  await pickSetup(form, true)
  await form.getByRole('button', { name: 'Create project', exact: true }).click()
  await page.waitForSelector('[data-testid=dashboard]', { state: 'detached', timeout: 60_000 })
  return findProject(page, name)
}
const openSettingsPane = async (pane) => {
  await projectTab(page, 'Settings').click()
  // The pane is "Branches" on code projects and "Maintenance" on engagements (settings overhaul).
  await page.getByRole('tab', { name: pane === 'Maintenance' ? /^(Branches|Maintenance)$/ : pane, exact: pane !== 'Maintenance' }).click()
  await sleep(300)
}
/** Poll the saved project until its client matches (the save is debounced), up to 10 s. */
const waitForClient = async (expected, name = AUDIT) => {
  const end = Date.now() + 10_000
  while (Date.now() < end) {
    if ((await findProject(page, name))?.client === expected) return true
    await sleep(200)
  }
  return false
}
// The folder cards are always on the Permissions pane (P15: no "Rules and folders you allowed" disclosure).
const openSummary = async () => {
  await page.locator('[data-testid=reference-folder-input]').waitFor({ state: 'visible' })
}
/** The count badge of a folder card ("reference" or "allowed"). */
const folderCount = async (kind) => clean(await page.locator(`[data-testid=${kind}-folders-section] .ui-count`).innerText().catch(() => ''))

try {
  // ---- First launch: the kind choice is empty and the submit explains it ----
  {
    const form = await openProjectForm(page)
    const checkedKinds = await form.locator('[data-testid=project-kind-option] input[type=radio]:checked').count()
    check((await form.locator('[data-testid=project-kind-option]').count()) === 2 && checkedKinds === 0, 'first launch: two kind cards, none chosen')
    check(await form.locator('button[type=submit]').isDisabled(), 'first launch: submit is disabled until a kind is chosen')
    check(/Choose what this project is for\./.test(await form.innerText()), 'first launch: the submit says why it is disabled')
    check(clean(await form.locator('[data-testid=project-kind] legend').innerText()) === 'What is this project for?', 'the kind fieldset is named "What is this project for?"')
    check((await form.getByLabel('Name', { exact: true }).count()) === 0, 'first launch: no name or folder fields before a kind is chosen')
    await shot('first-launch')
    await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=engagement] input[type=radio]'), 'the Engagement kind')
    check((await form.getByLabel('Name', { exact: true }).getAttribute('placeholder')) === 'Name this engagement', 'engagement: Name placeholder is "Name this engagement"')
    check(clean(await form.locator('label[for$="-path"]').innerText()) === 'Working folder' && !/\bgit\b/i.test(await form.locator('label[for$="-path"]').locator('xpath=..').innerText()), 'engagement: "Working folder" label with no git wording')
    check((await form.getByRole('button', { name: 'Create and start interview' }).count()) === 1, 'engagement: submit reads "Create and start interview" with the interview on')
    check((await form.getByText('What is the engagement about? (optional)').count()) === 1, 'engagement: brief label is "What is the engagement about? (optional)"')
    // Reference folder errors: relative path and the working folder itself.
    await form.getByLabel('Working folder', { exact: true }).fill(wfAudit)
    await form.locator('[data-testid=new-project-ref-input]').fill('relative/dir')
    await form.locator('[data-testid=new-project-ref-add]').click()
    check((await form.locator('[data-testid=new-project-ref-error]').count()) === 1, 'a relative reference path shows an error')
    await form.locator('[data-testid=new-project-ref-input]').fill(wfAudit)
    await form.locator('[data-testid=new-project-ref-add]').click()
    check(/working folder/.test(await form.locator('[data-testid=new-project-ref-error]').innerText().catch(() => '')), 'the working folder is refused as a reference folder')
    await form.locator('[data-testid=new-project-ref-input]').fill(`${path.join(wfAudit, 'inner')}`)
    await form.locator('[data-testid=new-project-ref-add]').click()
    check(/inside the working folder/.test(await form.locator('[data-testid=new-project-ref-error]').innerText().catch(() => '')), 'a folder inside the working folder is refused as a reference folder')
    check((await form.locator('[data-testid=new-project-ref-row]').count()) === 0, 'the inside folder was not added to the list')
    await form.locator('[data-testid=new-project-ref-input]').fill('')
    // Switching to Code swaps the fields back.
    await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=code] input[type=radio]'), 'the Code kind')
    check((await form.getByRole('radio', { name: 'Existing code', exact: true }).count()) === 1 && (await form.getByRole('radio', { name: 'New idea', exact: true }).count()) === 1, 'code: the sub-switch reads New idea / Existing code')
    check((await form.locator('[data-testid=new-project-client]').count()) === 0, 'code: no client field')
  }

  // ---- Create the engagements ----
  const audit = await createEngagement({ name: AUDIT, client: 'Acme Corp', dir: wfAudit, refs: [refFolder] })
  check(!!audit && audit.kind === 'engagement' && audit.client === 'Acme Corp', 'engagement created with its client', JSON.stringify({ kind: audit?.kind, client: audit?.client }))
  check(audit && (audit.referenceDirectories ?? []).length === 1, 'the reference folder was saved with the project', JSON.stringify(audit?.referenceDirectories))
  await shot('created-first')

  // ---- New project dialog: initial focus and arrow keys ----
  {
    await gotoProjects(page)
    await page.locator('[data-testid=new-project]').click()
    const form = page.locator('[data-testid=new-project-dialog] form')
    await form.waitFor()
    await sleep(300)
    const focus = await page.evaluate(() => {
      const a = document.activeElement
      return { type: a?.getAttribute('type'), kind: a?.closest('[data-testid=project-kind-option]')?.getAttribute('data-kind'), checked: a?.checked }
    })
    check(focus.type === 'radio' && focus.kind === 'engagement' && focus.checked === true, 'dialog opens with focus on the checked (last used) kind radio', JSON.stringify(focus))
    await page.keyboard.press('ArrowRight')
    const afterRight = await page.evaluate(() => document.querySelector('[data-testid=project-kind-option] input:checked')?.closest('[data-testid=project-kind-option]')?.getAttribute('data-kind'))
    await page.keyboard.press('ArrowLeft')
    const afterLeft = await page.evaluate(() => document.querySelector('[data-testid=project-kind-option] input:checked')?.closest('[data-testid=project-kind-option]')?.getAttribute('data-kind'))
    check(afterRight !== afterLeft && afterLeft === 'engagement', 'ArrowRight / ArrowLeft move the kind choice', `${afterRight} / ${afterLeft}`)
    await page.keyboard.press('Escape')
    await page.locator('[data-testid=new-project-dialog] form').waitFor({ state: 'hidden' }).catch(() => {})
  }

  const tax = await createEngagement({ name: TAX, client: 'acme corp', dir: wfTax })
  check(!!tax && tax.client === 'acme corp', 'a second engagement for the same client (different case)')
  const birch = await createEngagement({ name: BIRCH, client: 'Birch LLC', dir: wfBirch, refs: [refBirch] })
  check(!!birch, 'a third engagement for another client')
  const code = await createProject(page, { mode: 'existing', path: repo, name: CODE })
  check(!!code && (code.kind ?? 'code') === 'code', 'a code project through the Code kind card')

  // ---- Project settings: General ----
  await setSize(1600, 1000)
  await setTheme('dark')
  await openProject(page, AUDIT)
  check(clean(await page.locator('[data-testid=project-client]').first().innerText()) === 'Acme Corp', 'topbar shows the client after the name')
  await openSettingsPane('Basics')
  const kindLine = page.locator('[data-testid=project-kind-line]')
  check(clean(await kindLine.innerText()) === 'Engagement' && (await kindLine.getAttribute('data-kind')) === 'engagement', 'General: "Kind: Engagement"')
  const clientInput = page.locator('[data-testid=project-client-input]')
  check((await clientInput.inputValue()) === 'Acme Corp', 'General: the client field holds the saved client')
  await clientInput.fill('Acme Corporation')
  await clientInput.press('Tab')
  check(await waitForClient('Acme Corporation'), 'editing the client saves it')
  check(clean(await page.locator('[data-testid=project-client]').first().innerText()) === 'Acme Corporation', 'the topbar follows the edited client')
  await page.reload()
  await page.waitForSelector('#sidebar', { timeout: 30_000 })
  await openProject(page, AUDIT)
  await openSettingsPane('Basics')
  check((await page.locator('[data-testid=project-client-input]').inputValue()) === 'Acme Corporation', 'the edited client survives a reload')
  await page.locator('[data-testid=project-client-input]').fill('Acme Corp')
  await page.locator('[data-testid=project-client-input]').press('Tab')
  check(await waitForClient('Acme Corp'), 'the client is set back')
  check(clean(await page.locator('[data-testid=project-path]').innerText()) !== '', 'General: working directory still shown')
  const shift0 = await windowShift(page)
  check(shift0.ok, 'General pane did not shift the window', JSON.stringify(shift0))

  // ---- Permissions: reference folders ----
  await openSettingsPane('Permissions')
  await openSummary()
  const shift1 = await windowShift(page)
  check(shift1.ok, 'Permissions pane did not shift the window', JSON.stringify(shift1))
  check((await page.locator('[data-testid=reference-folders-section]').count()) === 1, 'Permissions: Reference folders card present')
  const refCardTop = await page.evaluate(() => document.querySelector('[data-testid=reference-folders-section]').getBoundingClientRect().top)
  const allowedCardTop = await page.evaluate(() => document.querySelector('[data-testid=allowed-folders-section]').getBoundingClientRect().top)
  const refCardLeft = await page.evaluate(() => document.querySelector('[data-testid=reference-folders-section]').getBoundingClientRect().left)
  const allowedCardLeft = await page.evaluate(() => document.querySelector('[data-testid=allowed-folders-section]').getBoundingClientRect().left)
  check(refCardTop < allowedCardTop || (refCardTop === allowedCardTop && refCardLeft < allowedCardLeft), 'Reference folders comes before Allowed folders')
  const row = page.locator('[data-testid=reference-folder-row]').first()
  await row.waitFor()
  check(clean(await row.locator('[data-testid=reference-folder-access]').innerText()) === 'Read only', 'the reference folder row says Read only')
  check(clean(await row.innerText()).includes('acme-shared-docs'), 'the reference folder created with the project is listed')
  check((await folderCount('reference')) === '1', 'the Reference folders card counts 1 folder')
  check(/Saved in OrgAI for this project\./.test(await page.locator('[data-testid=rules-section]').innerText()), 'rules panel says "Saved in OrgAI for this project."')
  await shot('settings-permissions-dark')
  await page.locator('[data-testid=reference-folder-allow-changes]').first().click()
  await page.locator('[data-testid=allowed-folder-row]').first().waitFor()
  const moved = await findProject(page, AUDIT)
  check((moved.referenceDirectories ?? []).length === 0 && (moved.allowedDirectories ?? []).length === 1, 'Allow changes moves the folder to Allowed')
  check(clean(await page.locator('[data-testid=allowed-folder-row] [data-testid=allowed-folder-access]').first().innerText()) === 'Can change', 'the moved row says Can change')
  const countsMoved = `${await folderCount('reference')}/${await folderCount('allowed')}`
  check(countsMoved === '0/1', 'the card counts follow the move: 0 reference, 1 allowed', countsMoved)
  await page.locator('[data-testid=allowed-folder-make-readonly]').first().click()
  await page.locator('[data-testid=reference-folder-row]').first().waitFor()
  const back = await findProject(page, AUDIT)
  check((back.referenceDirectories ?? []).length === 1 && (back.allowedDirectories ?? []).length === 0, 'Make read only moves it back')
  check((await folderCount('reference')) === '1' && (await folderCount('allowed')) === '0', 'the card counts are back to 1 reference folder')

  // The settings cards refuse a folder inside the working folder too.
  {
    const inner = path.join(wfAudit, 'inner')
    await page.locator('[data-testid=reference-folder-input]').fill(inner)
    await page.locator('[data-testid=reference-folder-add]').click()
    check(/inside the working folder/.test(await page.locator('[data-testid=reference-folder-error]').innerText().catch(() => '')), 'the reference card refuses a folder inside the working folder')
    await page.locator('[data-testid=reference-folder-input]').fill('')
    await page.locator('[data-testid=allowed-folder-input]').fill(path.dirname(wfAudit))
    await page.locator('[data-testid=allowed-folder-add]').click()
    check(/contains the working folder/.test(await page.locator('[data-testid=allowed-folder-error]').innerText().catch(() => '')), 'the allowed card refuses a folder containing the working folder')
    await page.locator('[data-testid=allowed-folder-input]').fill('')
  }

  // ---- Maintenance ----
  await openSettingsPane('Maintenance')
  const mline = page.locator('[data-testid=maintenance-engagement-line]')
  check(clean(await mline.innerText().catch(() => '')) === 'OrgAI keeps its notes for this engagement in its own data folder. Nothing is written to your working folder.', 'Maintenance: the engagement line')
  check((await page.getByRole('button', { name: 'Remove OrgAI files from repository' }).count()) === 0, 'Maintenance: no "Remove OrgAI files" row for an engagement')

  // ---- A code project keeps its old surfaces ----
  await openProject(page, CODE)
  check((await page.locator('[data-testid=project-client]').count()) === 0, 'code: no topbar client')
  await openSettingsPane('Basics')
  check(clean(await page.locator('[data-testid=project-kind-line]').innerText()) === 'Code project', 'Basics: the Kind row reads "Code project"')
  check((await page.locator('[data-testid=project-client-input]').count()) === 0, 'code: no client field')
  await openSettingsPane('Maintenance')
  check((await page.locator('[data-testid=maintenance-engagement-line]').count()) === 0 && (await page.getByRole('button', { name: 'Remove OrgAI files from repository' }).count()) === 1, 'code: Maintenance keeps Remove OrgAI files and has no engagement line')

  // ---- Sidebar grouping, wide ----
  await gotoProjects(page)
  const groups = page.locator('#sidebar [data-testid=nav-client-group]')
  check((await groups.count()) === 2, 'sidebar: two client headers for two clients (case-insensitive merge)', String(await groups.count()))
  const acme = page.locator('#sidebar [data-testid=nav-client-group][data-client="Acme Corp" i]')
  // The header shows the first-seen spelling in the saved order (the sidebar order is stable now), so compare without case.
  check(clean(await acme.innerText()).toLowerCase().startsWith('acme corp (2)'), 'the header reads "<Client> (N)"', clean(await acme.innerText().catch(() => '')))
  check((await acme.getAttribute('aria-expanded')) === 'true', 'headers start expanded')
  check(clean(await page.locator('#sidebar [data-testid=nav-client-code-label]').innerText().catch(() => '')) === 'Code projects', 'code projects sit under the "Code projects" group label')
  const auditRow = page.locator(`#sidebar [data-testid=nav-project][data-name="${AUDIT}"]`)
  const taxRow = page.locator(`#sidebar [data-testid=nav-project][data-name="${TAX}"]`)
  check((await auditRow.isVisible()) && (await taxRow.isVisible()), 'rows under an expanded header are visible')
  await shot('sidebar-grouped-dark')
  const companyOrder = () => groups.evaluateAll((els) => els.map((el) => el.dataset.client))
  const original = await companyOrder()
  await groups.first().press('Alt+ArrowDown')
  const reversed = [...original].reverse()
  check(JSON.stringify(await companyOrder()) === JSON.stringify(reversed) && await auditRow.isVisible() && await taxRow.isVisible(), 'Alt+Down moves the whole company without collapsing it')
  await acme.click()
  // The group folds over --dur-base (.motion-collapse): wait for the rows' state, never a fixed time.
  await auditRow.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {})
  await taxRow.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {})
  check((await acme.getAttribute('aria-expanded')) === 'false' && !(await auditRow.isVisible()) && !(await taxRow.isVisible()), 'collapsing hides the rows and flips aria-expanded')
  await shot('sidebar-collapsed-dark')
  const stored = await page.evaluate(() => localStorage.getItem('orgai.sidebarClientGroups'))
  check(!!stored && stored.includes('acme corp'), 'collapse state is stored in orgai.sidebarClientGroups', String(stored))
  await page.reload()
  await page.waitForSelector('#sidebar', { timeout: 30_000 })
  check((await page.locator('#sidebar [data-testid=nav-client-group][data-client="Acme Corp" i]').getAttribute('aria-expanded')) === 'false', 'collapse state survives a reload')
  check(JSON.stringify(await companyOrder()) === JSON.stringify(reversed), 'company order survives reload')
  const lastHeader = await groups.last().boundingBox()
  const firstHeader = await groups.first().boundingBox()
  await page.mouse.move(lastHeader.x + 20, lastHeader.y + 8)
  await page.mouse.down()
  await page.mouse.move(firstHeader.x + 20, firstHeader.y + 2, { steps: 12 })
  await page.mouse.up()
  check(JSON.stringify(await companyOrder()) === JSON.stringify(original) && await acme.getAttribute('aria-expanded') === 'false', 'dragging a company restores the original order without toggling collapse')
  await page.locator('#sidebar [data-testid=nav-client-group][data-client="Acme Corp" i]').focus()
  await page.keyboard.press('Enter')
  await auditRow.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {})
  check((await page.locator('#sidebar [data-testid=nav-client-group][data-client="Acme Corp" i]').getAttribute('aria-expanded')) === 'true' && (await auditRow.isVisible()), 'Enter on a focused header expands it again')

  // Engagement rows carry a kind mark; code rows do not.
  check((await auditRow.getAttribute('data-kind')) === 'engagement' && (await auditRow.locator('[data-testid=nav-kind-mark]').count()) === 1, 'sidebar: an engagement row has data-kind=engagement and a kind mark')
  check(clean(await auditRow.locator('[data-testid=nav-kind-mark] [role=img]').getAttribute('aria-label')) === 'Engagement', 'sidebar: the kind mark is labelled "Engagement"')
  const codeRow = page.locator(`#sidebar [data-testid=nav-project][data-name="${CODE}"]`)
  check((await codeRow.getAttribute('data-kind')) === null && (await codeRow.locator('[data-testid=nav-kind-mark]').count()) === 0, 'sidebar: a code row has no kind mark')

  // One client plus a code project still shows headers (the engagements are told apart from code).
  await openProject(page, BIRCH)
  await openSettingsPane('Basics')
  const taxClient = await page.locator('[data-testid=project-client-input]').inputValue()
  await page.locator('[data-testid=project-client-input]').fill('Acme Corp')
  await page.locator('[data-testid=project-client-input]').press('Tab')
  await waitForClient('Acme Corp', BIRCH)
  await sleep(300)
  check((await page.locator('#sidebar [data-testid=nav-client-group]').count()) === 0 && clean(await page.locator('#sidebar [data-testid=nav-client-code-label]').innerText().catch(() => '')) === 'Code projects' && (await page.locator('#sidebar nav[aria-label=Engagements] [data-testid=nav-project]').count()) >= 2, 'sidebar: one client plus a code project shows no client header (the Engagements group is flat) and the Code projects label')
  await shot('sidebar-one-client-dark')
  await page.locator('[data-testid=project-client-input]').fill(taxClient)
  await page.locator('[data-testid=project-client-input]').press('Tab')
  await waitForClient(taxClient, BIRCH)
  await sleep(300)
  check((await page.locator('#sidebar [data-testid=nav-client-group]').count()) === 2, 'sidebar: the second client is back, two headers again')

  // ---- Dashboard tile ----
  await gotoProjects(page)
  const tileClient = page.locator(`[data-testid=project-tile][data-name="${AUDIT}"] [data-testid=tile-client]`)
  check(clean(await tileClient.innerText().catch(() => '')) === 'Acme Corp', 'dashboard tile shows the client')
  check((await page.locator(`[data-testid=project-tile][data-name="${CODE}"] [data-testid=tile-client]`).count()) === 0, 'a code tile has no client line')

  // ---- Reference folders in a run: shell card (Allow once and Deny only) and the edit refusal row ----
  const CARD = '[data-testid=decisions] article.decision-card[data-kind="permission"]'
  const startRun = async (text) => {
    await projectTab(page, 'Live').click()
    if (!(await page.locator('.new-run').count())) {
      await page.keyboard.press('Control+t')
      await page.locator('.new-run').waitFor({ timeout: 8000 })
    }
    const ta = page.locator('.composer textarea')
    await ta.waitFor({ timeout: 10_000 })
    await ta.fill(text)
    await page.locator('.composer .btn.primary').click()
  }
  const endRun = async () => {
    const end = page.getByRole('button', { name: 'End session' })
    if (await end.count()) {
      await end.first().click().catch(() => {})
      await sleep(1200)
    }
  }
  for (const [w, h] of [[1600, 1000], [1024, 640]]) {
    const tag = `${w}x${h}`
    await setSize(w, h)
    await setTheme(w > 1024 ? 'dark' : 'light')
    await openProject(page, AUDIT)
    await startRun(`Tidy the client files [mock:reference-shell] ${tag}`)
    const card = page.locator(CARD).first()
    const appeared = await card.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false)
    check(appeared, `${tag}: the reference-folder shell command raises a permission card`)
    if (appeared) {
      const loc = card.locator('[data-testid=perm-location]')
      check((await loc.getAttribute('data-kind')) === 'reference', `${tag}: perm-location has data-kind=reference`)
      check(/^Touches a reference folder \(read only\): /.test(clean(await loc.innerText())), `${tag}: the glance line says "Touches a reference folder (read only)"`, clean(await loc.innerText()))
      check(clean(await card.locator('[data-testid=perm-reference-effect]').innerText().catch(() => '')).includes('only read'), `${tag}: the effect sentence says agents may only read the folder`)
      check((await card.locator('[data-testid=perm-rule-chip]').count()) === 0 && (await card.locator('[data-testid=perm-scope-project]').count()) === 0, `${tag}: no rule chips or project scope sentence`)
      check((await card.getByRole('button', { name: /Always allow|Allow for session/ }).count()) === 0, `${tag}: no Always allow or Allow for session control`)
      check((await card.getByRole('button', { name: 'Allow once', exact: true }).count()) === 1 && (await card.getByRole('button', { name: 'Deny', exact: true }).count()) === 1, `${tag}: Allow once and Deny are offered`)
      await shot(`reference-card-${tag}`)
      await card.getByRole('button', { name: 'Deny', exact: true }).click()
      await sleep(600)
    }
    await endRun()

    await openProject(page, AUDIT)
    await startRun(`Edit the client brief [mock:reference-edit] ${tag}`)
    // One finished report stays on the chart. Select it to read its own transcript.
    await page.locator('.react-flow__node[data-id="mock-reference-report"] .agent-node.state-done').click({ timeout: 15_000 })
    const refused = await page.getByText(/Refused: .* is in a reference folder \(read only\)/).first().waitFor({ state: 'attached', timeout: 15_000 }).then(() => true).catch(() => false)
    check(refused, `${tag}: an edit under a reference folder leaves a "Refused:" harness row`)
    check((await page.locator(CARD).count()) === 0, `${tag}: the edit refusal raises no card`)
    await shot(`reference-refused-${tag}`)
    await endRun()
  }

  // ---- Both sizes, both themes: layout and screenshots ----
  for (const [w, h] of [[1600, 1000], [1024, 640]]) {
    for (const theme of ['dark', 'light']) {
      const tag = `${w}-${theme}`
      await setSize(w, h)
      await setTheme(theme)
      await gotoProjects(page)
      const rail = w < 1180
      const headerCount = await page.locator('#sidebar [data-testid=nav-client-group]').count()
      const dividers = await page.locator('#sidebar hr.ui-nav-divider').count()
      check(rail ? headerCount === 0 && dividers >= 1 : headerCount === 2 && dividers === 0, `${tag}: sidebar ${rail ? 'rail has dividers and no headers' : 'shows client headers'}`, `headers ${headerCount}, dividers ${dividers}`)
      const marks = await page.locator('#sidebar [data-testid=nav-project][data-kind=engagement]').count()
      const codeMarks = await page.locator(`#sidebar [data-testid=nav-project][data-name="${CODE}"][data-kind]`).count()
      check(marks >= 3 && codeMarks === 0, `${tag}: engagement rows are marked in the ${rail ? 'rail' : 'list'}, the code row is not`, `${marks} marked, ${codeMarks} code marked`)
      if (rail) {
        const t = (await page.locator(`#sidebar [data-testid=nav-project][data-name="${AUDIT}"]`).getAttribute('title')) ?? ''
        const lbl = (await page.locator(`#sidebar [data-testid=nav-project][data-name="${AUDIT}"]`).getAttribute('aria-label')) ?? ''
        check(t.startsWith(`${AUDIT} · Engagement`) && /engagement$/.test(lbl), `${tag}: the rail tooltip and name say Engagement`, `${t} | ${lbl}`)
      } else {
        check((await page.locator('#sidebar [data-testid=nav-kind-mark]').first().isVisible()), `${tag}: the kind mark is visible`)
      }
      const tileBox = await page.evaluate((n) => {
        const t = document.querySelector(`[data-testid=project-tile][data-name="${n}"]`)
        const c = t?.querySelector('[data-testid=tile-client]')
        if (!t || !c) return null
        const tr = t.getBoundingClientRect()
        const cr = c.getBoundingClientRect()
        return cr.left >= tr.left - 1 && cr.right <= tr.right + 1 && cr.height > 0
      }, AUDIT)
      check(tileBox === true, `${tag}: tile client line sits inside its tile`)
      await shot(`dashboard-${tag}`)

      await page.locator('[data-testid=new-project]').click()
      const form = page.locator('[data-testid=new-project-dialog] form')
      await form.waitFor()
      await sleep(300)
      await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=engagement] input[type=radio]'), 'the Engagement kind')
      await form.locator('[data-testid=new-project-ref-input]').fill(refFolder)
      await form.locator('[data-testid=new-project-ref-add]').click()
      await sleep(200)
      const fit = await page.evaluate(() => {
        const d = document.querySelector('[data-testid=new-project-dialog]')
        const f = d?.querySelector('form')
        const submit = f?.querySelector('button[type=submit]')
        const sr = submit?.getBoundingClientRect()
        return { overflowX: (f?.scrollWidth ?? 0) > (f?.clientWidth ?? 0) + 1, submitInView: !!sr && sr.bottom <= window.innerHeight + 1 && sr.top >= 0, scrollable: !!d && [d, ...d.querySelectorAll('*')].some((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1) }
      })
      check(!fit.overflowX, `${tag}: the engagement form has no horizontal overflow`)
      check(fit.submitInView || fit.scrollable, `${tag}: the submit is reachable (in view or the dialog scrolls)`, JSON.stringify(fit))
      await shot(`new-engagement-${tag}`)
      await page.keyboard.press('Escape')
      await form.waitFor({ state: 'hidden' }).catch(() => {})

      if (!rail) await openProject(page, AUDIT)
      else await page.locator(`#sidebar [data-testid=nav-project][data-name="${AUDIT}"]`).first().click()
      await page.waitForSelector('[data-testid=dashboard]', { state: 'detached', timeout: 10_000 })
      const topbar = await page.evaluate(() => {
        const c = document.querySelector('[data-testid=project-client]')
        const bar = document.querySelector('main .ui-top')
        if (!c || !bar) return null
        const cr = c.getBoundingClientRect()
        const br = bar.getBoundingClientRect()
        return { inside: cr.right <= br.right + 1 && cr.left >= br.left - 1, h: cr.height }
      })
      check(!!topbar && topbar.inside && topbar.h > 0, `${tag}: the topbar client is inside the topbar`, JSON.stringify(topbar))
      await openSettingsPane('Permissions')
      await openSummary()
      await shot(`settings-permissions-${tag}`)
      const shiftN = await windowShift(page)
      check(shiftN.ok, `${tag}: no window shift in Permissions`, JSON.stringify(shiftN))
    }
  }

  // ---- The sidebar name opens Home, a run row opens that run (an engagement and a code project, a live run present). ----
  await setSize(1600, 1000)
  await setTheme('dark')
  const nameRow = (n) => page.locator(`#sidebar [data-testid=nav-project][data-name="${n}"]`).first()
  const navTab = (id) => page.locator(`[data-testid=tab-${id}]`).first().getAttribute('aria-selected')
  const auditPid = (await findProject(page, AUDIT)).id
  await page.evaluate((id) => window.orgai.runs.start({ projectId: id, prompt: 'Sidebar navigation probe' }), auditPid)
  await page.locator(`#sidebar [data-testid=nav-run]`).first().waitFor({ state: 'attached', timeout: t(15_000) })
  await nameRow(CODE).click()
  check(await until(async () => (await page.locator('[data-testid=project-home]').count()) === 1, 10_000), 'sidebar: the code project name opens its Home')
  await nameRow(AUDIT).click()
  check(await until(async () => (await page.locator('[data-testid=engagement-home]').count()) === 1 && (await navTab('home')) === 'true', 10_000), 'sidebar: the engagement name opens its Home although a run is live')
  await sleep(500)
  check((await page.locator('[data-testid=engagement-home]').count()) === 1, 'sidebar: Home stays shown once the project has settled')
  await page.locator('#sidebar [data-testid=nav-run]').first().click()
  check(await until(async () => (await page.locator('[data-testid=engagement-home]').count()) === 0 && (await navTab('live')) === 'true', 10_000), 'sidebar: a run row opens that run, not Home')
  await nameRow(AUDIT).focus()
  await page.keyboard.press('Enter')
  check(await until(async () => (await page.locator('[data-testid=engagement-home]').count()) === 1, 10_000), 'sidebar: Enter on the engagement name opens Home from a run')
  await page.evaluate(async () => {
    for (const r of await window.orgai.runs.listLive()) await window.orgai.runs.stop(r.id)
  })
  await sleep(800)

  // ---- Home tab of an engagement (UI overhaul; the shared block is e2e/home-checks.mjs). Last, because it starts a run. ----
  await nameRow(AUDIT).click()
  await sleep(500)
  await engagementHomeChecks({ app, page, shot, name: AUDIT, client: 'Acme Corp', refFolderName: path.basename(refFolder) })
} catch (e) {
  check(false, 'script ran to the end', e.stack ?? e.message)
  await shot('failure').catch(() => {})
} finally {
  await app.close().catch(() => {})
  fs.rmSync(base, { recursive: true, force: true })
  finish('engagement')
}
