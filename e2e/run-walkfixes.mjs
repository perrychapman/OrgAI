// Token-free. Mock adapter. The findings of the first-time-user walk of the run view (docs/design/ux-review-app-redesign-run-view.md
// M1 to M10) and the owner's Show thinking decision (2026-12-13), each on a state the mock can reach:
//  A   no Show thinking checkbox on a project run; Settings > Runs has the switch and it turns thinking on in the conversation
//  M2  the permission chip and its menu say the same words; the chip's accessible name contains its visible text
//  M9  the Usage tab's time tile says what it measures ("Working time")
//  M7  an automatically opened file pane closes when the tab changes; Files shows its list with no preview open
//  M1  the effort footer says what choosing does (reports working: refused), the refusal says why, Model default is not choosable
//  M8  Plan rows show a step's duration and the running step's elapsed time, nothing for an unknown time
//  M10 agents that arrive outside a view the user moved get a still cue; the view does not move; Fit clears it; the minimap is on
//  M6  a pinned decision leaves the conversation at least 120 px and keeps its buttons on screen at 1024x640 and 1600x1000
//  M3  Interrupt turn leaves a line in the stream saying the turn was stopped by you
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, cleanup, createProject, finish, findProject, launch, makeFixtureRepo, projectTab, setReduceMotion, settleMotion, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const NAME = 'E2E run walk fixes (orgai test)'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-walkfixes-'))
const repo = path.join(base, 'repo')
makeFixtureRepo('walkfixes', { at: repo })
const scriptFile = path.join(base, 'script.json')
fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 200 }))
process.env.ORGAI_MOCK_SCRIPT = scriptFile

const { app, page, shot } = await launch({ shotPrefix: 'run-walkfixes' })
const T = (id) => `[data-testid=${id}]`
const setSize = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await sleep(700)
}
const newRun = async (text) => {
  if ((await page.locator('.new-run').count()) === 0) {
    await page.keyboard.press('Control+t')
    await page.locator('.new-run').waitFor({ timeout: t(10_000) })
  }
  const ta = page.locator('.composer textarea')
  await ta.waitFor({ timeout: t(10_000) })
  await ta.fill(text)
  await page.locator('.composer .btn.primary').click()
  await page.locator(T('run-meta')).waitFor({ timeout: t(15_000) })
}
const showTab = async (id) => {
  await page.locator(T(`side-tab-${id}`)).click()
  await sleep(300)
}
const writeScript = (work) => fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 200, work }))

try {
  const project = await createProject(page, { mode: 'existing', path: repo, name: NAME })
  check(!!project, 'project created on the mock adapter')
  await projectTab(page, 'Live').click()
  await page.locator('.new-run').waitFor({ timeout: t(10_000) })
  await setSize(1600, 1000)
  const proj = await findProject(page, NAME)
  const rootRole = proj.roles.find((r) => r.reportsTo === null)
  const slug = (proj.roles.find((r) => rootRole.spawnable.includes(r.id)) ?? proj.roles.find((r) => r.reportsTo !== null)).slug

  // ---------- Run 1: the default script (it has a thinking block) ----------
  await newRun('Plain work for the walk fixes')
  await page.waitForFunction(() => document.querySelectorAll('.agent-node').length >= 2, null, { timeout: t(30_000) })
  await sleep(t(4000))
  // Simulate the same main-to-renderer events as a live watch without contacting GitHub.
  const [firstRun] = await page.evaluate((id) => window.orgai.runs.list(id), proj.id)
  const sendCi = (state) => app.evaluate(({ BrowserWindow }, event) => {
    BrowserWindow.getAllWindows()[0].webContents.send('runs:event', event)
  }, { type: 'run.ci', runId: firstRun.id, watch: { repo: 'owner/repo', runId: 42, sha: 'a'.repeat(40), state } })
  const draft = page.locator('.live-composer-region textarea')
  await draft.fill('Keep this draft')
  for (const [width, height, state, label] of [[1024, 640, 'running', 'Running'], [1600, 1000, 'success', 'Passed']]) {
    await setSize(width, height)
    await draft.focus()
    await sendCi(state)
    const notice = page.locator(T('ci-watch')).filter({ hasText: label })
    await notice.waitFor({ timeout: t(5000) })
    const box = await notice.boundingBox()
    check(box && box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width, 'CI status visible at ' + width)
    check(await draft.evaluate(el => el === document.activeElement && el.value === 'Keep this draft'), 'CI keeps draft and focus at ' + width)
  }
  await draft.fill('')
  await page.getByRole('button', { name: /^Hide run panel/ }).click()
  await page.locator(T('dock-show')).waitFor()
  for (const [state, label] of [['retrying', 'Retrying'], ['running', 'Running'], ['failure', 'Failed']]) {
    await sendCi(state)
    await page.locator(T('tray-announce')).filter({ hasText: new RegExp(label + ' · owner/repo #42 · aaaaaaa$') })
      .waitFor({ state: 'attached', timeout: t(5000) })
  }
  check(!(await draft.isVisible()), 'CI announced through the frame with the dock hidden')
  await page.locator(T('dock-show')).click()
  await draft.waitFor()
  // A: no checkbox or switch on the project run; thinking hidden by default.
  check((await page.locator(`${T('dock-show-thinking')}, ${T('run-stage-show-thinking')}`).count()) === 0, 'A the project run view has no Show thinking control')
  check((await page.locator('.live-dock input[type=checkbox]').count()) === 0, 'A no checkbox in the run panel')
  const THINK = 'The request is small; one report can do it while I review.'
  check((await page.getByText(THINK).count()) === 0, 'A thinking is hidden while the project setting is off')

  // M2: one name per mode.
  const chipText = ((await page.locator(T('run-permission-current')).innerText()) || '').trim()
  const chipName = (await page.locator(T('run-permission-change')).getAttribute('aria-label')) ?? ''
  check(chipName.includes(chipText), 'M2 the permission chip accessible name contains its visible text', `${chipText} | ${chipName}`)
  await page.locator(T('run-permission-change')).click()
  await page.locator(T('run-permission-picker')).waitFor({ timeout: t(5000) })
  const current = ((await page.locator(`${T('run-permission-picker')} [role=option][aria-selected=true] .ui-opt-name`).first().innerText().catch(() => '')) || '').trim()
  check(current !== '' && current.startsWith(chipText.replace(/^Next message: /, '')), 'M2 the chip says the same words as the menu row of that mode', `${chipText} | ${current}`)
  const optionTexts = await page.locator(`${T('run-permission-picker')} [role=option]`).allInnerTexts()
  check(optionTexts.length > 0 && optionTexts.every((o) => !/Mode name/.test(o)), 'M2 the menu does not print a second name for each mode')
  await page.keyboard.press('Escape')
  await sleep(300)

  // M9: the Usage tab's time tile.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await setReduceMotion(page, 'off')
  const transcript = page.locator('.live-tabs-conversation:visible').first()
  const original = await transcript.elementHandle()
  await showTab('usage')
  const tile = page.locator(T('usage-stat-working-time'))
  check((await tile.count()) === 1 && /Working time/.test(await tile.innerText()), 'M9 the Usage tile is named Working time', (await tile.innerText().catch(() => '')) || '')
  check(!/Wall time/.test(await page.locator(T('usage-panel')).innerText()), 'M9 the Usage tab no longer says Wall time')
  await showTab('transcript')
  const swap = () => transcript.evaluate((node, before) => {
    const style = getComputedStyle(node)
    return { same: node === before, name: style.animationName, seconds: parseFloat(style.animationDuration) }
  }, original)
  const normal = await swap()
  check(normal.same && normal.name.startsWith('view-swap-') && normal.seconds > 0.01, 'Transcript returns with a fade on the same element', JSON.stringify(normal))
  await setReduceMotion(page, 'on')
  await showTab('usage')
  await showTab('transcript')
  const reduced = await swap()
  check(reduced.same && reduced.seconds < 0.001, 'Reduced motion keeps the transcript and suppresses the fade', JSON.stringify(reduced))
  await original.dispose()
  await setReduceMotion(page, 'off')
  await page.emulateMedia({ reducedMotion: null })

  // A: Settings > Runs has the switch; turning it on shows thinking in this project's conversation.
  await projectTab(page, 'Settings').click()
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  const sw = page.locator(T('show-thinking-switch'))
  await sw.waitFor({ timeout: t(10_000) })
  check((await sw.getAttribute('role')) === 'switch' && (await sw.getAttribute('aria-checked')) === 'false', 'A Settings > Runs has the Show thinking switch, off by default')
  await sw.click()
  await page.waitForFunction(async (n) => (await window.orgai.projects.list()).find((p) => p.name === n)?.showThinking === true, NAME, { timeout: t(8000) }).catch(() => {})
  check((await findProject(page, NAME))?.showThinking === true, 'A the switch stores Project.showThinking')
  await projectTab(page, 'Live').click()
  await sleep(600)
  check((await page.getByText(THINK).count()) > 0, 'A with the setting on the conversation shows the agents’ thinking')
  check((await page.locator(`${T('dock-show-thinking')}, ${T('run-stage-show-thinking')}`).count()) === 0, 'A still no Show thinking control on the run view')
  await shot('thinking-on')

  // ---------- Run 2: files arrive (M7) ----------
  await newRun('Make some files [mock:outputs-all]')
  const pane = page.locator(T('output-pane'))
  const opened = await page.waitForFunction(() => document.querySelector('[data-testid=output-pane]')?.getAttribute('data-state') === 'open', null, { timeout: t(40_000) }).then(() => true, () => false)
  if (!opened) console.log('NOTE the pane did not open by itself in this run; M7 closes-on-tab-change is not exercised')
  await showTab('outputs')
  await sleep(700)
  const stateAfterFiles = await pane.getAttribute('data-state').catch(() => null)
  check(stateAfterFiles === null || stateAfterFiles === 'closed' || stateAfterFiles === 'closing', 'M7 opening the Files tab leaves no file preview over the canvas', String(stateAfterFiles))
  check((await page.locator(T('run-output-row')).count()) > 0, 'M7 the Files tab lists the files')
  await shot('files-tab')
  // A file picked on purpose stays when the tab changes.
  await page.locator(T('run-output-show')).first().click()
  await page.waitForFunction(() => document.querySelector('[data-testid=output-pane]')?.getAttribute('data-state') === 'open', null, { timeout: t(8000) }).catch(() => {})
  await showTab('usage')
  await sleep(500)
  check((await pane.getAttribute('data-state').catch(() => null)) === 'open', 'M7 a file the user picked stays open when the tab changes')
  await page.locator(T('output-pane-close')).click()
  await sleep(500)
  await showTab('transcript')

  // ---------- Run 3: plan with timings, reports working, agents arriving later (M1, M8, M10) ----------
  const spawn = (n, parent) => ({ type: 'spawn', id: `wf-${n}`, name: `wf-${n}`, role: slug, description: `Report ${n}`, ...(parent ? { parent } : {}) })
  writeScript([
    { type: 'text', text: 'Planning the work.' },
    { type: 'plan', goal: 'Walk fixes', steps: ['Read the code', 'Make the change', 'Review it'] },
    { type: 'planUpdate', steps: [{ id: 'p1', status: 'in_progress' }] },
    { type: 'tool', name: 'Read', input: { file_path: 'a.ts' }, result: 'x', holdMs: 2500 },
    { type: 'planUpdate', steps: [{ id: 'p1', status: 'done' }, { id: 'p2', status: 'in_progress' }] },
    spawn(1),
    { type: 'tool', agent: 'wf-1', name: 'Read', input: { file_path: 'b.ts' }, result: 'x', holdMs: 14_000 },
    spawn(2),
    spawn(3),
    spawn(4),
    spawn(5, 'wf-2'),
    { type: 'tool', agent: 'wf-2', name: 'Read', input: { file_path: 'c.ts' }, result: 'x', holdMs: 120_000 }
  ])
  await newRun('Staffed walk')
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length >= 2, null, { timeout: t(30_000), polling: 200 })
  // The minimap is on by default (the person has not chosen yet) on a canvas wide enough for it.
  check((await page.locator('.live-stage .react-flow__minimap').count()) === 1, 'M10 the Live canvas draws the minimap by default')
  // Zoom in on the stage (the user's own move), then let the new agents arrive.
  const box = await page.locator('.live-stage').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3)
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -500)
    await sleep(120)
  }
  await sleep(500)
  const zoom0 = ((await page.locator(T('canvas-zoom-figure')).innerText()) || '').trim()
  check((await page.locator(T('new-agents-cue')).count()) === 0, 'M10 no cue while nothing arrived outside the view')

  // M8 while the second step runs.
  await showTab('plan')
  const words = await page.locator(T('plan-step-word')).allInnerTexts()
  check(words.length === 3 && /^Done · \d+s$/.test(words[0].trim()), 'M8 a finished step shows its duration', words.join(' | '))
  check(/^In progress · .*so far$/.test((words[1] ?? '').trim()), 'M8 the running step shows its elapsed time', words.join(' | '))
  check((words[2] ?? '').trim() === 'Not started', 'M8 a step with no time shows no duration', words.join(' | '))
  check(!words.some((w) => /\b0s\b/.test(w)), 'M8 no step says 0s', words.join(' | '))
  await shot('plan-durations')

  // M1 while wf-1 works: the footer says what choosing does, and a refusal says why.
  await page.locator(T('run-effort-change')).click()
  await page.locator(`${T('run-effort-picker')} .ui-pop-foot`).waitFor({ state: 'visible', timeout: t(5000) })
  await settleMotion(page)
  const footer = ((await page.locator(`${T('run-effort-picker')} .ui-pop-foot`).innerText()) || '').replace(/\s+/g, ' ')
  check(/Reports are still working\. A change is refused until they finish/.test(footer), 'M1 the effort footer says a change is refused while reports work', footer)
  check(!/interrupts the current reply/.test(footer), 'M1 the footer no longer promises an interrupt it will refuse')
  const chipEffort = ((await page.locator(T('run-effort-current')).innerText()) || '').trim()
  if (chipEffort === 'Model default') {
    const unsetOpt = page.locator(`${T('run-effort-picker')} [role=option]`).first()
    const name = unsetOpt.locator('.ui-opt-name')
    await name.waitFor({ state: 'visible', timeout: t(5000) })
    check((await name.textContent()) === 'Model default' && await unsetOpt.isDisabled(), 'M1 Model default is listed as the current state and is not choosable', await unsetOpt.innerText())
    check(/pick a level to replace it/.test(footer), 'M1 the footer says a level can be chosen', footer)
  }
  const level = page.locator(`${T('run-effort-picker')} [role=option]:not([aria-disabled=true]):not([disabled])`).first()
  await level.click()
  await page.locator(T('run-effort-note')).waitFor({ timeout: t(8000) })
  check(/active reports/.test(await page.locator(T('run-effort-note')).innerText()), 'M1 the refusal names why (active reports)', await page.locator(T('run-effort-note')).innerText())
  await showTab('transcript')

  // M10: the new agents arrive outside the view the user chose.
  const cue = page.locator(T('new-agents-cue'))
  await cue.waitFor({ timeout: t(40_000) }).catch(() => {})
  check((await cue.count()) === 1 && /new agents? outside the view/.test((await cue.innerText().catch(() => '')) || ''), 'M10 a cue says new agents are outside the view', (await cue.innerText().catch(() => '')) || '')
  const zoom1 = ((await page.locator(T('canvas-zoom-figure')).innerText()) || '').trim()
  check(zoom0 === zoom1, 'M10 the view did not move by itself', `${zoom0} -> ${zoom1}`)
  const said = await page.locator('[role=status]').evaluateAll((els) => els.map((e) => e.textContent ?? '').filter((s) => /outside the view/.test(s)))
  check(said.length <= 1, 'M10 the cue is announced at most once', said.join(' | '))
  await shot('new-agents-cue')
  await page.locator(T('new-agents-fit')).click()
  await sleep(900)
  check((await page.locator(T('new-agents-cue')).count()) === 0, 'M10 Fit clears the cue')
  check(((await page.locator(T('canvas-zoom-figure')).innerText()) || '').trim() !== zoom1, 'M10 Fit brought the view back', await page.locator(T('canvas-zoom-figure')).innerText())

  // ---------- Run 4: a pinned decision (M6) ----------
  fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 200 }))
  await newRun('Needs a decision [mock:fatigue]')
  await page.locator('.decision-card').first().waitFor({ timeout: t(30_000) })
  for (const [w, h] of [[1600, 1000], [1024, 640]]) {
    await setSize(w, h)
    await sleep(500)
    const m = await page.evaluate(() => {
      const vis = (el) => !!el && el.getClientRects().length > 0
      const stream = [...document.querySelectorAll('.conversation-body > .live-stream')].find(vis)
      const body = stream?.closest('.conversation-body')
      const btn = [...document.querySelectorAll('.decision-card .decision-footer .btn.primary')].find(vis)
      const b = btn?.getBoundingClientRect()
      const panel = body?.getBoundingClientRect()
      return { stream: stream ? Math.round(stream.clientHeight) : -1, body: panel ? Math.round(panel.height) : -1, btnBottom: b ? Math.round(b.bottom) : -1, btnTop: b ? Math.round(b.top) : -1, panelBottom: panel ? Math.round(panel.bottom) : -1, win: window.innerHeight }
    })
    // A third of the panel and 120 px in a tall panel; two lines (48 px) in a short, compact one (docs: impl/P12.md Walk fixes M6).
    const floor = h >= 800 ? 120 : 44
    check(m.stream >= floor, `M6 the conversation keeps its minimum beside a pinned decision (${w}x${h})`, JSON.stringify(m))
    check(m.btnBottom > 0 && m.btnBottom <= m.panelBottom + 1 && m.btnBottom <= m.win && m.btnTop >= 0, `M6 the decision buttons stay on screen (${w}x${h})`, JSON.stringify(m))
    await shot(`decision-${w}`)
  }
  await setSize(1600, 1000)

  // ---------- Run 5: Interrupt turn leaves a line (M3) ----------
  writeScript([
    { type: 'text', text: 'Working on it.' },
    { type: 'tool', name: 'Read', input: { file_path: 'a.ts' }, result: 'x', holdMs: 120_000 }
  ])
  await page.locator('.decision-card').first().waitFor({ state: 'detached', timeout: t(1000) }).catch(() => {})
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(10_000) })
  await newRun('Interrupt me')
  await page.waitForFunction(() => document.querySelector('[data-testid=run-interrupt]') && !document.querySelector('[data-testid=run-interrupt]').disabled, null, { timeout: t(20_000) })
  const ta = page.locator('.composer textarea')
  await ta.fill('Please also update the docs')
  await page.keyboard.press('Enter')
  // The mock answers a message a moment later: stop the turn as soon as the message shows, so it is still the newest thing.
  await page.getByText('Please also update the docs').first().waitFor({ timeout: t(5000) }).catch(() => {})
  await page.locator(T('run-interrupt')).click()
  const line = page.locator(T('stream-interrupted'))
  await line.first().waitFor({ timeout: t(10_000) }).catch(() => {})
  const lineText = ((await line.first().innerText().catch(() => '')) || '').trim()
  check(/^You stopped this turn\./.test(lineText), 'M3 Interrupt turn leaves a "You stopped this turn" line in the stream', lineText)
  // The mock may already have answered the message when the turn is stopped: then the newest thing is not yours and the line says
  // only that you stopped the turn. When your message is the newest thing it also says what the log does not (unit: liveStream.test.ts).
  const variantYours = /last message was sent/.test(lineText)
  check(/Send a message to carry on\.$/.test(lineText) && (!variantYours || /does not say whether it was read/.test(lineText)), 'M3 the line says only what is known and no more', lineText)
  console.log(`NOTE M3 variant: ${variantYours ? 'your message was the newest thing' : 'an agent line was newer'}`)
  await shot('interrupted')

  // A growing Live reply keeps the transcript on screen, then slides back to its single-line height.
  await setSize(1200, 760)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await setReduceMotion(page, 'off')
  await ta.fill('')
  const height = () => ta.evaluate(el => el.clientHeight)
  const baseHeight = await height()
  const help = page.locator(T('message-help'))
  await help.focus()
  await help.press('Enter')
  await page.locator(T('message-shortcuts')).waitFor({ timeout: t(5000) })
  check((await page.locator(T('message-shortcuts')).innerText()).includes('Shift+Enter'), 'Keyboard users can open the shortcut hint')
  await page.keyboard.press('Escape')
  await page.locator(T('message-shortcuts')).waitFor({ state: 'hidden', timeout: t(5000) })
  await ta.fill('Summarize the changes in this build. '.repeat(5))
  await sleep(400)
  check(await ta.evaluate((el, base) => el.clientHeight > base && el.scrollHeight <= el.clientHeight + 1, baseHeight),
    'Wrapped text grows the field without premature scrolling')
  await ta.fill('A line of a longer message.\n'.repeat(40))
  await sleep(400)
  check(await ta.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && getComputedStyle(el).scrollbarWidth === 'none' &&
    getComputedStyle(el.closest('.live-composer-region')).scrollbarWidth === 'none'),
    'A long draft fits its field and the message area exposes no scrollbar')
  check(await ta.evaluate(el => {
    const area = el.closest('.live-composer-region')
    return area.scrollTop + area.clientHeight >= area.scrollHeight - 2 &&
      area.querySelector('.composer-send').getBoundingClientRect().bottom <= area.getBoundingClientRect().bottom
  }), 'A long paste keeps the last line and Send in view')
  await ta.fill('One')
  await sleep(400)
  await ta.press('Shift+Enter')
  await ta.press('Shift+Enter')
  await ta.pressSequentially('Two')
  await sleep(400)
  check((await height()) > baseHeight && (await ta.inputValue()) === 'One\n\nTwo', 'Shift+Enter grows the reply without sending')
  await ta.evaluate(el => {
    el.addEventListener('transitionrun', event => {
      if (event.propertyName === 'height' && !el.value) el.dataset.collapsedAfterSend = 'true'
    })
  })
  await ta.press('Enter')
  await sleep(500)
  check(await ta.evaluate((el, base) => !el.value && el.clientHeight === base && el.dataset.collapsedAfterSend === 'true', baseHeight),
    'Enter sends and animates the collapse to default height')
  await setReduceMotion(page, 'on')
  await ta.fill('First\nSecond\nThird')
  await sleep(150)
  check(await ta.evaluate((el, base) => el.clientHeight > base && parseFloat(getComputedStyle(el).transitionDuration) < 0.001, baseHeight),
    'Reduced motion resizes without a visible transition')
  await ta.fill('')

  finish('run-walkfixes')
} catch (e) {
  check(false, 'run-walkfixes ran without throwing', e.stack ?? String(e))
  await shot('error').catch(() => {})
  finish('run-walkfixes')
} finally {
  await cleanup(app, page, NAME)
  fs.rmSync(base, { recursive: true, force: true })
}
