// Token-free. Mock adapter, temp ORGAI_DATA_DIR. To-dos (docs/design/todos.md): the project To-dos tab (empty state, add with
// Enter, edit title and detail, detail shown as plain text, title length refusal, complete / Done section / reopen, Clear done
// and Delete with confirms), "Start a session" from an item (the composer is prefilled and nothing is sent; after the user's
// Send the run is linked to the item with a run link and the item stays open), the same on Chat, an item the assistant adds
// (`[mock:todo]`, source label and link, no toast) and persistence (restart on the same data dir keeps both lists and
// statuses). Waits on conditions, not fixed sleeps.
import { check, createProject, endSession, finish, launch, log, makeFixtureRepo, openProject, relaunch, removeFixture, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'

const PROJECT = 'E2E todos (orgai test)'
const repo = makeFixtureRepo('todos')
const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
const EMPTY_TEXT = "Say 'put that on my to-do list' in a conversation, or add one here."
const AGENT_TITLE = 'Follow up with Acme about the export format'

let { app, page, shot } = await launch({ shotPrefix: 'todos' })
page.setDefaultTimeout(10_000)

const T = (id) => page.locator(`[data-testid=${id}]`)
const visible = async (sel) => (await page.locator(sel).count()) > 0 && (await page.locator(sel).first().isVisible())
/** Poll `fn` until it returns a truthy value (returned) or the deadline passes (null). */
async function until(fn, ms = 20_000, every = 250) {
  const end = Date.now() + t(ms)
  for (;;) {
    const v = await fn().catch(() => null)
    if (v) return v
    if (Date.now() > end) return null
    await sleep(every)
  }
}
const row = (title) => T('todo-row').filter({ has: page.locator('[data-testid=todo-title]', { hasText: title }) })
const rows = () => T('todo-row').count()
const store = (scope) => page.evaluate((s) => window.orgai.todos.list(s), scope)
const runsOf = (projectId) => page.evaluate((id) => window.orgai.runs.list(id), projectId)
const menu = (id) =>
  app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
    if (!item) throw new Error(`no menu item ${itemId}`)
    item.click()
  }, id)
const chatField = () => page.locator('[data-testid=assistant-start-quick] .composer textarea')
const addedShown = (t) => /Added\b[\s\S]*?to your to-do/.test(t)
// The page's own send button: the New run aside's "Start run" (its key hint is not part of the label) or the composer's.
const sendLabel = async () => {
  const aside = page.locator('[data-testid=new-run-start] > span').first()
  return clean(await ((await aside.count()) ? aside : page.locator('.composer-actions button.btn.primary').first()).innerText())
}
const mainText = () => page.evaluate(() => document.querySelector('#main-content')?.textContent ?? '')

/** Back on the To-dos tab, press Start session on the changelog item and wait for the composer. */
const startChangelogAgain = async () => {
  await todosEntry().click()
  await T('todos-view').waitFor({ timeout: 10_000 })
  await row('Draft the changelog').locator('[data-testid=todo-start]').click()
  await page.locator('.composer textarea').first().waitFor({ timeout: 10_000 })
}
/** A project's To-dos tab, or on the Chat screen (P4: no tabs) its top bar To-dos button. */
const todosEntry = () => page.locator('[data-testid=tab-todos], [data-testid=assistant-todos]').first()
async function openTodosTab() {
  await todosEntry().click()
  await T('todos-view').waitFor({ timeout: 10_000 })
  await until(async () => (await T('todos-loading').count()) === 0, 10_000)
}
const openChatTodos = async () => {
  await page.locator('[data-testid=nav-assistant][data-id=quick]').click()
  await openTodosTab()
}
const openProjectTodos = async () => {
  await openProject(page, PROJECT)
  await openTodosTab()
}
async function addItem(title) {
  const before = await rows()
  await T('todo-add-input').fill(title)
  await T('todo-add-input').press('Enter')
  await until(async () => (await rows()) === before + 1, 10_000)
}
const count = async () => clean(await T('todos-tab-count').innerText().catch(() => ''))
// P6: the Done card is always shown when an item is done (the old collapsed disclosure is gone).
const openDone = async () => {}

try {
  const proj = await createProject(page, { path: repo, name: PROJECT })
  check(!!proj, 'seed: the mock project exists')
  const pid = proj?.id
  const PSCOPE = { kind: 'project', projectId: pid }
  const CSCOPE = { kind: 'chat' }

  // ---------- 1. Project list ----------
  check(await visible('[data-testid=tab-todos]'), '1 the project topbar has a To-dos tab')
  await openTodosTab()
  check(await visible('[data-testid=todos-empty]'), '1 the empty state shows with no items')
  check(clean(await T('todos-empty').innerText()) === EMPTY_TEXT, '1 the empty state text is exact', clean(await T('todos-empty').innerText()))
  await shot('project-empty')

  await addItem('Write the release notes')
  await addItem('Check the export format')
  check((await rows()) === 2, '1 two items were added with Enter', String(await rows()))
  check(/\bYou$/.test(clean(await row('Check the export format').locator('[data-testid=todo-source]').innerText())), "1 the user's own row says who added it (You)")
  check(/^2 open/.test(clean(await T('todos-counts').innerText())), '1 the context sentence leads with the open count', clean(await T('todos-counts').innerText()))
  check((await T('todo-add-input').inputValue()) === '', '1 the add field is cleared after adding')
  check(await until(async () => (await count()).includes('2'), 5000), '1 the tab count shows 2 open items', await count())
  check((await store(PSCOPE)).length === 2, '1 the store holds two items for the project')

  // edit title and add a detail (rendered literally)
  const DETAIL = 'Include <b>x</b> and [link](http://x) as written.'
  await row('Write the release notes').locator('[data-testid=todo-edit]').click()
  await T('todo-edit-title').fill('Write the v1 release notes')
  await T('todo-edit-detail').fill(DETAIL)
  await T('todo-edit-save').click()
  await row('Write the v1 release notes').waitFor({ timeout: 10_000 }).catch(() => {})
  const edited = row('Write the v1 release notes')
  check((await edited.count()) === 1, '1 the edited title shows')
  await edited.locator('[data-testid=todo-detail-toggle]').click()
  await edited.locator('[data-testid=todo-detail]').waitFor({ timeout: 5000 }).catch(() => {})
  const det = edited.locator('[data-testid=todo-detail]')
  check(clean(await det.innerText().catch(() => '')) === DETAIL, '1 the detail shows as plain text', clean(await det.innerText().catch(() => '')))
  check((await det.locator('b, a').count()) === 0, '1 the detail has no b or a element inside (rendered literally)')
  await shot('project-detail')

  // too-long title
  const long = 'x'.repeat(201)
  await T('todo-add-input').fill(long)
  await T('todo-add-input').press('Enter')
  await T('todo-add-error').waitFor({ timeout: 5000 }).catch(() => {})
  check(await visible('[data-testid=todo-add-error]'), '1 a 201 character title shows the add error')
  check((await T('todo-add-input').inputValue()) === long, '1 the typed text is kept after the refusal')
  check((await rows()) === 2 && (await store(PSCOPE)).length === 2, '1 nothing was added for the long title')
  await T('todo-add-input').fill('')

  // complete one
  await row('Write the v1 release notes').locator('[data-testid=todo-check]').click()
  check(await until(async () => (await store(PSCOPE)).some((i) => i.title === 'Write the v1 release notes' && i.status === 'done'), 10_000), '1 completing stores status done')
  check(await until(async () => (await count()).includes('1') && !(await count()).includes('2'), 5000), '1 the tab count drops to 1', await count())
  check((await T('todo-done-toggle').count()) === 0 && (await visible('[data-testid=todo-list-done]')), '1 the Done card shows at once (no collapsed disclosure)')
  check(/1 done this week/.test(clean(await T('todos-counts').innerText())), '1 the context sentence counts done this week', clean(await T('todos-counts').innerText()))
  check(/finished today/.test(clean(await T('todo-list-done').locator('[data-testid=todo-row]').first().innerText())), '1 the done row says when it was finished')
  check((await T('todo-list-open').locator('[data-testid=todo-row]').count()) === 1, '1 one item stays in the open list')
  await openDone()
  check((await T('todo-list-done').locator('[data-testid=todo-row]').count()) === 1, '1 the done item shows under Done')
  check((await T('todo-list-done').locator('[data-testid=todo-row]').first().getAttribute('data-status')) === 'done', '1 the done row has data-status=done')
  await shot('project-done')

  // reopen
  await row('Write the v1 release notes').locator('[data-testid=todo-check]').click()
  check(await until(async () => (await T('todo-list-open').locator('[data-testid=todo-row]').count()) === 2, 10_000), '1 reopening moves the item back to the open list')
  check(await until(async () => (await count()).includes('2'), 5000), '1 the count is 2 again', await count())

  // complete again, Clear done with confirm
  await row('Write the v1 release notes').locator('[data-testid=todo-check]').click()
  await until(async () => (await T('todo-clear-done').count()) > 0, 10_000)
  await openDone()
  await T('todo-clear-done').click()
  await T('todo-clear-done-confirm').waitFor({ timeout: 5000 }).catch(() => {})
  check(await visible('[data-testid=todo-clear-done-confirm]'), '1 Clear done asks for confirmation')
  check((await store(PSCOPE)).length === 2, '1 nothing is cleared before the confirm')
  await T('todo-clear-done-confirm').click()
  check(await until(async () => (await store(PSCOPE)).length === 1, 10_000), '1 Clear done removed the done item')
  check((await row('Write the v1 release notes').count()) === 0, '1 the cleared row is gone')

  // delete the other with confirm
  await row('Check the export format').locator('[data-testid=todo-delete]').click()
  await T('todo-delete-confirm').waitFor({ timeout: 5000 }).catch(() => {})
  check(await visible('[data-testid=todo-delete-confirm]'), '1 Delete asks for confirmation')
  check((await row('Check the export format').count()) === 1, '1 the row stays until the confirm')
  await T('todo-delete-confirm').click()
  check(await until(async () => (await store(PSCOPE)).length === 0, 10_000), '1 Delete removed the item after the confirm')
  check(await until(async () => await visible('[data-testid=todos-empty]'), 5000), '1 the empty state is back')

  // ---------- 2. Start a session from a project item ----------
  await addItem('Draft the changelog')
  // add a detail so the prefill covers title and detail
  await row('Draft the changelog').locator('[data-testid=todo-edit]').click()
  await T('todo-edit-detail').fill('Group by area.')
  await T('todo-edit-save').click()
  await until(async () => (await store(PSCOPE))[0]?.detail === 'Group by area.', 10_000)
  const runsBefore = (await runsOf(pid)).length
  await row('Draft the changelog').locator('[data-testid=todo-start]').click()
  const composer = page.locator('.composer textarea').first()
  await composer.waitFor({ timeout: 10_000 }).catch(() => {})
  const wantPrefill = 'To-do: Draft the changelog\n\nGroup by area.'
  check(await until(async () => (await composer.inputValue()) === wantPrefill, 10_000), '2 Start a session opens the New run page with the prefilled composer', JSON.stringify(await composer.inputValue().catch(() => '')))
  await sleep(500)
  check((await runsOf(pid)).length === runsBefore, '2 nothing was sent: no new run appeared')
  check(!((await store(PSCOPE))[0]?.startedRunIds?.length), '2 the item has no linked run before Send')
  await shot('project-start-prefill')
  const note = T('todo-draft-note')
  check(await until(async () => (await note.count()) === 1, 5000), '2 the prefilled draft shows the "Drafted from your to-do" line')
  const sendWord = await sendLabel()
  const noteText = clean(await note.innerText().catch(() => ''))
  check(noteText === `Drafted from your to-do. Nothing is sent until you press ${sendWord}.`, "2 the line names the page's own send button", `${sendWord} | ${noteText}`)
  const noteId = await note.getAttribute('id')
  check(!!noteId && ((await composer.getAttribute('aria-describedby')) ?? '').split(' ').includes(noteId), '2 the message box is described by the line')
  await composer.fill('')
  check(await until(async () => (await note.count()) === 0, 5000), '2 emptying the draft removes the line')
  await startChangelogAgain()
  check((await until(async () => (await composer.inputValue()) === wantPrefill, 10_000)) && (await until(async () => (await note.count()) === 1, 5000)), '2 Start a session again refills the draft and shows the line')
  await composer.press('Enter')
  const linked = await until(async () => (await store(PSCOPE))[0]?.startedRunIds?.[0], 30_000)
  const projRuns = await runsOf(pid)
  check((await runsOf(pid)).length === runsBefore + 1, '2 pressing Send started one run', String(projRuns.length))
  check(!!linked && projRuns.some((r) => r.id === linked), '2 startedRunIds[0] is the new run', String(linked))
  check((await store(PSCOPE))[0]?.status === 'open', '2 the item stays open')
  await endSession(page)
  await openProjectTodos()
  check(await until(async () => (await row('Draft the changelog').locator('[data-testid=todo-run-link]').count()) >= 1, 10_000), '2 the row shows a run link')
  const linkText = clean(await row('Draft the changelog').locator('[data-testid=todo-run-link]').first().innerText())
  check(/^R\d+: /.test(linkText), "2 the run link uses the run's own label, not \"Session 1\"", linkText)
  await shot('project-run-link')

  // Replacing the whole text before Send leaves the item unlinked, and the line goes.
  const linkedBefore = (await store(PSCOPE))[0]?.startedRunIds?.length ?? 0
  const runsMid = (await runsOf(pid)).length
  await startChangelogAgain()
  await composer.fill('A different task that has nothing to do with the list')
  check(await until(async () => (await note.count()) === 0, 5000), '2 replacing the whole text removes the line')
  await composer.press('Enter')
  await until(async () => (await runsOf(pid)).length === runsMid + 1, 30_000)
  await sleep(1000)
  check((await runsOf(pid)).length === runsMid + 1, '2 the replaced text still starts a run')
  check(((await store(PSCOPE))[0]?.startedRunIds?.length ?? 0) === linkedBefore, '2 that run is not linked to the item')
  await endSession(page)
  await openProjectTodos()

  // ---------- 2b. Break it down (P6; token-free mock markers; nothing is written before Add) ----------
  const draftRows = () => T('todo-draft-row').count()
  const draftIds = () => page.evaluate(() => [...document.querySelectorAll('[data-testid=todo-draft-row]')].map((e) => e.getAttribute('data-draft-id')).join(','))
  const listLen = async () => (await store(PSCOPE)).length
  const disabledNow = async (id) => (await T(id).getAttribute('aria-disabled')) === 'true' || (await T(id).isDisabled())
  await T('todo-add-input').fill('')
  check(await disabledNow('todo-breakdown'), '2b Break it down is off while the box is empty')
  check(/uses the model|asks the model/i.test(clean(await T('todo-add-hint').innerText())) && /cost/i.test(clean(await T('todo-add-hint').innerText())), '2b the hint says before the press that it uses the model and may cost', clean(await T('todo-add-hint').innerText()))
  // What the mock reports as the cost, to check the card shows it (null must read "Not priced", never $0).
  const probe = await page.evaluate((s) => window.orgai.drafts.todos({ scope: s, goal: 'probe [mock:todo-breakdown]' }), PSCOPE)
  const before2b = await listLen()
  await T('todo-add-input').fill('Ship the CSV export [mock:todo-breakdown]')
  await T('todo-breakdown').click()
  check(!!(await until(async () => (await draftRows()) === 3, 15_000)), '2b Break it down shows three drafted rows', String(await draftRows()))
  check((await listLen()) === before2b, '2b nothing is written to the list before Add')
  check((await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'todo-add-input', '2b focus stays in the box after Break it down')
  const costText = clean(await T('todo-draft-cost').innerText())
  const wantCost = probe.costUsd === null ? /Not priced$/ : /\$\d|<\$0\.01/
  check(wantCost.test(costText) && !(probe.costUsd === null && /\$0/.test(costText)), '2b the draft shows its cost as main reported it', `${costText} (probe ${probe.costUsd})`)
  check((await T('todo-draft').locator('a, b, img, code').count()) === 0, '2b drafted text has no markup elements')
  check((await T('todo-draft-check').first().isChecked()) && /^Add /.test((await T('todo-draft-check').first().evaluate((e) => e.closest('label')?.textContent ?? '')).trim()), '2b drafted rows are ticked and named "Add <title>"')
  await shot('breakdown-draft')
  // Untick one, edit another, then Add 2.
  await T('todo-draft-check').nth(2).click()
  check(/^Add 2 to-dos$/.test(clean(await T('todo-draft-add').innerText())), '2b unticking one says "Add 2 to-dos"', clean(await T('todo-draft-add').innerText()))
  await T('todo-draft-edit').first().click()
  await T('todo-edit-title').fill('List the export formats Acme needs (edited)')
  await T('todo-edit-save').click()
  check(!!(await until(async () => (await T('todo-draft-title').first().innerText()) === 'List the export formats Acme needs (edited)', 5000)), '2b Edit changes a drafted title before it is added')
  check((await listLen()) === before2b, '2b editing a draft writes nothing')
  await T('todo-draft-add').click()
  check(!!(await until(async () => (await listLen()) === before2b + 2, 10_000)), '2b Add 2 to-dos writes exactly the two ticked items')
  const drafted = (await store(PSCOPE)).filter((i) => i.origin === 'assistant-draft').map((i) => i.title).sort()
  check(JSON.stringify(drafted) === JSON.stringify(['Add CSV export', 'List the export formats Acme needs (edited)']), '2b main marks both with origin assistant-draft (the renderer never sets it)', drafted.join('; '))
  check(!!(await until(async () => (await T('todo-draft').count()) === 0, 5000)), '2b the draft card leaves after Add')
  check(/Drafted by the assistant/.test(clean(await row('Add CSV export').innerText())), '2b an accepted draft row says "Drafted by the assistant"')
  check((await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'todo-check', '2b focus moves to an added row')
  // A held Ctrl+Enter drafts once: the draft ids stay the same while the key repeats.
  await T('todo-add-input').fill('Plan the release [mock:todo-breakdown]')
  await T('todo-add-input').focus()
  await page.keyboard.down('Control')
  await page.keyboard.down('Enter')
  await until(async () => (await draftRows()) === 3, 15_000)
  const idsOnce = await draftIds()
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter')
  await sleep(1500)
  await page.keyboard.up('Enter')
  await page.keyboard.up('Control')
  check(idsOnce.length > 0 && (await draftIds()) === idsOnce, '2b a held Ctrl+Enter drafts once', `${idsOnce} vs ${await draftIds()}`)
  // Break it down over a waiting draft asks first; Cancel keeps the draft and spends nothing.
  await T('todo-breakdown').click()
  check(!!(await until(async () => (await T('todo-replace-ai-draft-confirm').count()) > 0, 5000)), '2b Break it down over a waiting draft asks before replacing it')
  await page.keyboard.press('Escape')
  await sleep(500)
  check((await draftIds()) === idsOnce, '2b cancelling the replace keeps the draft as it was')
  const beforeDiscard = await listLen()
  await T('todo-draft-discard').click()
  check(!!(await until(async () => (await T('todo-draft').count()) === 0, 5000)), '2b Discard drops the draft')
  check((await listLen()) === beforeDiscard, '2b Discard writes nothing')
  // Odd model output: main cleans it; the card shows at most 8 plain rows and main's notes.
  await T('todo-add-input').fill('Odd things [mock:todo-breakdown-odd]')
  await T('todo-breakdown').click()
  check(!!(await until(async () => (await draftRows()) > 0, 15_000)), '2b the odd draft arrives')
  const oddTitles = await T('todo-draft-title').allInnerTexts()
  check(oddTitles.length <= 8 && oddTitles.every((x) => !/[​‮]/.test(x) && x.length <= 200), '2b odd titles are cleaned and capped at 8', `${oddTitles.length}`)
  check((await T('todo-draft-notes').count()) === 1, "2b main's notes say what was left out")
  await shot('breakdown-odd')
  await T('todo-draft-discard').click()
  await until(async () => (await T('todo-draft').count()) === 0, 5000)
  // Not JSON and a failed call: main's sentence next to the box, the text kept, nothing added.
  for (const [marker, want] of [['[mock:todo-breakdown-junk]', /could not be read/i], ['[mock:todo-breakdown-fail]', /did not answer/i]]) {
    const n = await listLen()
    await T('todo-add-input').fill(`Broken ${marker}`)
    await T('todo-breakdown').click()
    await T('todo-breakdown-error').waitFor({ timeout: 15_000 }).catch(() => {})
    const err = clean(await T('todo-breakdown-error').innerText().catch(() => ''))
    check(want.test(err), `2b ${marker} shows main's sentence`, err)
    check((await T('todo-draft').count()) === 0 && (await listLen()) === n, `2b ${marker} adds nothing and shows no draft`)
    check((await T('todo-add-input').inputValue()) === `Broken ${marker}`, `2b ${marker} keeps the typed text`)
  }
  await shot('breakdown-error')
  await T('todo-add-input').fill('')

  // ---------- 3. Chat list ----------
  await openChatTodos()
  check(await visible('[data-testid=todos-empty]'), '3 the Chat list starts empty (separate from the project list)')
  await addItem('Ask about the weather')
  check((await store(CSCOPE)).length === 1, '3 the Chat item is stored under the chat scope')
  await row('Ask about the weather').locator('[data-testid=todo-check]').click()
  check(await until(async () => (await store(CSCOPE))[0]?.status === 'done', 10_000), '3 completing a Chat item stores done')
  await openDone()
  await row('Ask about the weather').locator('[data-testid=todo-check]').click()
  check(await until(async () => (await store(CSCOPE))[0]?.status === 'open', 10_000), '3 reopening a Chat item stores open')
  await addItem('Remove me')
  await row('Remove me').locator('[data-testid=todo-delete]').click()
  await T('todo-delete-confirm').click()
  check(await until(async () => (await store(CSCOPE)).length === 1, 10_000), '3 deleting a Chat item works')

  const chatBefore = (await runsOf('quick')).length
  await row('Ask about the weather').locator('[data-testid=todo-start]').click()
  await T('assistant-start-quick').waitFor({ timeout: 10_000 }).catch(() => {})
  check(await until(async () => (await chatField().inputValue()) === 'To-do: Ask about the weather', 10_000), '3 Start a session prefills the Chat start page', JSON.stringify(await chatField().inputValue().catch(() => '')))
  await sleep(500)
  check((await runsOf('quick')).length === chatBefore, '3 nothing was sent on Chat')
  await shot('chat-start-prefill')
  await chatField().press('Enter')
  await page.locator('[data-testid=chat-thread]').first().waitFor({ timeout: 20_000 }).catch(() => {})
  const chatLinked = await until(async () => (await store(CSCOPE)).find((i) => i.title === 'Ask about the weather')?.startedRunIds?.[0], 30_000)
  check(!!chatLinked && (await runsOf('quick')).some((r) => r.id === chatLinked), '3 startedRunIds[0] is the new Chat run', String(chatLinked))
  check((await store(CSCOPE)).find((i) => i.title === 'Ask about the weather')?.status === 'open', '3 the Chat item stays open')

  // ---------- 4. An item the assistant adds ----------
  await endSession(page)
  await menu('ask-about-orgai')
  await T('assistant-start-quick').waitFor({ timeout: 10_000 })
  await chatField().fill('Please remember this [mock:todo]')
  await chatField().press('Enter')
  await page.locator('[data-testid=chat-thread]').first().waitFor({ timeout: 20_000 })
  check(!!(await until(async () => addedShown(await mainText()), 30_000)), '4 the mock confirms the added to-do in the transcript')
  check(!!(await until(async () => (await store(CSCOPE)).some((i) => i.title === AGENT_TITLE && i.createdBy === 'agent'), 10_000)), '4 the item is stored with createdBy agent')
  const toasts = await page.locator('.toast, [data-testid=toast]').count()
  if (toasts) check(false, '4 no toast announces the added item', String(toasts))
  else check(true, '4 no toast announces the added item')
  await endSession(page)
  await openChatTodos()
  check(!!(await until(async () => (await row(AGENT_TITLE).count()) === 1, 10_000)), '4 the Chat list shows the assistant item')
  check(!!(await until(async () => (await count()).includes('2'), 5000)), '4 the Chat tab count rose to 2 open items', await count())
  const src = row(AGENT_TITLE).locator('[data-testid=todo-source]')
  check(/^Added by \S/.test(clean(await src.innerText().catch(() => ''))), '4 the row names who added it ("Added by" is spoken, the role or "Assistant" shown)', clean(await src.innerText().catch(() => '')))
  const ctx = row(AGENT_TITLE).locator('[data-testid=todo-detail-toggle]')
  if ((await ctx.count()) > 0) check(/Saved context/.test(clean(await ctx.innerText())), '4 an assistant item with a detail shows "Saved context" on its disclosure', clean(await ctx.innerText()))
  await shot('chat-agent-item')
  await row(AGENT_TITLE).locator('[data-testid=todo-source-link]').click()
  check(!!(await until(async () => addedShown(await mainText()), 15_000)), '4 the source link opens the conversation')
  await endSession(page)

  // ---------- 4b. Team suggestions (P6, [mock:todo-propose]): Dismiss, then Add ----------
  const SUGGESTED = 'Check the export format with Acme'
  const sugs = () => page.evaluate(() => window.orgai.todoSuggestions.list({ kind: 'chat' }))
  const propose = async () => {
    await menu('ask-about-orgai')
    await T('assistant-start-quick').waitFor({ timeout: 10_000 })
    await chatField().fill('Anything to follow up? [mock:todo-propose]')
    await chatField().press('Enter')
    await page.locator('[data-testid=chat-thread]').first().waitFor({ timeout: 20_000 })
    check(!!(await until(async () => (await sugs()).some((x) => x.title === SUGGESTED), 30_000)), '4b the agent proposal is stored as a suggestion')
    await endSession(page)
    await openChatTodos()
  }
  const chatLen = async () => (await store(CSCOPE)).length
  await propose()
  const sugRow = () => T('todo-suggestion').filter({ hasText: SUGGESTED })
  check(!!(await until(async () => (await sugRow().count()) === 1, 10_000)), '4b the suggestion shows in "Suggested by the team"')
  check(/suggested by the team/.test(clean(await T('todos-counts').innerText())), '4b the context sentence counts suggestions', clean(await T('todos-counts').innerText()))
  check(/^\S.* · /.test(clean(await sugRow().locator('[data-testid=todo-suggestion-meta]').innerText())), '4b the suggestion meta names the agent and its age', clean(await sugRow().locator('[data-testid=todo-suggestion-meta]').innerText()))
  check((await sugRow().locator('[data-testid=todo-suggestion-add]').getAttribute('aria-label')) === `Add ${SUGGESTED}`, '4b Add names the suggestion')
  const n4b = await chatLen()
  check(!(await store(CSCOPE)).some((i) => i.title === SUGGESTED), '4b a suggestion is not on the list before Add')
  await shot('suggestion')
  await sugRow().locator('[data-testid=todo-suggestion-dismiss]').click()
  check(!!(await until(async () => (await sugs()).length === 0, 10_000)), '4b Dismiss removes the suggestion')
  check(!!(await until(async () => (await sugRow().count()) === 0, 5000)), '4b the dismissed row leaves the card')
  check((await chatLen()) === n4b, '4b Dismiss adds nothing')
  await propose()
  await until(async () => (await sugRow().count()) === 1, 10_000)
  await sugRow().locator('[data-testid=todo-suggestion-add]').click()
  check(!!(await until(async () => (await store(CSCOPE)).some((i) => i.title === SUGGESTED && i.origin === 'team-suggestion' && i.status === 'open'), 10_000)), '4b Add writes one open item with origin team-suggestion')
  check((await chatLen()) === n4b + 1 && (await sugs()).length === 0, '4b Add removes the suggestion and adds exactly one item')
  check(!!(await until(async () => (await row(SUGGESTED).count()) === 1, 5000)), '4b the added suggestion shows in Open')
  // A stale suggestion (answered elsewhere) is refused by main with a sentence.
  const stale = await page.evaluate(() => window.orgai.todoSuggestions.accept({ scope: { kind: 'chat' }, id: 'tsg_0000000000000000' }).then(() => 'accepted', (e) => String(e?.message ?? e)))
  check(stale !== 'accepted', '4b main refuses a stale suggestion', stale)
  // Keep section 5's snapshot simple: the accepted item stays and is part of it.

  // ---------- 5. Persistence ----------
  // Put one done item on each list so statuses are checked too.
  await openChatTodos()
  const weather = (await store(CSCOPE)).find((i) => i.title === 'Ask about the weather')
  await page.evaluate((i) => window.orgai.todos.save({ id: i.id, scope: i.scope, status: 'done' }), weather)
  const chatSnapshot = (await store(CSCOPE)).map((i) => `${i.title}|${i.status}`).sort()
  const projSnapshot = (await store(PSCOPE)).map((i) => `${i.title}|${i.status}`).sort()
  await endSession(page)
  ;({ app, page, shot } = await relaunch(app, { shotPrefix: 'todos-restart' }))
  page.setDefaultTimeout(10_000)
  await openChatTodos()
  await openDone().catch(() => {})
  const chatAfter = (await store(CSCOPE)).map((i) => `${i.title}|${i.status}`).sort()
  check(JSON.stringify(chatAfter) === JSON.stringify(chatSnapshot), '5 the Chat list and its statuses survive a restart', chatAfter.join('; '))
  check((await row('Ask about the weather').getAttribute('data-status').catch(() => null)) === 'done', '5 the done Chat item shows as done after the restart')
  check((await row(AGENT_TITLE).count()) === 1, '5 the assistant item is still listed')
  await openProjectTodos()
  const projAfter = (await store(PSCOPE)).map((i) => `${i.title}|${i.status}`).sort()
  check(JSON.stringify(projAfter) === JSON.stringify(projSnapshot) && projAfter.length === 3, '5 the project list survives a restart', projAfter.join('; '))
  check((await row('Draft the changelog').locator('[data-testid=todo-run-link]').count()) >= 1, '5 the run link survives a restart')
  await shot('after-restart')
} catch (e) {
  check(false, 'script ran to the end', e.stack ?? String(e))
  await shot('error').catch(() => {})
} finally {
  await endSession(page).catch(() => {})
  await app?.close().catch(() => {})
  removeFixture(repo)
  finish('todos')
}
