// Token-free. Mock adapter, temp ORGAI_DATA_DIR. The Knowledge tab's List view, detail pane, note dialog and live
// updates (docs/design/knowledge.md sections 1-4, 6, 11): the tab only on engagements, the empty state, a
// [mock:knowledge] work run filling the list, groups and provenance, search, the detail pane (facts, related,
// history), inline fact edits, retire / restore / delete, notes from the tab, the History run link, a live write
// arriving while filtered ("Show new"), the keyboard pass at 1024x640 and both sizes and themes without page scroll.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TMP, check, checkRadio, createProject, deleteProject, findProject, finish, gotoProjects, launch, makeFixtureRepo, openProject, openProjectForm, projectTab, removeFixture, sleep, windowShift, pickSetup, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-knowledge-'))
const wf = path.join(base, 'acme-review')
fs.mkdirSync(wf, { recursive: true })
const codeRepo = makeFixtureRepo('knowledge-code')

const ENG = 'E2E Knowledge Acme (orgai test)'
const CODE = 'E2E Knowledge code (orgai test)'

const { app, page, shot } = await launch({ shotPrefix: 'knowledge' })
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
  await sleep(400)
}
const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
const until = async (fn, ms = 10_000) => {
  const end = Date.now() + t(ms)
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      /* keep polling */
    }
    await sleep(200)
  }
  return false
}
const noPageScroll = () => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight }))
const fitsWindow = async (what) => {
  const o = await noPageScroll()
  check(o.sw <= o.cw && o.sh <= o.ch + 1, `${what}: the page does not scroll`, JSON.stringify(o))
}
const active = () =>
  page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return 'body'
    const t = el.getAttribute('data-testid')
    const role = el.getAttribute('role')
    return `${el.tagName.toLowerCase()}${t ? `[${t}]` : ''}${role ? `{${role}}` : ''}${el.id ? `#${el.id}` : ''}${el.getAttribute('aria-label') ? `(${el.getAttribute('aria-label')})` : ''}`
  })
const status = async () => clean(await page.locator('[data-testid=knowledge-status]').innerText())
/** The bold lead of the context-row sentence: "5 items", or "3 of 5 items" while filtered. */
const lead = async () => clean(await page.locator('[data-testid=knowledge-count] b').innerText())
/** The details card (head with Edit / Retire, and the body). */
const card = page.locator('[data-testid=knowledge-detail]')
/** "Show retired" lives in the context row's More filters popover. */
const toggleRetired = async () => {
  const panel = page.locator('[data-testid=knowledge-filters-more-panel]')
  if (!(await panel.evaluate((el) => el.matches(':popover-open')).catch(() => false))) await page.locator('[data-testid=knowledge-filters-more]').click()
  await page.locator('[data-testid=knowledge-show-retired]').click()
  await page.keyboard.press('Escape')
  await until(async () => !(await panel.evaluate((el) => el.matches(':popover-open')).catch(() => false)))
}
const pickKind = (kind) => page.locator('select[data-testid=knowledge-kind]').selectOption(kind)
const statusIs = (text, ms = 6000) => until(async () => (await status()) === text, ms)
/** After a filter change: let the 150 ms search debounce and the 400 ms count-line announcement pass. */
const settle = () => sleep(700)
const graph = (id) => page.evaluate((pid) => window.orgai.knowledge.get(pid), id)
const nodeNamed = async (id, name) => (await graph(id)).nodes.find((n) => n.name === name)
const openKnowledge = async () => {
  await page.locator('[data-testid=tab-knowledge]').click()
  await page.locator('[data-testid=knowledge-view]').waitFor({ state: 'visible' })
}
const row = (name) => page.locator('[data-testid=knowledge-row]', { has: page.locator(`[data-testid=knowledge-row-name]`, { hasText: name }) }).first()
const openRow = async (name) => {
  await row(name).click()
  await page.waitForFunction((n) => document.activeElement?.id === 'knowledge-detail-heading' && (document.querySelector('[data-testid=knowledge-detail-name]')?.textContent ?? '').includes(n), name, { timeout: 8000 })
}
const todayText = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** Create an engagement through the form with the setup interview off. */
async function createEngagement({ name, client, dir }) {
  await gotoProjects(page)
  const form = await openProjectForm(page)
  await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=engagement] input[type=radio]'), 'the Engagement kind')
  await form.getByLabel('Name', { exact: true }).fill(name)
  if (client) await form.locator('[data-testid=new-project-client]').fill(client)
  await form.getByLabel('Working folder', { exact: true }).fill(dir)
  await pickSetup(form, true)
  await form.getByRole('button', { name: 'Create project', exact: true }).click()
  await page.waitForSelector('[data-testid=dashboard]', { state: 'detached', timeout: 60_000 })
  return findProject(page, name)
}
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

try {
  await setSize(1600, 1000)
  await setTheme('dark')

  // ======== 1. Placement ========
  const eng = await createEngagement({ name: ENG, client: 'Acme Corp', dir: wf })
  check(!!eng && eng.kind === 'engagement', 'engagement created')
  check((await page.locator('[data-testid=tab-knowledge]').count()) === 1, 'the engagement has a Knowledge tab')
  const code = await createProject(page, { mode: 'existing', path: codeRepo, name: CODE })
  check(!!code, 'code project created')
  check((await page.locator('[data-testid=tab-knowledge]').count()) === 0, 'a code project has no Knowledge tab')
  await page.locator('[data-testid=nav-assistant][data-id=quick]').click()
  await sleep(400)
  check((await page.locator('[data-testid=tab-knowledge]').count()) === 0, 'the Chat assistant has no Knowledge tab')

  // ======== 2. Empty state, then the mock run fills the list ========
  await openProject(page, ENG)
  await openKnowledge()
  await page.locator('[data-testid=knowledge-empty]').waitFor({ state: 'visible' })
  check(/Nothing recorded yet/.test(await page.locator('[data-testid=knowledge-empty]').innerText()), 'before any run the tab shows "Nothing recorded yet"')
  check((await page.locator('[data-testid=knowledge-context] [data-testid=knowledge-add-note]').count()) === 1, 'the context row offers Add a note')
  check((await page.locator('[data-testid=knowledge-empty] button').count()) === 0, 'the empty line is one muted line (no buttons of its own)')
  await fitsWindow('empty Knowledge (1600x1000 dark)')
  await shot('empty')

  await startRun('Summarise the kickoff [mock:knowledge]')
  // The mock root records 4 items and 1 note before the default script goes on (which may raise a card): wait for the data.
  check(await until(async () => (await graph(eng.id)).nodes.length === 4 && (await page.evaluate((id) => window.orgai.engagement.listNotes(id), eng.id)).length === 1, 60_000), 'the [mock:knowledge] run recorded 4 items and 1 note', `${(await graph(eng.id)).nodes.length} nodes; run tab: ${clean(await page.locator('.run-tab[aria-selected=true]').first().innerText().catch(() => ''))}`)
  // The root's last knowledge step retires Acme Corp's fact; wait for it so no late push lands during the checks below.
  check(await until(async () => (await nodeNamed(eng.id, 'Acme Corp'))?.facts.some((f) => f.retired), 30_000), 'the root retired "Fiscal year ends in March"', JSON.stringify((await nodeNamed(eng.id, 'Acme Corp'))?.facts))
  check(await until(async () => /Idle|Needs you/.test(await page.locator('.run-tab[aria-selected=true]').first().innerText().catch(() => '')), 60_000), 'the run is Idle or waiting on a card afterwards', clean(await page.locator('.run-tab[aria-selected=true]').first().innerText().catch(() => '')))
  const rootRole = (eng.roles ?? []).find((r) => r.reportsTo == null)?.name ?? ''
  check(!!rootRole, 'the root role name is known', JSON.stringify((eng.roles ?? []).map((r) => [r.name, r.reportsTo])))

  await openKnowledge()
  await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible', timeout: 15_000 })
  check(await until(async () => (await page.locator('[data-testid=knowledge-row]').count()) === 5), 'five rows: four items and the note', String(await page.locator('[data-testid=knowledge-row]').count()))
  const rowKinds = await page.locator('[data-testid=knowledge-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-kind')).sort())
  check(JSON.stringify(rowKinds) === JSON.stringify(['decision', 'note', 'organisation', 'person', 'risk']), 'one flat list of the five items (no kind groups)', JSON.stringify(rowKinds))
  check((await page.locator('[data-testid=knowledge-list] [role=group], [data-testid=knowledge-list] h2').count()) === 0, 'the list has no group headings')
  check((await lead()) === '5 items', 'the context sentence leads with "5 items"', await lead())
  check(/^5 items · \d+ links? · 5 added this week$/.test(clean(await page.locator('[data-testid=knowledge-count]').innerText())), 'the sentence says the items, the links and the week\'s additions', clean(await page.locator('[data-testid=knowledge-count]').innerText()))
  const prov = clean(await row('Jane Doe').locator('[data-testid=knowledge-row-prov]').innerText())
  check(new RegExp(`^Person · ${rootRole.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · \\d+ links?$`).test(prov), `Jane Doe's meta reads "Person · ${rootRole} · N links"`, prov)
  check(/^(now|\d+[mh])$/.test(clean(await row('Jane Doe').locator('.knowledge-row-age').innerText())), 'the row shows its age at the right', clean(await row('Jane Doe').locator('.knowledge-row-age').innerText()))
  const kindOpts = await page.locator('select[data-testid=knowledge-kind] option').evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()))
  check(JSON.stringify(kindOpts) === JSON.stringify(['All kinds', 'People · 1', 'Organisations · 1', 'Decisions · 1', 'Risks · 1', 'Notes · 1']), 'the Kind select lists the kinds with counts', JSON.stringify(kindOpts))
  const origin = (o) => page.locator(`[data-testid=knowledge-origin][data-origin=${o}]`)
  const originLabels = await page.locator('[data-testid=knowledge-origin]').evaluateAll((els) => els.map((e) => e.textContent.trim()))
  check(JSON.stringify(originLabels) === JSON.stringify(['Everyone', 'You', 'Team']), 'the origin chips read Everyone, You, Team', JSON.stringify(originLabels))
  check((await origin('all').getAttribute('aria-pressed')) === 'true', '"Recorded by" starts on Everyone')
  await origin('agent').click()
  check(await until(async () => (await origin('agent').getAttribute('aria-pressed')) === 'true' && (await origin('all').getAttribute('aria-pressed')) === 'false' && (await page.locator('[data-testid=knowledge-row]').count()) === 5), 'Team keeps the five rows the team recorded', String(await page.locator('[data-testid=knowledge-row]').count()))
  await origin('user').click()
  check(await until(async () => (await page.locator('[data-testid=knowledge-row]').count()) === 0), 'You shows none of them')
  await origin('all').click()
  check(await until(async () => (await page.locator('[data-testid=knowledge-row]').count()) === 5), 'Everyone shows all five again')
  check((await page.locator('[data-testid=knowledge-row] [data-testid=knowledge-kind-mark]').count()) === 5, 'rows carry their kind mark')
  check((await page.locator('[data-testid=knowledge-limit]').count()) === 0, 'a small graph shows no "most connected" note')
  // The line is real data: it shows only while a run of this project is working, and its count is what that run recorded.
  const liveLine = page.locator('[data-testid=knowledge-live]')
  const liveText = (await liveLine.count()) ? clean(await liveLine.innerText()) : ''
  check(liveText === '' || /^The team is working( · \d+ recorded in the current runs?)?$/.test(liveText), 'the "team is working" line is absent or reads from real run data', liveText)
  if (liveText) {
    const anim = () => page.locator('[data-testid=knowledge-live] .ui-dot').evaluate((el) => getComputedStyle(el, '::after').animationName)
    check((await anim()) !== 'none', 'the working dot pulses with motion on', await anim())
    await page.evaluate(() => document.documentElement.setAttribute('data-reduce-motion', 'on'))
    check((await anim()) === 'none', 'and is still under reduced motion', await anim())
    await page.evaluate(() => document.documentElement.removeAttribute('data-reduce-motion'))
  }
  await fitsWindow('Knowledge list (1600x1000 dark)')
  await shot('list-1600-dark')

  // ======== 3. Search ========
  const search = page.locator('[data-testid=knowledge-search]')
  await search.fill('Acme')
  // Acme Corp by name, Jane Doe by her summary ("... at Acme Corp"), the risk by its fact; the decision and the note do not match.
  check(await until(async () => (await lead()) === '3 of 5 items'), 'search "Acme" gives "3 of 5 items"', await lead())
  const found = await page.locator('[data-testid=knowledge-row-name]').evaluateAll((els) => els.map((e) => e.textContent))
  check(found.includes('Acme Corp') && found.includes('Legacy export format undocumented') && !found.includes('Migrate billing to Stripe'), 'Acme Corp (by name) and the risk (by its fact) match; the decision does not (groups keep their order)', JSON.stringify(found))
  check(await statusIs('3 of 5 items'), 'the count line is spoken after the search', await status())
  check((await page.locator('[data-testid=knowledge-search-clear]').count()) === 1, 'a Clear button shows while the search has text')
  await search.focus()
  await page.keyboard.press('Escape')
  check(await until(async () => (await lead()) === '5 items'), 'Esc clears the search')
  check((await active()).includes('knowledge-search'), 'Esc keeps focus in the search box', await active())
  await settle()
  await search.fill('zzzz')
  await page.locator('[data-testid=knowledge-empty-filter]').waitFor({ state: 'visible' })
  check(/No items match zzzz\./.test(await page.locator('[data-testid=knowledge-empty-filter]').innerText()), 'no match shows "No items match zzzz."')
  await page.locator('[data-testid=knowledge-clear-filters]').click()
  await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })
  check((await search.inputValue()) === '', '"Clear search" empties the box')
  await settle()
  await pickKind('person')
  check(await until(async () => (await page.locator('[data-testid=knowledge-row]').count()) === 1), 'Kind: People filters to one row')
  check(await statusIs('1 of 5 items'), 'the count line is spoken after a kind', await status())
  await pickKind('')
  check(await until(async () => (await page.locator('[data-testid=knowledge-row]').count()) === 5), '"All kinds" resets the kind filter')
  await settle()

  // ======== 4. Detail pane ========
  await openRow('Jane Doe')
  const detail = page.locator('[data-testid=knowledge-detail-body]')
  check((await detail.getAttribute('data-id')) === (await nodeNamed(eng.id, 'Jane Doe'))?.id, 'the pane shows Jane Doe')
  const factTexts = await detail.locator('[data-testid=knowledge-fact-input]').evaluateAll((els) => els.map((e) => e.value))
  check(JSON.stringify(factTexts) === JSON.stringify(['Role: CFO', 'Prefers written summaries before meetings']), "Jane Doe's two facts", JSON.stringify(factTexts))
  const related = await detail.locator('[data-testid=knowledge-relation]').evaluateAll((els) => els.map((e) => `${e.querySelector('[data-testid=knowledge-relation-link]').textContent.trim()} | ${e.querySelector('.knowledge-relation-text').textContent.replace(/\s+/g, ' ').trim()}`))
  check(related.length === 2 && related[0] === 'Acme Corp | works at · Organisation' && related[1].startsWith('Migrate billing to Stripe | decided by this item · Decision'), 'Linked to reads "Acme Corp: works at · Organisation" and "Migrate billing to Stripe: decided by this item · Decision"', JSON.stringify(related))
  check(/Sponsor sign-off/.test(await detail.locator('[data-testid=knowledge-relation]').nth(1).innerText()), 'the edge note shows on its relation')
  check((await detail.locator('[data-testid=knowledge-relation] [data-testid=knowledge-link-how]').allInnerTexts()).every((t) => t.trim() === 'Recorded'), 'every recorded link says Recorded')
  check((await detail.locator('[data-testid=knowledge-related] h3').innerText()).trim() === 'Linked to', 'the section is headed "Linked to"')
  check(/Acme Corp, works at · Organisation, Recorded/.test((await detail.locator('[data-testid=knowledge-relation-link]').first().getAttribute('aria-label')) ?? ''), 'a link row is named by item, relation and Recorded')
  check(/^(Recorded by|From|Added)/.test(clean(await detail.locator('[data-testid=knowledge-detail-prov]').innerText())) && !/Used in/.test(await detail.locator('[data-testid=knowledge-detail-prov]').innerText()), 'the provenance facts show; no made-up "Used in"', clean(await detail.locator('[data-testid=knowledge-detail-prov]').innerText()))
  const hist = clean(await detail.locator('[data-testid=knowledge-history-line]').first().innerText())
  check(new RegExp(`^Recorded by ${rootRole.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')} in R1 `).test(hist), 'History reads "Recorded by <role> in R1 …"', hist)
  check(clean(await detail.locator('[data-testid=knowledge-kind]').innerText()) === 'Person' && clean(await detail.locator('[data-testid=knowledge-aliases]').innerText()) === 'J. Doe', 'kind and aliases show at rest', `${await detail.locator('[data-testid=knowledge-kind]').innerText()} / ${await detail.locator('[data-testid=knowledge-aliases]').innerText()}`)
  await shot('detail-jane')

  // The neighbour link selects Acme Corp; its retired fact hides until Show retired.
  await detail.locator('[data-testid=knowledge-relation-link]').first().click()
  await page.waitForFunction(() => (document.querySelector('[data-testid=knowledge-detail-name]')?.textContent ?? '').includes('Acme Corp'))
  check(await until(async () => (await active()).includes('knowledge-detail-heading')), 'following a relation lands focus on the new heading', await active())
  check((await detail.locator('[data-testid=knowledge-fact]').count()) === 1, 'Acme Corp shows one live fact (the retired one hidden)')
  await toggleRetired()
  check(clean(await page.locator('[data-testid=knowledge-filters-more]').innerText()) === 'More filters, 1 on', 'More filters says one filter is on', clean(await page.locator('[data-testid=knowledge-filters-more]').innerText()))
  check(await until(async () => (await detail.locator('[data-testid=knowledge-fact][data-retired=true]').count()) === 1), 'Show retired reveals the retired fact', String(await detail.locator('[data-testid=knowledge-fact]').count()))
  check((await detail.locator('[data-testid=knowledge-fact][data-retired=true] [data-testid=knowledge-fact-input]').inputValue()) === 'Fiscal year ends in March', 'the retired fact is "Fiscal year ends in March"')
  // Restore the retired fact from its menu (the flag must reach main as false), then retire it again.
  await detail.locator('[data-testid=knowledge-fact][data-retired=true] [data-testid=knowledge-fact-more]').click()
  await page.locator('[data-testid=knowledge-fact-retire]').click()
  check(await until(async () => (await nodeNamed(eng.id, 'Acme Corp'))?.facts.every((f) => !f.retired)), 'Restore from the fact menu clears the retired flag in the store', JSON.stringify((await nodeNamed(eng.id, 'Acme Corp'))?.facts))
  check(await until(async () => (await detail.locator('[data-testid=knowledge-fact][data-retired=true]').count()) === 0), 'the restored fact loses its Retired badge')
  await detail.locator('[data-testid=knowledge-fact]', { has: page.locator('input[value="Fiscal year ends in March"]') }).locator('[data-testid=knowledge-fact-more]').click()
  await page.locator('[data-testid=knowledge-fact-retire]').click()
  check(await until(async () => (await nodeNamed(eng.id, 'Acme Corp'))?.facts.some((f) => f.retired)), 'Retire from the fact menu sets the flag again')
  await toggleRetired()
  check(await until(async () => (await detail.locator('[data-testid=knowledge-fact]').count()) === 1), 'Show retired off hides it again')
  await settle()

  // Inline edit a fact and add a fact (checked through knowledge.get).
  await openRow('Jane Doe')
  const fact1 = detail.locator('[data-testid=knowledge-fact-input]').first()
  await fact1.fill('Role: CFO (Chief Financial Officer)')
  await fact1.press('Enter')
  check(await until(async () => (await nodeNamed(eng.id, 'Jane Doe'))?.facts[0]?.text === 'Role: CFO (Chief Financial Officer)'), 'editing a fact inline saves it', JSON.stringify((await nodeNamed(eng.id, 'Jane Doe'))?.facts.map((f) => f.text)))
  check(await statusIs('Saved Jane Doe.'), 'the status says "Saved Jane Doe."', await status())
  const jane0 = await nodeNamed(eng.id, 'Jane Doe')
  check(jane0.facts[0].source.by === 'agent' && jane0.source.by === 'agent' && jane0.updatedBy?.by === 'user', 'the edited fact keeps its agent source; the item gains updatedBy user', JSON.stringify({ f: jane0.facts[0].source, s: jane0.source, u: jane0.updatedBy }))
  await detail.locator('[data-testid=knowledge-fact-add]').click()
  const newFact = detail.locator('[data-testid=knowledge-fact][data-id=new] [data-testid=knowledge-fact-input]')
  await newFact.waitFor({ state: 'visible' })
  check(await until(async () => (await active()).includes('knowledge-fact-input')), 'Add a fact focuses the new input', await active())
  await newFact.fill('Based in Leeds')
  await newFact.press('Enter')
  check(await until(async () => (await nodeNamed(eng.id, 'Jane Doe'))?.facts.length === 3), 'a new fact is appended', String((await nodeNamed(eng.id, 'Jane Doe'))?.facts.length))
  check((await nodeNamed(eng.id, 'Jane Doe')).facts[2].source.by === 'user', 'the new fact is the user\'s')
  check(await until(async () => /Edited by you/.test(await detail.locator('[data-testid=knowledge-history]').innerText())), 'History gains "Edited by you"')
  check(await until(async () => (await detail.locator('[data-testid=knowledge-fact]').count()) === 3), 'the pane shows three facts after the push')

  // ======== 5. Retire, restore, delete (the risk) ========
  const RISK = 'Legacy export format undocumented'
  await openRow(RISK)
  const notice = page.locator('[data-testid=knowledge-notice]')
  const rowName = () => page.evaluate(() => document.activeElement?.querySelector('[data-testid=knowledge-row-name]')?.textContent ?? null)
  await card.locator('[data-testid=knowledge-retire]').click()
  check(await statusIs(`Retired ${RISK}.`), 'retire announces "Retired <name>."', await status())
  check(await until(async () => (await page.locator('[data-testid=knowledge-row]').count()) === 4), 'the retired row leaves the list')
  check((await lead()) === '4 items', 'the sentence follows (4 items)', await lead())
  check(await until(async () => (await active()).includes('knowledge-row')), 'focus moved to the next row', await active())
  check((await nodeNamed(eng.id, RISK))?.retired === true, 'the node is retired in the store')
  // M5: a visible notice with Undo; a labelled region, not a second live region.
  await notice.waitFor({ state: 'visible' })
  check(clean(await notice.innerText()).startsWith(`Retired ${RISK}.`) && (await page.locator('[data-testid=knowledge-notice-undo]').isVisible()), 'a visible notice says "Retired <name>." with Undo', clean(await notice.innerText()))
  check((await notice.getAttribute('role')) === 'region' && (await notice.getAttribute('aria-label')) === 'Last change' && (await notice.locator('[role=status],[role=alert]').count()) === 0, 'the notice is a labelled region, not a live region')
  check((await page.locator('[role=status]', { hasText: `Retired ${RISK}.` }).count()) === 1, 'the retirement is announced once (knowledge-status only)')
  // The pane stays on the retired item: a second click on the same spot cannot retire another.
  check((await detail.getAttribute('data-id')) === (await nodeNamed(eng.id, RISK))?.id && (await card.locator('[data-testid=knowledge-restore]').count()) === 1 && (await card.locator('[data-testid=knowledge-retire]').count()) === 0, 'the pane stays on the retired item and offers Restore, not another item\'s Retire')
  await fitsWindow('Knowledge with the notice (1600x1000 dark)')
  const sn = await windowShift(page)
  check(sn.ok, 'the notice did not shift the window', JSON.stringify(sn))
  await shot('notice')
  // Undo restores, speaks once and lands focus on the restored row (Show retired is off, so the row returns after the refetch).
  await page.locator('[data-testid=knowledge-notice-undo]').click()
  check(await statusIs(`Restored ${RISK}.`), 'Undo announces "Restored <name>."', await status())
  check(await until(async () => (await nodeNamed(eng.id, RISK))?.retired !== true), 'Undo makes the node live again')
  check(await until(async () => (await notice.count()) === 0), 'the notice clears after Undo')
  check(await until(async () => (await rowName()) === RISK), 'after Undo focus is on the restored row', `${await active()} ${await rowName()}`)
  // Retire, rename in the pane, Undo: the new name survives and the item is live (Undo uses the live item, not the retire-time snapshot).
  const RENAMED = `${RISK} (renamed)`
  await openRow(RISK)
  await card.locator('[data-testid=knowledge-retire]').click()
  await notice.waitFor({ state: 'visible' })
  await detail.locator('[data-testid=knowledge-name]').click()
  await detail.locator('[data-testid=knowledge-name-input]').fill(RENAMED)
  await page.keyboard.press('Enter')
  check(await until(async () => (await nodeNamed(eng.id, RENAMED)) != null), 'the rename after the retire is saved', RENAMED)
  await page.locator('[data-testid=knowledge-notice-undo]').click()
  check(await until(async () => { const n = await nodeNamed(eng.id, RENAMED); return !!n && n.retired !== true }), 'Undo keeps the new name and makes the item live')
  check((await nodeNamed(eng.id, RISK)) == null, 'Undo did not bring the old name back')
  await until(async () => (await notice.count()) === 0)
  await detail.locator('[data-testid=knowledge-name]').click()
  await detail.locator('[data-testid=knowledge-name-input]').fill(RISK)
  await page.keyboard.press('Enter')
  check(await until(async () => (await nodeNamed(eng.id, RISK))?.retired !== true && (await nodeNamed(eng.id, RISK)) != null), 'the name is put back for the checks below')
  // Dismiss clears the notice and lands focus on a row.
  await openRow(RISK)
  await card.locator('[data-testid=knowledge-retire]').click()
  await notice.waitFor({ state: 'visible' })
  await notice.getByRole('button', { name: 'Dismiss notice' }).click()
  check(await until(async () => (await notice.count()) === 0), 'Dismiss clears the notice')
  check(await until(async () => (await active()).includes('knowledge-row')), 'Dismiss lands focus on a row', await active())
  check((await nodeNamed(eng.id, RISK))?.retired === true, 'the item is retired again after the second retire')
  await toggleRetired()
  check(await until(async () => (await row(RISK).count()) === 1 && (await row(RISK).getAttribute('data-retired')) === 'true'), 'Show retired lists the retired row with data-retired')
  await settle()
  await openRow(RISK)
  check((await card.locator('[data-testid=knowledge-restore]').count()) === 1, 'a retired item offers Restore')
  await card.locator('[data-testid=knowledge-restore]').click()
  check(await statusIs(`Restored ${RISK}.`), 'restore announces "Restored <name>."', await status())
  check(await until(async () => (await nodeNamed(eng.id, RISK))?.retired !== true), 'the node is live again')
  await toggleRetired()
  await settle()
  await openRow(RISK)
  await detail.locator('[data-testid=knowledge-delete]').click()
  const confirmDlg = page.locator('dialog.dialog[open]')
  await confirmDlg.waitFor({ state: 'visible' })
  check(new RegExp(`Delete ${RISK}\\?`).test(await confirmDlg.innerText()) && /Retire it instead to keep the record/.test(await confirmDlg.innerText()) && /cannot be undone/.test(await confirmDlg.innerText()), 'the delete confirm names the item, offers Retire and says it cannot be undone', clean(await confirmDlg.innerText()))
  await shot('delete-confirm')
  await confirmDlg.locator('[data-testid=knowledge-delete-confirm]').click()
  check(await statusIs(`Deleted ${RISK}.`), 'delete announces "Deleted <name>."', await status())
  await notice.waitFor({ state: 'visible' })
  check(clean(await notice.innerText()).startsWith(`Deleted ${RISK}.`) && (await page.locator('[data-testid=knowledge-notice-undo]').count()) === 0, '"Deleted <name>." shows a notice with no Undo', clean(await notice.innerText()))
  await notice.getByRole('button', { name: 'Dismiss notice' }).click()
  check(await until(async () => (await graph(eng.id)).nodes.length === 3), 'the graph has three nodes after the delete')
  check(await until(async () => (await page.locator('[data-testid=knowledge-row]').count()) === 4), 'the list has four rows (three items and the note)')

  // ======== 6. Notes from the tab ========
  await page.locator('[data-testid=knowledge-context] [data-testid=knowledge-add-note]').click()
  const dlg = page.locator('[data-testid=context-note-dialog]')
  await dlg.waitFor({ state: 'visible' })
  await dlg.locator('[data-testid=context-note-title]').fill('Client preferences')
  await dlg.locator('[data-testid=context-note-text]').fill('Prefers email on Tuesdays.')
  await dlg.locator('[data-testid=context-note-save]').click()
  await dlg.waitFor({ state: 'detached' })
  check(await statusIs('Note saved.'), 'adding a note announces "Note saved."', await status())
  check(await until(async () => (await row('Client preferences').count()) === 1), 'the new note is a row in the Notes group')
  check((await row('Client preferences').getAttribute('data-origin')) === 'user' && /^Note · You/.test(clean(await row('Client preferences').locator('[data-testid=knowledge-row-prov]').innerText())), 'the user\'s note reads "Note · You"')
  check(await until(async () => (await active()).includes('knowledge-row')), 'after Save focus lands on the note\'s row', await active())
  await openRow('Client preferences')
  check(/Prefers email on Tuesdays\./.test(await detail.innerText()), 'the note detail shows its excerpt')
  check(clean(await card.locator('[data-testid=knowledge-note-edit]').innerText()) === 'Edit' && (await card.locator('[data-testid=knowledge-note-edit]').getAttribute('aria-label')) === 'Edit note', 'a note\'s head offers "Edit" (named "Edit note")')
  await card.locator('[data-testid=knowledge-note-edit]').click()
  await dlg.waitFor({ state: 'visible' })
  check((await dlg.locator('[data-testid=context-note-text]').inputValue()) === 'Prefers email on Tuesdays.', 'Edit note loads the text')
  await dlg.locator('[data-testid=context-note-text]').fill('Prefers phone calls.')
  await dlg.locator('[data-testid=context-note-save]').click()
  await dlg.waitFor({ state: 'detached' })
  const notesNow = await page.evaluate((id) => window.orgai.engagement.listNotes(id), eng.id)
  const edited = notesNow.find((n) => n.title === 'Client preferences')
  const content = edited ? await page.evaluate((r) => window.orgai.engagement.getNote(r), { projectId: eng.id, noteId: edited.id }) : null
  check(content?.text === 'Prefers phone calls.', 'editing the note saved the new text', JSON.stringify(content))
  check(await until(async () => (await active()).includes('knowledge-note-edit')), 'after an edit focus returns to "Edit note"', await active())

  // ======== 7. Add an item inline ========
  await page.locator('[data-testid=knowledge-context] [data-testid=knowledge-add-item]').click()
  const create = page.locator('[data-testid=knowledge-create]')
  // Fill both fields and wait until they read back, so a save never races a re-render.
  const fillCreate = async (nameText, kindText) => {
    const nameIn = create.locator('[data-testid=knowledge-name-input]')
    const kindIn = create.locator('[data-testid=knowledge-kind-input]')
    await nameIn.fill(nameText)
    await kindIn.fill(kindText)
    const ok = await until(async () => (await nameIn.inputValue()) === nameText && (await kindIn.inputValue()) === kindText)
    if (!ok) {
      const vals = `name=${JSON.stringify(await nameIn.inputValue().catch(() => null))} kind=${JSON.stringify(await kindIn.inputValue().catch(() => null))}`
      await page.screenshot({ path: 'e2e/shots/knowledge-create-fill.png' }).catch(() => {})
      check(false, 'the create form holds the typed name and kind before Save', vals)
    }
  }
  await create.waitFor({ state: 'visible' })
  check(await until(async () => (await active()).includes('knowledge-name-input')), 'Add an item focuses the Name field', await active())
  await fillCreate('Stripe', 'Vendor')
  await create.locator('[data-testid=knowledge-create-save]').click()
  check(await statusIs('Saved Stripe.'), 'creating an item announces "Saved Stripe."', await status())
  check(await until(async () => (await nodeNamed(eng.id, 'Stripe'))?.kind === 'vendor'), 'the item is saved with the normalised kind "vendor"')
  check(await until(async () => (await page.locator('select[data-testid=knowledge-kind] option[value=vendor]').count()) === 1), 'a free-form kind gets its own Kind option')
  check(clean(await page.locator('select[data-testid=knowledge-kind] option[value=vendor]').innerText()) === 'Vendor · 1', 'the free-form kind option reads "Vendor · 1"')
  const stripeRow = page.locator('[data-testid=knowledge-row]', { has: page.locator('[data-testid=knowledge-row-name]', { hasText: /^Stripe$/ }) })
  check(/^Vendor · You/.test(clean(await stripeRow.locator('[data-testid=knowledge-row-prov]').innerText())), 'the new row\'s meta reads "Vendor · You"', clean(await stripeRow.locator('[data-testid=knowledge-row-prov]').innerText()))
  // A duplicate name is refused as a field error.
  await create.waitFor({ state: 'detached' })
  await page.locator('[data-testid=knowledge-context] [data-testid=knowledge-add-item]').click()
  await create.waitFor({ state: 'visible' })
  check(await until(async () => (await active()).includes('knowledge-name-input')), 'the second Add focuses the Name field', await active())
  await fillCreate('stripe', 'vendor')
  await create.locator('[data-testid=knowledge-create-save]').click()
  await create.locator('[data-testid=knowledge-field-error]').waitFor({ state: 'visible' })
  check(/already exists/.test(await create.locator('[data-testid=knowledge-field-error]').innerText()), 'a duplicate name shows the refusal under the field', clean(await create.locator('[data-testid=knowledge-field-error]').innerText()))
  await create.locator('[data-testid=knowledge-create-cancel]').click()

  // ======== 8. Live update while filtered: "The team recorded", "Show new" ========
  await pickKind('person')
  await until(async () => (await page.locator('[data-testid=knowledge-row]').count()) === 1)
  check(await statusIs('1 of 6 items'), 'the count line is spoken after the kind', await status())
  // A write from outside the tab (the renderer IPC here stands in for an agent's write).
  await page.evaluate((id) => window.orgai.knowledge.saveNode({ projectId: id, kind: 'system', name: 'Billing platform', facts: [{ text: 'Legacy' }] }), eng.id)
  check(await statusIs('The team recorded 1 item'), 'a write that is not the tab\'s own announces "The team recorded 1 item"', await status())
  check((await page.locator('[data-testid=knowledge-row]').count()) === 1, 'the filtered list did not change')
  await page.locator('[data-testid=knowledge-show-new]').waitFor({ state: 'visible' })
  check(true, '"Show new" appears when the new item is filtered out')
  await page.locator('[data-testid=knowledge-show-new]').click()
  check(await until(async () => (await row('Billing platform').count()) === 1), 'Show new clears the filters and shows the item')
  check((await page.locator('[data-testid=knowledge-show-new]').count()) === 0, '"Show new" goes away once the item is shown')

  // ======== 9. History run link opens the run ========
  await openRow('Jane Doe')
  await detail.locator('[data-testid=knowledge-history-run]').first().click()
  check(await until(async () => (await page.locator('[data-testid=tab-live]').getAttribute('aria-selected')) === 'true' && (await page.locator('.run-tab[aria-selected=true]').count()) === 1), 'the History run link opens the run on the Live tab')
  check(await until(async () => (await active()) !== 'body'), 'after the History run link focus is not on body', await active())
  const s1 = await windowShift(page)
  check(s1.ok, 'opening the run did not shift the window', JSON.stringify(s1))

  // ======== 10. Keyboard pass at 1024x640 ========
  await setSize(1024, 640)
  await openKnowledge()
  await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })
  check(await card.isVisible() && (await page.locator('[data-testid=knowledge-detail-empty]').isVisible()), 'at 1024x640 the details card is there and says "Select an item."')
  await fitsWindow('Knowledge list (1024x640 dark)')
  await shot('list-1024-dark')
  await page.locator('[data-testid=tab-knowledge]').focus()
  const order = []
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab')
    order.push(await active())
    if (order[order.length - 1].includes('[knowledge-row]')) break
  }
  // One more Tab leaves the list: the list is one stop.
  await page.keyboard.press('Tab')
  const afterList = await active()
  const want = ['knowledge-view-switch', 'knowledge-search', 'knowledge-origin', 'knowledge-filters-more', 'knowledge-add-item', 'knowledge-add-note', 'knowledge-kind', 'knowledge-row']
  const name = (o) => want.find((w) => o.includes(`[${w}]`)) ?? (o.startsWith('input') && !o.includes('[') ? 'knowledge-view-switch' : null)
  const named = order.map(name)
  const from = named.indexOf('knowledge-view-switch')
  const seen = named.slice(from).filter((x, i, a) => x && a.indexOf(x) === i)
  check(from >= 0 && JSON.stringify(seen) === JSON.stringify(want) && named.slice(from).every(Boolean), 'Tab order: view switch, Search, origin chips, More filters, Add an item, Add a note, Kind, the list', JSON.stringify(order))
  check(order.filter((o) => o.includes('[knowledge-row]')).length === 1 && !afterList.includes('[knowledge-row]'), 'the list is one Tab stop', `${JSON.stringify(order)} then ${afterList}`)
  // Into the list: Up / Down / Enter / Esc / Shift+F10.
  await page.locator('[data-testid=knowledge-row]').first().focus()
  const firstName = await page.locator('[data-testid=knowledge-row]').first().locator('[data-testid=knowledge-row-name]').innerText()
  await page.keyboard.press('ArrowDown')
  const second = await page.evaluate(() => document.activeElement?.querySelector('[data-testid=knowledge-row-name]')?.textContent)
  check(second && second !== firstName && (await active()).includes('knowledge-row'), 'ArrowDown moves to the next row', `${firstName} -> ${second}`)
  check((await page.evaluate(() => document.activeElement?.getAttribute('aria-selected'))) === 'true', 'the selection follows the focused row')
  await page.keyboard.press('ArrowUp')
  check((await page.evaluate(() => document.activeElement?.querySelector('[data-testid=knowledge-row-name]')?.textContent)) === firstName, 'ArrowUp moves back')
  await page.keyboard.press('End')
  check((await page.evaluate(() => document.activeElement?.querySelector('[data-testid=knowledge-row-name]')?.textContent)) === (await page.locator('[data-testid=knowledge-row-name]').last().innerText()), 'End moves to the last row')
  await page.keyboard.press('Home')
  await page.keyboard.type('s')
  check((await page.evaluate(() => document.activeElement?.querySelector('[data-testid=knowledge-row-name]')?.textContent)) === 'Stripe', 'type-ahead "s" lands on Stripe', await page.evaluate(() => document.activeElement?.textContent))
  await page.keyboard.press('Enter')
  check(await until(async () => (await active()).includes('knowledge-detail-heading')), 'Enter shows the item in the card with focus on its heading', await active())
  await fitsWindow('Knowledge with the pane open (1024x640 dark)')
  await shot('detail-1024-dark')
  await page.keyboard.press('Escape')
  check(await until(async () => (await active()).includes('knowledge-row') && (await page.evaluate(() => document.activeElement?.querySelector('[data-testid=knowledge-row-name]')?.textContent)) === 'Stripe'), 'Esc on the heading returns focus to the row', await active())
  await page.keyboard.press('Shift+F10')
  const menu = page.locator('[data-testid=knowledge-row-more]')
  check(await until(async () => await menu.evaluate((el) => el.matches(':popover-open'))), 'Shift+F10 opens the row\'s More actions menu')
  check(await until(async () => (await active()).includes('{menuitem}')), 'the menu takes focus on its first item', await active())
  const menuItems = await menu.locator('[role=menuitem]').evaluateAll((els) => els.map((e) => e.textContent.trim()))
  check(JSON.stringify(menuItems) === JSON.stringify(['Open', 'Retire']), 'the menu offers Open and Retire for an item', JSON.stringify(menuItems))
  await page.keyboard.press('Escape')
  check(await until(async () => (await active()).includes('knowledge-row')), 'Esc closes the menu and returns focus to the row', await active())
  // Shift+F10 on a note row offers Edit (the flat list keeps creation order, so walk to the first note).
  await page.keyboard.press('Home')
  for (let i = 0; i < 12; i++) {
    if ((await page.evaluate(() => document.activeElement?.getAttribute('data-kind'))) === 'note') break
    await page.keyboard.press('ArrowDown')
  }
  check((await page.evaluate(() => document.activeElement?.getAttribute('data-kind'))) === 'note', 'the arrows reach a note row')
  await page.keyboard.press('Shift+F10')
  await until(async () => await menu.evaluate((el) => el.matches(':popover-open')))
  const noteMenu = await menu.locator('[role=menuitem]').evaluateAll((els) => els.map((e) => e.textContent.trim()))
  check(noteMenu.includes('Edit'), 'the menu offers Edit for a note', JSON.stringify(noteMenu))
  await page.keyboard.press('Escape')
  const s2 = await windowShift(page)
  check(s2.ok, 'the keyboard pass did not shift the window', JSON.stringify(s2))

  // ======== 11. Both sizes and themes ========
  for (const [w, h] of [[1024, 640], [1600, 1000]]) {
    for (const theme of ['dark', 'light']) {
      const tag = `${w}x${h} ${theme}`
      await setSize(w, h)
      await setTheme(theme)
      await openProject(page, ENG)
      await openKnowledge()
      await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })
      await openRow('Jane Doe')
      await fitsWindow(`${tag} Knowledge with Jane Doe open`)
      const sh = await windowShift(page)
      check(sh.ok, `${tag}: no window shift`, JSON.stringify(sh))
      await shot(`knowledge-${w}-${theme}`)
      // The retire notice at this size and theme: no page scroll, no window shift, then Undo.
      await openRow('Billing platform')
      await card.locator('[data-testid=knowledge-retire]').click()
      await notice.waitFor({ state: 'visible' })
      await fitsWindow(`${tag} Knowledge with the notice`)
      const shn = await windowShift(page)
      check(shn.ok, `${tag}: no window shift with the notice`, JSON.stringify(shn))
      await shot(`notice-${w}-${theme}`)
      await page.locator('[data-testid=knowledge-notice-undo]').click()
      check(await until(async () => (await notice.count()) === 0 && (await rowName()) === 'Billing platform'), `${tag}: Undo clears the notice and focuses Billing platform`, `${await active()} ${await rowName()}`)
      const nameCut =await page.locator('[data-testid=knowledge-row-name]').evaluateAll((els) => els.some((e) => e.scrollWidth > e.clientWidth + 1))
      check(!nameCut, `${tag}: no row name is cut`)
      await page.locator('[data-testid=knowledge-view-switch] label', { hasText: 'Graph' }).click()
      check(await until(async () => (await page.locator('[data-testid=knowledge-view]').getAttribute('data-view')) === 'graph'), `${tag}: the view switch shows the Graph`)
      check((await page.locator('[data-testid=knowledge-neural]').count()) === 1, `${tag}: the graph component renders in place of the list`)
      await fitsWindow(`${tag} Graph view`)
      await page.locator('[data-testid=knowledge-view-switch] label', { hasText: 'List' }).click()
      await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })
    }
  }
  check((await page.evaluate((id) => localStorage.getItem(`orgai.knowledgeView.${id}`), eng.id)) === 'list', 'the view choice is remembered per project')

  // ======== 12. Retire in the Graph view, and Show in graph ========
  await openRow('Billing platform')
  await page.locator('[data-testid=knowledge-view-switch] label', { hasText: 'Graph' }).click()
  await page.locator('[data-testid=knowledge-neural]').waitFor({ state: 'attached' })
  check((await card.locator('[data-testid=knowledge-show-in-graph]').count()) === 0, 'the Graph view offers no "Show in graph" (the item is already there)')
  await card.locator('[data-testid=knowledge-retire]').click()
  await notice.waitFor({ state: 'visible' })
  check(await until(async () => (await active()).includes('knowledge-notice-undo')), 'a retire in the Graph view lands focus on Undo', await active())
  await page.locator('[data-testid=knowledge-notice-undo]').click()
  check(await until(async () => (await notice.count()) === 0 && (await nodeNamed(eng.id, 'Billing platform'))?.retired !== true), 'Undo in the Graph view restores Billing platform and clears the notice')
  // The graph takes focus when it can (the node), else the Add a note button; never the page.
  check(await until(async () => /knowledge-add-note|knowledge-node/.test(await active())), 'after Undo in the Graph view focus lands on the graph or Add a note', await active())
  await page.locator('[data-testid=knowledge-view-switch] label', { hasText: 'List' }).click()
  await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })
  await openRow('Billing platform')
  const billingId = (await nodeNamed(eng.id, 'Billing platform'))?.id
  await card.locator('[data-testid=knowledge-show-in-graph]').click()
  check(await until(async () => (await page.locator('[data-testid=knowledge-view]').getAttribute('data-view')) === 'graph'), '"Show in graph" switches to the Graph view')
  check(await until(async () => (await page.locator('[data-testid=knowledge-node][data-selected=true]').getAttribute('data-id').catch(() => null)) === billingId), '"Show in graph" selects the item\'s node', billingId)
  check(await until(async () => (await active()).includes('knowledge-node')), '"Show in graph" lands focus on the node', await active())
  check((await page.locator('[data-testid=knowledge-detail-body]').getAttribute('data-id')) === billingId, 'the details card keeps the item')
  await page.locator('[data-testid=knowledge-view-switch] label', { hasText: 'List' }).click()
  await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })

  // ======== 13. The filter band and Possible connections (docs/design/knowledge-graph-2.md 1.2, 2.2) ========
  // The canvas is another script's business (knowledge-graph.mjs); here only the page around it.
  const viewDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shots', 'view')
  fs.mkdirSync(viewDir, { recursive: true })
  const viewShot = (name) => page.screenshot({ path: path.join(viewDir, `${name}.png`) })
  const switchTo = async (v) => {
    await page.locator('[data-testid=knowledge-view-switch] label', { hasText: v }).click()
    await until(async () => (await page.locator('[data-testid=knowledge-view]').getAttribute('data-view')) === v.toLowerCase())
  }
  const pid = eng.id
  await setSize(1600, 1000)
  await setTheme('dark')
  await openProject(page, ENG)
  await openKnowledge()
  await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })
  // Seed through the same IPC the tab uses: a person whose fact names an organisation, and two items with one name.
  await page.evaluate(async (id) => {
    const k = window.orgai.knowledge
    await k.saveNode({ projectId: id, kind: 'organisation', name: 'Globex Industries' })
    await k.saveNode({ projectId: id, kind: 'person', name: 'Priya Nair', facts: [{ text: 'Leads the migration at Globex Industries' }] })
    await k.saveNode({ projectId: id, kind: 'system', name: 'Orion' })
    await k.saveNode({ projectId: id, kind: 'organisation', name: 'Orion' })
  }, pid)
  const inferredOf = () => page.evaluate((id) => window.orgai.knowledge.inferredLinks(id), pid)
  check(await until(async () => (await inferredOf()).links.some((l) => l.basis === 'same-name') && (await inferredOf()).links.some((l) => l.basis === 'mention'), 15_000), 'main offers a mention link and a same-name link for the seeded items', JSON.stringify((await inferredOf()).links.map((l) => [l.basis, l.evidence])))
  await sleep(800)
  const possible = page.locator('[data-testid=knowledge-detail-body] [data-testid=knowledge-possible]')
  const possRows = page.locator('[data-testid=knowledge-detail-body] [data-testid=knowledge-possible-row]')

  // ---- sizes and themes: the band in Graph view, the section in List view ----
  for (const [w, h] of [[1024, 640], [1600, 1000]]) {
    for (const theme of ['dark', 'light']) {
      const tag = `${w}x${h} ${theme}`
      await setSize(w, h)
      await setTheme(theme)
      await openProject(page, ENG)
      await openKnowledge()
      await switchTo('List')
      await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })
      await openRow('Priya Nair')
      await possible.waitFor({ state: 'visible' })
      await possible.scrollIntoViewIfNeeded().catch(() => {})
      await fitsWindow(`${tag} Possible connections (List view)`)
      const shp = await windowShift(page)
      check(shp.ok, `${tag}: no window shift with Possible connections`, JSON.stringify(shp))
      const cut = await possible.evaluate((el) => [...el.querySelectorAll('button, input')].some((b) => b.scrollWidth > b.clientWidth + 1 && b.tagName === 'BUTTON'))
      check(!cut, `${tag}: no Possible connections button is cut`)
      await viewShot(`possible-${w}-${theme}`)
      await switchTo('Graph')
      const band = page.locator('[data-testid=knowledge-filters]')
      const dims = await band.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const stage = document.querySelector('[data-testid=knowledge-neural]').getBoundingClientRect()
        return { w: r.width, h: r.height, above: r.bottom <= stage.top + 1 }
      })
      check(dims.above && dims.h <= 130, `${tag}: the graph card's chip bar sits above the stage and stays slim`, JSON.stringify(dims))
      check((await page.locator('[data-testid=knowledge-filters] [data-testid=knowledge-kind][data-kind=note]').count()) === 0, `${tag}: no Notes chip on the graph (notes are not drawn)`)
      check((await page.locator('[data-testid=knowledge-filters] [data-testid=knowledge-kind] [data-testid=knowledge-kind-mark]').count()) > 0, `${tag}: kind chips carry their mark`)
      check(await page.locator('[data-testid=knowledge-inferred-links]').isVisible(), `${tag}: the Inferred links switch is on the chip bar`)
      await fitsWindow(`${tag} Graph view with the chip bar`)
      const shb = await windowShift(page)
      check(shb.ok, `${tag}: no window shift in the Graph view`, JSON.stringify(shb))
      await viewShot(`band-${w}-${theme}`)
      await switchTo('List')
    }
  }

  // ---- the band's behaviour (1600x1000 dark, then 1024x640) ----
  await setSize(1600, 1000)
  await setTheme('dark')
  await openProject(page, ENG)
  await openKnowledge()
  await switchTo('List')
  check((await page.locator('select[data-testid=knowledge-kind] option[value=note]').count()) === 1, 'the list\'s Kind select keeps Notes')
  // Walk 5 M6: a row's number counts recorded links and says so when inferred ones exist; the chips carry a drawn label.
  check(await until(async () => /inferred link/.test(clean(await row('Priya Nair').locator('[data-testid=knowledge-row-prov]').innerText()))), 'a row with only an inferred link says "inferred", not a bare link count', clean(await row('Priya Nair').locator('[data-testid=knowledge-row-prov]').innerText()))
  check(clean(await page.locator('.knowledge-chips-label').first().innerText()) === 'Recorded by' && (await page.getByRole('group', { name: 'Recorded by' }).count()) === 1, 'the Everyone / You / Team chips carry a visible "Recorded by" label and a group name')
  await switchTo('Graph')
  const g0 = await graph(pid)
  const live = g0.nodes.filter((n) => !n.retired)
  check(await until(async () => (await lead()) === `${live.length} items`), 'the Graph sentence counts nodes only', await lead())
  check(/notes? (is|are) only in the list/.test(clean(await page.locator('[data-testid=knowledge-count]').innerText())), 'the Graph sentence says the notes it leaves out are only in the list', clean(await page.locator('[data-testid=knowledge-count]').innerText()))
  const persons = live.filter((n) => n.kind === 'person').length
  await page.locator('[data-testid=knowledge-filters] [data-testid=knowledge-kind][data-kind=person]').click()
  check(await until(async () => (await lead()) === `${persons} of ${live.length} items`), 'pressing a kind chip filters the count', await lead())
  check((await page.locator('[data-testid=knowledge-kind][data-kind=person]').getAttribute('aria-pressed')) === 'true', 'the pressed chip says aria-pressed')
  await page.locator('[data-testid=knowledge-kind][data-kind=person]').click()
  check(await until(async () => (await lead()) === `${live.length} items`), 'pressing it again clears the filter', await lead())
  const sw = page.locator('[data-testid=knowledge-inferred-links]')
  check((await sw.getAttribute('aria-label')) === 'Show inferred links', 'the switch is named "Show inferred links"')
  // The chip click above queued the 400 ms count-line announcement; let it land first, or it overwrites
  // "Showing N inferred links." (a later announcement wins, as designed) before a slow poll can read it.
  await settle()
  await sw.focus()
  await page.keyboard.press('Space')
  check(await until(async () => (await sw.getAttribute('aria-checked')) === 'true'), 'Space turns Inferred links on')
  check(await until(async () => /^Showing \d+ inferred links?\.$/.test(await status())), 'turning it on speaks "Showing N inferred links."', await status())
  check((await page.evaluate((id) => localStorage.getItem(`orgai.knowledgeInferred.${id}`), pid)) === 'on', 'the choice is remembered per project')
  await page.keyboard.press('Space')
  check(await until(async () => (await sw.getAttribute('aria-checked')) === 'false'), 'Space turns it off again')

  // 1024x640: More filters holds Show retired; keyboard open, toggle, Esc.
  await setSize(1024, 640)
  await openProject(page, ENG)
  await openKnowledge()
  await sleep(500)
  const more = page.locator('[data-testid=knowledge-filters-more]')
  check((await more.innerText()).trim() === 'More filters', 'More filters reads "More filters" with nothing on', clean(await more.innerText()))
  await more.focus()
  await page.keyboard.press('Enter')
  const morePanel = page.locator('[data-testid=knowledge-filters-more-panel]')
  check(await until(async () => await morePanel.evaluate((el) => el.matches(':popover-open'))), 'Enter opens the More filters popover')
  check(await until(async () => (await morePanel.locator('[data-testid=knowledge-show-retired]').count()) === 1), 'the popover holds Show retired')
  await morePanel.locator('[data-testid=knowledge-show-retired]').focus()
  await page.keyboard.press('Space')
  check(await until(async () => (await more.innerText()).trim() === 'More filters, 1 on'), 'one filter set reads "More filters, 1 on"', clean(await more.innerText()))
  await page.keyboard.press('Space')
  check(await until(async () => (await more.innerText()).trim() === 'More filters'), 'Space turns it off again', clean(await more.innerText()))
  await page.keyboard.press('Escape')
  check(await until(async () => !(await morePanel.evaluate((el) => el.matches(':popover-open')))), 'Esc closes the popover')
  check(await until(async () => (await active()).includes('knowledge-filters-more')), 'focus returns to More filters', await active())
  await fitsWindow('1024x640 Graph view')
  await switchTo('List')

  // ---- Possible connections ----
  await setSize(1600, 1000)
  await openProject(page, ENG)
  await openKnowledge()
  await switchTo('List')
  await page.locator('[data-testid=knowledge-row]').first().waitFor({ state: 'visible' })
  await openRow('Priya Nair')
  await possible.waitFor({ state: 'visible' })
  check((await page.locator('[data-testid=knowledge-detail-body] [data-testid=knowledge-related] [data-testid=knowledge-possible]').count()) === 1, 'the inferred rows sit inside "Linked to"')
  check((await possible.getAttribute('aria-label')) === 'Inferred links', 'the inferred rows are a group named "Inferred links"')
  check(/matching names in the text\. They may be wrong\./.test(await possible.innerText()), 'the quiet line is there')
  check((await possRows.locator('[data-testid=knowledge-link-how]').allInnerTexts()).every((t) => t.trim() === 'Inferred'), 'every inferred row says Inferred, never Recorded')
  const mrow = possRows.filter({ has: page.locator('[data-testid=knowledge-possible-other]', { hasText: 'Globex Industries' }) })
  check((await mrow.count()) === 1 && (await mrow.getAttribute('data-basis')) === 'mention', 'one mention row names Globex Industries')
  const why = clean(await mrow.locator('[data-testid=knowledge-possible-why]').innerText())
  check(why === 'Named in a fact: Leads the migration at Globex Industries', 'the why strips the Fact label and says where it is named', why)
  check(((await mrow.locator('[data-testid=knowledge-possible-other]').getAttribute('aria-label')) ?? '').endsWith(', Inferred'), 'the row\'s link is named with "Inferred"')
  const linkId = await mrow.getAttribute('data-link')
  const review = mrow.locator('[data-testid=knowledge-possible-review]')
  check((await review.getAttribute('aria-expanded')) === 'false', 'the review starts closed')
  await review.click()
  check((await review.getAttribute('aria-expanded')) === 'true', '"Review this link" opens the word, Confirm and Dismiss')
  const wordIn = mrow.locator('[data-testid=knowledge-possible-word]')
  await wordIn.waitFor({ state: 'visible' })
  check((await wordIn.getAttribute('placeholder')) === 'How they relate', 'the blank word field gives an instruction, never an example that reads as a suggestion')
  check((await mrow.locator('label.sr-only', { hasText: 'Relation' }).count()) === 1, 'the word field is labelled "Relation"')
  const names = clean(await mrow.locator('.knowledge-possible-statement').innerText())
  check(names.startsWith('Priya Nair') && names.endsWith('Globex Industries'), 'the statement reads from, word, to', names)
  check((await mrow.locator('[data-testid=knowledge-possible-dismiss]').getAttribute('aria-label')) === 'Dismiss the possible connection with Globex Industries', 'Dismiss names the other item')
  // Blank word: the error, aria-invalid and focus on the field.
  await wordIn.fill('')
  await mrow.locator('[data-testid=knowledge-possible-confirm]').click()
  const errEl = mrow.locator('[data-testid=knowledge-possible-error]')
  check(await until(async () => (await errEl.count()) === 1), 'a blank word shows an error')
  check(clean(await errEl.innerText()) === 'Add a word for how they relate, such as works at.', 'the error says what to add')
  check((await wordIn.getAttribute('aria-invalid')) === 'true', 'the field is aria-invalid')
  check((await wordIn.getAttribute('aria-describedby')) === (await errEl.getAttribute('id')), 'the field points at the error')
  check(await until(async () => (await active()).includes('knowledge-possible-word')), 'focus lands on the word field', await active())
  check((await page.locator('[data-testid=knowledge-relation-text]').count()) === 0, 'no row was written for the blank word')
  // A typed word becomes an ordinary relation and the row leaves.
  await wordIn.fill('Works  at')
  check((await errEl.count()) === 0, 'typing clears the error')
  await wordIn.press('Enter')
  check(await until(async () => (await page.locator(`[data-testid=knowledge-possible-row][data-link="${linkId}"]`).count()) === 0), 'Confirm removes the row from the section')
  const related13 = page.locator("[data-testid=knowledge-detail-body] [data-testid=knowledge-related] [data-testid=knowledge-relation]")
  check(await until(async () => (await related13.filter({ hasText: 'works at' }).filter({ hasText: 'Globex Industries' }).filter({ hasText: 'Recorded' }).count()) === 1), 'the relation shows in Linked to as Globex Industries, "works at", Recorded', clean(await related13.allInnerTexts().then((t) => t.join(' | '))))
  check(await statusIs('Linked Priya Nair works at Globex Industries.'), 'Confirm speaks "Linked Priya Nair works at Globex Industries."', await status())
  const savedEdge = (await graph(pid)).edges.find((e) => e.relation === 'works-at' && e.source?.by === 'user')
  check(!!savedEdge, 'main stored a user relation "works-at"', JSON.stringify((await graph(pid)).edges.map((e) => [e.relation, e.source?.by])))
  check(await until(async () => /knowledge-relation-add/.test(await active())), 'with no row left focus goes to Add a relation', await active())
  check((await possible.count()) === 0, 'a section with no rows is not shown')

  // Same name: the wording, Dismiss, and it stays gone.
  await openRow('Orion')
  await possible.waitFor({ state: 'visible' })
  const srow = possRows.first()
  check((await srow.getAttribute('data-basis')) === 'same-name', 'the Orion pair offers a same-name row')
  const sWhy = clean(await srow.locator('[data-testid=knowledge-possible-why]').innerText())
  check(sWhy === 'Same name as Orion: might be the same thing', 'same name reads "Same name as Orion: might be the same thing" with no evidence', sWhy)
  const sLink = await srow.getAttribute('data-link')
  const sOther = await srow.locator('[data-testid=knowledge-possible-other]').getAttribute('data-target')
  await srow.locator('[data-testid=knowledge-possible-other]').click()
  check(await until(async () => (await page.locator('[data-testid=knowledge-detail-body]').getAttribute('data-id')) === sOther), 'the other item is a link that selects it')
  await possRows.first().locator('[data-testid=knowledge-possible-review]').click()
  await possRows.first().locator('[data-testid=knowledge-possible-dismiss]').click()
  check(await until(async () => (await possible.count()) === 0), 'Dismiss removes the row')
  check(await statusIs('Dismissed.'), 'Dismiss speaks "Dismissed."', await status())
  check(await until(async () => /knowledge-relation-add/.test(await active())), 'after Dismiss focus goes to Add a relation', await active())
  check(!(await inferredOf()).links.some((l) => l.id === sLink), 'main no longer offers the dismissed link')
  await openRow('Jane Doe')
  await openRow('Orion')
  check((await possible.count()) === 0, 'the dismissed row stays gone after reopening the item')
  await switchTo('Graph')
  await fitsWindow('1600x1000 Graph view after the Possible connections flow')
  await switchTo('List')
} catch (e) {
  check(false, 'script ran to the end', e.stack ?? e.message)
  await shot('failure').catch(() => {})
} finally {
  for (const n of [CODE, ENG]) await deleteProject(page, n).catch(() => {})
  await app.close().catch(() => {})
  removeFixture(codeRepo)
  fs.rmSync(base, { recursive: true, force: true })
  finish('knowledge')
}
