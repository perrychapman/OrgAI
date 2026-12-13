// Token-free. Mock adapter, temp ORGAI_DATA_DIR. Concurrent runs: two run tabs (R1/R2), the run header names the
// viewed run, the New run page is blank, a finished run's composer continues the same conversation (Send, one tab per chain, merged feed with a divider, focus stays in the composer; relaunch shows the cut notice), the
// sidebar lists open runs, the History tab lists runs, the run-messaging Switch persists, and "Open in new window"
// opens a window scoped to #/run/<projectId>/<runId> whose title carries the run tag.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, cleanup, createProject, endSession, finish, findProject, launch, log, relaunch, makeFixtureRepo, openProject, openViewMenu, projectTab, resetFinishedAgentsChoice, screenshot, showFinishedAgents, sleep, t, until } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
// Per-run script file: starts as the default work script (only the delay is set); the MCP step rewrites it.
const scriptFile = path.join(fs.mkdtempSync(path.join(TMP, 'orgai-e2e-runs-script-')), 'script.json')
fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 400 }))
process.env.ORGAI_MOCK_SCRIPT = scriptFile

const NAME = 'E2E runs (orgai test)'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-runs-'))
const repo = path.join(base, 'repo')
makeFixtureRepo('runs', { at: repo })

let { app, page, shot } = await launch({ shotPrefix: 'runs' })
// Start from a defined window size so the flow is the same on every runner. E2E_RUNS_START=1000x700 first shrinks the
// window (the sidebar becomes a rail, as on a small CI screen) and then widens it to the working size again.
const resizeTo = async (cw, ch, want) => {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [cw, ch])
  await page.waitForFunction((w) => Math.abs(window.innerWidth - w) <= 1, cw, { timeout: t(10_000) }).catch(() => {})
  for (let i = 0; i < 40; i++) {
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    if ((await page.evaluate(() => document.querySelector('.app')?.getAttribute('data-sidebar'))) === want) break
    await sleep(250)
  }
}
if (process.env.E2E_RUNS_START) {
  const [nw, nh] = process.env.E2E_RUNS_START.split('x').map(Number)
  await resizeTo(nw, nh, nw < 1180 ? 'rail' : 'full')
}
await resizeTo(1424, 881, 'full')
await page.evaluate(() => {
  window.dispatchEvent(new Event('resize'))
})
const tabsBar = () => page.getByRole('tablist', { name: 'Project sections' })
const startOnPage = async (text) => {
  const ta = page.locator('.composer textarea')
  await ta.waitFor({ timeout: t(10_000) })
  await ta.fill(text)
  await page.locator('.composer .btn.primary').click()
}
try {
  const project = await createProject(page, { mode: 'existing', path: repo, name: NAME })
  check(!!project, 'project created on the mock adapter')
  check(project?.runMessaging !== false, 'run messaging is on by default')
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  await page.locator('.new-run').waitFor({ timeout: t(10_000) })

  await startOnPage('First concurrent task')
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  check((await page.locator('[data-testid=run-meta]').count()) === 0 && (await page.locator('.agent-node').count()) === 0, 'New run page shows no old run metadata or nodes')
  await startOnPage('Second concurrent task')
  await page.waitForFunction(() => document.querySelectorAll('.run-tablist [role="tab"]').length === 2 && !document.querySelector('.new-run'), null, { timeout: t(15_000) })
  await sleep(600)

  const tabs = await page.locator('.run-tablist [role="tab"] .run-tab-index').allInnerTexts()
  check(tabs.length === 2 && new Set(tabs).size === 2 && tabs.includes('R1') && tabs.includes('R2'), 'two concurrent runs have distinct R1/R2 tabs', tabs.join(','))
  const hdr2 = (await page.locator('[data-testid=run-strip] .run-tab[aria-selected=true]').getAttribute('aria-label')) ?? ''
  check(hdr2.startsWith('R2') && /Second concurrent/.test(hdr2), 'the active run tab names the viewed run (R2)', hdr2)
  await page.locator('.run-tablist [role="tab"]', { hasText: 'R1' }).click()
  await sleep(500)
  const hdr1 = (await page.locator('[data-testid=run-strip] .run-tab[aria-selected=true]').getAttribute('aria-label')) ?? ''
  check(hdr1.startsWith('R1') && /First concurrent/.test(hdr1), 'switching tabs changes the active tab to R1', hdr1)
  const liveRuns = await page.evaluate(() => window.orgai.runs.listLive())
  check(Array.isArray(liveRuns) && liveRuns.length === 2, 'runs.listLive reports both runs', String(liveRuns?.length))

  // Sidebar: the project row expands to its open runs. The chevron exists only in the full sidebar, and a click that
  // lands while the window is still resizing can hit the rail's Expand button (which persists an explicit choice), so
  // wait for the full sidebar first.
  await page.waitForFunction(() => document.querySelector('.app')?.getAttribute('data-sidebar') === 'full', null, { timeout: t(15_000) }).catch(() => {})
  const toggle = page.locator('#sidebar button.ui-nav-toggle').first()
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await sleep(200)
  check((await page.locator('#sidebar .ui-subs [data-testid=nav-run]').count()) === 2, 'sidebar project row lists its two open runs')
  await shot('two-runs')

  // Hash deep link: a second window scoped to R1.
  const proj = await findProject(page, NAME)
  const runs = await page.evaluate((id) => window.orgai.runs.list(id), proj.id)
  const r1 = [...runs].sort((a, b) => a.startedAt - b.startedAt)[0]
  await page.evaluate((t) => window.orgai.window.openRun(t), { projectId: proj.id, runId: r1.id })
  let win2
  for (let i = 0; i < t(30) && !win2; i++) {
    win2 = app.windows().find((w) => w !== page)
    if (!win2) await sleep(500)
  }
  check(!!win2, 'window:openRun opens a second window')
  if (win2) {
    await win2.waitForSelector('[data-testid=run-meta]', { timeout: t(20_000) }).catch(() => {})
    await sleep(500)
    check(win2.url().includes(`#/run/${proj.id}/${r1.id}`), 'second window loads the run hash', win2.url())
    const title = await win2.title()
    check(/R1/.test(title), 'second window title carries the run tag R1', title)
    await screenshot(win2, 'runs-window')
    await win2.close().catch(() => {})
  }
  const bad = await page.evaluate(() => window.orgai.window.openRun({ projectId: '../x', runId: 'nope' }).then(() => 'ok', (e) => String(e.message ?? e)))
  check(bad !== 'ok', 'window:openRun refuses a malformed target', bad)

  // Finish R1: the composer continues the same conversation.
  await page.locator('.run-tablist [role="tab"]', { hasText: 'R1' }).click()
  await sleep(300)
  // H4: a pending permission card must go away when its session ends.
  const permCards = page.locator('article.decision-card[data-kind="permission"]')
  await permCards.first().waitFor({ timeout: t(15_000) }).catch(() => {})
  const permBefore = await permCards.count()
  check(permBefore >= 1, 'a pending permission card is shown before End session', String(permBefore))
  if (permBefore >= 1) {
    const needsRow = page.locator('[data-testid=needs-you-row]')
    check((await needsRow.count()) >= 1, 'the Needs you row appears in the sidebar while a decision is pending')
  }
  if (permBefore >= 1) {
    // Tray placement at 1024x640: under the stage (never beside it), the stage keeps 55 percent of the frame, cards go compact.
    const prevSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize())
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640))
    await page.waitForFunction(() => Math.abs(window.innerWidth - 1024) <= 1, null, { timeout: t(10_000) }).catch(() => {})
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    await sleep(700)
    const tm = await page.evaluate(() => {
      const r = (sel) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b && { l: b.left, r: b.right, t: b.top, b: b.bottom } }
      const btn = document.querySelector('section.frame-tray .decision-footer .btn')?.getBoundingClientRect()
      return { stage: r('.frame-stage'), tray: r('section.frame-tray'), frame: r('.canvas-frame'), compact: document.querySelector('section.frame-tray')?.getAttribute('data-compact'), ih: window.innerHeight, btnBottom: btn?.bottom, strip: r('[data-testid=run-strip]'), toolbar: r('.frame-toolbar'), topbar: r('main .topbar') }
    })
    check(!!tm.tray && !!tm.stage && tm.tray.t >= tm.stage.b - 0.5 && tm.tray.l <= tm.stage.l + 0.5, 'the tray sits under the stage at 1024x640', JSON.stringify(tm))
    check(!!tm.frame && !!tm.stage && (tm.stage.b - tm.stage.t) >= 0.55 * (tm.frame.b - tm.frame.t) - 1, 'the stage keeps at least 55 percent of the frame with the tray open', JSON.stringify(tm))
    check(tm.compact === 'true', 'the tray is compact (data-compact) in a frame under 570 px high', String(tm.compact))
    check(tm.btnBottom === undefined || tm.btnBottom <= tm.ih + 0.5, 'the card action row is reachable inside the window at 1024x640', String(tm.btnBottom))
    log('chrome above the canvas at 1024x640 (px from window top to stage):', Math.round(tm.stage?.t ?? 0), 'stage', `${Math.round((tm.stage?.r ?? 0) - (tm.stage?.l ?? 0))}x${Math.round((tm.stage?.b ?? 0) - (tm.stage?.t ?? 0))}`)
    await shot('tray-1024x640')
    // The action row is fully inside the tray's visible box and clear of the card body text.
    const am = await page.evaluate(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom } }
      const tray = document.querySelector('section.frame-tray')
      const card = tray?.querySelector('article.decision-card')
      if (!tray || !card) return null
      const tb = box(tray)
      const btns = [...card.querySelectorAll('footer button')].map(box)
      const foot = card.querySelector('footer') ? box(card.querySelector('footer')) : null
      const texts = [...card.querySelectorAll('.decision-head, .decision-body')].filter((el) => el.getClientRects().length).map(box)
      const inside = btns.every((b) => b.t >= tb.t - 0.5 && b.b <= tb.b + 0.5 && b.l >= tb.l - 0.5 && b.r <= tb.r + 0.5)
      const overlap = texts.some((t) => btns.some((b) => b.l < t.r && b.r > t.l && b.t < t.b - 0.5 && b.b > t.t + 0.5))
      // A bare "0" (a falsy count rendered by `n && <x/>`) anywhere in the tray.
      const w = document.createTreeWalker(tray, NodeFilter.SHOW_TEXT)
      let stray = 0
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent.trim() === '0') stray++
      const small = []
      for (const el of document.querySelectorAll('main *')) {
        if (![...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) || !el.getClientRects().length) continue
        const fs = parseFloat(getComputedStyle(el).fontSize)
        if (fs < 12) small.push(`${el.className || el.tagName}:${fs}`)
      }
      const meta = document.querySelector('[data-testid=run-meta]')
      const badges = meta ? [...meta.querySelectorAll('.badge')].map((b) => b.className) : null
      return { n: btns.length, inside, overlap, stray, foot, tb, badges, small }
    })
    check(!!am && am.n > 0 && am.inside, 'the decision card action row is fully inside the tray at 1024x640', JSON.stringify(am))
    check(!!am && !am.overlap, 'the action row does not overlap the card body text at 1024x640')
    check(!!am && am.small.length === 0, 'no visible text under 12 px in the Live view at 1024x640', JSON.stringify(am?.small))
    check(!!am && am.stray === 0, 'no stray "0" text node in the tray')
    check(!!am && am.badges !== null && am.badges.every((c) => /neutral/.test(c)), 'run-meta holds text, not coloured badges', JSON.stringify(am?.badges))
    await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), prevSize)
    await sleep(500)
    // Side tabs are real tabs: ArrowRight moves from Transcript to Plan.
    const tTab = page.locator('[data-testid=side-tab-transcript]')
    if ((await tTab.count()) && !(await tTab.isVisible())) {
      await page.getByRole('button', { name: /^Show run panel/ }).click().catch(() => {})
      await sleep(300)
    }
    if (await tTab.isVisible().catch(() => false)) {
      check((await tTab.getAttribute('role')) === 'tab', 'the Transcript side tab has role=tab')
      await tTab.focus()
      await page.keyboard.press('ArrowRight')
      await sleep(200)
      // The tab after Transcript is Agents on a team run with more than one agent, else Plan.
      const nextTab = (await page.locator('[data-testid=side-tab-agents]').count()) > 0 ? 'side-tab-agents' : 'side-tab-plan'
      const sel = await page.locator(`[data-testid=${nextTab}]`).getAttribute('aria-selected')
      check(sel === 'true', `ArrowRight on the Transcript tab selects ${nextTab === 'side-tab-agents' ? 'Agents' : 'Plan'}`, String(sel))
      await tTab.click()
      await sleep(200)
      // The side header stays pinned: overflow the transcript body, scroll it, and the tab must not move.
      const pin = await page.evaluate(async () => {
        const tab = document.querySelector('[data-testid=side-tab-transcript]')
        const body = document.querySelector('.side-run > [role=tabpanel]')
        if (!tab || !body) return null
        for (let i = 0; i < 80; i++) {
          const p = document.createElement('p')
          p.textContent = 'filler line ' + i
          body.insertBefore(p, body.lastElementChild)
        }
        const y0 = tab.getBoundingClientRect().top
        body.scrollTop = body.scrollHeight
        await new Promise((r) => setTimeout(r, 100))
        const aside = body.closest('aside')
        return { y0, y1: tab.getBoundingClientRect().top, scrolled: body.scrollTop > 0, asideScroll: aside ? aside.scrollTop : 0, asideOverflow: aside ? aside.scrollHeight - aside.clientHeight : 0, asideOverflowX: aside ? aside.scrollWidth - aside.clientWidth : 0, bodyOv: getComputedStyle(body).overflowY }
      })
      check(!!pin && pin.scrolled && Math.abs(pin.y1 - pin.y0) < 0.5 && pin.asideScroll === 0, 'the side panel header stays fixed while the transcript body scrolls', JSON.stringify(pin))
      // Issue #17: only the tab panel scrolls; the outer aside never grows a second scrollbar.
      check(!!pin && pin.asideOverflow <= 1 && pin.asideOverflowX <= 1 && pin.bodyOv === 'auto', 'the side panel aside has no scroll of its own (only the tab panel scrolls)', JSON.stringify(pin))
    } else {
      check(false, 'the side panel tabs are reachable on the Live view')
    }
  }
  await endSession(page)
  await sleep(500)
  const permAfter = await permCards.count()
  check(permAfter < permBefore, 'the permission card disappears after End session (H4)', `${permBefore} -> ${permAfter}`)
  const mode = (await page.locator('.composer').innerText()).replace(/\s+/g, ' ')
  check(/Session ended/.test(mode) && !/Continuing this run/.test(mode), 'a finished run says Session ended', mode.slice(0, 120))
  check((await page.locator('.composer .btn.primary').innerText()).trim() === 'Send', 'finished run primary action is Send')
  check((await page.locator('.composer').getByText('Continue this run', { exact: true }).count()) === 0, 'there is no "Continue this run" segment')
  check(((await page.locator('.composer textarea').getAttribute('placeholder')) ?? '').startsWith('Message the orchestrator'), 'the placeholder reads Message the orchestrator')
  await shot('finished-run')

  // History tab lists both runs.
  await tabsBar().getByRole('tab', { name: 'History', exact: true }).click()
  await sleep(500)
  const rows = await page.locator('[data-testid=history-row]').count()
  check(rows === 2, 'History tab lists both runs', String(rows))
  await shot('history')
  // The History board's scope switch: All runs (default) shows both finished runs; Running now is empty with a way back.
  const scopeBox = page.locator('[data-testid=history-scope]')
  const scopeText = (await scopeBox.innerText()).replace(/\s+/g, ' ')
  check(/All runs\s*·\s*2/.test(scopeText) && /Running now\s*·\s*\d+/.test(scopeText), 'History scope shows a real count on both options', scopeText)
  if (/Running now\s*·\s*0/.test(scopeText)) {
    await scopeBox.getByText('Running now', { exact: false }).click()
    await page.locator('[data-testid=history-scope-empty]').waitFor({ timeout: t(5000) })
    check((await page.locator('[data-testid=history-row]').count()) === 0, 'Running now shows no rows when nothing is running')
    await page.locator('[data-testid=history-scope-clear]').click()
    check((await page.locator('[data-testid=history-row]').count()) === 2, 'Show all runs brings both rows back')
  }
  // The scope counts follow the filters: a search that matches nothing leaves both at 0, clearing it brings the 2 back.
  await page.locator('[data-testid=history-search]').fill('zzz-no-such-run')
  await sleep(300)
  const narrowScope = (await scopeBox.innerText()).replace(/\s+/g, ' ')
  check(/All runs\s*·\s*0/.test(narrowScope) && /Running now\s*·\s*0/.test(narrowScope), 'History scope counts follow the search', narrowScope)
  await page.locator('[data-testid=history-search]').fill('')
  await sleep(300)
  check(/All runs\s*·\s*2/.test((await scopeBox.innerText()).replace(/\s+/g, ' ')), 'History scope count comes back with the search cleared')
  // The files section never calls an unloaded index empty.
  await page.locator('[data-testid=history-left-note]').waitFor({ timeout: t(5000) }).catch(() => {})
  const leftNote = ((await page.locator('[data-testid=history-left-note]').first().innerText().catch(() => '')) || '').trim()
  check(leftNote === '' || /^(No files registered\.|Checking files…|Could not load the files\.)$/.test(leftNote), 'What it left says files, not outputs', leftNote)

  // The row agent strip is loaded lazily and never draws an empty strip as an answer: each row shows a strip, a loading
  // or failed note, or nothing (no agents recorded).
  await sleep(800)
  const stripStates = await page.evaluate(() => [...document.querySelectorAll('[data-testid=history-row]')].map((r) => ({ strip: !!r.querySelector('[data-testid=history-row-strip]'), note: !!r.querySelector('[data-testid=history-row-strip-loading],[data-testid=history-row-strip-failed]') })))
  check(stripStates.every((s) => !(s.strip && s.note)), 'a row never shows a strip and a loading note together', JSON.stringify(stripStates))
  const stripLabels = await page.locator('[data-testid=history-row-strip]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
  check(stripLabels.every((l) => /^Final state of \d+ agents?/.test(l ?? '')), 'row agent strips are named with the final state in words', JSON.stringify(stripLabels))
  // What it left: merge facts or a plain "no merge recorded" / loading note, never a number the record does not hold.
  const mergeBlock = ((await page.locator('[data-testid=history-left-branches],[data-testid=history-left-branches-note]').first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ')
  check(mergeBlock === '' || !/[+−-]\d+\s*[+−-]\d+/.test(mergeBlock), 'What it left shows no invented line counts', mergeBlock)
  // Try again exists only for a failed run: these two runs finished, so there is no button and nothing was sent.
  check((await page.locator('[data-testid=history-detail-retry]').count()) === 0, 'no Try again on a finished run')

  // Keyboard path: a row's title button selects it, Open opens it on the Live tab (the mouse shortcuts are extras).
  const titleBtns = page.locator('[data-testid=history-row-title]')
  await titleBtns.nth(1).focus()
  await page.keyboard.press('Enter')
  await sleep(300)
  check((await titleBtns.nth(1).getAttribute('aria-current')) === 'true' && (await page.locator('[data-testid=history-detail]').count()) === 1, 'Enter on a row title button selects that run (keyboard path)')
  // Walk 5 M2: at 1024x640 the detail card is laid out under the list; a click on a row brings its heading into the
  // window and leaves keyboard focus on the row's own button.
  {
    const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize())
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 640))
    await page.waitForFunction(() => Math.abs(window.innerWidth - 1024) <= 1, null, { timeout: t(10_000) }).catch(() => {})
    await sleep(600)
    await page.evaluate(() => {
      for (let p = document.querySelector('[data-testid=history-detail-title]')?.parentElement; p; p = p.parentElement) if (p.scrollTop > 0) p.scrollTop = 0
    })
    const beforeTop = await page.evaluate(() => Math.round(document.querySelector('[data-testid=history-detail-title]')?.getBoundingClientRect().top ?? -1))
    await titleBtns.nth(0).click()
    await sleep(600)
    const hd = await page.evaluate(() => {
      const h = document.querySelector('[data-testid=history-detail-title]')?.getBoundingClientRect()
      return { top: Math.round(h?.top ?? -1), bottom: Math.round(h?.bottom ?? -1), vh: innerHeight, focusOnRow: document.activeElement?.getAttribute('data-testid') === 'history-row-title' }
    })
    hd.beforeTop = beforeTop
    log('History detail heading at 1024x640 (px from the window top, before the click and after)', JSON.stringify(hd))
    check(hd.top >= 0 && hd.bottom <= hd.vh && (hd.top < hd.beforeTop || hd.beforeTop <= hd.vh / 2), 'at 1024x640 a click on a History row brings the detail heading into the window (and up, when it sat in the lower half)', JSON.stringify(hd))
    check(hd.focusOnRow, 'the click leaves focus on the row button (the scroll does not move it)', JSON.stringify(hd))
    await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), size)
    await page.waitForFunction((w) => Math.abs(window.innerWidth - w) <= 1, size[0], { timeout: t(10_000) }).catch(() => {})
    await sleep(500)
  }
  await page.locator('[data-testid=history-row-open]').nth(1).focus()
  await page.keyboard.press('Enter')
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await page.locator('[data-testid=run-meta]').count()) > 0 && (await page.locator('[data-testid=history]').count()) === 0, 'Enter on a row Open button opens the run on Live (keyboard path)')
  await tabsBar().getByRole('tab', { name: 'History', exact: true }).click()
  await page.locator('[data-testid=history-detail-again]').waitFor({ timeout: t(5000) })

  // Run it again (H1): it never starts a run by itself. It opens the New run page of the run's own project with the
  // request filled in, so every start guard of that page applies and the user presses Start there.
  const runCount = () => page.evaluate((id) => window.orgai.runs.list(id).then((r) => r.length), proj.id)
  const runsBefore = await runCount()
  const againNote = (await page.locator('[data-testid=history-again-note]').innerText()).replace(/\s+/g, ' ')
  const detailTitle = (await page.locator('[data-testid=history-detail-title]').innerText()).replace(/\s+/g, ' ')
  const requestWord = /First concurrent task/.test(detailTitle) ? 'First concurrent task' : 'Second concurrent task'
  check(/Opens New run with the same request/.test(await page.locator('[data-testid=history-again-sub]').innerText()), 'Run it again says it opens New run with the same request', requestWord)
  check(/not carried over/.test(againNote) && /model/i.test(againNote) && /permission mode/.test(againNote), 'Run it again says what is not carried over', againNote.slice(-160))
  // A held Enter: repeats do nothing, the key coming up acts once.
  const again = page.locator('[data-testid=history-detail-again]')
  await again.focus()
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down('Enter')
    await sleep(60)
  }
  check((await page.locator('.new-run').count()) === 0 && (await runCount()) === runsBefore, 'a held Enter on Run it again does nothing until the key comes up')
  await page.keyboard.up('Enter')
  await page.locator('.new-run').waitFor({ timeout: t(5000) }).catch(() => {})
  await sleep(1200)
  check((await page.locator('.new-run').count()) === 1, 'Run it again opens the New run page')
  check((await page.locator('.composer textarea').inputValue()).includes(requestWord), 'the New run page has the request filled in', await page.locator('.composer textarea').inputValue())
  check((await runCount()) === runsBefore, 'Run it again sent nothing (the user presses Start)', `${runsBefore} -> ${await runCount()}`)
  // A fast double click: still one page, one draft, no run.
  await tabsBar().getByRole('tab', { name: 'History', exact: true }).click()
  await page.locator('[data-testid=history-detail-again]').waitFor({ timeout: t(5000) })
  await page.locator('[data-testid=history-detail-again]').dblclick()
  await page.locator('.new-run').waitFor({ timeout: t(5000) }).catch(() => {})
  await sleep(1200)
  const draftText = await page.locator('.composer textarea').inputValue()
  check((await runCount()) === runsBefore, 'a double click on Run it again starts no run', `${runsBefore} -> ${await runCount()}`)
  check(draftText.split(requestWord).length - 1 === 1, 'a double click on Run it again fills the request once', draftText)

  // A1: a pending request_mcp_install must render a card in the tray; denying it clears the card and the run goes on.
  fs.writeFileSync(scriptFile, JSON.stringify({
    delayMs: 300,
    work: [
      { type: 'text', text: 'I need a docs server for this task.' },
      { type: 'harness', name: 'request_mcp_install', args: { reason: 'Read the vendor docs.', manual: { name: 'e2e-docs', transport: 'stdio', command: 'npx', args: ['-y', 'e2e-docs-server@1.0.0'] } } },
      { type: 'text', text: 'Carrying on without the docs server.' }
    ]
  }))
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage('Needs an MCP server')
  const mcpCard = page.locator('[data-testid=mcp-install-card]')
  await mcpCard.first().waitFor({ state: 'visible', timeout: t(20_000) }).catch(() => {})
  check((await mcpCard.count()) === 1 && (await mcpCard.first().isVisible()), 'a pending MCP install request renders a card (A1)')
  check((await mcpCard.getByRole('button', { name: 'Approve', exact: true }).count()) === 1 && (await mcpCard.getByRole('button', { name: 'Deny', exact: true }).count()) === 1, 'the MCP card has Approve and Deny buttons')
  await shot('mcp-card')
  await mcpCard.getByRole('button', { name: 'Deny', exact: true }).click()
  // A denied request stays as a resolved card (Denied badge, Dismiss) with no Approve or Deny left; Dismiss removes it.
  await mcpCard.getByRole('button', { name: 'Dismiss', exact: true }).waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await mcpCard.getByText('Denied', { exact: true }).count()) >= 1 && (await mcpCard.getByRole('button', { name: 'Deny', exact: true }).count()) === 0 && (await mcpCard.getByRole('button', { name: 'Approve', exact: true }).count()) === 0, 'the MCP card resolves to Denied with no Approve or Deny buttons')
  await mcpCard.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await sleep(300)
  check((await mcpCard.count()) === 0, 'Dismiss removes the resolved MCP card')
  await page.getByText('Carrying on without the docs server.').first().waitFor({ timeout: t(15_000) }).catch(() => {})
  check((await page.getByText('Carrying on without the docs server.').count()) >= 1, 'the run proceeds after the MCP request is denied')
  await endSession(page)

  // Three open decisions (two background permission asks, then ask_user): the question's options are answerable at
  // 1024x640, the chips never overflow, End session keeps its words, Needs you counts decisions, the tray docks beside
  // the stage only in a frame of 1500 px or more.
  fs.writeFileSync(scriptFile, JSON.stringify({
    delayMs: 250,
    work: [
      { type: 'text', text: 'Starting.' },
      { type: 'spawn', id: 'mock-report-1', description: 'Implement the limiter' },
      { type: 'tool', agent: 'mock-report-1', name: 'Bash', input: { command: 'npm test' }, ask: true, background: true, result: 'ok' },
      { type: 'tool', agent: 'mock-report-1', name: 'Edit', input: { file_path: 'src/limiter.js', old_string: 'a', new_string: 'b' }, ask: true, background: true, result: 'ok' },
      { type: 'harness', name: 'ask_user', args: { question: 'Which limiter strategy should the notes API use for write requests?', options: [{ label: 'Token bucket', description: 'Allows short bursts.' }, { label: 'Fixed window', description: 'Simple counter per minute.' }, { label: 'Sliding window', description: 'Most accurate.' }], allowMultiple: false, allowFreeText: true } },
      { type: 'text', text: 'Done.' }
    ]
  }))
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage('Add rate limiting with three decisions')
  await page.locator('.decision-chip').nth(2).waitFor({ timeout: t(20_000) }).catch(() => {})
  await sleep(1500)
  const prev3 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize())
  // Resize events are delivered with the rendering lifecycle, so an unfocused or occluded CI window can lag behind its
  // CSS layout. Wait for the new width, then dispatch a resize ourselves so JS-driven layout (the sidebar rail)
  // agrees with the CSS.
  const setSize = async (w, h) => {
    await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
    await page.waitForFunction((cw) => Math.abs(window.innerWidth - cw) <= 1, w, { timeout: t(10_000) }).catch(() => {})
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    // Establish the state the later checks assert: the sidebar is a rail below 1180 px and full above. A throttled CI
    // renderer can render late, so wait for it (re-dispatching resize) rather than a fixed sleep.
    const want = w < 1180 ? 'rail' : 'full'
    for (let i = 0; i < 40; i++) {
      if ((await page.evaluate(() => document.querySelector('.app')?.getAttribute('data-sidebar'))) === want) break
      await page.evaluate(() => window.dispatchEvent(new Event('resize')))
      await sleep(250)
    }
    await sleep(800)
  }
  // Put the run side panel in a known state (open or collapsed) whatever the width left it in.
  const setPanel = async (open) => {
    for (let i = 0; i < 3; i++) {
      const isOpen = (await page.locator('.side-panel').first().getAttribute('data-collapsed')) === 'false'
      if (isOpen === open) break
      if (open) await page.locator('[data-testid=dock-show]').click().catch(() => {})
      else await page.getByRole('button', { name: /^Hide run panel/ }).click().catch(() => {})
      await sleep(500)
    }
  }
  const envDiag = () => page.evaluate(() => ({
    inner: window.innerWidth, outer: window.outerWidth, availW: screen.availWidth, dpr: window.devicePixelRatio,
    ls: Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('orgai.')).map((k) => [k, localStorage.getItem(k)])),
    dataSidebar: document.querySelector('.app')?.getAttribute('data-sidebar')
  }))
  const panelToggle = () => page.locator('.side-panel').getByRole('button').first()
  const trayState = () => page.evaluate(() => {
    const box = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom } }
    const list = document.querySelector('.decision-list')
    const chips = [...document.querySelectorAll('.decision-chip')]
    const card = document.querySelector('section.frame-tray article.decision-card')
    const tray = box('section.frame-tray')
    const radios = card ? [...card.querySelectorAll('input[type=radio]')].map((r) => { const b = (r.closest('label') ?? r).getBoundingClientRect(); return { t: b.top, b: b.bottom } }) : []
    const body = card?.querySelector('.decision-body')?.getBoundingClientRect()
    const footer = card?.querySelector('.decision-footer')?.getBoundingClientRect()
    const submit = card?.querySelector('.decision-footer .btn.primary')?.getBoundingClientRect()
    const end = [...document.querySelectorAll('.run-actions button')].find((b) => /End session/.test(b.getAttribute('aria-label') ?? ''))
    const label = end?.querySelector('.run-act-label')?.getBoundingClientRect()
    return {
      kind: card?.getAttribute('data-kind'),
      chips: chips.length,
      tabbable: chips.filter((c) => c.tabIndex === 0).length,
      overflow: list ? list.scrollWidth - list.clientWidth : -1,
      numbered: chips.length > 0 && getComputedStyle(chips[0].querySelector('.decision-chip-label')).display === 'none',
      overlap: chips.some((c, i) => i > 0 && c.getBoundingClientRect().left < chips[i - 1].getBoundingClientRect().right - 0.5),
      tray,
      stage: box('.frame-stage'),
      radios, body: body && { t: body.top, b: body.bottom }, footer: footer && { t: footer.top, b: footer.bottom },
      radiosInside: radios.length >= 3 && tray && body && footer ? radios.every((r) => r.t >= Math.max(tray.t, body.top) - 0.5 && r.b <= Math.min(tray.b, body.bottom, footer.top) + 0.5) : false,
      submitInside: !!submit && !!tray && submit.bottom <= tray.b - 1 && submit.top >= tray.t,
      endLabelW: label ? label.width : 0,
      composerH: document.querySelector('.composer')?.getBoundingClientRect().height ?? 0
    }
  })
  await setSize(1024, 640)
  let ts = await trayState()
  check(ts.chips === 3 && ts.kind === 'question', 'three decisions open and the tray opens on the question (first open decision)', JSON.stringify(ts))
  check(ts.radiosInside && ts.submitInside, 'the question options and Submit are visible inside the tray at 1024x640 (side panel closed)', JSON.stringify(ts))
  check(ts.overflow <= 0 && !ts.overlap && ts.tabbable === 1, 'decision chips do not overflow or overlap and are one Tab stop (1024)', JSON.stringify(ts))
  check(ts.endLabelW > 20, 'End session keeps its text label at 1024', String(ts.endLabelW))
  check(ts.composerH <= 100, 'the composer is at most 100 px tall', String(ts.composerH))
  await shot('three-decisions-1024')
  // Side panel open: a narrower tray (numbered chips), options still visible, End session still labelled.
  await setPanel(true)
  await sleep(100)
  ts = await trayState()
  check(ts.overflow <= 0 && !ts.overlap && ts.tabbable === 1, 'chips do not overflow or overlap with the side panel open at 1024', JSON.stringify(ts))
  check(ts.radiosInside && ts.submitInside, 'the question options and Submit stay visible with the side panel open at 1024x640', JSON.stringify(ts))
  check(ts.endLabelW > 20, 'End session keeps its text label with the side panel open at 1024', String(ts.endLabelW))
  await shot('three-decisions-1024-panel')
  {
    const hint = await page.evaluate(() => {
      const h = document.querySelector('.composer .composer-hint')
      const l = document.querySelector('.composer .composer-mode-label')
      const c = document.querySelector('.composer')
      const cs = c ? getComputedStyle(c) : null
      const inner = c ? Math.round(c.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) : 0
      const x = document.querySelector('.composer .composer-hint-extra')
      return { inner, hintShown: !!h && getComputedStyle(h).display !== 'none' && h.getBoundingClientRect().width > 0, hintText: h?.textContent ?? '', extraShown: !!x && getComputedStyle(x).display !== 'none', label: l?.textContent ?? '', labelW: l ? Math.round(l.getBoundingClientRect().width) : 0, scroll: l ? l.scrollWidth - l.clientWidth : 0 }
    })
    // The composer container query keeps the keyboard part of the hint at 560 px and under and hides only the paste part.
    check(hint.hintShown && /Enter to send/.test(hint.hintText) && hint.extraShown === (hint.inner > 560), 'the composer hint always says Enter sends; the paste part hides at 560 px or narrower (1024x640, panel open)', JSON.stringify(hint))
    check(/^Replying to /.test(hint.label.trim()) && hint.scroll <= 1, '"Replying to" is shown whole next to the hidden hint', JSON.stringify(hint))
  }
  // Side panel resize on a live run at 1024 (sidebar is a rail here): pointer drag to the max keeps the canvas >= 360 px.
  {
    const handle = page.locator('[data-testid=side-panel-resize]').first()
    const geo = () => page.evaluate(() => ({
      panel: Math.round(document.querySelector('.side-panel')?.getBoundingClientRect().width ?? 0),
      stage: Math.round(document.querySelector('.frame-stage')?.getBoundingClientRect().width ?? 0),
      gap: Math.round((document.querySelector('.side-panel')?.getBoundingClientRect().left ?? 0) - (document.querySelector('.run-body .react-flow')?.getBoundingClientRect().right ?? 0)),
      composerInPanel: (() => { const c = document.querySelector('.run-body > .live-composer-region')?.getBoundingClientRect(); const p = document.querySelector('.side-panel')?.getBoundingClientRect(); return !!c && !!p && c.left >= p.left - 1 && c.top >= p.bottom - 1 })(),
      sidebar: Math.round(document.querySelector('#sidebar')?.getBoundingClientRect().width ?? 0)
    }))
    check((await page.locator('[data-testid=sidebar-resize]').count()) === 0 && (await geo()).sidebar <= 60, 'no sidebar resize handle while the sidebar is a rail (1024)', JSON.stringify({ explicitSidebarChoice: await page.evaluate(() => localStorage.getItem('orgai.sidebar')), ...(await geo()), ...(await envDiag()) }))
    const g0 = await geo()
    check(Math.abs(g0.gap) <= 2, 'the canvas pane meets the side panel (no blank strip) at the default width', JSON.stringify(g0))
    await handle.waitFor({ state: 'visible', timeout: t(5000) }).catch(() => {})
    const hb = await handle.boundingBox({ timeout: t(3000) }).catch(() => null)
    check(!!hb, 'the run view side panel has a resize handle with a live run', JSON.stringify({ ...(await geo()), ...(await envDiag()) }))
    if (hb) {
      const y = hb.y + hb.height / 2
      await page.mouse.move(hb.x + hb.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(hb.x + hb.width / 2 - 40, y, { steps: 4 })
      await page.mouse.up()
      await sleep(200)
      const g1 = await geo()
      check(Math.abs(g1.gap) <= 2, 'the canvas pane meets the side panel after a drag', JSON.stringify(g1))
      check(g1.panel - g0.panel >= 30, 'dragging the run side panel handle left widens the panel', `${g0.panel} -> ${g1.panel}`)
      const hb2 = (await handle.boundingBox({ timeout: t(3000) }).catch(() => null)) ?? hb
      await page.mouse.move(hb2.x + hb2.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(hb2.x + hb2.width / 2 - 900, y, { steps: 8 })
      await page.mouse.up()
      await sleep(250)
      const g2 = await geo()
      check(g2.stage >= 279, 'dragged to max at 1024 the canvas stage keeps at least 280 px', JSON.stringify(g2))
      check(g2.panel >= g1.panel && Math.abs(g2.gap) <= 2, 'dragged to max the panel only grows and the canvas still meets it', JSON.stringify(g2))
      check(g2.composerInPanel, 'the dock holds the composer below its content at every width', JSON.stringify(g2))
      await shot('side-panel-max-1024')
      // A large window: no 640 px cap, the composer moves into the panel column, the toolbar does not overflow.
      await setSize(1800, 1000)
      await sleep(300)
      const hb3 = await handle.boundingBox({ timeout: t(3000) }).catch(() => null)
      if (hb3) {
        const y3 = hb3.y + hb3.height / 2
        await page.mouse.move(hb3.x + hb3.width / 2, y3)
        await page.mouse.down()
        await page.mouse.move(hb3.x + hb3.width / 2 - 900, y3, { steps: 8 })
        await page.mouse.up()
        await sleep(300)
        const g3 = await geo()
        check(g3.panel > 640, 'the panel can be dragged wider than 640 px in a large window', JSON.stringify(g3))
        check(Math.abs(g3.gap) <= 2 && g3.stage >= 279 && g3.composerInPanel, 'a wide panel: canvas meets it, keeps 280 px, composer sits under the panel content', JSON.stringify(g3))
        // The toolbar is now a floating drawer (its own scrollWidth reads 2 px over its clientWidth): it must stay inside the canvas frame.
        const tb = await page.evaluate(() => { const t = document.querySelector('.frame-toolbar')?.getBoundingClientRect(); const f = document.querySelector('.frame-grid')?.getBoundingClientRect(); return t && f ? Math.max(0, t.right - f.right, f.left - t.left) : 0 })
        check(tb <= 1, 'the canvas toolbar does not overflow at a narrow canvas width', String(tb))
        await shot('side-panel-wide-1800')
        await handle.dblclick()
        await sleep(200)
        check((await geo()).composerInPanel, 'back at the default width the composer is still in the dock')
        // Crossing 480 px by one arrow step moves the composer into the panel column without re-zooming the canvas.
        const scaleOf = () => page.evaluate(() => { const m = /scale\(([\d.]+)\)/.exec(document.querySelector('.react-flow__viewport')?.style.transform ?? ''); return m ? Number(m[1]) : 0 })
        await handle.focus()
        let gx = await geo()
        for (let n = 0; n < 40 && !(gx.panel < 480 && gx.panel + 16 >= 480); n++) {
          await page.keyboard.press('ArrowLeft')
          await sleep(60)
          gx = await geo()
        }
        await sleep(600)
        gx = await geo()
        const z0 = await scaleOf()
        if (gx.panel < 480 && gx.panel + 16 >= 480) {
          await page.keyboard.press('ArrowLeft')
          await sleep(700)
          const gy = await geo()
          const z1 = await scaleOf()
          check(gx.composerInPanel && gy.composerInPanel, 'one arrow step across 480 px keeps the composer in the dock', JSON.stringify({ gx, gy }))
          check(z0 > 0 && Math.abs(z1 - z0) < 0.005, 'the canvas keeps the same zoom (no refit) when the composer stays in the dock', `${z0} -> ${z1}`)
        } else check(false, 'could not stop the panel just under 480 px with arrow keys', JSON.stringify(gx))
        await handle.dblclick()
        await sleep(200)
      }
      await setSize(1024, 640)
      await sleep(300)
      await handle.dblclick()
      await sleep(200)
      check(Math.abs((await geo()).panel - g0.panel) <= 1, 'double-click restores the run side panel default width', JSON.stringify(await geo()))
      // Enter on the focused handle resets too (keyboard path): widen with ArrowLeft, then Enter.
      await handle.focus()
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await sleep(150)
      const gk = await geo()
      await page.keyboard.press('Enter')
      await sleep(200)
      const gr = await geo()
      check(Math.abs(gr.panel - g0.panel) <= 1 && gr.stage >= 359, 'Enter on the focused side panel handle resets to the default width', `${g0.panel} -> ${gk.panel} -> ${gr.panel}`)
    }
    await setPanel(false)
    check((await page.locator('[data-testid=side-panel-resize]:visible').count()) === 0, 'no side panel handle while the panel is collapsed', JSON.stringify(await envDiag()))
    await setPanel(true)
  }
  // ArrowRight moves focus along the chips without a second Tab stop.
  await page.locator('.decision-chip[tabindex="0"]').focus()
  await page.keyboard.press('ArrowRight')
  const rovedTo = await page.evaluate(() => document.activeElement?.textContent ?? '')
  check(/^2/.test(rovedTo), 'ArrowRight moves focus to the next decision chip', rovedTo)
  // 1424: labelled chips, no overflow, the tray stays under the stage when the panel collapses.
  await setSize(1424, 881)
  ts = await trayState()
  check(ts.overflow <= 0 && !ts.overlap, 'chips do not overflow at 1424x881 (panel open)', JSON.stringify(ts))
  check(!!ts.tray && !!ts.stage && ts.tray.t >= ts.stage.b - 0.5, 'the tray is under the stage at 1424 with the panel open', JSON.stringify(ts))
  await setPanel(false)
  await sleep(600)
  ts = await trayState()
  check(!!ts.tray && !!ts.stage && ts.tray.t >= ts.stage.b - 0.5, 'collapsing the side panel at 1424 keeps the tray under the stage', JSON.stringify(ts))
  // Needs you counts decisions at every level (an older run may hold one more) and the list names the ask first.
  const needs = (await page.locator('[data-testid=needs-you-row]').innerText()).replace(/\s+/g, ' ')
  const needsN = Number(/Needs you · (\d+)/.exec(needs)?.[1] ?? 0)
  await page.locator('[data-testid=needs-you-row]').click()
  const items = page.locator('[data-testid=needs-you-list] .needs-item')
  await items.first().waitFor({ timeout: t(5000) }).catch(() => {})
  await sleep(300)
  check((await items.count()) === needsN && needsN >= 3, 'the Needs you row counts decisions: its number equals the list length', `${needs} / ${await items.count()}`)
  const q = items.filter({ hasText: 'Question: Which limiter' })
  const qText = ((await q.first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ')
  check(/^Question: Which limiter/.test(qText) && /R\d/.test(qText), 'a Needs you item shows the kind and ask first, then the location', qText)
  const navBadge = ((await page.locator('[data-testid=nav-project][data-name="' + NAME + '"] .badge').first().innerText().catch(() => '')) || '').trim()
  check(navBadge === String(needsN), 'the project row badge counts decisions, like the Needs you row', `${navBadge} vs ${needsN}`)
  const navTip = (await page.locator('[data-testid=nav-project][data-name="' + NAME + '"]').getAttribute('title').catch(() => '')) ?? ''
  check(new RegExp(`${needsN} decisions · \\d+ runs?`).test(navTip), 'the project row subtitle reads "n decisions · m runs"', navTip)
  // Open the Bash permission: the tray shows that card, not the default one.
  await items.filter({ hasText: 'Allow: Run npm test' }).first().click()
  await sleep(500)
  const opened = await page.evaluate(() => document.querySelector('section.frame-tray article.decision-card')?.getAttribute('aria-label') ?? '')
  check(/^Permission: Run npm test/.test(opened), 'clicking a Needs you item opens that decision', opened)
  // Beside only in a frame of 1500 px or more.
  await setSize(2400, 1000)
  await sleep(300)
  ts = await trayState()
  // The OS may clamp the window to the screen (a small CI display). Measure the frame we actually got; the docking rule
  // needs a frame of 1500 x 560 or more, so with a smaller one the two docking checks are skipped, with the reason logged.
  const got = await app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows()[0]
    return { content: w.getContentSize(), workArea: screen.getPrimaryDisplay().workAreaSize }
  })
  const frameBox = await page.evaluate(() => {
    const r = document.querySelector('.frame-grid')?.getBoundingClientRect()
    return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null
  })
  log('window after setSize(2400, 1000):', JSON.stringify({ ...got, frame: frameBox }))
  const dockFits = !!frameBox && frameBox.w >= 1500 && frameBox.h >= 560
  if (!dockFits) {
    log(`SKIP tray docking checks at 2400: the window got a ${frameBox ? frameBox.w + 'x' + frameBox.h : 'unknown'} frame (content ${got.content.join('x')}, screen work area ${got.workArea.width}x${got.workArea.height}); docking needs 1500x560`)
  } else {
    check(!!ts.tray && !!ts.stage && ts.tray.l >= ts.stage.r - 0.5, 'the tray docks beside the stage in a frame of 1500 px or more', JSON.stringify(ts))
  }
  await shot('three-decisions-2400')
  // Docked tray: the canvas pane meets the tray (no blank strip between them).
  const dockGap = await page.evaluate(() => {
    const pane = document.querySelector('.frame-stage .react-flow')?.getBoundingClientRect()
    const tray = document.querySelector('section.frame-tray')?.getBoundingClientRect()
    return pane && tray ? Math.round(tray.left - pane.right) : null
  })
  if (dockFits) check(dockGap !== null && Math.abs(dockGap) <= 2, 'with an open decision at 2400 the canvas pane meets the docked tray', String(dockGap))
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), prev3)
  await sleep(400)
  await endSession(page)
  // Regression: a frame of 1500 x 560 or more with no open decision must not reserve a blank tray column. The pane
  // meets the side panel (or the frame edge) and no frame-tray takes width.
  await setSize(2400, 1000)
  await setPanel(true)
  await sleep(300)
  const emptyTray = await page.evaluate(() => {
    const pane = document.querySelector('.frame-stage .react-flow')?.getBoundingClientRect()
    const panel = document.querySelector('.side-panel')?.getBoundingClientRect()
    const frame = document.querySelector('.frame-grid')?.getBoundingClientRect()
    const tray = document.querySelector('section.frame-tray')
    const trayW = tray ? tray.getBoundingClientRect().width : 0
    return {
      frameW: frame ? Math.round(frame.width) : 0,
      trayW: Math.round(trayW),
      gap: pane && panel ? Math.round(panel.left - pane.right) : null
    }
  })
  check(emptyTray.frameW >= 1500, 'the frame is 1500 px wide or more for the empty-tray check', JSON.stringify(emptyTray))
  check(emptyTray.trayW === 0 && emptyTray.gap !== null && Math.abs(emptyTray.gap) <= 2, 'with no open decision at 2400 no blank tray column is reserved: the canvas pane meets the side panel', JSON.stringify(emptyTray))
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), prev3)
  await sleep(400)

  // AI run titles (mock adapter: the title is the first 4 words of the prompt, capitalised).
  fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 400 }))
  const TITLED_PROMPT = 'Please refactor the billing module and add tests'
  const TITLE = 'Please refactor the billing'
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage(TITLED_PROMPT)
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
  const projNow = await findProject(page, NAME)
  const summaryFor = async (needle) => (await page.evaluate((id) => window.orgai.runs.list(id), projNow.id)).find((r) => r.prompt.includes(needle))
  let titled
  for (let i = 0; i < t(30) && !titled?.title; i++) {
    titled = await summaryFor('billing module')
    if (!titled?.title) await sleep(300)
  }
  check(titled?.title === TITLE, 'the mock run title is the first four words of the prompt, persisted on RunSummary', String(titled?.title))
  const titledTab = page.locator('.run-tablist [role="tab"]', { hasText: TITLE })
  await titledTab.first().waitFor({ timeout: t(10_000) }).catch(() => {})
  const tabText = ((await titledTab.first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ')
  check(tabText.includes(TITLE) && !tabText.includes('module'), 'the run tab shows the 4-word title, not the prompt', tabText)
  const tabTip = (await titledTab.first().getAttribute('title').catch(() => '')) ?? ''
  check(tabTip.includes(TITLED_PROMPT), 'the run tab tooltip still carries the full prompt', tabTip)
  const head = ((await page.locator('[data-testid=run-strip] .run-tab[aria-selected=true] .run-tab-title').first().innerText()) || '').replace(/\s+/g, ' ').trim()
  check(head === TITLE, 'the active run tab shows the title', head)
  check((await page.locator('.run-header').count()) === 0, 'the 44 px run header is gone (strip + toolbar)')
  // The facts are the row's visible chips plus the ones folded into its "more" menu (RunMeta folds what does not fit; the
  // agent count shows when there is room, and the status always shows).
  const metaRow = ((await page.locator('[data-testid=run-meta]').innerText()) || '').toLowerCase()
  const moreBtn = page.locator('[data-testid=run-meta-more]')
  let metaFolded = ''
  let moreName = ''
  if (await moreBtn.isVisible().catch(() => false)) {
    moreName = (await moreBtn.getAttribute('aria-label').catch(() => '')) ?? ''
    await moreBtn.click()
    // The panel element is always in the page but its content mounts a render after the toggle event: reading it at once
    // returns '' (CI Windows 2026-12-04, run 47395245764: the output-pane toggle narrowed the line, the agent count folded).
    await page.locator('[data-testid=run-meta-more-panel] .run-meta-more-list').waitFor({ timeout: t(5000) }).catch(() => {})
    metaFolded = ((await page.locator('[data-testid=run-meta-more-panel]').innerText().catch(() => '')) || '').toLowerCase()
    await page.keyboard.press('Escape')
    await page.locator('[data-testid=run-meta-more-panel]').waitFor({ state: 'hidden', timeout: t(3000) }).catch(() => {})
  }
  const metaText = `${metaRow} ${metaFolded}`
  check(!metaText.includes('add tests') && /agent/.test(metaText) && metaRow.trim().length > 0, 'the metadata line shows facts (row plus its "more" menu), not the prompt', `${metaRow.replace(/\s+/g, ' ').slice(0, 80)} || ${moreName} || ${metaFolded.replace(/\s+/g, ' ').slice(0, 80)}`)
  check((await page.locator('[data-testid=run-meta-status]').isVisible()) && (/^\d+ more details? about this run$/.test(moreName) || !moreName), 'the row keeps the status visible and names how many facts the "more" menu holds', moreName)
  await page.waitForFunction(() => document.querySelector('.app')?.getAttribute('data-sidebar') === 'full', null, { timeout: t(15_000) }).catch(() => {})
  const sbToggle = page.locator('#sidebar button.ui-nav-toggle').first()
  if ((await sbToggle.getAttribute('aria-expanded')) !== 'true') await sbToggle.click()
  await sleep(200)
  const sbRow = (await page.locator('#sidebar .ui-subs .ui-sub-title').allInnerTexts()).map((t) => t.trim())
  check(sbRow.includes(TITLE), 'the sidebar row shows the title', sbRow.join(' | '))
  await shot('run-title')

  // A run window (new window, fresh renderer) loads the persisted title.
  await page.evaluate((t) => window.orgai.window.openRun(t), { projectId: projNow.id, runId: titled.id })
  let win3
  for (let i = 0; i < t(30) && !win3; i++) {
    win3 = app.windows().find((w) => w !== page)
    if (!win3) await sleep(500)
  }
  if (win3) {
    await win3.waitForSelector('[data-testid=run-meta]', { timeout: t(20_000) }).catch(() => {})
    await sleep(500)
    const heading = ((await win3.locator('[data-testid=run-strip] .run-tab[aria-selected=true] .run-tab-title').first().innerText().catch(() => '')) || '').trim()
    check(heading === TITLE, 'a run opened in a new window still shows the title', heading)
    const wt = await win3.title()
    check(wt.includes(TITLE), 'the run window document title carries the run title', wt)
    await win3.close().catch(() => {})
  } else check(false, 'a run window opened for the titled run')
  await endSession(page)

  // A failed title generation falls back to the prompt excerpt.
  const FAIL_PROMPT = 'Do [mock:title-fail] something with a long enough prompt to be cut'
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage(FAIL_PROMPT)
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
  await sleep(2500)
  const failed = await summaryFor('title-fail')
  check(!!failed && !failed.title, 'a failed title generation leaves RunSummary.title unset', String(failed?.title))
  const failTab = page.locator('.run-tablist [role="tab"]', { hasText: 'title-fail' })
  const failText = ((await failTab.first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ')
  check(failText.includes('Do [mock:title-fail] something'), 'a run without a title shows the prompt excerpt on its tab', failText)
  await endSession(page)

  // An auth failure ends the run Failed with the readable connection message.
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage('Check the setup [mock:auth-fail]')
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
  let authRun
  for (let i = 0; i < t(40) && !(authRun?.endedAt); i++) {
    authRun = await summaryFor('mock:auth-fail')
    await sleep(300)
  }
  check(authRun?.status === 'error' && /connection was refused/.test(authRun?.error ?? ''), 'a [mock:auth-fail] run ends in error with the readable message', JSON.stringify(authRun))
  await page.getByText(/connection was refused/).first().waitFor({ timeout: t(10_000) }).catch(() => {})
  const refused = await page.getByText(/connection was refused/).count()
  check(refused > 0, 'the readable "connection was refused" error shows in the UI', String(refused))
  await page.getByText('Failed', { exact: true }).first().waitFor({ timeout: t(5000) }).catch(() => {})
  check((await page.getByText('Failed', { exact: true }).count()) > 0, 'the run status word is Failed')
  await shot('run-auth-fail')
  await endSession(page)

  // Required delegation (delegation-enforcement 4.1, 6): lead -> manager (requires policy and evidence) -> policy, evidence.
  {
    const before = await findProject(page, NAME)
    const tpl = before.roles[0]
    const mk = (id, name, slug, reportsTo, spawnable, requiredReports) => ({ ...tpl, id, name, slug, reportsTo, canSpawn: spawnable.length > 0, spawnable, requiredReports, mcpServers: [], skills: [] })
    const chart = [
      mk('dlg-lead', 'Lead', 'dlg-lead', null, ['dlg-mgr'], undefined),
      mk('dlg-mgr', 'Manager', 'dlg-mgr', 'dlg-lead', ['dlg-pol', 'dlg-evi'], ['dlg-pol', 'dlg-evi']),
      mk('dlg-pol', 'Policy Analyst', 'dlg-pol', 'dlg-mgr', [], undefined),
      mk('dlg-evi', 'Evidence Reviewer', 'dlg-evi', 'dlg-mgr', [], undefined)
    ]
    await page.evaluate((p) => window.orgai.projects.save(p), { ...before, roles: chart, autoContinue: false })
    const delegationRun = async (marker, badgeId) => {
      await page.keyboard.press('Control+t')
      await page.locator('.new-run').waitFor({ timeout: t(5000) })
      await startOnPage(`Delegate the work ${marker}`)
      await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
      // The badge sits on an agent's node, and a finished agent folds into its parent's "done" group 6 s after it ended, which
      // takes the badge with it: a slow page that looks after that finds none (a loaded run waited its whole 90 s for it).
      await showFinishedAgents(page).catch((e) => log('delegation run: could not turn Hide finished off:', e.message))
      await page.locator(`[data-testid=${badgeId}]`).first().waitFor({ state: 'attached', timeout: t(30_000) }).catch(() => {})
    }
    await delegationRun('[mock:delegation-skip]', 'agent-badge-delegation-failed')
    check((await page.locator('[data-testid=agent-badge-delegation-failed]').count()) >= 1, 'a [mock:delegation-skip] run shows the "Skipped required reports" badge on an agent node')
    await shot('run-delegation-skip')
    await endSession(page)
    await delegationRun('[mock:delegation-fix]', 'agent-badge-delegation-corrected')
    check((await page.locator('[data-testid=agent-badge-delegation-corrected]').count()) >= 1, 'a [mock:delegation-fix] run shows the "Corrected" badge')
    await page.waitForFunction(() => document.querySelectorAll('.react-flow__node .agent-node').length >= 4, null, { timeout: t(30_000) }).catch(() => {})
    const fixNodes = await page.locator('.react-flow__node .agent-node').count()
    check(fixNodes >= 4, 'the corrected run shows the lead, the manager and its two worker nodes', String(fixNodes))
    await shot('run-delegation-fix')
    // The choice is the user's own and stays (localStorage): give the later fold checks the default back. This was a View menu
    // click whose failure was swallowed: on windows-latest (CI run 45484286401) it spent its whole 45 s budget, the choice stayed
    // off and the deep-tree fold check below found four agents and no group. The key is what a run view reads when it mounts
    // (the next run, the reload below), so reset it directly; the menu switch itself is exercised by the checks further down.
    await resetFinishedAgentsChoice(page)
    await endSession(page)
    await page.evaluate((p) => window.orgai.projects.save(p), before)
  }

  // Hiding the tab of an idle run with nothing pending (Delete, the X, Ctrl+W) ends its session too; a working run or
  // one with an open card keeps going (unit-tested in runTabs.test.ts; the mock has no steady working state here).
  {
    await page.keyboard.press('Control+t')
    await page.locator('.new-run').waitFor({ timeout: t(5000) })
    await startOnPage('Hide me while live [mock:model-switch]')
    await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
    const liveId = await page.locator('.run-tablist .run-tab-wrap.selected').first().getAttribute('data-run')
    const liveStatus = () => page.evaluate(async (id) => (await window.orgai.runs.listLive()).find((r) => r.id === id)?.status ?? 'ended', liveId)
    const tabOf = () => page.locator(`.run-tablist .run-tab-wrap[data-run="${liveId}"]`)
    const isLive = (s) => ['starting', 'running', 'idle'].includes(s)
    check(isLive(await liveStatus()), 'the run to hide is live', await liveStatus())
    check((await tabOf().locator('.run-tab-close').count()) === 1, 'a live tab offers the Hide button')
    // The mock turn ends and the run goes idle with nothing pending: hiding its tab then ends the session too.
    for (let i = 0; i < 240 && (await liveStatus()) !== 'idle'; i++) await sleep(500)
    check((await liveStatus()) === 'idle', 'the mock run settles idle before it is hidden', JSON.stringify(await page.evaluate(async (id) => { const r = await window.orgai.runs.get(id); return { s: r.summary.status, a: Object.values(r.agents).map((x) => `${x.id}:${x.state}`) } }, liveId)))
    check(/Ends its idle session/.test((await tabOf().locator('.run-tab-close').getAttribute('title')) ?? ''), 'the Hide button says it ends an idle session')
    // Delete on the focused idle tab: the tab goes, focus lands on a neighbouring tab, the notice says the session ended.
    await tabOf().locator('.run-tab').focus()
    await page.keyboard.press('Delete')
    await page.waitForFunction((id) => !document.querySelector(`.run-tablist .run-tab-wrap[data-run="${id}"]`), liveId, { timeout: t(5000) }).catch(() => {})
    check((await tabOf().count()) === 0, 'Delete hides an idle tab')
    const notice = ((await page.locator('.run-tabs-notice').innerText().catch(() => '')) || '').trim()
    check(/session ended/.test(notice), 'the notice says the hidden idle run ended its session', notice)
    check(await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab'), 'focus moves to a neighbouring tab after hiding a tab')
    for (let i = 0; i < t(20) && isLive(await liveStatus()); i++) await sleep(500)
    check(!isLive(await liveStatus()), 'hiding an idle tab ended the session', await liveStatus())
    check((await page.locator(`[data-testid=nav-run][data-run="${liveId}"]`).count()) === 0, 'the sidebar no longer lists the ended run as open')
    await shot('idle-tab-hidden')
  }

  // One conversation per chain: Send on an ended run continues it in the same tab, the feed shows both turns with a divider.
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage('Chain first turn')
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
  await sleep(1500)
  await endSession(page)
  // Counts every tab on the strip: the visible ones plus the number behind "+n" (the cap drops when the run buttons reappear).
  // Both figures are read in ONE evaluate, so they come from the same frame. Read as two round trips (a locator count, then the
  // chip's text) a cap move between them gave 9 and 11 for a strip that held 10 throughout (measured: 10 of 150 split reads, the
  // window width moving the cap; the same 150 single reads all said 10). That is how macOS CI printed "9 -> 10" for a chain that
  // kept one tab: the baseline was the torn read, the 10 after Send was the true count (here and in CI run 47326476495).
  const tabTotal = () =>
    page.evaluate(() => {
      const wraps = document.querySelectorAll('.run-tablist .run-tab-wrap:not([data-run="new"])').length
      const more = document.querySelector('.run-tab-more')
      return wraps + (more ? Number((more.textContent?.match(/\d+/) || ['0'])[0]) : 0)
    })
  // A figure that two reads 300 ms apart agree on, for a baseline taken while the session end is still laying the strip out.
  const settledTotal = async () => {
    const end = Date.now() + t(10_000)
    let last = await tabTotal()
    for (;;) {
      await sleep(300)
      const now = await tabTotal()
      if (now === last || Date.now() > end) return now
      last = now
    }
  }
  // data-chain sits on the tab's wrapper, not on the [role=tab] button.
  const chainOf = () => page.locator('.run-tablist .run-tab-wrap.selected').first().getAttribute('data-chain')
  const selectedRun = () => page.locator('.run-tablist .run-tab-wrap.selected').first().getAttribute('data-run')
  // After a Send on an ended run: the chain's one tab moves to the successor run (data-run changes, data-chain stays), which is the
  // state to wait for instead of a fixed pause. Then the total is a standing state too: the strip lays out its "+n" chip from its
  // width, so it may take a few frames after the Interrupt button arrives; a second tab that stays still fails after the wait.
  const totalAfterContinue = async (runBefore, tabsBefore) => {
    await page.waitForFunction((was) => document.querySelector('.run-tablist .run-tab-wrap.selected')?.getAttribute('data-run') !== was, runBefore, { timeout: t(15_000) }).catch(() => {})
    return (await until(async () => ((await tabTotal()) === tabsBefore ? tabsBefore : 0), 5000)) ?? (await tabTotal())
  }
  const tabsBefore = await settledTotal()
  const chainBefore = await chainOf()
  const runBefore = await selectedRun()
  check(!!chainBefore, 'the selected tab wrapper carries data-chain', String(chainBefore))
  const ta = page.locator('.composer textarea')
  await ta.fill('Chain second turn')
  await ta.press('Enter')
  const tabsAfterSend = await totalAfterContinue(runBefore, tabsBefore)
  check(tabsAfterSend === tabsBefore, 'Send on an ended run keeps one tab for the chain', `${tabsBefore} -> ${tabsAfterSend}`)
  const chainAfter = await chainOf()
  check(!!chainAfter && chainAfter === chainBefore, 'the same chain tab stays selected after Send', `${chainBefore} -> ${chainAfter}`)
  const divider = page.locator('[data-testid=chain-divider]').first()
  await divider.waitFor({ timeout: t(10_000) }).catch(() => {})
  check(/Continued/.test((await divider.innerText().catch(() => '')) || ''), 'the feed shows a Continued divider')
  check((await page.getByText('Chain first turn').count()) > 0, 'the feed still shows the earlier turn')
  check((await page.getByText('Continued from run').count()) === 0, 'no "Continued from run" harness row is shown')
  check(await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA' && !!document.activeElement.closest('.composer')), 'focus stays in the composer after Send', await page.evaluate(() => { const a = document.activeElement; return a ? a.tagName + '.' + a.className + ' ' + (a.textContent || '').slice(0, 30) : 'none' }))
  await shot('chain-continued')
  await endSession(page)

  // History lists the chain as one row (two sessions), named by its first turn, and one row per chain overall.
  const projectId = (await findProject(page, NAME)).id
  await tabsBar().getByRole('tab', { name: 'History', exact: true }).click()
  const chainRow = page.locator('[data-testid=history-row][data-sessions="2"]')
  await chainRow.first().waitFor({ timeout: t(10_000) })
  check((await chainRow.count()) === 1, 'History shows the continued chain as one row with data-sessions=2', String(await chainRow.count()))
  check(/Chain first turn/.test(await chainRow.first().innerText()), 'the chain row is named by its first turn')
  const chainTotal = await page.evaluate(async (pid) => {
    const rows = await window.orgai.runs.list(pid)
    const parent = new Map(rows.map((r) => [r.id, r.id]))
    const find = (x) => {
      while (parent.get(x) !== x) x = parent.get(x)
      return x
    }
    const bySession = new Map()
    for (const r of rows) {
      if (r.resumedFrom && parent.has(r.resumedFrom)) parent.set(find(r.id), find(r.resumedFrom))
      if (r.sessionId) {
        if (bySession.has(r.sessionId)) parent.set(find(r.id), find(bySession.get(r.sessionId)))
        else bySession.set(r.sessionId, r.id)
      }
    }
    return new Set(rows.map((r) => find(r.id))).size
  }, projectId)
  const historyRows = await page.locator('[data-testid=history-row]').count()
  check(historyRows === chainTotal, 'History has one row per chain', `${historyRows} rows, ${chainTotal} chains`)
  await shot('history-chain')
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()

  // A2: the Maintenance sub-nav item must not scroll the page away from the tabs.
  await tabsBar().getByRole('tab', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: /^(Branches|Maintenance)$/ }).click()
  await sleep(600)
  const a2 = await page.evaluate(() => {
    const r = [...document.querySelectorAll('[role=tablist][aria-label="Project sections"] [role=tab]')].find((b) => b.textContent?.trim() === 'Live')?.getBoundingClientRect()
    return { top: document.documentElement.scrollTop, live: r ? { t: r.top, b: r.bottom } : null, h: window.innerHeight }
  })
  check(a2.top === 0, 'Maintenance sub-nav leaves the document scrollTop at 0 (A2)', String(a2.top))
  check(!!a2.live && a2.live.t >= 0 && a2.live.b <= a2.h, 'the Live tab button stays inside the viewport after the sub-nav click', JSON.stringify(a2))
  await shot('settings-maintenance')

  // Run messaging switch persists through projects:save.
  await tabsBar().getByRole('tab', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  const sw =page.getByRole('switch', { name: 'Let runs message each other' })
  await sw.waitFor({ timeout: t(10_000) })
  check((await sw.getAttribute('aria-checked')) === 'true', 'run messaging switch starts on')
  await sw.click()
  await sleep(1500)
  check((await findProject(page, NAME)).runMessaging === false, 'switch saved runMessaging=false')
  log('sidebar choice writes this run:', JSON.stringify(await page.evaluate(() => window.__sidebarSets)))
  await page.reload()
  await page.waitForSelector('#sidebar', { timeout: t(30_000) })
  await openProject(page, NAME)
  await tabsBar().getByRole('tab', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Runs', exact: true }).click()
  const sw2 =page.getByRole('switch', { name: 'Let runs message each other' })
  await sw2.waitFor({ timeout: t(10_000) })
  check((await sw2.getAttribute('aria-checked')) === 'false', 'switch is still off after reload')
  await shot('settings-messaging')

  // Hide finished agents folds a settled subtree into ONE group under the nearest agent still shown ([mock:deep-tree]:
  // root -> mock-lead -> two reports, all done). Expanding it shows mock-lead with its own "2 done" group under it.
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage('Deep tree fold [mock:deep-tree]')
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
  // The reports finish, then the grace period (6 s) passes and the subtree folds.
  await page.locator('[data-testid=done-group][data-count="3"]').waitFor({ timeout: t(40_000) }).catch(() => {})
  await endSession(page)
  const nodeBox = (sel) => page.locator(sel).first().boundingBox()
  const foldShape = async () => ({
    agents: await page.locator('.react-flow__node .agent-node').count(),
    groups: await page.locator('[data-testid=done-group]').count(),
    counts: await page.locator('[data-testid=done-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-count'))),
    // No group on the canvas (Hide finished off) is a valid shape: do not let innerText wait out the 30 s default.
    text: ((await page.locator('[data-testid=done-group]').first().innerText({ timeout: t(1500) }).catch(() => '')) || '').replace(/\s+/g, ' '),
    edges: await page.locator('.react-flow__edge').count(),
    // The stored choice rides in the failure detail: "off" here means the fold was left off, not that it did not run.
    pref: await page.evaluate(() => localStorage.getItem('orgai.collapseFinished'))
  })
  await page.locator('[data-testid=done-group]').first().waitFor({ timeout: t(10_000) }).catch(() => {})
  await sleep(800)
  const f1 = await foldShape()
  check(f1.agents === 1 && f1.groups === 1 && f1.counts[0] === '3' && /3 done/.test(f1.text), 'a finished subtree folds into one "3 done" group under the root', JSON.stringify(f1))
  check(f1.edges >= 1, 'the folded group has an edge to the root', String(f1.edges))
  // The Hide finished switch and its count are a row of the toolbar's View menu.
  await openViewMenu(page)
  const toggleLabel = (await page.locator('[data-testid=view-fold-label]').innerText().catch(() => '')).replace(/\s+/g, ' ')
  await page.keyboard.press('Escape')
  check(/\(3\)/.test(toggleLabel), 'the Hide finished count matches the group count', toggleLabel)
  const rootBox = await nodeBox('.react-flow__node-agent')
  const groupBox = await nodeBox('.react-flow__node-done-group')
  check(
    !!rootBox && !!groupBox && groupBox.y >= rootBox.y + rootBox.height - 1 && groupBox.x < rootBox.x + rootBox.width && groupBox.x + groupBox.width > rootBox.x,
    'the group sits below the root and overlaps it horizontally',
    JSON.stringify({ rootBox, groupBox })
  )
  const groupFont = await page.locator('[data-testid=done-group] .done-count').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize)).catch(() => 0)
  check(groupFont >= 12, 'the group label uses the type scale (12 px or more before zoom)', String(groupFont))
  await shot('fold-collapsed')
  // Expand: mock-lead shows, its two reports fold into a "2 done" group below it with an edge.
  await page.locator('[data-testid=done-group]').first().getByRole('button', { name: /^Show reports under / }).click()
  await page.locator('.react-flow__node[data-id="mock-lead"]').waitFor({ timeout: t(10_000) }).catch(() => {})
  await sleep(800)
  const focusAfter = await page.evaluate(() => document.activeElement?.closest('.react-flow__node')?.getAttribute('data-id') ?? document.activeElement?.tagName ?? '')
  check(focusAfter !== '' && focusAfter !== 'BODY' && !focusAfter.startsWith('group:'), 'focus moves to the agent the expanded group hung under', focusAfter)
  const f2 = await foldShape()
  const leadBox = await nodeBox('.react-flow__node[data-id="mock-lead"]')
  const leadGroupBox = await nodeBox('.react-flow__node[data-id="group:mock-lead"]')
  check(f2.agents === 2 && f2.groups === 1 && f2.counts[0] === '2' && /2 done/.test(f2.text), 'expanding shows mock-lead with one "2 done" group', JSON.stringify(f2))
  check(!!leadBox && !!leadGroupBox && leadGroupBox.y >= leadBox.y + leadBox.height - 1, 'the lead\'s group sits below the lead', JSON.stringify({ leadBox, leadGroupBox }))
  check((await page.locator('[data-testid="rf__edge-e-mock-lead-group:mock-lead"]').count()) === 1, 'the lead\'s group has an edge from the lead')
  await shot('fold-expanded')
  // Fold back: Hide finished off shows all 4 agents; on again folds everything into the one root group.
  const foldSwitch = { click: async () => { await (await openViewMenu(page)).getByRole('switch', { name: 'Hide finished agents' }).click(); await page.keyboard.press('Escape') } }
  await foldSwitch.click()
  await sleep(800)
  const f3 = await foldShape()
  check(f3.agents === 4 && f3.groups === 0, 'Hide finished off shows every agent of the deep tree', JSON.stringify(f3))
  await foldSwitch.click()
  await sleep(800)
  const f4 = await foldShape()
  check(f4.agents === 1 && f4.groups === 1 && f4.counts[0] === '3', 'Hide finished on again folds the subtree back into one group', JSON.stringify(f4))
  // The folded chart at both sizes and themes: the group stays inside the stage and readable after the fit.
  const themeBefore = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  for (const [w, h] of [[1024, 640], [1600, 1000]]) {
    await resizeTo(w, h, w < 1180 ? 'rail' : 'full')
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme)
      await sleep(900)
      const g = await page.evaluate(() => {
        const r = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null
        const label = document.querySelector('[data-testid=done-group] .done-count')
        return { stage: r('.frame-stage'), group: r('[data-testid=done-group]'), labelPx: label ? label.getBoundingClientRect().height : 0 }
      })
      const inside = !!g.stage && !!g.group && g.group.top >= g.stage.top - 1 && g.group.bottom <= g.stage.bottom + 1 && g.group.left >= g.stage.left - 1 && g.group.right <= g.stage.right + 1
      check(inside && g.labelPx >= 12, `the folded group is inside the stage and readable at ${w}x${h} ${theme}`, JSON.stringify(g))
      await shot(`fold-${w}x${h}-${theme}`)
    }
  }
  await page.evaluate((t) => (t ? document.documentElement.setAttribute('data-theme', t) : document.documentElement.removeAttribute('data-theme')), themeBefore)
  await resizeTo(1424, 881, 'full')
  await endSession(page)

  // Transcript follow (motion.md 3.11): the conversation opens at the end, a user scroll releases the follow, and ten quiet
  // seconds let the next streamed text bring the list back. Mock stream: 16 rows, then one long streamed text.
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  {
    const para = (i) => `Paragraph ${i}. ` + 'The quick brown fox jumps over the lazy dog. '.repeat(6)
    const rowsScript = Array.from({ length: 16 }, (_, i) => ({ type: 'text', text: para(i) }))
    let acc = ''
    // The check "ten quiet seconds, then the NEXT streamed text brings the list back" needs the stream still going when the
    // script gets there, and a slow runner (two cores, the renderer throttled four times: the run view opens a minute later)
    // is far past a 25 s stream (160 chunks at 150 ms), which had ended by then and left no next text. The stream outlasts any
    // such run (700 chunks at 150 ms, about 105 s; short sentences keep the cumulative partials small) and the end of the
    // block ends the session. The checks do not depend on how long it lasts.
    const chunks = Array.from({ length: 700 }, (_, i) => (acc += `Sentence ${i} goes on. `))
    fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 150, work: [...rowsScript, { type: 'text', text: acc, partials: chunks }] }))
    const LIST = '[data-testid=run-conversation] .conversation-list'
    const topOf = () => page.evaluate((sel) => document.querySelector(sel)?.scrollTop ?? null, LIST)
    const jump = () => page.locator('[data-testid=conversation-jump]').count()
    const jumpGone = () => page.waitForFunction(() => !document.querySelector('[data-testid=conversation-jump]'), null, { timeout: t(2000) }).then(() => true, () => false)
    const waitDist = (max, ms = 3000) => page.waitForFunction(([sel, m]) => { const el = document.querySelector(sel); return !!el && el.scrollHeight - el.scrollTop - el.clientHeight <= m }, [LIST, max], { timeout: t(ms) }).then(() => true, () => false)
    // Clicks, then reads the list two frames later (resize observers run after the first frame's callbacks and before its
    // paint, so the second frame sees what was painted); a later stream update would be too slow to repair it by then.
    const clickThenDist = (testId) => page.evaluate(([id, sel]) => new Promise((resolve) => {
      document.querySelector(`[data-testid=${id}]`).click()
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const el = document.querySelector(sel)
        resolve(el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) : null)
      }))
    }), [testId, LIST])
    // Samples the distance from the end once per frame until it is back (or the limit passes: 3 s, scaled; a renderer busy with
    // two streams draws a frame a second or less, and the return starts with the next streamed text, so 3 s read 3 samples).
    const watchReturn = () => page.evaluate(([sel, limit]) => new Promise((resolve) => {
      const el = document.querySelector(sel)
      const seen = []
      const start = performance.now()
      const tick = () => {
        seen.push(Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
        if ((seen.at(-1) <= 2 && seen.length > 1) || performance.now() - start > limit) resolve(seen)
        else requestAnimationFrame(tick)
      }
      tick()
    }), [LIST, t(3000)])
    // A run's tab, from the strip or from the "+n" menu when many runs are open.
    const openRunTab = async (title) => {
      const tab = page.locator('.run-tablist [role="tab"]', { hasText: title })
      if (await tab.count()) return tab.first().click()
      await page.locator('.run-tab-more').click()
      await page.locator('.run-tab-menu [role=menuitem]', { hasText: title }).first().click()
    }
    // The clock moves forward instead of waiting ten seconds (the app reads Date.now; no hook in the product).
    const shiftClock = () => page.evaluate(() => { const real = Date.now.bind(Date); window.__realNow = real; Date.now = () => real() + 11_000 })
    const restoreClock = () => page.evaluate(() => { if (window.__realNow) Date.now = window.__realNow })

    await page.keyboard.press('Control+t')
    await page.locator('.new-run').waitFor({ timeout: t(5000) })
    await startOnPage('Follow one')
    await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
    await page.locator('[data-testid=run-layout-toggle]').click()
    await page.locator(LIST).waitFor({ timeout: t(5000) })
    // Away to the Plan stage tab while rows keep arriving, then back: already at the end in the painted frame.
    await page.getByText('Paragraph 3.').first().waitFor({ timeout: t(30_000) })
    await page.locator('[data-testid=run-stage-tabs] [role=tab]').nth(1).click()
    await page.waitForFunction(() => document.querySelectorAll('.run-stage-conversation .entry').length >= 12, null, { timeout: t(30_000) })
    const backDist = await clickThenDist('run-tab-conversation')
    check(backDist !== null && backDist <= 2, 'returning to the Conversation stage tab lands on the newest message', String(backDist))
    await page.locator('.entry.streaming').first().waitFor({ timeout: t(30_000) })
    check(await waitDist(2), 'the conversation follows streamed text to the end')

    // Another run, then back: opens at the end.
    await page.keyboard.press('Control+t')
    await page.locator('.new-run').waitFor({ timeout: t(5000) })
    await startOnPage('Follow two')
    await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
    await sleep(500)
    await openRunTab('Follow one')
    await page.locator(LIST).waitFor({ timeout: t(5000) })
    check(await waitDist(2, 1500), 'switching back to a run opens its conversation at the end')

    // A short wheel notch up (inside the stick distance) is not undone by the next token.
    await page.locator(LIST).hover()
    await page.mouse.wheel(0, -20)
    await sleep(150)
    const t1 = await topOf()
    await sleep(1200)
    const t2 = await topOf()
    check(t1 !== null && t2 !== null && Math.abs(t2 - t1) <= 1, 'a small wheel notch up releases the follow: streamed text does not pull the list back', `${t1} -> ${t2}`)
    check((await jump()) === 1, '"Jump to latest" shows once the user is away')
    await page.mouse.wheel(0, -400)
    await sleep(200)
    const t3 = await topOf()
    await sleep(1500)
    const t4 = await topOf()
    check(t3 !== null && t4 !== null && Math.abs(t4 - t3) <= 1, 'scrolling up during a stream holds the viewport still', `${t3} -> ${t4}`)
    // Back to the end by wheel: following resumes at once.
    await page.mouse.wheel(0, 5000)
    check(await waitDist(2, 2000), 'scrolling back to the end follows the stream again')
    check(await jumpGone(), '"Jump to latest" is gone at the end')
    // Away again; "Jump to latest" follows again.
    await page.mouse.wheel(0, -300)
    await sleep(300)
    await page.locator('[data-testid=conversation-jump]').click()
    check(await waitDist(2, 2000), '"Jump to latest" returns to the end')
    check(await jumpGone(), '"Jump to latest" hides after use')

    // Ten quiet seconds: the next streamed text glides the list back (several frames), or jumps under reduced motion.
    await page.mouse.wheel(0, -400)
    await sleep(300)
    const t5 = await topOf()
    await shiftClock()
    const glide = await watchReturn()
    check(glide.at(-1) <= 2, 'after ten quiet seconds the next streamed text brings the list back to the end', `${t5} -> ${glide.slice(-3)}`)
    check(glide.length > 3, 'the return glides over several frames', String(glide.length))
    check(await jumpGone(), 'following resumed after the quiet spell')
    await restoreClock()
    await shot('follow')
    await page.evaluate(() => document.documentElement.setAttribute('data-reduce-motion', 'on'))
    await page.mouse.wheel(0, -400)
    await sleep(300)
    await shiftClock()
    const instant = await watchReturn()
    check(instant.at(-1) <= 2 && instant.slice(1, -1).filter((d) => d > 2 && d < instant[0] - 60).length <= 1, 'reduced motion: the return to the end is instant', instant.slice(0, 6).join(','))
    await restoreClock()
    await page.evaluate(() => document.documentElement.removeAttribute('data-reduce-motion'))

    // The side panel transcript (canvas layout, an agent selected) opens at the end and a scroll up holds there too.
    await page.locator('[data-testid=run-layout-toggle]').click()
    await page.locator('.react-flow__node').first().click()
    const PANEL = '.side-run [role=tabpanel].transcript'
    const panelDist = () => page.evaluate((sel) => { const el = document.querySelector(sel); return el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) : null }, PANEL)
    await page.locator(PANEL).waitFor({ timeout: t(10_000) })
    // The run is still streaming here (the panel's list grows by a line about every 150 ms), and the follow glides to a moving
    // end: the list is at the end after each glide and up to a line short of it between a growth and the next frame (a CI
    // trace read 0..24 px, never drifting). One read at one instant therefore says nothing (it read 14 and 11 on slow
    // runners). What "opens at the newest message and follows it" means is read over the first 1.2 s after the panel
    // draws: the list was never further than the follow's own "at the end" band (STICK_PX, 48 px) from the end in any
    // sample, which a list opened at the top (hundreds of px away) or one that lost the end would break, and it touched
    // the end (2 px) at least once.
    const panelWindow = await page.evaluate(
      ([sel, limit]) =>
        new Promise((resolve) => {
          const t0 = performance.now()
          let min = Infinity
          let max = -Infinity
          let n = 0
          const read = () => {
            const e = document.querySelector(sel)
            if (e) {
              const d = Math.round(e.scrollHeight - e.scrollTop - e.clientHeight)
              min = Math.min(min, d)
              max = Math.max(max, d)
              n++
            }
          }
          read()
          const iv = setInterval(() => {
            read()
            // 1.2 s of samples, and at least 8 of them: a renderer that is two frames a second (two streams, throttled) gives
            // two samples in 1.2 s, which says nothing; it keeps sampling, up to the scaled limit, until it has some.
            if ((performance.now() - t0 > 1200 && n >= 8) || performance.now() - t0 > limit) {
              clearInterval(iv)
              resolve({ min, max, n })
            }
          }, 30)
        }),
      [PANEL, t(8000)]
    )
    check(panelWindow.n >= 5 && panelWindow.min <= 2 && panelWindow.max <= 48, 'the side panel transcript opens at the newest message', JSON.stringify(panelWindow))
    await page.locator(PANEL).hover()
    await page.mouse.wheel(0, -300)
    await sleep(300)
    const pt1 = await page.evaluate((sel) => document.querySelector(sel).scrollTop, PANEL)
    await sleep(1200)
    const pt2 = await page.evaluate((sel) => document.querySelector(sel).scrollTop, PANEL)
    check(Math.abs(pt2 - pt1) <= 1 && (await panelDist()) > 2, 'the side panel transcript stays where the user scrolled to', `${pt1} -> ${pt2}`)

    await endSession(page)
    await openRunTab('Follow two')
    await endSession(page)
    fs.writeFileSync(scriptFile, JSON.stringify({ delayMs: 400 }))
  }

  // An assistant tab outlives its session: a Chat left live when OrgAI quits comes back as the viewed tab after the
  // relaunch (not the start page), survives leave-and-return, and Send continues it in the same tab (checked below).
  const chatRow = () => page.locator('[data-testid=nav-assistant][data-id=quick]')
  // Chat is one screen (P4): the conversation opens in place and carries its chain and run, no run tabs.
  const chatThread = () => page.locator('[data-testid=chat-thread]').first()
  const selectedChain = () => chatThread().getAttribute('data-chain').catch(() => null)
  await chatRow().click()
  await page.locator('[data-testid=assistant-start-quick] .composer textarea').waitFor({ timeout: t(10_000) })
  await page.locator('[data-testid=assistant-start-quick] .composer textarea').fill('Chat that outlives its session')
  await page.locator('[data-testid=assistant-start-quick] .composer textarea').press('Enter')
  await chatThread().waitFor({ timeout: t(20_000) })
  const chatChain = await selectedChain()
  check(!!chatChain, 'a Chat conversation opens in place', String(chatChain))
  await openProject(page, NAME)

  // Closing OrgAI while a run is live: after relaunch the run reads Ended when OrgAI closed and Send continues it in the same tab.
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage('Cut by quitting')
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
  await sleep(1500)
  // Open tabs: the remembered chains (localStorage) and every tab on the strip, visible or behind "+n".
  const rememberedTabs = () => page.evaluate((k) => (JSON.parse(localStorage.getItem(k) || '{"chains":[]}').chains || []).slice().sort(), `orgai.openTabs.${projectId}`)
  const tabsBeforeQuit = await rememberedTabs()
  const totalBeforeQuit = await settledTotal()
  check(tabsBeforeQuit.length > 0, 'open tabs are remembered before quitting', JSON.stringify(tabsBeforeQuit))
  ;({ app, page, shot } = await relaunch(app, { shotPrefix: 'runs-relaunch' }))
  await page.waitForSelector('#sidebar', { timeout: t(30_000) })
  await openProject(page, NAME)
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  const cut = page.locator('.run-tablist [role="tab"]', { hasText: 'Cut by quitting' }).first()
  await cut.waitFor({ timeout: t(15_000) })
  const totalAfter = (await until(async () => ((await tabTotal()) === totalBeforeQuit ? totalBeforeQuit : 0), 10_000, 500)) ?? (await tabTotal())
  check(totalAfter === totalBeforeQuit, 'the open tabs come back after relaunch', `${totalBeforeQuit} -> ${totalAfter}`)
  const tabsAfterQuit = await rememberedTabs()
  check(JSON.stringify(tabsAfterQuit) === JSON.stringify(tabsBeforeQuit), 'the remembered tab set is unchanged by the relaunch', `${JSON.stringify(tabsBeforeQuit)} -> ${JSON.stringify(tabsAfterQuit)}`)
  await cut.click()
  await page.locator('[data-testid=composer-cut-notice]').waitFor({ timeout: t(10_000) })
  check((await page.locator('.react-flow__node', { hasText: /Thinking/ }).count()) === 0, 'no agent node shows Thinking… after the relaunch')
  check((await page.locator('[data-testid=composer-cut-notice]').count()) === 1, 'a run cut by closing OrgAI shows the cut notice in its composer')
  check(/Ended when OrgAI closed/.test((await cut.getAttribute('aria-label').catch(() => '')) + (await cut.innerText().catch(() => '')) + (await cut.getAttribute('title').catch(() => ''))), 'the tab reads Ended when OrgAI closed')
  // History reads the cut run the same way.
  await tabsBar().getByRole('tab', { name: 'History', exact: true }).click()
  const cutRow = page.locator('[data-testid=history-row]', { hasText: 'Cut by quitting' }).first()
  await cutRow.waitFor({ timeout: t(10_000) })
  const cutRowText = (await cutRow.innerText()) + ' ' + (await cutRow.locator('[title]').evaluateAll((els) => els.map((e) => e.getAttribute('title') || '').join(' ')))
  check(/Ended when OrgAI closed/.test(cutRowText), 'the History row of the cut run reads Ended when OrgAI closed', cutRowText.replace(/\s+/g, ' ').slice(0, 300))
  await tabsBar().getByRole('tab', { name: 'Live', exact: true }).click()
  await page.locator('[data-testid=composer-cut-notice]').waitFor({ timeout: t(10_000) })
  const cutTabs = await settledTotal()
  const cutRunBefore = await selectedRun()
  await page.locator('.composer textarea').fill('Pick it up')
  await page.locator('.composer textarea').press('Enter')
  const cutTabsAfter = await totalAfterContinue(cutRunBefore, cutTabs)
  check(cutTabsAfter === cutTabs, 'Send after relaunch continues in the same tab', `${cutTabs} -> ${cutTabsAfter}`)
  const cutDivider = page.locator('[data-testid=chain-divider]', { hasText: 'Continued after OrgAI closed' }).first()
  await cutDivider.waitFor({ timeout: t(10_000) })
  check((await cutDivider.count()) === 1, 'the feed shows "Continued after OrgAI closed" after the relaunch continue')
  await shot('relaunch-continued')
  await endSession(page)

  // The Chat cut by the relaunch: its tab is back and viewed (not the start page), it survives leave-and-return, and
  // Send continues it in the same tab.
  await chatRow().click()
  await chatThread().waitFor({ timeout: t(15_000) }).catch(() => {})
  check((await selectedChain()) === chatChain, 'after a relaunch the Chat row shows the ended chat that was viewed', `${chatChain} -> ${await selectedChain()}`)
  check((await page.locator('[data-testid=assistant-start-quick]').count()) === 0, 'the Chat row does not fall back to the greeting for an ended chat')
  await openProject(page, NAME)
  await chatRow().click()
  await sleep(800)
  check((await selectedChain()) === chatChain, 'leave and return keeps the ended chat', `${chatChain} -> ${await selectedChain()}`)
  const chatRunBefore = await chatThread().getAttribute('data-run')
  await page.locator('.chat-live-box .composer textarea').first().fill('Pick the chat up')
  await page.locator('.chat-live-box .composer textarea').first().press('Enter')
  // The conversation moves to the successor run (data-run changes) and stays one conversation (data-chain kept).
  await page.waitForFunction((was) => document.querySelector('[data-testid=chat-thread]')?.getAttribute('data-run') !== was, chatRunBefore, { timeout: t(15_000) }).catch(() => {})
  check((await selectedChain()) === chatChain && (await chatThread().getAttribute('data-run')) !== chatRunBefore && (await page.locator('[data-testid=chat-thread]').count()) === 1, 'Send from the restored ended chat continues the same conversation in place', `${chatChain} -> ${await selectedChain()}`)
  const chatDivider = page.locator('[data-testid=chain-divider]').first()
  await chatDivider.waitFor({ timeout: t(10_000) }).catch(() => {})
  check((await chatDivider.count()) === 1, 'the continued chat shows a continuation divider')
  await shot('chat-relaunch-continued')
  await endSession(page)

  // A decision card must never take focus from the composer the user just sent from: type, Enter, a permission arrives
  // (about a second later on the mock, after the composer was emptied by the Send). Focus stays in the composer, nothing is
  // answered, and the card is still waiting and reachable by Tab.
  await openProject(page, NAME)
  await projectTab(page, 'Live').click()
  await page.keyboard.press('Control+t')
  await page.locator('.new-run').waitFor({ timeout: t(5000) })
  await startOnPage('Focus guard first turn')
  await page.locator('[data-testid=run-meta]').waitFor({ timeout: t(15_000) })
  await sleep(1500)
  await endSession(page)
  const guardTa = page.locator('.composer textarea').first()
  await guardTa.fill('Focus guard second turn [mock:fatigue]')
  await guardTa.press('Enter')
  const guardCard = page.locator('.decision-card').first()
  await guardCard.waitFor({ timeout: t(20_000) })
  await sleep(700)
  const guardFocus = await page.evaluate(() => {
    const a = document.activeElement
    return { tag: a?.tagName, inComposer: !!a?.closest('.composer'), inCard: !!a?.closest('.decision-card'), label: (a?.textContent || '').trim().slice(0, 30) }
  })
  check(guardFocus.tag === 'TEXTAREA' && guardFocus.inComposer && !guardFocus.inCard, 'a permission card that arrives right after Send leaves focus in the composer', JSON.stringify(guardFocus))
  check((await page.locator('.decision-card').count()) >= 1 && (await guardCard.isVisible()), 'the permission card is still waiting: nothing was answered')
  // Typing goes on in the composer, not into the card, and a held Enter never reaches the card.
  await guardTa.pressSequentially('abc')
  check((await guardTa.inputValue()) === 'abc', 'typing after the card arrived still goes to the composer')
  await guardTa.fill('')
  await guardTa.focus()
  let reached = false
  for (let i = 0; i < 40 && !reached; i++) {
    await page.keyboard.press('Shift+Tab')
    reached = await page.evaluate(() => !!document.activeElement?.closest('.decision-card'))
  }
  check(reached, 'the waiting card is reachable by Shift+Tab from the composer (the user moves focus, the card never does)')
  await shot('focus-guard')

  // The rule: no decision is answered by a key press that began before the card's action had focus. The Needs-you jump is
  // usually activated with Enter, and the card's primary button takes focus a moment later (after the awaited focusRun and
  // a short timeout) while Enter is still down: its key repeat must not click Allow once. Held Enter on the top bar's
  // "Needs you" button (shown off the run view): nothing is answered, focus rests on the tray (not a button), and only
  // after key-up does the primary take focus; a fresh Enter then answers exactly that decision.
  const heldCard = page.locator('.decision-card').first()
  const heldTitle = ((await heldCard.locator('.decision-title').first().innerText().catch(() => '')) || '').trim()
  check(heldTitle !== '', 'the permission to be jumped to is waiting before the held Enter', heldTitle)
  await projectTab(page, 'Team').click()
  const topNeeds = page.locator('[data-testid=topbar-needs-you]')
  await topNeeds.waitFor({ timeout: t(10_000) })
  await topNeeds.focus()
  await page.keyboard.down('Enter')
  for (let i = 0; i < 14; i++) {
    await sleep(50)
    await page.keyboard.down('Enter') // a key repeat
  }
  await heldCard.waitFor({ timeout: t(10_000) })
  const heldFocus = await page.evaluate(() => {
    const a = document.activeElement
    return { tag: a?.tagName ?? '', onPrimary: !!a?.matches?.('.decision-footer .btn.primary'), inButton: !!a?.closest?.('button'), inTray: !!a?.closest?.('.frame-tray') }
  })
  check(!heldFocus.onPrimary && !heldFocus.inButton, 'a held Enter on the Needs-you jump: no button in the decision has focus while the key is down', JSON.stringify(heldFocus))
  check(heldFocus.inTray, 'a held Enter on the Needs-you jump: focus rests on the decisions tray so the user sees where they landed', JSON.stringify(heldFocus))
  check((await page.locator('.decision-card').count()) >= 1 && ((await heldCard.locator('.decision-title').first().innerText().catch(() => '')) || '').trim() === heldTitle && heldTitle !== '', 'a held Enter on the Needs-you jump answers nothing: the same decision is still waiting', heldTitle)
  await page.keyboard.up('Enter')
  await sleep(400)
  const afterFocus = await page.evaluate(() => {
    const a = document.activeElement
    return { onPrimary: !!a?.matches?.('.decision-footer .btn.primary'), text: (a?.textContent || '').trim().slice(0, 30) }
  })
  check(afterFocus.onPrimary, 'after the key is released the primary button of the waiting decision takes focus', JSON.stringify(afterFocus))
  check(((await heldCard.locator('.decision-title').first().innerText().catch(() => '')) || '').trim() === heldTitle, 'the decision is still waiting after the key-up (focus alone answers nothing)')
  await page.keyboard.press('Enter')
  await page.waitForFunction((t) => ![...document.querySelectorAll('.decision-card .decision-title')].some((n) => (n.textContent || '').trim() === t), heldTitle, { timeout: t(10_000) }).catch(() => {})
  const answeredGone = ![...(await page.locator('.decision-card .decision-title').allInnerTexts())].some((t) => t.trim() === heldTitle)
  check(answeredGone, 'a fresh Enter on the focused primary answers exactly that decision', heldTitle)
  await sleep(1500)
  const nextTitle = ((await page.locator('.decision-card .decision-title').first().innerText().catch(() => '')) || '').trim()
  check(nextTitle !== '' && nextTitle !== heldTitle, 'the next decision of the run is waiting, not answered by the same press', nextTitle)
  await endSession(page)
} catch (e) {
  check(false, 'runs e2e ran without throwing', e.stack ?? String(e))
  await shot('error').catch(() => {})
} finally {
  await cleanup(app, page, NAME)
  fs.rmSync(base, { recursive: true, force: true })
}
finish('e2e/runs')
