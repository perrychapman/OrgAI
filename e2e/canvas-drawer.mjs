// Token-free. Mock adapter. The run view's canvas drawer and the run details (docs/design/ui-overhaul/impl-run-header.md
// "Canvas drawer"): a floating glass bar at the stage's top-left with the Run details button, the scene switch, zoom, View
// and the conversation buttons; collapse to a handle that keeps Run details (aria-expanded, remembered across a reload); the
// run's facts (status sentence first) with plain-word labels in the Run details popover (owner, 2026-12-13: no status
// chip, no row between the tabs and the canvas, one resize handle, no static dots, Interrupt turn / End session / Send as
// icons in the message box); the drawer never covers a scene's own controls (Pocket Office, Factory Floor) or the conversation's tabs. Both
// themes, 1024x640 and 1600x1000, keyboard paths. Screenshots: e2e/shots/canvas-drawer-*.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, cleanup, createProject, finish, launch, makeFixtureRepo, sleep, t, until } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const NAME = 'E2E canvas drawer (orgai test)'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-drawer-'))
const repo = path.join(base, 'repo')
makeFixtureRepo('drawer', { at: repo })

const { app, page, shot } = await launch({ shotPrefix: 'canvas-drawer' })
const T = (id) => `[data-testid=${id}]`
const size = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await sleep(t(900))
}
const theme = async (name) => {
  await page.evaluate((n) => document.documentElement.setAttribute('data-theme', n), name)
  await sleep(250)
}
const setCanvas = async (canvas) => {
  await page.evaluate(async (c) => {
    const { dataDir: _d, appVersion: _v, ...s } = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, canvas: { ...s.appearance.canvas, ...c } } })
  }, canvas)
  await sleep(t(600))
}
const box = (sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el || el.getClientRects().length === 0) return null
    const b = el.getBoundingClientRect()
    return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) }
  }, sel)
const overlaps = (a, b) => !!a && !!b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b

try {
  await createProject(page, { mode: 'existing', path: repo, name: NAME })
  await page.getByRole('tablist', { name: 'Project sections' }).getByRole('tab', { name: 'Live', exact: true }).click()
  await page.locator('.new-run').waitFor({ timeout: t(10_000) })
  const ta = page.locator('.composer textarea')
  await ta.fill('Plan and staff the work [mock:staffing]')
  await page.locator('.composer .btn.primary').click()
  await page.locator(T('canvas-drawer')).waitFor({ timeout: t(20_000) })
  await size(1600, 1000)

  // ---- The drawer: a floating rounded bar at the top-left, inset from the frame, with only canvas controls.
  const drawer = page.locator(T('canvas-drawer'))
  const geo = await page.evaluate(() => {
    const d = document.querySelector('[data-testid=canvas-drawer]')
    const f = document.querySelector('.live-split .live-canvas')
    const s = getComputedStyle(d)
    const db = d.getBoundingClientRect()
    const fb = f.getBoundingClientRect()
    return { left: Math.round(db.left - fb.left), top: Math.round(db.top - fb.top), width: Math.round(db.width), frame: Math.round(fb.width), radius: parseFloat(s.borderTopLeftRadius), position: s.position, role: d.getAttribute('role') }
  })
  check(geo.position === 'absolute' && geo.left > 0 && geo.top > 0, 'the drawer floats inside the frame with a margin from its edges', JSON.stringify(geo))
  check(geo.radius > 0 && geo.width < geo.frame - 100, 'the drawer is rounded and not full width', JSON.stringify(geo))
  check(geo.role === 'toolbar' && (await drawer.getAttribute('aria-label')) === 'Canvas toolbar', 'the drawer is the canvas toolbar by role and name')
  // Owner 2026-12-13: the drawer holds canvas controls and the one Run details button; no status chip anywhere (the tab's dot shows it).
  check((await page.locator(`${T('canvas-drawer')} ${T('run-details')}`).isVisible()) && (await page.locator(`${T('canvas-drawer')} ${T('run-meta')}`).count()) === 1, 'the Run details button is in the drawer')
  check((await page.locator(T('run-meta-status')).count()) === 0 && (await page.locator(`${T('canvas-drawer')} .ui-status`).count()) === 0, 'no status mark or word is drawn while the popover is closed')
  check((await page.locator(`${T('run-actions')} button`).count()) > 0 && (await page.locator(`${T('run-actions')} button`).first().evaluate((el) => !!el.closest('.composer'))), 'the run actions are icon buttons in the message box')
  const facts = await page.locator(`${T('canvas-drawer')}`).innerText()
  check(!/\$\d|agent|Started|steps/i.test(facts), 'the drawer text holds no cost, agents, steps or start time', facts)
  check(await page.locator(`${T('canvas-drawer')} [data-testid=run-layout-toggle]`).isVisible(), 'the chat/canvas toggle is in the drawer')
  check((await page.locator(`${T('canvas-drawer')} .canvas-view-trigger`).count()) === 1, 'the View menu (styling options) is in the drawer')

  // ---- Owner 2026-12-13: no row between the tabs and the canvas, one resize handle, no static dots.
  const layoutChecks = async (tag) => {
    const g = await page.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { t: b.top, b: b.bottom, l: b.left, r: b.right } }
      const stage = document.querySelector('.live-split .live-stage')
      const cs = stage ? getComputedStyle(stage) : null
      return { tabs: r('[data-testid=run-tabs]'), canvas: r('.live-split .live-canvas'), handle: r('[data-testid=side-panel-resize]'), dock: r('.live-split'), handles: document.querySelectorAll('[data-testid=side-panel-resize], .live-resizer .resize-handle, .motion-grip').length, grips: document.querySelectorAll('.live-split .motion-grip').length, image: cs?.backgroundImage ?? '', size: cs?.backgroundSize ?? '', ctx: document.querySelectorAll('.live-ctx, .live-view > .ui-ctx').length }
    })
    check(!!g.tabs && !!g.canvas && g.canvas.t - g.tabs.b >= 0 && g.canvas.t - g.tabs.b <= 12, `${tag}: the canvas starts directly under the run tabs`, JSON.stringify({ tabsBottom: g.tabs?.b, canvasTop: g.canvas?.t }))
    check(g.ctx === 0, `${tag}: no context row between the tabs and the canvas`)
    check(g.handles === 1 && g.grips === 0, `${tag}: exactly one resize handle for the side panel`, JSON.stringify({ handles: g.handles, grips: g.grips }))
    const mid = g.handle ? (g.handle.t + g.handle.b) / 2 : -1
    const cardMid = g.canvas ? (g.canvas.t + g.canvas.b) / 2 : -2
    check(!!g.handle && Math.abs(mid - cardMid) <= 2, `${tag}: the handle is centred vertically on the panel's edge`, JSON.stringify({ mid, cardMid }))
    check(!/circle/.test(g.image) && !/22px/.test(g.size), `${tag}: the stage has no static dot pattern (the chart's own dots pan and zoom)`, `${g.image.slice(0, 60)} | ${g.size}`)
  }
  await layoutChecks('1600x1000')

  // ---- The plan strip floats over the stage's bottom edge like the drawer over its top: in the stage's box, with a shadow, no band.
  await page.locator(T('plan-strip')).waitFor({ timeout: t(15_000) })
  const stageBox = await box('.live-split .live-stage')
  const stripBox = await box(T('plan-strip'))
  const stripCss = await page.evaluate(() => {
    const s = getComputedStyle(document.querySelector('[data-testid=plan-strip]'))
    return { shadow: s.boxShadow, radius: parseFloat(s.borderTopLeftRadius), footer: document.querySelectorAll('.live-split .frame-footer').length }
  })
  check(overlaps(stageBox, stripBox) && stripBox.b <= stageBox.b && stripBox.l > stageBox.l, 'the plan strip floats inside the stage box, inset from its edges', JSON.stringify({ stageBox, stripBox }))
  check(stripCss.radius > 0 && stripCss.footer === 0, 'the plan strip is rounded with no footer band', JSON.stringify(stripCss))
  await shot('1600-plan-strip-light')

  // ---- The run's facts (P12, Live.md 3.3): the context row's Run details popover, every fact a row with its label.
  await page.locator(T('run-details')).click()
  const details = page.locator(T('run-details-list'))
  await details.waitFor({ timeout: t(10_000) })
  const sentence = (await page.locator(`${T('run-details-panel')} ${T('run-sentence')}`).innerText()).replace(/\s+/g, ' ')
  check(/^(Running|Needs you|Idle|Finished)\b/.test(sentence) && (await page.locator(`${T('run-details-panel')} ${T('run-meta-status')}`).count()) === 1, 'the popover opens with the status sentence', sentence)
  await until(async () => /\d+ agents?/.test(await details.innerText()), 5000, 100)
  const line = (await details.innerText()).replace(/\s+/g, ' ')
  check(/(Running|Open|Ran) for \d/.test(line), 'Run details says "Running for ..."', line)
  check(/\d+ agents?/.test(line), 'Run details names the agent count', line)
  check((await page.locator(`${T('run-details-list')} ${T('run-meta-model')}`).count()) === 0, 'the model is not repeated while the message box shows it')
  check((await page.locator(`${T('run-details-list')} ${T('run-meta-permission')}`).count()) === 0, 'the permission mode is not repeated while the message box shows it')
  await page.keyboard.press('Escape')
  await sleep(200)
  check(await page.locator(`${T('live-settings-bar')}`).isVisible(), 'the message box settings row (model, permission) is on screen with the dock open')
  const agentRow = page.locator(T('agent-meta'))
  if ((await agentRow.count()) > 0) {
    const row = (await agentRow.innerText()).replace(/\s+/g, ' ')
    check(/Tokens: \S+ in, \S+ out/.test(row) && /Status: [A-Z]/.test(row), 'the lead agent row reads "Tokens: N in, N out" and "Status: <word>"', row)
    check(!/claude-|\bthinking\b(?! )/.test(row.replace(/Status: Thinking/, '')), 'the lead agent row shows no raw model id or raw state word', row)
  }
  for (const th of ['dark', 'light']) {
    await theme(th)
    await shot(`1600-${th}`)
  }
  await theme('dark')

  // ---- Collapse: a handle with the status, aria-expanded, Enter and Space, remembered after a reload.
  const toggle = page.locator(T('canvas-drawer-toggle'))
  check((await toggle.getAttribute('aria-expanded')) === 'true', 'the drawer toggle says expanded')
  await toggle.focus()
  await page.keyboard.press('Enter')
  await sleep(200)
  check((await toggle.getAttribute('aria-expanded')) === 'false' && (await drawer.getAttribute('data-collapsed')) === 'true', 'Enter collapses the drawer')
  check(!(await page.locator(T('canvas-drawer-body')).isVisible()) && (await toggle.isVisible()) && (await page.locator(T('run-details')).isVisible()), 'collapsed, the controls are gone, the handle and Run details stay')
  check(await toggle.evaluate((el) => el === document.activeElement), 'focus stays on the toggle')
  const handle = await box(T('canvas-drawer'))
  check(!!handle && handle.r - handle.l < 260, 'the collapsed handle is small', JSON.stringify(handle))
  await shot('1600-collapsed')
  check((await page.evaluate(() => localStorage.getItem('orgai.canvasDrawer'))) === 'collapsed', 'the collapsed choice is saved (orgai.canvasDrawer)')
  // Leave the run view and come back: a fresh view reads the saved choice.
  const sections = page.getByRole('tablist', { name: 'Project sections' })
  await sections.getByRole('tab', { name: 'History', exact: true }).click()
  await page.locator(T('canvas-drawer')).waitFor({ state: 'detached', timeout: t(10_000) }).catch(() => {})
  await sections.getByRole('tab', { name: 'Live', exact: true }).click()
  await page.locator(T('canvas-drawer')).waitFor({ timeout: t(20_000) })
  check((await page.locator(T('canvas-drawer')).getAttribute('data-collapsed')) === 'true', 'the collapsed choice holds when the run view opens again')
  await page.locator(T('canvas-drawer-toggle')).focus()
  await page.keyboard.press('Space')
  await sleep(200)
  check((await page.locator(T('canvas-drawer-toggle')).getAttribute('aria-expanded')) === 'true', 'Space expands the drawer again')

  // ---- Dock hidden: the Run details popover lists every fact with a label; status stays in the drawer.
  const hide = page.locator(T('dock-hide'))
  if ((await hide.count()) > 0) {
    await hide.click()
    // Run details is visible in both states. LiveDock moves focus to Conversation on the next frame.
    // Let that handoff finish before sending Enter, or it can reopen the dock.
    await page.locator(`.live-split[data-dock="hidden"] ${T('dock-show')}`).waitFor({ timeout: t(5000) })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    check(await page.locator(T('run-details')).isVisible(), 'with the dock hidden the drawer offers Run details')
    await page.locator(T('run-details')).press('Enter')
    const panel = page.locator(T('run-details-panel'))
    await panel.locator(T('run-details-list')).waitFor({ timeout: t(5000) })
    const text = (await panel.innerText()).replace(/\s+/g, ' ')
    check(/Model\b/.test(text) && /Permission\b/.test(text) && /agent/.test(text) && /(Running|Open|Ran) for/.test(text), 'the popover lists model, permission, time and agents with labels (the composer is hidden)', text)
    check((await panel.locator(T('run-meta-more')).count()) === 0, 'nothing folds in the popover')
    await shot('1600-details-popover')
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden', timeout: t(5000) })
    await page.locator(`${T('run-details')}:focus`).waitFor({ timeout: t(5000) })
    check(await page.locator(T('run-details')).evaluate((el) => el === document.activeElement), 'Escape closes the popover and focus returns to Run details')
    // Collapsed with the dock hidden: the handle still carries the way back to the conversation (review F1).
    await page.locator(T('canvas-drawer-toggle')).click()
    await sleep(200)
    check(await page.locator(`${T('canvas-drawer')} ${T('dock-show')}`).isVisible(), 'collapsed with the dock hidden, the handle keeps the Conversation button')
    await shot('1600-collapsed-dock-hidden')
    await page.locator(T('canvas-drawer-toggle')).click()
    await page.locator(T('dock-show')).click()
    await sleep(t(600))
  } else check(false, 'the dock Hide button was found')

  // ---- 1024x640: the dock is a rail; Run details reaches the facts; nothing in the drawer overflows.
  await size(1024, 640)
  check(await page.locator(T('run-details')).isVisible(), 'Run details shows at 1024x640')
  const over = await page.evaluate(() => { const d = document.querySelector('[data-testid=canvas-drawer]'); const f = document.querySelector('.live-split .live-canvas').getBoundingClientRect(); const b = d.getBoundingClientRect(); return { r: b.right, fr: f.right, sw: d.scrollWidth, cw: d.clientWidth } })
  check(over.r <= over.fr && over.sw <= over.cw + 1, 'the drawer fits inside the frame and clips no control at 1024x640', JSON.stringify(over))
  await layoutChecks('1024x640')
  const dockState = await page.locator('.live-split').getAttribute('data-dock')
  check(await page.locator(T('run-details')).isVisible(), `with the dock as ${dockState} the drawer offers Run details`)
  for (const th of ['dark', 'light']) {
    await theme(th)
    await shot(`1024-${th}`)
  }
  await theme('dark')
  await size(1600, 1000)

  // ---- Scenes and the conversation: the drawer never covers their own top controls.
  for (const [presentation, ctrl] of [['pocket-office', '.office-controls'], ['factory-floor', '.factory-top > *']]) {
    await setCanvas({ presentation })
    await page.locator(ctrl).first().waitFor({ timeout: t(15_000) }).catch(() => {})
    const d = await box(T('canvas-drawer'))
    const c = await box(ctrl)
    check(!!d && (!c || !overlaps(d, c)), `the drawer does not cover the ${presentation} controls`, JSON.stringify({ d, c }))
    check((await page.locator(T('canvas-drawer')).getAttribute('data-float')) === 'above', `${presentation}: the stage starts under the drawer`)
    // The plan strip floats over the stage's bottom edge; a scene ends above it, so its bottom controls stay clear.
    const sceneEnd = await page.evaluate(() => {
      const strip = document.querySelector('[data-testid=plan-strip]')?.getBoundingClientRect()
      const kids = [...document.querySelectorAll('.live-stage > :not(.live-stage-overlay)')].map((e) => e.getBoundingClientRect().bottom)
      return strip ? { strip: Math.round(strip.top), lowest: Math.round(Math.max(0, ...kids)) } : null
    })
    check(!!sceneEnd && sceneEnd.lowest <= sceneEnd.strip + 1, `${presentation}: the plan strip does not cover the scene`, JSON.stringify(sceneEnd))
    await shot(`1600-${presentation}`)
  }
  await setCanvas({ presentation: 'graph' })
  await page.locator(T('run-layout-toggle')).first().click()
  await page.locator(T('run-stage-tabs')).waitFor({ timeout: t(10_000) })
  const d = await box(T('canvas-drawer'))
  const tabs = await box(`${T('run-stage-tabs')} [role=tablist]`)
  check(!overlaps(d, tabs), 'in the conversation layout the drawer does not cover the tabs', JSON.stringify({ d, tabs }))
  check(await page.locator(T('run-meta')).isVisible(), 'the conversation layout keeps the Run details button')
  await shot('1600-conversation')
  await page.locator(T('run-layout-toggle')).first().click()
} catch (e) {
  check(false, 'canvas drawer walk', String(e?.stack || e))
} finally {
  await cleanup(app, page, NAME)
  fs.rmSync(base, { recursive: true, force: true })
}
finish('canvas-drawer')
