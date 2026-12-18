// Token-free. Mock adapter, temp ORGAI_DATA_DIR. The sidebar's two fixed project groups (Code projects, Engagements),
// their empty lines, and reordering inside a group (app redesign F6, docs/design/app-design-system/pages/Shell.md "Sidebar
// drag and reorder"): Alt+Down / Alt+Up on a focused row with the polite live region, the row keeping focus, a row never
// leaving its group, the project menu's Move up / Move down, the pointer drag (a click still opens, Escape cancels, a drop
// outside the group returns the row), the order surviving a reload, and the 56 px rail. Run at 1600x1000 and 1024x640.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, checkRadio, cleanup, createProject, deleteProject, findProject, finish, gotoProjects, launch, makeFixtureRepo, openProjectForm, pickSetup, sleep, t, until } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-sborder-'))
const repoA = path.join(base, 'order-a')
const repoB = path.join(base, 'order-b')
const wfE = path.join(base, 'order-engagement')
fs.mkdirSync(wfE, { recursive: true })
makeFixtureRepo('sba', { at: repoA })
makeFixtureRepo('sbb', { at: repoB })
const A = 'E2E Order A (orgai test)'
const B = 'E2E Order B (orgai test)'
const E = 'E2E Order Acme (orgai test)'

const { app, page, shot } = await launch({ shotPrefix: 'sidebar-order' })
page.setDefaultTimeout(8000)

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
const setSize = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await page.waitForFunction((cw) => Math.abs(window.innerWidth - cw) <= 1, w, { timeout: 10_000 }).catch(() => {})
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await sleep(500)
}
const row = (name) => page.locator(`#sidebar [data-testid=nav-project][data-name="${name}"]`).first()
const names = (group) => page.$$eval(`#sidebar nav[aria-label="${group}"] [data-testid=nav-project]`, (els) => els.map((e) => e.getAttribute('data-name')))
const live = async () => clean(await page.locator('[data-testid=sidebar-live]').innerText())
const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-name') ?? '')
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('orgai.sidebarOrder') ?? 'null'))

/** The engagement form (kind card, name, working folder). Setup interview off (token-free). */
async function createEngagement({ name, dir }) {
  await gotoProjects(page)
  const form = await openProjectForm(page)
  await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=engagement] input[type=radio]'), 'the Engagement kind')
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByLabel('Working folder', { exact: true }).fill(dir)
  await pickSetup(form, true)
  await form.getByRole('button', { name: 'Create project', exact: true }).click()
  await page.waitForSelector('[data-testid=dashboard]', { state: 'detached', timeout: t(60_000) })
  return findProject(page, name)
}

/** A real mouse drag of a row: press on it, move through `points` (page coordinates), then leave the button down or release. */
async function dragRow(name, toY, { release = true, toX } = {}) {
  const box = await row(name).boundingBox()
  const x = box.x + Math.min(60, box.width / 2)
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  const steps = 8
  for (let i = 1; i <= steps; i++) await page.mouse.move(toX ?? x, y + ((toY - y) * i) / steps)
  await sleep(250)
  if (release) await page.mouse.up()
}

try {
  await setSize(1600, 1000)

  // ---- Both groups always show; an empty one says so and offers its button ----
  check((await page.locator('#sidebar nav[aria-label="Code projects"]').count()) === 1 && (await page.locator('#sidebar nav[aria-label="Engagements"]').count()) === 1, 'both project groups show with no projects')
  check(clean(await page.locator('#sidebar nav[aria-label="Code projects"]').innerText()).includes('No code projects yet.') && (await page.locator('[data-testid=nav-empty-new-project]').count()) === 1, 'an empty Code projects group says "No code projects yet." with a New code project button')
  check(clean(await page.locator('#sidebar nav[aria-label="Engagements"]').innerText()).includes('No engagements yet.') && (await page.locator('[data-testid=nav-empty-new-engagement]').count()) === 1, 'an empty Engagements group says "No engagements yet." with a New engagement button')
  check((await page.locator('[data-testid=nav-new-project]').getAttribute('aria-label')) === 'New code project' && (await page.locator('[data-testid=nav-new-engagement]').getAttribute('aria-label')) === 'New engagement', 'the group + buttons are named New code project and New engagement')
  check(clean(await page.locator('[data-testid=nav-client-code-label]').innerText()) === 'Code projects' && (await page.locator('#sidebar nav[aria-label="Engagements"] .ui-nav-label').getAttribute('title')) === 'Client work: documents and notes, not code changes', 'the group labels read Code projects and Engagements (with its plain-words title)')

  // ---- First launch: the + beside a group shows the form on that kind and puts the cursor in it (Daily review M1) ----
  const kindState = () =>
    page.evaluate(() => {
      const a = document.activeElement
      const chosen = [...document.querySelectorAll('[data-testid=dashboard] [data-testid=project-kind-option]')].find((l) => l.querySelector('input')?.checked)
      return { chosen: chosen?.getAttribute('data-kind') ?? '', focusKind: a?.closest?.('[data-testid=project-kind-option]')?.getAttribute('data-kind') ?? '', focusIn: !!a?.closest?.('[data-testid=new-project-form]') }
    })
  await page.locator('[data-testid=nav-new-engagement]').click()
  check(await until(async () => (await kindState()).focusKind === 'engagement', 4000, 100), 'first launch: the + beside Engagements chooses the Engagement tile and puts focus on it', JSON.stringify(await kindState()))
  check((await kindState()).chosen === 'engagement', 'first launch: the Engagement tile is checked after that press')
  await page.locator('[data-testid=nav-new-project]').click()
  check(await until(async () => (await kindState()).focusKind === 'code', 4000, 100), 'first launch: the + beside Code projects chooses the Code project tile and puts focus on it', JSON.stringify(await kindState()))
  check((await kindState()).chosen === 'code', 'first launch: the Code project tile is checked after that press')
  await page.locator('[data-testid=nav-empty-new-engagement]').click()
  check(await until(async () => (await kindState()).focusKind === 'engagement', 4000, 100), 'first launch: the "New engagement" link under the empty group does the same')
  check(clean(await page.locator('[data-testid=dashboard-live]').innerText().catch(() => '')).includes('Engagement chosen'), 'first launch: the press is announced ("Engagement chosen")')

  // ---- Projects: a new project lands first in its group ----
  const a = await createProject(page, { mode: 'existing', path: repoA, name: A })
  const b = await createProject(page, { mode: 'existing', path: repoB, name: B })
  check(!!a && !!b, 'two code projects created')
  const e = await createEngagement({ name: E, dir: wfE })
  check(!!e, 'an engagement created')
  await gotoProjects(page)
  await until(async () => (await names('Code projects')).length === 2 && (await names('Engagements')).length === 1, 8000)
  check(sameList(await names('Code projects'), [B, A]), 'a new project lands first in its group', JSON.stringify(await names('Code projects')))
  check(sameList(await names('Engagements'), [E]) && (await row(E).getAttribute('data-kind')) === 'engagement', 'the engagement sits in the Engagements group only')
  const s0 = await saved()
  check(!!s0 && s0.v === 1 && sameList(s0.code, [B, A].map((n) => (n === A ? a.id : b.id))) && sameList(s0.engagement, [e.id]), 'the order on screen is saved once (orgai.sidebarOrder)', JSON.stringify(s0))
  await shot('groups-dark')

  // ---- P11: the + beside each group opens New project on that group's kind (code first: the last kind used is engagement) ----
  for (const [plus, kind] of [['nav-new-project', 'code'], ['nav-new-engagement', 'engagement']]) {
    const opener = page.locator(`#sidebar [data-testid=${plus}]`)
    await opener.press('Enter')
    const form = page.locator('[data-testid=new-project-dialog] [data-testid=new-project-form]')
    await form.waitFor({ timeout: t(10_000) })
    const code = kind === 'code'
    const title = code ? 'New project' : 'New engagement'
    check(await until(() => page.getByRole('dialog', { name: title, exact: true }).isVisible(), 3000), `${plus} opens ${title}`)
    check(await form.locator('[data-testid=project-kind]').count() === 0, `${title} skips the kind choice`)
    const source = form.getByRole('radiogroup', { name: 'Project type' })
    const client = form.locator('[data-testid=new-project-client]')
    check((await source.isVisible()) === code && (await client.isVisible()) !== code, `${title} shows only relevant fields`)
    const first = code ? source.locator('input:checked') : form.getByLabel('Name', { exact: true })
    check(await until(() => first.evaluate((el) => el === document.activeElement), 3000, 100), `${title} focuses the first field`)
    await shot(`create-${kind}`)
    await page.keyboard.press('Escape')
    check(await until(() => opener.evaluate((el) => el === document.activeElement), 3000), `${title} returns focus to its opener`)
    if (!code) {
      await page.getByTestId('new-project').press('Enter')
      await form.getByTestId('project-kind').waitFor({ timeout: t(5000) })
      await page.keyboard.press('Escape')
    }
    await form.waitFor({ state: 'detached', timeout: t(5000) })
  }
  check((await names('Code projects')).length === 2 && (await names('Engagements')).length === 1, 'closing the New project dialog creates nothing')

  // ---- Keyboard: Alt+Down moves the row, keeps focus, says so ----
  await row(B).focus()
  check((await row(B).getAttribute('aria-keyshortcuts')) === 'Alt+ArrowUp Alt+ArrowDown', 'a project row advertises Alt+ArrowUp / Alt+ArrowDown')
  await page.keyboard.press('Alt+ArrowDown')
  await until(async () => sameList(await names('Code projects'), [A, B]), 3000)
  check(sameList(await names('Code projects'), [A, B]), 'Alt+Down moves the row down one place', JSON.stringify(await names('Code projects')))
  check((await live()) === `Moved ${B} down. Position 2 of 2 in Code projects.`, 'the live region says where it went', await live())
  check((await focused()) === B, 'the moved row keeps focus', await focused())
  await page.keyboard.press('Alt+ArrowDown')
  check((await live()) === 'Already last in Code projects.' && sameList(await names('Code projects'), [A, B]), 'at the end it says "Already last in Code projects."', await live())
  await row(E).focus()
  await page.keyboard.press('Alt+ArrowUp')
  check((await live()) === 'Already first in Engagements.', 'an engagement at the top of its group says "Already first in Engagements."', await live())
  await page.keyboard.press('Alt+ArrowDown')
  check(sameList(await names('Code projects'), [A, B]) && sameList(await names('Engagements'), [E]), 'a row never leaves its group', JSON.stringify([await names('Code projects'), await names('Engagements')]))

  // ---- The project menu: Move up / Move down with their shortcuts, disabled at the ends ----
  await row(A).focus()
  await page.keyboard.press('Shift+F10')
  const menu = page.locator('[data-testid=nav-project-menu][role=menu]')
  await menu.waitFor()
  check((await page.locator('[data-testid=nav-project-menu-move-up]').getAttribute('aria-disabled')) === 'true', 'Move up is disabled on the first row')
  const down = page.locator('[data-testid=nav-project-menu-move-down]')
  check(/Alt\+Down/.test(await down.innerText()) && (await down.getAttribute('aria-disabled')) === null, 'Move down shows Alt+Down and is enabled')
  await down.click()
  await until(async () => sameList(await names('Code projects'), [B, A]), 3000)
  check(sameList(await names('Code projects'), [B, A]) && (await live()) === `Moved ${A} down. Position 2 of 2 in Code projects.`, 'the menu\'s Move down moves the row and says so', `${JSON.stringify(await names('Code projects'))} ${await live()}`)
  check((await focused()) === A, 'focus is on the moved row after the menu closes', await focused())

  // ---- Pointer drag ----
  await gotoProjects(page)
  // A plain click (no travel) still opens the project.
  await row(A).click()
  await page.waitForSelector('[data-testid=dashboard]', { state: 'detached', timeout: t(10_000) })
  check(true, 'a plain click on a row still opens the project')
  await gotoProjects(page)
  const rb = await row(B).boundingBox()
  // Escape cancels: the row returns and nothing is saved.
  const before = await saved()
  await dragRow(A, rb.y - 6, { release: false })
  check((await page.locator('#sidebar[data-dragging=true]').count()) === 1 && (await page.locator('#sidebar .motion-reorder-item[data-dragging=true]').count()) === 1, 'while dragging, the sidebar and the row carry data-dragging')
  check((await page.locator('#sidebar .ui-dropline[data-visible=true]').count()) === 1, 'a drop line shows where the row will land')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await sleep(300)
  check(sameList(await names('Code projects'), [B, A]) && sameList(await saved(), before) && (await page.locator('#sidebar[data-dragging]').count()) === 0, 'Escape during a drag cancels it: the order and the saved order are unchanged', JSON.stringify(await names('Code projects')))
  check((await live()) === 'Move cancelled.' && (await page.locator('[data-testid=dashboard]').count()) === 1, 'Escape says so, and the click that follows the drag does not open the project', await live())
  // Dropped below the group's rows (on the Engagements area): the row returns.
  const eb = await row(E).boundingBox()
  await dragRow(A, eb.y + eb.height / 2)
  await sleep(300)
  check(sameList(await names('Code projects'), [B, A]) && sameList(await names('Engagements'), [E]) && sameList(await saved(), before), 'dropping outside the group returns the row', JSON.stringify([await names('Code projects'), await names('Engagements')]))
  // A real reorder: A above B.
  await gotoProjects(page)
  const rb2 = await row(B).boundingBox()
  await dragRow(A, rb2.y + 4)
  await until(async () => sameList(await names('Code projects'), [A, B]), 3000)
  check(sameList(await names('Code projects'), [A, B]), 'dragging a row over its neighbour reorders the group', JSON.stringify(await names('Code projects')))
  check((await live()) === `Moved ${A} up. Position 1 of 2 in Code projects.`, 'the drop is announced', await live())
  check((await page.locator('[data-testid=dashboard]').count()) === 1, 'the click after a drag did not open the project')
  check((await page.locator('#sidebar .motion-reorder-item[data-dragging]').count()) === 0 && (await page.locator('#sidebar .ui-dropline[data-visible=true]').count()) === 0, 'the drag leaves no lifted row or drop line behind')
  await shot('after-drag-dark')

  // ---- The order survives a reload ----
  await page.reload()
  await page.waitForSelector('#sidebar', { timeout: t(30_000) })
  await page.locator('#sidebar [data-testid=nav-project]').first().waitFor()
  check(sameList(await names('Code projects'), [A, B]), 'the order survives a reload', JSON.stringify(await names('Code projects')))
  // A later save of a project (its updatedAt moves it to the top of the store's list) does not reshuffle the sidebar.
  await page.evaluate(async (id) => {
    const list = await window.orgai.projects.list()
    const p = list.find((x) => x.id === id)
    if (p) await window.orgai.projects.save({ ...p, description: `${p.description ?? ''}.` })
  }, b.id)
  await sleep(800)
  check(sameList(await names('Code projects'), [A, B]), 'saving a project does not reshuffle the sidebar', JSON.stringify(await names('Code projects')))

  // ---- Light theme and the rail ----
  await page.evaluate(async () => {
    const s = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, theme: 'light' } })
  })
  await sleep(500)
  await shot('groups-light')
  await setSize(1024, 640)
  check((await page.locator('#sidebar').getAttribute('data-collapsed')) === 'true', 'at 1024 px the sidebar is the rail')
  check((await page.locator('#sidebar [data-testid=nav-new-project]').count()) === 1 && (await page.locator('#sidebar .ui-nav-label').count()) === 0 && (await page.locator('#sidebar .ui-nav-divider').count()) >= 1, 'the rail has one + , no group labels and a divider between the groups')
  await row(A).focus()
  await page.keyboard.press('Alt+ArrowDown')
  await until(async () => sameList(await names('Code projects'), [B, A]), 3000)
  check(sameList(await names('Code projects'), [B, A]) && (await live()) === `Moved ${A} down. Position 2 of 2 in Code projects.` && (await focused()) === A, 'Alt+Down works in the rail too', `${JSON.stringify(await names('Code projects'))} ${await live()}`)
  // Drag is off in the rail.
  const rbr = await row(B).boundingBox()
  await dragRow(A, rbr.y - 6, { release: false })
  check((await page.locator('#sidebar[data-dragging]').count()) === 0, 'drag is off in the rail')
  await page.mouse.up()
  await gotoProjects(page)
  await page.locator('[data-testid=nav-new-project]').click()
  // The menu body mounts when the popover opens: wait for it rather than reading the count in the same tick.
  await page.locator('[data-testid=nav-new-project-code]').waitFor({ state: 'visible', timeout: t(5_000) }).catch(() => {})
  check((await page.locator('[data-testid=nav-new-project-code]').count()) === 1 && (await page.locator('[data-testid=nav-new-project-engagement]').count()) === 1, 'the rail + opens a small menu with New code project and New engagement')
  await page.getByTestId('nav-new-project-engagement').click()
  await page.getByRole('dialog', { name: 'New engagement' }).getByTestId('new-project-client').waitFor()
  await shot('rail-engagement-light')
  await page.keyboard.press('Escape')
  await page.getByTestId('new-project-form').waitFor({ state: 'detached' })
  await shot('rail-light')
  await setSize(1600, 1000)
  for (const [name, label, folder] of [[A, 'Delete project', repoA], [E, 'Delete engagement', wfE]]) {
    const dialog = page.getByRole('dialog', { name })
    const startDelete = async () => {
      await row(name).click({ button: 'right' })
      await page.getByTestId('nav-project-menu-delete').click()
      await dialog.waitFor({ state: 'visible' })
    }
    await startDelete()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    check(await row(name).isVisible(), label + ' can be cancelled')
    await startDelete()
    await dialog.getByRole('button', { name: label, exact: true }).click()
    await row(name).waitFor({ state: 'detached' })
    await dialog.waitFor({ state: 'hidden' })
    check(fs.existsSync(folder) && await row(B).isVisible(), label + ' keeps the folder and unrelated project')
  }
} catch (err) {
  check(false, 'the sidebar order flow ran without throwing', err.stack ?? String(err))
  await shot('error').catch(() => {})
} finally {
  await setSize(1600, 1000).catch(() => {})
  await deleteProject(page, A).catch(() => {})
  await deleteProject(page, B).catch(() => {})
  await cleanup(app, page, E)
  fs.rmSync(base, { recursive: true, force: true })
}
finish('e2e/sidebar-order')
