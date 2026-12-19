// Shared checks for the Home tab of a stored project (app redesign stream P1: docs/design/app-design-system/pages/Project.md
// and Engagement.md; impl/P1.md). Token-free (mock adapter); called from per-project.mjs (code Home) and engagement.mjs /
// engagement2.mjs (engagement Home) so each script keeps its own project, data dir and cleanup. Not a script of its own.
//
// Start run on a project home starts a run at once with the project's defaults (the owner's decision, SPEC.md section 9);
// these checks hold its guards: an explicit press starts exactly one run and opens Live; a held key, a repeated key and a
// double click start one at most; an open decision or a reached spending cap opens New run instead with the reason in view
// and starts nothing; Configure run always opens New run and starts nothing.
import { check, log, sleep, t, until } from './lib.mjs'

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()

async function setSize(app, page, w, h) {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await page.waitForFunction((cw) => Math.abs(window.innerWidth - cw) <= 1, w, { timeout: t(10_000) }).catch(() => {})
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await sleep(500)
}
async function setTheme(page, theme) {
  await page.evaluate(async (t) => {
    const s = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, theme: t } })
  }, theme)
  await sleep(400)
}
const openHome = async (page) => {
  await page.locator('[data-testid=tab-home]').click()
  await sleep(500)
}
const selectedTab = (page) => page.locator('[role=tablist][aria-label="Project sections"] [role=tab][aria-selected=true]').first().innerText()
// Wait for the selected tab to read as `re`: a click that changes the view is answered a frame or more later.
const tabIs = (page, re) => until(async () => re.test((await selectedTab(page)).trim()), 12_000).then(Boolean)
const tabNow = (page) => selectedTab(page).then((x) => x.trim(), () => '(none)')
const runCount = (page, pid) => page.evaluate(async (id) => (await window.orgai.runs.list(id)).length, pid)
/** Stop every live run, so the project has no open decision (Start run falls back to New run while one waits). */
async function stopLive(page) {
  await page.evaluate(async () => {
    for (const r of await window.orgai.runs.listLive()) await window.orgai.runs.stop(r.id)
  })
  await sleep(800)
}
/** Wait until the box says Start run starts at once (no decision, no cap). */
const gateIs = (page, box, want) => until(async () => (await page.locator(box).getAttribute('data-gate')) === want, 15_000, 150).then(Boolean)

/** The Home page fits its window at this size and theme: no sideways scroll, every card inside the page, cards in a row equally tall. */
async function geometry(page, root, what) {
  const g = await page.evaluate((sel) => {
    const r = document.querySelector(sel)
    if (!r) return null
    const box = r.getBoundingClientRect()
    const out = [...r.querySelectorAll('.ui-card')].filter((e) => {
      const b = e.getBoundingClientRect()
      return b.width > 0 && (b.left < box.left - 1 || b.right > box.right + 1)
    })
    // Cards share their row's height: in every grid row (same top) the cards end at the same bottom.
    const rows = new Map()
    for (const c of r.querySelectorAll('.ui-grid > * > .ui-card')) {
      const b = c.getBoundingClientRect()
      if (b.height < 1) continue
      const k = Math.round(b.top)
      rows.set(k, [...(rows.get(k) ?? []), Math.round(b.bottom)])
    }
    const ragged = [...rows.values()].filter((bs) => Math.max(...bs) - Math.min(...bs) > 1).length
    return { overflowX: r.scrollWidth > r.clientWidth + 1, outside: out.length, pageScroll: document.documentElement.scrollHeight > document.documentElement.clientHeight + 1, ragged }
  }, root)
  check(!!g && !g.overflowX && g.outside === 0 && !g.pageScroll, `${what}: Home fits (no sideways scroll, nothing outside, the window does not scroll)`, JSON.stringify(g))
  check(!!g && g.ragged === 0, `${what}: cards in a row share its height`, JSON.stringify(g))
}

const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

/**
 * Dispatches a paste on `selector` (or the focused element) carrying `image` (a PNG file, like a screenshot on the
 * clipboard: no text) and/or `text`. Returns whether the page cancelled it (a text paste must never be cancelled).
 */
async function pasteOn(page, selector, { image = false, text = '' } = {}) {
  return page.evaluate(
    ([sel, b64, withImage, txt]) => {
      const el = sel ? document.querySelector(sel) : document.activeElement ?? document.body
      if (!el) return null
      const dt = new DataTransfer()
      if (withImage) {
        const bin = atob(b64)
        dt.items.add(new File([Uint8Array.from(bin, (c) => c.charCodeAt(0))], 'screenshot.png', { type: 'image/png' }))
      }
      if (txt) dt.setData('text/plain', txt)
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
      el.dispatchEvent(ev)
      return ev.defaultPrevented
    },
    [selector, TINY_PNG, image, text]
  )
}

/** A real Ctrl/Cmd+V of `text` through the system clipboard (the earlier clipboard text is put back). */
async function realTextPaste(app, page, text) {
  const saved = await app.evaluate(({ clipboard }) => clipboard.readText())
  await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V')
  await sleep(200)
  await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), saved)
}
const thumbs = (page, scope) => page.locator(`${scope} .attach-thumb`).count()

/** Tab until `selector` has focus; true when it got there in `max` presses. */
async function tabTo(page, selector, max = 14) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate((s) => document.activeElement?.matches(s) ?? false, selector)) return true
  }
  return false
}

/** No old page look survives: no `.home-*` / `.code-home` / `.eng-*` classes, no serif or monospace headings. */
async function lookChecks(page, root, tag) {
  const look = await page.evaluate((sel) => {
    const r = document.querySelector(sel)
    const old = r ? [...r.querySelectorAll('*')].filter((e) => [...e.classList].some((c) => /^(home-|eng-|code-home)/.test(c))).map((e) => e.className).slice(0, 5) : ['no root']
    const heads = r ? [...r.querySelectorAll('h2')].map((h) => getComputedStyle(h).fontFamily) : []
    return { old, serif: heads.some((f) => /fraunces|georgia|palatino|iowan/i.test(f)), mono: heads.some((f) => /cascadia|consolas|monospace/i.test(f)), cards: r ? r.querySelectorAll('.ui-card').length : 0 }
  }, root)
  check(look.old.length === 0, `${tag}: no old .home-*, .code-home or .eng-* class remains`, JSON.stringify(look.old))
  check(!look.serif && !look.mono && look.cards >= 2, `${tag}: kit cards with plain card titles (no serif, no monospace headings)`, JSON.stringify(look))
}

export async function codeHomeChecks({ app, page, shot, pid, name, folderName }) {
  const tag = 'code home'
  const BOX = '[data-testid=home-new-run]'
  const FIELD = '[data-testid=home-new-run-text]'
  const START = '[data-testid=home-start-run]'
  const nav = () => page.locator(`#sidebar [data-testid=nav-project][data-name="${name.replace(/"/g, '\\"')}"]`).first()
  // Not for the assistants.
  const helper = page.locator('[data-testid=nav-assistant]').first()
  if (await helper.count()) {
    await helper.click()
    await sleep(600)
    check((await page.locator('[data-testid=tab-home]').count()) === 0, `${tag}: no Home tab for an assistant (Chat and helpers)`)
  }
  await nav().click()
  await sleep(500)
  check((await page.locator('[data-testid=tab-home]').count()) === 1, `${tag}: a stored project has a Home tab`)
  await openHome(page)
  check((await page.locator('[data-testid=project-home]').count()) === 1 && (await page.locator('[data-testid=engagement-home]').count()) === 0, `${tag}: a code project opens the code home, not the engagement home`)
  check(await tabIs(page, /^Home$/), `${tag}: the Home tab is the selected tab`)
  await lookChecks(page, '[data-testid=project-home]', tag)

  // The context row: the repository in one sentence (or a line saying git could not be read) and Open folder.
  // The repository is read after first paint: wait for its sentence (or the line that says it could not be read).
  await until(async () => (await page.locator('[data-testid=home-repo], [data-testid=home-git-none], [data-testid=home-git-failed]').count()) > 0, 15_000)
  const ctx = clean(await page.locator('[data-testid=home-context]').innerText())
  const gitLine = (await page.locator('[data-testid=home-repo]').count()) ? clean(await page.locator('[data-testid=home-repo]').innerText()) : ''
  check(gitLine.length > 0 || /No git information|could not be read/.test(ctx), `${tag}: the context row says the repository in one sentence`, ctx)
  if (gitLine) check(/^\S+/.test(gitLine) && !/folder/i.test(gitLine) && (await page.locator('[data-testid=home-repo] b').count()) === 1, `${tag}: the sentence leads with the branch in bold and leaves the folder to Open folder`, gitLine)
  check((await page.locator('[data-testid=home-open-folder]').count()) === 1 && /Open folder/.test(await page.locator('[data-testid=home-open-folder]').innerText()), `${tag}: Open folder is the context row's action`)
  check(((await page.locator('[data-testid=home-open-folder]').getAttribute('title')) ?? '').includes(folderName), `${tag}: Open folder names the folder in its tooltip`)

  // The ask box: the project's defaults as read-only chips, exactly what Start run uses.
  const chips = await page.evaluate(() => [...document.querySelectorAll('[data-testid=home-defaults] > *')].map((e) => ({ id: e.getAttribute('data-testid'), tag: e.tagName, text: (e.textContent ?? '').trim() })))
  check(
    chips.map((c) => c.id).join() === 'home-scope,home-model,home-permission,home-run-limit' && chips.every((c) => c.tag === 'SPAN') && /^Whole team · \d+ roles?$/.test(chips[0].text) && / lead$/.test(chips[1].text) && /^(\$[\d.]+ a run|No run limit)$/.test(chips[3].text),
    `${tag}: the default chips (team, lead model, permission mode, run limit) are text, not controls`,
    JSON.stringify(chips)
  )
  check((await page.locator(FIELD).getAttribute('placeholder')) === 'What should the team build or fix?', `${tag}: the box asks "What should the team build or fix?"`)
  check(await page.locator(START).isDisabled(), `${tag}: Start run is off while the box is empty`)
  check((await page.locator(START).innerText()).trim() === 'Start run' && (await page.locator('[data-testid=home-configure-run]').innerText()).trim() === 'Configure run', `${tag}: the buttons are Configure run and Start run`)
  check(/Starts a run with these settings/.test(await page.locator('[data-testid=home-start-note]').innerText()) && !/Nothing is sent yet/.test(clean(await page.locator(BOX).innerText())), `${tag}: the box is described by what Start run does (no stale "Nothing is sent yet")`)

  // Keyboard: the box, Attach images, Dictate, Configure run, Start run, then the quick starts.
  await page.locator(FIELD).fill('x')
  await page.locator(FIELD).focus()
  check(await tabTo(page, `${BOX} button[aria-label="Attach images"]`, 1), `${tag}: Tab moves from the box to Attach images`)
  check(await tabTo(page, `${BOX} [data-testid=voice-dictate]`, 1), `${tag}: then to Dictate`)
  check(await tabTo(page, '[data-testid=home-configure-run]', 1), `${tag}: then to Configure run`)
  check(await tabTo(page, START, 1), `${tag}: then to Start run`)
  check(await tabTo(page, '[data-testid=home-quick]', 1), `${tag}: the quick starts follow Start run`)
  await page.locator(FIELD).fill('')

  // To-dos: only with open items; Start fills the New run box (never starts a run).
  check((await page.locator('[data-testid=home-todos]').count()) === 0, `${tag}: no to-do card while the list is empty`)
  await page.evaluate(async (id) => {
    await window.orgai.todos.save({ scope: { kind: 'project', projectId: id }, title: 'Upgrade the test runner' })
    await window.orgai.todos.save({ scope: { kind: 'project', projectId: id }, title: 'Add an index on notes.updated_at' })
  }, pid)
  await page.locator('[data-testid=home-todos]').waitFor({ state: 'visible' })
  check((await page.locator('[data-testid=home-todo-run]').count()) === 2 && (await page.locator('[data-testid=home-todo-done]').count()) === 2, `${tag}: one Start button and one Done checkbox per open to-do`)
  check((await page.locator('[data-testid=home-todos-figure]').count()) === 1 && /2/.test(await page.locator('[data-testid=home-todos-figure]').innerText()), `${tag}: the Open to-dos tile counts them`)
  const runsBeforeTodo = await runCount(page, pid)
  await page.locator('[data-testid=home-todo-run]').first().click()
  const composer = page.locator('.new-run .composer textarea').first()
  await composer.waitFor({ state: 'visible', timeout: t(10_000) })
  check(/^To-do:/.test(await composer.inputValue()), `${tag}: a to-do's Start fills the New run box`, await composer.inputValue())
  check((await runCount(page, pid)) === runsBeforeTodo, `${tag}: a to-do's Start starts nothing`)
  await openHome(page)
  // The Done checkbox marks it done through the to-do store; the row goes.
  // The checkbox is a command (the row leaves once saved), so a plain click, not a stateful check().
  await page.locator('[data-testid=home-todo-done]').nth(1).click()
  check(!!(await until(async () => (await page.locator('[data-testid=home-todo]').count()) === 1, 8000)), `${tag}: Done marks a to-do done and its row leaves`)

  // Configure run: opens New run with the draft, nothing started, focus in its box.
  const runsBefore = await runCount(page, pid)
  await page.locator('[data-testid=home-quick]').first().click()
  await composer.waitFor({ state: 'visible', timeout: t(10_000) })
  const v1 = await composer.inputValue()
  check(v1.includes('Fix a failing test') && /^To-do:/.test(v1), `${tag}: a quick start adds its text to the draft (through New run) and keeps the earlier one`, v1)
  await composer.fill('')
  await openHome(page)
  await page.locator(FIELD).fill('Plan the pagination work')
  await page.locator('[data-testid=home-configure-run]').click()
  await composer.waitFor({ state: 'visible', timeout: t(10_000) })
  check((await composer.inputValue()) === 'Plan the pagination work', `${tag}: Configure run opens New run with the text`, await composer.inputValue())
  await until(() => page.evaluate(() => document.activeElement?.matches('.new-run .composer textarea') ?? false), 3000)
  check(await page.evaluate(() => document.activeElement?.matches('.new-run .composer textarea') ?? false), `${tag}: Configure run puts focus in the New run box`)
  check((await runCount(page, pid)) === runsBefore, `${tag}: Configure run starts nothing`)
  await composer.fill('')
  await openHome(page)

  // Images in the box: the Home box is the New run draft, so what is pasted here is what New run (and a start) takes.
  {
    await page.locator(FIELD).fill('Match this screenshot')
    const cancelledImage = await pasteOn(page, FIELD, { image: true })
    await page.locator(`${BOX} .attach-thumb`).first().waitFor({ state: 'visible', timeout: t(5000) }).catch(() => {})
    check((await thumbs(page, BOX)) === 1 && cancelledImage === true, `${tag}: a screenshot pasted into the Home box (no text on the clipboard) shows a thumbnail`)
    // Focus on a card's link (no text field): an image paste still joins the box.
    await page.locator('[data-testid=home-team-edit]').focus()
    await pasteOn(page, null, { image: true })
    await until(async () => (await thumbs(page, BOX)) === 2, 5000)
    check((await thumbs(page, BOX)) === 2, `${tag}: an image pasted with focus on a card (not a text field) joins the box`)
    check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'home-team-edit'), `${tag}: pasting there does not move focus`)
    const cancelledText = await pasteOn(page, FIELD, { text: 'plain words' })
    check(cancelledText === false, `${tag}: a text-only paste into the box is not cancelled`)
    await page.locator(FIELD).focus()
    await page.locator(FIELD).press('End')
    await realTextPaste(app, page, ' (see image)')
    check((await page.locator(FIELD).inputValue()) === 'Match this screenshot (see image)', `${tag}: a real text paste lands as text in the Home box`, await page.locator(FIELD).inputValue())
    await page.locator('[data-testid=home-configure-run]').click()
    await composer.waitFor({ state: 'visible', timeout: t(10_000) })
    await page.locator('.new-run .attach-thumb').first().waitFor({ state: 'visible', timeout: t(5000) }).catch(() => {})
    check((await page.locator('.new-run .attach-thumb').count()) === 2, `${tag}: Configure run takes both pasted images to New run`)
    while ((await page.locator('.new-run .attach-item').count()) > 0) await page.getByRole('button', { name: 'Remove image 1' }).click()
    await composer.fill('')
    await openHome(page)
    check((await thumbs(page, BOX)) === 0 && (await page.locator(FIELD).inputValue()) === '', `${tag}: the Home box shows the same (now empty) draft`)
  }

  // ---- Start run starts at once (Project.md 5.1) ----
  check(await gateIs(page, BOX, 'start'), `${tag}: with no decision and no cap reached, Start run starts at once (data-gate=start)`, String(await page.locator(BOX).getAttribute('data-reason')))
  await page.locator(FIELD).fill('Add response caching')
  let before = await runCount(page, pid)
  await page.locator(START).click()
  check(await tabIs(page, /^Live$/), `${tag}: Start run opens Live`, await tabNow(page))
  check(!!(await until(async () => (await runCount(page, pid)) === before + 1, 10_000)), `${tag}: Start run started exactly one run`, `${before} -> ${await runCount(page, pid)}`)
  const started = await page.evaluate(async (id) => (await window.orgai.runs.list(id)).sort((a, b) => b.startedAt - a.startedAt)[0], pid)
  check(started?.prompt?.includes('Add response caching') && (started?.team ?? 'org') !== 'single', `${tag}: the run carries the text and is a team run`, JSON.stringify({ p: started?.prompt, team: started?.team }))
  await sleep(800)
  check((await runCount(page, pid)) === before + 1, `${tag}: no second run follows (a press starts one run)`)
  await openHome(page)
  check((await page.locator(FIELD).inputValue()) === '', `${tag}: a started run clears the box`)
  // A decision of that run waits: Needs you is on Home, and Start run opens New run instead, saying why.
  const asked = await page.locator('[data-testid=project-home] [data-testid=dash-needs-you]').waitFor({ state: 'visible', timeout: t(20_000) }).then(() => true, () => false)
  check(asked, `${tag}: the run's decision shows in Needs you on the project home`)
  check(await gateIs(page, BOX, 'configure'), `${tag}: with a decision open, Start run opens New run instead`)
  check((await page.locator(BOX).getAttribute('data-reason')) === 'decision' && /decision is waiting/.test(await page.locator('[data-testid=home-start-refusal]').innerText()) && (await page.locator(START).innerText()).trim() === 'Review and start', `${tag}: the reason is shown above the box and the button reads "Review and start"`)
  check((await page.locator('[data-testid=home-running] [data-testid=home-running-open]').count()) >= 1, `${tag}: Running now lists the run`)
  await shot('code-home-running')
  await page.locator(FIELD).fill('A second task')
  before = await runCount(page, pid)
  await page.locator(START).click()
  await composer.waitFor({ state: 'visible', timeout: t(10_000) })
  check((await composer.inputValue()) === 'A second task' && (await runCount(page, pid)) === before, `${tag}: "Review and start" with a decision open opens New run with the text and starts nothing`)
  await composer.fill('')
  await openHome(page)
  // Answer in place: Allow once on the Needs you row.
  if (asked) {
    const allow = page.locator('[data-testid=project-home] [data-testid=dash-needs-allow]').first()
    const firstKey = await page.locator('[data-testid=project-home] [data-testid=dash-needs-row]').first().getAttribute('data-key').catch(() => null)
    if (await allow.count()) {
      await allow.click()
      const answered = await until(async () => (await page.locator('[data-testid=project-home] [data-testid=dash-needs-row]').count()) === 0 || (await page.locator('[data-testid=project-home] [data-testid=dash-needs-row][data-key]').first().getAttribute('data-key').catch(() => null)) !== firstKey, 15_000)
      check(!!answered, `${tag}: Allow once answers the decision in place (its row leaves)`)
    }
  }
  await page.locator('[data-testid=home-running-open]').first().click().catch(() => {})
  check(await tabIs(page, /^Live$/), `${tag}: a Running now row opens the run`, await tabNow(page))
  await stopLive(page)
  await openHome(page)

  // A held Enter in the box starts one run at most and never sends into the Live composer that takes focus.
  check(await gateIs(page, BOX, 'start'), `${tag}: with the run stopped, Start run starts at once again`)
  await page.locator(FIELD).fill('Held key task')
  before = await runCount(page, pid)
  await page.locator(FIELD).focus()
  await page.keyboard.down('Enter')
  for (let i = 0; i < 14; i++) {
    await sleep(50)
    await page.keyboard.down('Enter')
  }
  await page.keyboard.up('Enter')
  await sleep(1500)
  const afterHeld = await runCount(page, pid)
  check(afterHeld === before + 1, `${tag}: a held Enter in the box starts exactly one run`, `${before} -> ${afterHeld}`)
  // The held key reached the Live composer after the start (holdEnterAfterHandoff): the run holds the one user message.
  const heldRun = await page.evaluate(async (id) => (await window.orgai.runs.list(id)).sort((a, b) => b.startedAt - a.startedAt)[0]?.id, pid)
  const userMsgs = await page.evaluate(async (id) => ((await window.orgai.runs.get(id))?.transcript ?? []).filter((x) => x.block?.kind === 'user' && x.source !== 'harness' && x.agentId === 'root').map((x) => `${x.agentId}:${String(x.block.text).slice(0, 40)}`), heldRun)
  check(userMsgs.length === 1, `${tag}: the held Enter sends nothing more into the Live run (one message from you to the lead)`, JSON.stringify(userMsgs))
  await stopLive(page)
  await openHome(page)
  // A double click on Start run starts one run.
  await gateIs(page, BOX, 'start')
  await page.locator(FIELD).fill('Double click task')
  before = await runCount(page, pid)
  await page.locator(START).dblclick()
  await sleep(1500)
  check((await runCount(page, pid)) === before + 1, `${tag}: a double click on Start run starts exactly one run`, `${before} -> ${await runCount(page, pid)}`)
  await stopLive(page)
  await openHome(page)
  // A held Enter on the focused Start run button: one press, one run.
  await gateIs(page, BOX, 'start')
  await page.locator(FIELD).fill('Held button task')
  before = await runCount(page, pid)
  await page.locator(START).focus()
  await page.keyboard.down('Enter')
  for (let i = 0; i < 10; i++) {
    await sleep(40)
    await page.keyboard.down('Enter')
  }
  await page.keyboard.up('Enter')
  await sleep(1500)
  check((await runCount(page, pid)) === before + 1, `${tag}: a held Enter on Start run starts exactly one run`, `${before} -> ${await runCount(page, pid)}`)
  await stopLive(page)
  await openHome(page)

  // A daily cap already reached: the reason in main's words above the box, Start run opens New run and nothing starts.
  const spentToday = await page.evaluate(async (id) => (await window.orgai.runInsights.projectSpend(id)).day.spentUsd, pid)
  if (spentToday > 0) {
    await page.evaluate(async ([id, cap]) => {
      const p = (await window.orgai.projects.list()).find((x) => x.id === id)
      await window.orgai.projects.save({ ...p, maxDailyUsd: cap })
    }, [pid, Math.max(0.0001, spentToday / 2)])
    // This Home still holds the spend it read before the cap was set, so its gate says start: main is the authority and
    // refuses with its own sentence (role=alert in the box), nothing starts and the draft stays.
    if ((await page.locator(BOX).getAttribute('data-gate')) === 'start') {
      await page.locator(FIELD).fill('Refused by main')
      before = await runCount(page, pid)
      await page.locator(START).click()
      const err = page.locator(`${BOX} [data-testid=composer-error]`)
      const shown = await err.waitFor({ state: 'visible', timeout: t(10_000) }).then(() => true, () => false)
      const errText = shown ? clean(await err.innerText()) : ''
      check(shown && /daily spending limit/.test(errText) && (await err.getAttribute('role')) === 'alert', `${tag}: main's refusal shows in the box as its own sentence (role=alert)`, errText)
      check((await runCount(page, pid)) === before && (await page.locator(FIELD).inputValue()) === 'Refused by main', `${tag}: after main's refusal nothing started and the draft is kept`)
      await page.locator(FIELD).fill('')
    } else log(`note: ${tag}: this Home re-read the spend at once, so main's refusal path was not reached here (startRun.test.ts covers the rethrow)`)
    // A fresh Home reads the project's spend again.
    await page.locator('[data-testid=tab-history]').click()
    await sleep(400)
    await openHome(page)
    check(await gateIs(page, BOX, 'configure'), `${tag}: with today's cap reached, Start run opens New run instead`)
    const refusal = await page.locator('[data-testid=home-start-refusal]').innerText().catch(() => '')
    check((await page.locator(BOX).getAttribute('data-reason')) === 'cap' && /reached its daily spending limit of \$[\d.]+\. It counts from zero again when the day ends/.test(refusal), `${tag}: the reason is main's own sentence`, refusal)
    check((await page.locator('[data-testid=home-start-limits]').count()) === 1, `${tag}: the reason links to Spending limits`)
    await page.locator(FIELD).fill('Over the cap')
    before = await runCount(page, pid)
    await page.locator(START).click()
    await composer.waitFor({ state: 'visible', timeout: t(10_000) })
    check((await runCount(page, pid)) === before, `${tag}: with the cap reached nothing starts from Home`)
    await composer.fill('')
    await page.evaluate(async (id) => {
      const p = (await window.orgai.projects.list()).find((x) => x.id === id)
      const { maxDailyUsd: _d, ...rest } = p
      await window.orgai.projects.save(rest)
    }, pid)
    await openHome(page)
  } else check(false, `${tag}: the started runs recorded some spend today (needed for the cap check)`, String(spentToday))

  // The four figures.
  const spendTile = await page.locator('[data-testid=home-spend]').innerText().catch(() => '')
  check(/Spend this month/.test(spendTile) && !/\$0\.00\b/.test(spendTile) && /(\$|Not priced|Nothing spent)/.test(spendTile), `${tag}: Spend this month shows a figure or a word, never $0.00`, clean(spendTile))
  check((await page.locator('[data-testid=home-spend-limits]').count()) === 1, `${tag}: the Spend tile links to its limits`)
  check(/Runs this month/.test(await page.locator('[data-testid=home-runs-month]').innerText().catch(() => '')), `${tag}: Runs this month is drawn once the project has runs`)
  const health = clean(await page.locator('[data-testid=home-health]').innerText().catch(() => ''))
  check(/Health/.test(health) && /(Passing|Needs a look)/.test(health) && /Last \d+ runs?/.test(health) && !/Tests ran/.test(health), `${tag}: Health reads the last runs (no "Tests ran" without a stored test time)`, health)
  check(/^Last \d+ runs?/.test((await page.locator('[data-testid=home-health-marks]').getAttribute('aria-label')) ?? ''), `${tag}: the outcome marks have a sentence`)

  // Team, Merged lately and the links to their tabs.
  check((await page.locator('[data-testid=home-team] [data-testid=home-team-role]').count()) >= 1, `${tag}: Team lists the roles`)
  if (await page.locator('[data-testid=home-merged]').count()) {
    const subjects = await page.locator('[data-testid=home-merged-row] .ui-row-title').allInnerTexts()
    check(subjects.length >= 1 && subjects.every((s) => s.length > 0 && !s.includes('<')), `${tag}: Merged lately lists commit subjects as plain text`, JSON.stringify(subjects).slice(0, 160))
    await page.locator('[data-testid=home-all-runs]').click()
    check(await tabIs(page, /^History/), `${tag}: All runs opens History`)
    await openHome(page)
  }
  await page.locator('[data-testid=home-team-edit]').click()
  await page.locator('.team-page [data-testid=team-panel-tabs]').waitFor({ state: 'visible', timeout: t(10_000) })
  check(await tabIs(page, /^Team/), `${tag}: the team's Edit opens the Team tab`)
  await openHome(page)
  await page.locator('[data-testid=home-todos-open]').click()
  check(await tabIs(page, /^To-dos/), `${tag}: All to-dos opens the To-dos tab`)
  await openHome(page)

  // Scheduled: only this project's, with its outcome marks; the link opens Schedules.
  check((await page.locator('[data-testid=home-schedules]').count()) === 0, `${tag}: no Scheduled card without a schedule`)
  const sched = await page.evaluate(
    (id) => window.orgai.schedules.save({ name: 'Nightly dependency check', prompt: 'Check dependencies', target: { kind: 'team', projectId: id }, timing: { kind: 'daily', time: '02:00' } }),
    pid
  )
  await page.locator('[data-testid=home-schedules]').waitFor({ state: 'visible' })
  check(clean(await page.locator('[data-testid=home-schedules]').innerText()).includes('Nightly dependency check'), `${tag}: the project's schedule is listed`)
  if (sched?.id) {
    await page.evaluate((sid) => window.orgai.schedules.runNow(sid), sched.id)
    const marks = page.locator('[data-testid=home-schedules] [data-testid=home-nightly]')
    check(await marks.first().waitFor({ state: 'visible', timeout: t(20_000) }).then(() => true, () => false), `${tag}: the schedule row draws its recent outcomes`)
    check(/^Last \d+ runs?:/.test((await marks.first().getAttribute('aria-label')) ?? '') && (await marks.first().getAttribute('role')) === 'img', `${tag}: the outcome marks are one image with a sentence (shape, not colour alone)`)
    await stopLive(page)
  }
  await page.locator('[data-testid=home-schedules-open]').click()
  await page.locator('[data-testid=schedules-view]').waitFor({ state: 'visible', timeout: t(10_000) })
  check(true, `${tag}: the Schedules link opens the Schedules page`)
  await nav().click()
  await sleep(400)
  await openHome(page)

  // Both sizes and themes.
  for (const [w, h] of [[1440, 900], [1024, 640]]) {
    for (const theme of ['dark', 'light']) {
      await setSize(app, page, w, h)
      await setTheme(page, theme)
      await geometry(page, '[data-testid=project-home]', `${tag} ${w}x${h} ${theme}`)
      await shot(`code-home-${w}-${theme}`)
    }
  }
  await setSize(app, page, 1440, 900)
  await setTheme(page, 'dark')
}

export async function engagementHomeChecks({ app, page, shot, name, client, purpose, refFolderName, expectReadOnlyRef = true }) {
  const tag = 'engagement home'
  const BOX = '[data-testid=eng-start]'
  const FIELD = '[data-testid=eng-start-text]'
  const START = '[data-testid=eng-start-button]'
  check((await page.locator('[data-testid=tab-home]').count()) === 1, `${tag}: the engagement has a Home tab`)
  await openHome(page)
  check((await page.locator('[data-testid=engagement-home]').count()) === 1 && (await page.locator('[data-testid=project-home]').count()) === 0, `${tag}: an engagement opens the engagement home, not the code home`)
  check((await page.locator('main[data-kind=engagement]').count()) === 1, `${tag}: the page is marked as an engagement`)
  await lookChecks(page, '[data-testid=engagement-home]', tag)
  check(clean(await page.locator('[data-testid=eng-about] h2').innerText()) === 'What this engagement is for', `${tag}: the purpose card is "What this engagement is for"`)

  // Neutral wording: no stages, sponsors or deliverables.
  const text = clean(await page.locator('[data-testid=engagement-home]').innerText())
  check(!/\b(stage|phase|sponsor|deliverable|milestone)s?\b/i.test(text), `${tag}: neutral wording (no stage, sponsor or deliverable words)`)

  // The context row sentence and the description from real data.
  const facts = clean(await page.locator('[data-testid=eng-facts]').innerText())
  if (client) check(facts.startsWith('For') && facts.includes(client) && (await page.locator('[data-testid=eng-facts] b').innerText()) === client, `${tag}: the sentence says who it is for, the client in bold`, facts)
  check(/started /.test(facts), `${tag}: the sentence gives the start date`, facts)
  if (purpose) check(clean(await page.locator('[data-testid=eng-purpose]').innerText()).includes(purpose), `${tag}: the description shows the engagement document`, clean(await page.locator('[data-testid=eng-purpose]').innerText()))

  // Folders as chips: the working folder writes, a reference folder is read only (full path in the title).
  if (refFolderName) {
    const folders = clean(await page.locator('[data-testid=eng-folders]').innerText())
    check(folders.includes(refFolderName) && (!expectReadOnlyRef || /read only/.test(folders)), `${tag}: the folder chips list the reference folder as read only`, folders)
  }

  // Who does it: an aria-pressed pair; One assistant makes Start run an Ask run (team 'single') under the same guards.
  const team = page.locator('[data-testid=eng-mode-team]')
  const ask = page.locator('[data-testid=eng-mode-ask]')
  check((await team.getAttribute('aria-pressed')) === 'true' && (await ask.getAttribute('aria-pressed')) === 'false', `${tag}: the mode starts on the whole team (aria-pressed)`)
  check((await page.locator(FIELD).getAttribute('placeholder')) === 'What do you need?', `${tag}: the box asks "What do you need?"`)
  check(/ lead$/.test(await page.locator('[data-testid=home-model]').innerText()) && /^(\$[\d.]+ a run|No run limit)$/.test((await page.locator('[data-testid=home-run-limit]').innerText()).trim()), `${tag}: the chips show the lead model and the run limit`)
  await ask.click()
  check((await ask.getAttribute('aria-pressed')) === 'true' && (await team.getAttribute('aria-pressed')) === 'false', `${tag}: choosing One assistant flips aria-pressed`)
  check(/One assistant/.test(await page.locator('[data-testid=eng-start-who]').innerText()) && (await page.locator('[data-testid=home-scope]').innerText()).trim() === 'One assistant', `${tag}: the note and the first chip follow the mode`)
  // The box takes images (same Composer); Configure run carries the text, the image and the mode to New run.
  await pasteOn(page, FIELD, { image: true })
  await page.locator(`${BOX} .attach-thumb`).first().waitFor({ state: 'visible', timeout: t(5000) }).catch(() => {})
  check((await thumbs(page, BOX)) === 1, `${tag}: a pasted image shows a thumbnail in the box`)
  await page.locator(FIELD).fill('What did we agree on the kickoff call?')
  const stickyModes = () => page.evaluate(() => JSON.stringify(Object.keys(localStorage).filter((k) => k.startsWith('orgai.newRunMode.')).sort().map((k) => [k, localStorage.getItem(k)])))
  const stickyBefore = await stickyModes()
  const pid = await page.evaluate(async (n) => (await window.orgai.projects.list()).find((p) => p.name === n)?.id, name)
  const runsBefore = await runCount(page, pid)
  await page.locator('[data-testid=eng-configure-run]').click()
  const composer = page.locator('.new-run .composer textarea').first()
  await composer.waitFor({ state: 'visible', timeout: t(10_000) })
  check((await composer.inputValue()).includes('What did we agree on the kickoff call?'), `${tag}: Configure run opens New run with the text`)
  check((await page.locator('.new-run .attach-thumb').count()) === 1, `${tag}: Configure run opens New run with the pasted image`)
  check(/Ask/.test(await page.locator('[data-testid=new-run-mode]').innerText().catch(() => '')) || (await page.locator('[data-testid=new-run-ask-lead]').count()) === 1, `${tag}: New run opens in Ask mode`)
  check((await runCount(page, pid)) === runsBefore, `${tag}: Configure run starts nothing`)
  await sleep(600)
  check((await stickyModes()) === stickyBefore, `${tag}: the mode is a one-shot: the sticky New run mode in storage is unchanged`, `${stickyBefore} -> ${await stickyModes()}`)
  while ((await page.locator('.new-run .attach-item').count()) > 0) await page.getByRole('button', { name: 'Remove image 1' }).click()
  await composer.fill('')
  await openHome(page)
  // Start run in One assistant mode: an Ask run at once, Live opens.
  check(await gateIs(page, BOX, 'start'), `${tag}: with nothing open Start run starts at once`, String(await page.locator(BOX).getAttribute('data-reason')))
  await ask.click()
  await page.locator(FIELD).fill('Summarise the open questions')
  await page.locator(START).click()
  check(await tabIs(page, /^Live$/), `${tag}: Start run (One assistant) opens Live`, await tabNow(page))
  check(!!(await until(async () => (await runCount(page, pid)) === runsBefore + 1, 10_000)), `${tag}: Start run (One assistant) started one run`)
  const askRun = await page.evaluate(async (id) => (await window.orgai.runs.list(id)).sort((a, b) => b.startedAt - a.startedAt)[0], pid)
  check(askRun?.team === 'single', `${tag}: One assistant starts an Ask run (team "single")`, JSON.stringify({ team: askRun?.team }))
  await stopLive(page)
  await openHome(page)
  await team.click()

  // Keyboard: the mode pair, the box, Configure run and Start run are in the tab order (Start run is off while the box is empty).
  await page.locator(FIELD).fill('x')
  await page.locator('[data-testid=eng-mode-team]').focus()
  check(await tabTo(page, FIELD, 4), `${tag}: Tab goes from the mode pair to the box`)
  check(await tabTo(page, '[data-testid=eng-configure-run]', 3), `${tag}: Configure run is reachable by keyboard`)
  check(await tabTo(page, START, 1), `${tag}: Start run follows Configure run`)
  await page.locator(FIELD).fill('')

  // Links to their tabs.
  await page.locator('[data-testid=eng-edit-description]').click()
  await page.locator('#settings-section-engagement-plan, [data-testid=engagement-plan-section]').first().waitFor({ state: 'visible', timeout: t(10_000) })
  check(await tabIs(page, /^Settings/), `${tag}: Edit description opens the engagement plan in Settings`)
  await openHome(page)
  await page.locator('[data-testid=eng-open-team]').click()
  await page.locator('.team-page [data-testid=team-panel-tabs]').waitFor({ state: 'visible', timeout: t(10_000) })
  check(await tabIs(page, /^Team/), `${tag}: the team's Open opens the Team tab`)
  await openHome(page)
  const know = page.locator('[data-testid=eng-add-knowledge]')
  if (await know.count()) {
    await know.click()
    await page.locator('[data-testid=knowledge-view]').waitFor({ state: 'visible', timeout: t(10_000) })
    check(await tabIs(page, /^Knowledge/), `${tag}: "Add to what the team knows" opens Knowledge`)
    await openHome(page)
  }
  const conn = page.locator('[data-testid=eng-connections] button').first()
  if (await conn.count()) {
    await conn.click()
    await page.locator('.team-page [data-testid=team-panel-tabs]').waitFor({ state: 'visible', timeout: t(10_000) }).then(
      () => check(true, `${tag}: a connection chip opens where connections are managed (Team catalog)`),
      () => check(false, `${tag}: a connection chip opens where connections are managed (Team catalog)`)
    )
    await openHome(page)
  } else check(true, `${tag}: no connection chips without the MCP list (skipped)`)

  // Recent work and Needs you: a live run shows; its decision row jumps to the card; a recent run opens the run.
  const before = await page.locator('[data-testid=eng-run]').count()
  await page.evaluate((id) => window.orgai.runs.start({ projectId: id, prompt: 'Draft the plan' }), pid)
  await page.locator('[data-testid=eng-run]').first().waitFor({ state: 'visible', timeout: t(15_000) })
  check((await page.locator('[data-testid=eng-run]').count()) === Math.min(4, before + 1), `${tag}: starting a run adds one row to Recent work (${before} before)`)
  check(clean(await page.locator('[data-testid=eng-recent]').innerText()).includes('Draft the plan'), `${tag}: Recent work lists the run`)
  const asked = await page.locator('[data-testid=eng-waiting]').waitFor({ state: 'visible', timeout: t(15_000) }).then(() => true, () => false)
  check(asked, `${tag}: a decision of the run shows in Needs you`)
  if (asked) {
    check((await page.locator('[data-testid=eng-waiting] h2').innerText()).trim() === 'Needs you', `${tag}: the card is called "Needs you"`)
    check(await gateIs(page, BOX, 'configure'), `${tag}: with a decision open, Start run opens New run instead`)
  }
  await shot('engagement-home-run')
  if (asked) {
    await page.locator('[data-testid=eng-review]').first().click()
    await page.locator('[data-testid=engagement-home]').waitFor({ state: 'detached', timeout: t(10_000) })
    check(await tabIs(page, /^Live|^Work/), `${tag}: the Needs you row opens the run with its decision`, await tabNow(page))
    await openHome(page)
  }
  await page.locator('[data-testid=eng-run]').first().click()
  await page.locator('[data-testid=engagement-home]').waitFor({ state: 'detached', timeout: t(10_000) })
  check(await tabIs(page, /^Live|^Work/), `${tag}: a recent run opens the run`, await tabNow(page))
  await openHome(page)

  for (const [w, h] of [[1440, 900], [1024, 640]]) {
    for (const theme of ['dark', 'light']) {
      await setSize(app, page, w, h)
      await setTheme(page, theme)
      await geometry(page, '[data-testid=engagement-home]', `${tag} ${w}x${h} ${theme}`)
      await shot(`engagement-home-${w}-${theme}`)
    }
  }
  await setSize(app, page, 1440, 900)
  await setTheme(page, 'dark')
  // Leave no live run behind for the script that called us.
  await stopLive(page)
}
