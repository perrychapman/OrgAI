// Token-free: explicit model changes and recovery retain the conversation.
import { check, finish, launch, log, makeFixtureRepo, removeFixture, setReduceMotion, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const repo = makeFixtureRepo('model-switch')
const { app, page, shot } = await launch({ shotPrefix: 'model-switch' })
let view
let viewRunId
const start = async (kind, projectId, marker) => page.evaluate(async ({ kind, projectId, marker }) => {
  if (kind === 'chat') return window.orgai.runs.startQuick({ prompt: marker })
  if (kind === 'mcp') return window.orgai.mcp.startAssist({ scope: 'library', instruction: marker })
  if (kind === 'skills') return window.orgai.skills.startAssist({ scope: 'library', instruction: marker })
  if (kind === 'setup') return window.orgai.setup.start({ projectId, instruction: marker })
  return window.orgai.runs.start({ projectId, prompt: marker })
}, { kind, projectId, marker })
// Apply refuses with "The session state changed" when the run window's own status (data-run-status, what the component
// compares) differs from main's. The window keeps its own store, so after main reports a state wait until the window shows
// it too before acting on the picker (CI macOS: both Apply failures showed exactly that refusal).
async function viewShowsMainStatus() {
  const status = await page.evaluate(async (id) => (await window.orgai.runs.get(id)).summary.status, viewRunId)
  await view.waitForFunction((want) => document.querySelector('[data-testid=live-model-switch]')?.dataset.runStatus === want, status, { timeout: t(15000) }).catch(async (error) => {
    const shown = await view.evaluate(() => ({ status: document.querySelector('[data-testid=live-model-switch]')?.dataset.runStatus, tab: document.querySelector('.run-tab[aria-selected=true], [data-testid=chat-thread]')?.closest('[data-run]')?.getAttribute('data-run') })).catch(() => ({}))
    throw new Error(`run window status never matched main for ${viewRunId}: main "${status}", window ${JSON.stringify(shown)}. ${error.message}`)
  })
}
/**
 * Say why a wait on the picker failed: the line it shows, the busy flag, the Apply label, the window's and main's run status
 * and the run window's last status changes. A bare Playwright timeout hid the cause twice (macOS CI 2026-11-24).
 */
async function whyStuck(label, error) {
  const mainStatus = await page.evaluate(async (id) => (await window.orgai.runs.get(id))?.summary.status, viewRunId).catch(() => 'unreadable')
  const shown = await view.evaluate(() => ({
    error: document.querySelector('[data-testid=live-model-error]')?.textContent ?? null,
    pending: document.querySelector('[data-testid=live-model-pending]')?.textContent ?? null,
    apply: document.querySelector('[data-testid=live-model-apply]')?.textContent ?? null,
    confirm: !!document.querySelector('[data-testid=live-model-confirm]'),
    busy: document.querySelector('[data-testid=live-model-switch]')?.getAttribute('aria-busy') ?? null,
    windowStatus: document.querySelector('[data-testid=live-model-switch]')?.getAttribute('data-run-status') ?? null,
    statusLog: window.modelStatusLog?.slice(-12)
  })).catch(() => ({}))
  log(`${label}: ${JSON.stringify({ mainStatus, ...shown })}`)
  throw error
}
async function open(run) {
  viewRunId = run.id
  if (view && !view.isClosed()) await view.close()
  await page.evaluate((run) => window.orgai.window.openRun({ projectId: run.projectId, runId: run.id }), run)
  for (let i = 0; i < 40; i++) {
    view = app.windows().find((window) => window !== page)
    if (view) break
    await sleep(100)
  }
  if (!view) throw new Error('Run window did not open')
  await view.locator('[data-testid=live-model-change]').waitFor({ timeout: t(20000) })
  // The window must show the run it was opened for. A second window once settled onto another window's remembered tab
  // (shared localStorage) and every later status check compared the wrong run (CI macOS: viewShowsMainStatus timed out).
  // A work or setup run shows its selected run tab; Chat and the helpers show the conversation in place (P4: chat-thread).
  await view.waitForFunction((id) => document.querySelector('.run-tab[aria-selected=true], [data-testid=chat-thread]')?.closest('[data-run]')?.getAttribute('data-run') === id, run.id, { timeout: t(15000) })
  await view.evaluate(() => {
    window.modelFocusTrace = []
    window.modelStatusLog = []
    // Every dialog node added or removed and every open attribute change, so a confirm that is remounted or reopened while
    // it is up shows in the failure output (CI Windows 2026-12-08: "element is not stable", then "detached").
    window.dialogTrace = []
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes') { if (r.target.matches('dialog')) window.dialogTrace.push([Math.round(performance.now()), 'dialog open', r.target.hasAttribute('open')]) }
        else for (const [kind, nodes] of [['added', r.addedNodes], ['removed', r.removedNodes]]) for (const n of nodes) if (n.nodeType === 1 && (n.matches('dialog, .dialog-panel') || n.querySelector('dialog, .dialog-panel'))) window.dialogTrace.push([Math.round(performance.now()), kind, n.className || n.tagName])
      }
      if (window.dialogTrace.length > 100) window.dialogTrace.splice(0, window.dialogTrace.length - 100)
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] })
    new MutationObserver((records) => {
      for (const r of records) if (r.target.getAttribute?.('data-testid') === 'live-model-switch') window.modelStatusLog.push([Math.round(performance.now()), r.target.getAttribute('data-run-status')])
    }).observe(document.body, { attributes: true, attributeFilter: ['data-run-status'], subtree: true })
    const record = (event) => {
      const panel = document.querySelector('[data-testid=live-model-picker]')
      window.modelFocusTrace.push({ at: performance.now(), type: event.type, key: event.key, old: event.oldState, next: event.newState, target: event.target?.getAttribute?.('data-testid'), active: document.activeElement?.getAttribute('data-testid'), nativeOpen: panel?.matches(':popover-open'), expanded: document.querySelector('[data-testid=live-model-change]')?.getAttribute('aria-expanded'), inert: panel?.inert })
      if (window.modelFocusTrace.length > 150) window.modelFocusTrace.shift()
    }
    for (const type of ['beforetoggle', 'toggle', 'focusin', 'focusout', 'keydown', 'click']) document.addEventListener(type, record, true)
  })
}
/** Open the picker with the keyboard and find a model (on `connection`) other than the one in use. Nothing is chosen yet. */
async function openPicker(connection) {
  await viewShowsMainStatus()
  const trigger = view.locator('[data-testid=live-model-change]')
  await trigger.focus()
  await view.keyboard.press('Enter')
  await view.waitForFunction(() => document.activeElement?.matches('[data-testid=live-model-search]'))
  await view.locator('[data-testid=live-model-choice]').first().waitFor({ timeout: t(15000) })
  const marked = '[data-testid=live-model-choice][aria-selected=true]'
  connection ||= await view.evaluate((sel) => document.querySelector(sel)?.dataset.connection, marked)
  const adapter = await view.evaluate((sel) => document.querySelector(sel)?.dataset.adapter, marked)
  const select = view.locator(`[data-testid=live-model-choice]${connection ? `[data-connection="${connection}"]` : ''}${adapter ? `[data-adapter="${adapter}"]` : ''}`)
  await select.first().waitFor({ timeout: t(15000) })
  const current = await view.evaluate((sel) => document.querySelector(sel)?.value, marked)
  const values = await select.evaluateAll((options) => options.map((o) => o.value))
  const next = values.find((value) => value !== current)
  if (!next) throw new Error('Mock catalog needs two selectable models')
  check(await view.locator('[data-testid=live-model-pending]').isVisible(), 'the picker says what choosing a model does')
  return { next, connection }
}
/** The option for `next` (on `connection`). A click on it applies the model; the arrow keys only move focus. */
const option = (next, connection) => view.locator(`[data-testid=live-model-choice][value="${next}"]${connection ? `[data-connection="${connection}"]` : ''}`).first()
/** Open the picker and click a different model on `connection`: the one step that used to be "select, then Use model". */
async function choose(connection) {
  const { next, connection: where } = await openPicker(connection)
  await option(next, where).click()
  return next
}
/** The live settings row's height, the nodes in its flex flow that are not chips, and each chip's offset in the scrollable row. */
const rowGeometry = () => view.evaluate(() => {
  const row = document.querySelector('[data-testid=run-settings][data-surface=live]')
  const box = row.getBoundingClientRect()
  return {
    height: Math.round(box.height),
    strays: [...row.children].filter((c) => c.matches('dialog, [role=status], p, .run-settings-note')).length,
    chips: [...row.children].map((c) => `${c.className.split(' ')[0]}@${Math.round(c.getBoundingClientRect().left - box.left + row.scrollLeft)}`),
    names: [...row.children].map((c) => c.getAttribute('data-testid') || c.querySelector('[data-testid]')?.getAttribute('data-testid') || c.className.split(' ')[0]),
    // What a failure needs to say which chip went and why the height moved (a horizontal scrollbar is 12 px).
    detail: {
      children: [...row.children].map((c) => `${c.getAttribute('data-testid') || c.querySelector('[data-testid]')?.getAttribute('data-testid') || c.className.split(' ')[0]} "${(c.textContent || '').trim().slice(0, 50)}" w${Math.round(c.getBoundingClientRect().width)}`),
      scrollWidth: row.scrollWidth,
      clientWidth: row.clientWidth,
      offsetHeight: row.offsetHeight,
      clientHeight: row.clientHeight,
      scrollbar: row.offsetHeight - row.clientHeight > 0,
      layout: document.querySelector('.live-split')?.getAttribute('data-layout'),
      dock: document.querySelector('.live-split')?.getAttribute('data-dock'),
      viewport: `${innerWidth}x${innerHeight}`
    }
  }
})
/**
 * The row's geometry once it has stopped changing: two equal samples 250 ms apart (a resize reaches the chip folding a frame
 * later). Waiting does not hide a real difference: the 2026-12-08 CI failure (40 px / 4 chips before, 28 px / 3 chips after)
 * was stable for as long as it was watched. The cause was a product bug, not timing: a window that learned of the run from
 * a trailing event first held a placeholder summary (no `quick`, `team`, `rootEffort`, `permissionMode`), so it drew a team
 * run's canvas layout, a Goal chip and Permission "Auto" until a model change brought the full summary
 * (fillSummary now adopts those fields; reproduced under CPU load, `E2E_ROW_TRACE=1` prints both samples with each chip).
 */
async function settledRowGeometry() {
  let last = JSON.stringify(await rowGeometry())
  for (let i = 0; i < 20; i++) {
    await sleep(250)
    const now = JSON.stringify(await rowGeometry())
    if (now === last) return JSON.parse(now)
    last = now
  }
  return JSON.parse(last)
}
async function rapidReopen() {
  // One browser task guarantees Chromium coalesces the two native transitions
  // into a single open -> open toggle. Do not wait for React's closed state.
  await view.evaluate(async () => {
    const panel = document.querySelector('[data-testid=live-model-picker]')
    const toggled = new Promise((resolve) => panel.addEventListener('toggle', resolve, { once: true }))
    panel.hidePopover()
    const trigger = document.querySelector('[data-testid=live-model-change]')
    trigger.focus()
    trigger.click()
    await toggled
  })
  await view.waitForFunction(() => document.activeElement?.matches('[data-testid=live-model-search]'))
}
try {
  const initialConnections = await page.evaluate(() => window.orgai.connections.list())
  if (!initialConnections.some((item) => item.status.state === 'connected')) {
    const offline = await start('chat', '', '[mock:model-switch]')
    await open(offline)
    await view.locator('[data-testid=live-model-change]').click()
    // A machine with a signed-in Claude CLI lists models for an unconnected connection (Windows dev box, 2026-11-24): the
    // explanation only exists when the catalog is empty, so check it only then.
    const explained = view.getByText('No connection is connected.', { exact: false })
    const listed = view.locator('[data-testid=live-model-choice]').first()
    await explained.or(listed).first().waitFor({ timeout: t(30000) })
    if (await explained.isVisible()) check((await view.locator('[data-testid=live-model-choice]').count()) === 0, 'offline selection explains unavailable connection and offers no model to apply')
    else log('SKIP offline explanation: this machine lists models without a connected connection')
    await view.keyboard.press('Escape')
    await page.evaluate((id) => window.orgai.runs.stop(id), offline.id)
  } else log('SKIP offline-only feedback: an initial connection is connected')
  const { project, primary, alternative } = await page.evaluate(async (repo) => {
    const proxy = await window.orgai.connections.createProxy({ name: 'Switch test gateway', kind: 'litellm', anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'mock-key' })
    await window.orgai.connections.connect(proxy.connection.id)
    await window.orgai.connections.setDefault(proxy.connection.id)
    const other = await window.orgai.connections.createProxy({ name: 'Recovery test gateway', kind: 'openai-compatible', anthropicBaseUrl: 'https://mock-proxy.example.com', apiKey: 'mock-key' })
    await window.orgai.connections.connect(other.connection.id)
    const created = await window.orgai.projects.create({ path: repo, name: 'Model switch test', mock: true })
    const project = await window.orgai.projects.save({ ...created, connection: proxy.connection.id, autoContinue: false })
    return { project, primary: proxy.connection.id, alternative: other.connection.id }
  }, repo)
  check(project.autoContinue === false, 'work fixture saves manual continuation')
  const initialQuick = await start('chat', '', '[mock:model-switch]')
  await page.waitForFunction(async (id) => (await window.orgai.runs.get(id))?.summary.status === 'idle', initialQuick.id)
  await open(initialQuick)
  await view.locator('.composer textarea').fill('Keep initial conversation draft.')
  const initialChoice = await choose(alternative)
  await view.locator('[data-testid=live-model-confirm]').click()
  await page.waitForFunction(async ({ id, connection, model }) => { const record = await window.orgai.runs.get(id); return record.summary.modelSelection?.connection === connection && record.summary.modelSelection?.model === model }, { id: initialQuick.id, connection: alternative, model: initialChoice })
  await sleep(1200)
  const stableQuick = await page.evaluate((id) => window.orgai.runs.get(id), initialQuick.id)
  check(stableQuick.summary.modelSelection.connection === alternative && stableQuick.summary.modelSelection.model === initialChoice, 'initial quick handoff selection survives delayed stop teardown')
  check(await view.locator('.composer textarea').inputValue() === 'Keep initial conversation draft.', 'initial quick handoff restores retained draft')
  for (const kind of ['chat', 'mcp', 'skills', 'setup', 'work']) {
    let run = await start(kind, project.id, '[mock:model-switch]')
    await page.waitForFunction(async (id) => (await window.orgai.runs.get(id))?.summary.status === 'idle', run.id, { timeout: t(20000) })
    // Mock starts can retain Anthropic independently of the chosen default. Route
    // through a real saved continuation so the matrix never needs a local login.
    if (run.connection !== primary) {
      run = await page.evaluate(async ({ id, connection }) => {
        await window.orgai.runs.stop(id)
        const models = await window.orgai.models.list({ connection })
        await window.orgai.runs.switchModel({ runId: id, connection, model: models[0].id })
        return window.orgai.runs.continue({ runId: id, text: '[mock:model-switch]' })
      }, { id: run.id, connection: primary })
      await page.waitForFunction(async (id) => (await window.orgai.runs.get(id))?.summary.status === 'idle', run.id, { timeout: t(20000) })
    }
    await open(run)
    await view.waitForFunction(() => !document.querySelector('[data-testid=live-model-current]')?.textContent.includes('unavailable'))
    check((await view.locator('[data-testid=live-model-change]').getAttribute('title')).includes(run.modelSelection.model), `${kind} hydrates continued model selection`)
    for (const [width, height] of [[1024, 640], [1600, 1000]]) for (const theme of ['dark', 'light']) {
      await app.evaluate(({ BrowserWindow }, { id, width, height }) => {
        const win = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes(id))
        win.setContentSize(width, height)
      }, { id: run.id, width, height })
      await page.evaluate(async (theme) => { const settings = await window.orgai.settings.get(); await window.orgai.settings.set({ ...settings, appearance: { ...settings.appearance, theme } }) }, theme)
      const draft = view.locator('.composer textarea').first()
      await draft.fill('Keep this unsent message while changing models.')
      const rowBefore = await settledRowGeometry()
      const { next, connection: pickerConnection } = await openPicker(primary)
      // Search focus can precede ResizeObserver placement and the opening transform. Sample the
      // panel and footer together after layout settles, regardless of whether the bounds pass.
      const picker = view.locator('[data-testid=live-model-picker][data-placed=true]')
      await picker.waitFor({ state: 'visible', timeout: t(5000) })
      const { bounds, footer, viewport } = await picker.evaluate(async panel => {
        await document.fonts.ready
        const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()))
        await frame()
        await Promise.allSettled(panel.getAnimations().map(animation => animation.finished))
        await frame()
        await frame()
        return {
          bounds: panel.getBoundingClientRect().toJSON(),
          footer: panel.querySelector('[data-testid=live-model-pending]')?.getBoundingClientRect().toJSON(),
          viewport: [innerWidth, innerHeight]
        }
      }, undefined, { timeout: t(5000) })
      check(bounds.y >= 0 && bounds.y + bounds.height <= height, `${kind} expanded picker bounded ${width} ${theme}`, JSON.stringify({ bounds, viewport }))
      check(footer && footer.y >= bounds.y && footer.y + footer.height <= bounds.y + bounds.height + 1, `${kind} the picker footer is inside the panel, not clipped ${width} ${theme}`, JSON.stringify({ footer, bounds }))
      check((await view.locator('[data-testid=live-model-apply], [data-testid=live-model-cancel]').count()) === 0, `${kind} the picker has no apply or cancel button ${width} ${theme}`)
      await view.screenshot({ path: `e2e/shots/model-switch-picker-${kind}-${width}-${theme}.png` })
      // Enter on a focused option applies it (a native button); arrowing to it only moved focus.
      await option(next, pickerConnection).focus()
      await view.keyboard.press('Enter')
      await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden' })
      await view.waitForFunction((next) => document.querySelector('[data-testid=live-model-change]')?.title.includes(next), next)
      check((await view.locator('[data-testid=live-model-change]').getAttribute('title')).includes(next), `${kind} applied selection ${width} ${theme}`)
      check(await view.locator('[data-testid=live-model-change]').evaluate((el) => el === document.activeElement), `${kind} returns keyboard focus ${width} ${theme}`)
      const rowAfter = await settledRowGeometry()
      if (process.env.E2E_ROW_TRACE) log(`ROWTRACE ${kind} ${width} ${theme} ${JSON.stringify(rowBefore)} -> ${JSON.stringify(rowAfter)}`)
      // The same chips in the same order (a model change may not drop or add one), not only the same height.
      check(rowAfter.height === rowBefore.height && rowAfter.strays === 0 && rowAfter.names.join() === rowBefore.names.join(), `${kind} (a) the settings row keeps its height and holds only chips after a model change ${width} ${theme}`, `${JSON.stringify(rowBefore)} -> ${JSON.stringify(rowAfter)}`)
      const persisted = await page.evaluate((id) => window.orgai.runs.get(id), run.id)
      check(persisted.summary.modelSelection.model === next && persisted.transcript.length > 0, `${kind} persists model and transcript ${width} ${theme}`)
      check((await draft.inputValue()) === 'Keep this unsent message while changing models.', `${kind} retains unsent draft ${width} ${theme}`)
      check(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${kind} no horizontal overflow ${width} ${theme}`)
      await view.screenshot({ path: `e2e/shots/model-switch-${kind}-${width}-${theme}.png` })
    }
    if (kind === 'chat') {
      // (a) The row after the model changes is the row of a fresh mount: reopen the run at the same size and compare.
      const rowLive = await settledRowGeometry()
      await open(run)
      await app.evaluate(({ BrowserWindow }, { id }) => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes(id)).setContentSize(1600, 1000), { id: run.id })
      const rowRemount = await settledRowGeometry()
      check(rowLive.height === rowRemount.height && JSON.stringify(rowLive.chips) === JSON.stringify(rowRemount.chips), '(a) after model changes the row has the height and chip offsets of the reopened run', `${JSON.stringify(rowLive)} vs ${JSON.stringify(rowRemount)}`)
      // The reopened window starts with an empty composer: put the draft the later checks look for back.
      await view.locator('.composer textarea').first().fill('Keep this unsent message while changing models.')
      await view.locator('[data-testid=live-model-change]').click()
      const search = view.locator('[data-testid=live-model-search]')
      await search.waitFor()
      // The component focuses the search in a requestAnimationFrame after the popover opens, so wait (bounded) for it.
      await view.waitForFunction(() => document.activeElement?.matches('[data-testid=live-model-search]'), undefined, { timeout: t(5000) }).catch(() => {})
      check(await search.evaluate((el) => el === document.activeElement), `picker opens with focus in search (active: ${await view.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}[${a.getAttribute('data-testid') || ''}]` : 'none' })})`)
      await search.fill('no-model-can-match-this')
      await view.getByText('No models match your search.').waitFor()
      await view.keyboard.press('Escape')
      await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden' })
      check(await view.locator('[data-testid=live-model-change]').evaluate((el) => el === document.activeElement), 'Escape closes search picker and restores trigger')
      for (const [width, height] of [[1024, 640], [1600, 1000]]) for (const theme of ['dark', 'light']) for (const motion of ['system', 'on']) {
        await app.evaluate(({ BrowserWindow }, { id, width, height }) => {
          BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes(id)).setContentSize(width, height)
        }, { id: run.id, width, height })
        await page.evaluate(async (theme) => { const settings = await window.orgai.settings.get(); await window.orgai.settings.set({ ...settings, appearance: { ...settings.appearance, theme } }) }, theme)
        await setReduceMotion(page, motion)
        await view.locator('[data-testid=live-model-change]').click()
        await search.fill('coalesced-reopen-probe')
        await rapidReopen()
        check(await search.inputValue() === '', `coalesced close/reopen focuses and resets search ${width} ${theme} ${motion}`)
        await view.keyboard.press('Escape')
        await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden' })
      }
      await setReduceMotion(page, 'system')
      // Empty fresh catalog must not offer stale cached models, but the current id remains visible.
      await app.evaluate(({ ipcMain }) => {
        globalThis.modelCatalogOriginal = ipcMain._invokeHandlers.get('models:list')
        ipcMain._invokeHandlers.set('models:list', async () => [])
      })
      await view.locator('[data-testid=live-model-change]').click()
      await view.getByText('(not in the available catalog)', { exact: false }).waitFor()
      check((await view.locator('[data-testid=live-model-choice]').count()) === 0, 'empty fresh catalog offers no stale cached choice to apply')
      check((await view.locator('[data-testid=live-model-change]').getAttribute('title')).includes(run.modelSelection.model), 'unavailable catalog retains exact current id')
      await view.keyboard.press('Escape')
      await app.evaluate(({ ipcMain }) => ipcMain._invokeHandlers.set('models:list', globalThis.modelCatalogOriginal))
      await openPicker(primary)
      const marked = view.locator('[data-testid=live-model-choice][aria-selected=true]')
      const markedBefore = await marked.getAttribute('value')
      const titleBefore = await view.locator('[data-testid=live-model-change]').getAttribute('title')
      await marked.focus()
      await view.keyboard.press('Home')
      const identity = () => view.evaluate(() => `${document.activeElement?.getAttribute('data-connection')}/${document.activeElement?.getAttribute('value')}`)
      const first = await identity()
      await view.keyboard.press('ArrowDown')
      check((await view.evaluate(() => document.activeElement?.matches('[data-testid=live-model-choice]'))) && (await identity()) !== first, 'ArrowDown moves focus to the next model')
      await view.keyboard.press('ArrowDown')
      await view.keyboard.press('ArrowUp')
      check((await view.locator('[data-testid=live-model-choice][aria-selected=true]').getAttribute('value')) === markedBefore && (await view.locator('[data-testid=live-model-change]').getAttribute('title')) === titleBefore, 'arrowing through models changes nothing')
      check((await view.locator('[data-testid=live-model-confirm]').count()) === 0 && (await view.locator('[data-testid=live-model-picker]').isVisible()), 'arrowing through models opens no dialog and keeps the picker open')
      // The listbox pattern: a listbox of named groups of options, one Tab stop, and a held Enter or Space never chooses.
      const pattern = await view.evaluate(() => {
        const list = document.querySelector('[data-testid=live-model-list]')
        const options = [...list.querySelectorAll('[data-testid=live-model-choice]')]
        const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })
        options[0].dispatchEvent(repeat)
        return {
          role: list.getAttribute('role'), name: list.getAttribute('aria-label'),
          groups: [...list.querySelectorAll('[role=group]')].every((g) => g.getAttribute('aria-label')),
          options: options.every((o) => o.getAttribute('role') === 'option' && o.hasAttribute('aria-selected')),
          selected: options.filter((o) => o.getAttribute('aria-selected') === 'true').length,
          stops: options.filter((o) => o.tabIndex === 0).length,
          repeatPrevented: repeat.defaultPrevented,
          dialog: document.querySelector('[data-testid=live-model-picker]').getAttribute('role')
        }
      })
      check(pattern.role === 'listbox' && pattern.name === 'Models' && pattern.groups && pattern.options && pattern.selected === 1 && pattern.stops === 1 && pattern.dialog === 'dialog', 'the picker is a dialog holding a listbox of named groups and options, one selected, one Tab stop', JSON.stringify(pattern))
      check(pattern.repeatPrevented, 'a held Enter on a model option is stopped')
      await view.locator('[data-testid=live-model-search]').focus()
      await view.keyboard.type('a')
      check((await view.locator('[data-testid=live-model-change]').getAttribute('title')) === titleBefore, 'typing in the search only filters')
      await view.keyboard.press('Escape')
      await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden' })
      // Dismiss and reopen while the pre-action read is pending: the captured operation must cancel.
      for (const dismissal of ['Escape', 'coalesced native close/reopen']) {
        const target = await openPicker(primary)
        await app.evaluate(({ ipcMain }) => {
          const handlers = ipcMain._invokeHandlers
          const originalGet = handlers.get('runs:get'), originalSwitch = handlers.get('runs:switchModel')
          const gate = globalThis.modelDismissGate = { originalGet, originalSwitch, captured: false, release: null, switches: 0 }
          handlers.set('runs:get', async (...args) => { if (!gate.captured) { gate.captured = true; await new Promise((resolve) => { gate.release = resolve }) }; return originalGet(...args) })
          handlers.set('runs:switchModel', async (...args) => { gate.switches++; return originalSwitch(...args) })
        })
        await option(target.next, target.connection).click()
        for (let i = 0; i < 50 && !await app.evaluate(() => globalThis.modelDismissGate.captured); i++) await sleep(20)
        if (dismissal === 'Escape') {
          await view.keyboard.press('Escape')
          await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden' })
          await view.locator('[data-testid=live-model-change]').click()
          await view.locator('[data-testid=live-model-search]').waitFor()
        } else await rapidReopen()
        await app.evaluate(() => globalThis.modelDismissGate.release())
        await view.waitForFunction(() => document.querySelector('[data-testid=live-model-switch]')?.getAttribute('aria-busy') === 'false')
        check(await app.evaluate(() => globalThis.modelDismissGate.switches === 0), `${dismissal}: dismissed pending operation never changes reopened picker selection`)
        check(await view.locator('[data-testid=live-model-error]').textContent() === '', `${dismissal}: dismissed operation does not overwrite reopened picker error`)
        await app.evaluate(({ ipcMain }) => { const gate = globalThis.modelDismissGate; ipcMain._invokeHandlers.set('runs:get', gate.originalGet); ipcMain._invokeHandlers.set('runs:switchModel', gate.originalSwitch) })
        await view.keyboard.press('Escape')
        await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden' })
      }
      const held = await openPicker(primary)
      // Focus on a model option survives re-renders of the open picker (the search box is focused once per open only). The
      // run status change below re-renders it; focus must still be on the option afterwards and after a few frames more.
      await option(held.next, held.connection).focus()
      const focusOnOption = () => option(held.next, held.connection).evaluate((el) => el === document.activeElement)
      // The token holds the mock's turn running until the interrupt below releases it. Without it the turn ended after a mock
      // delay of its own and a slow renderer pressed "Interrupt and switch" on a run that had gone idle in between
      // ("The session state changed (running to idle)", the picker stays open: macOS CI 2026-11-24).
      await page.evaluate((id) => window.orgai.runs.send({ runId: id, text: `${'A long reply to interrupt. '.repeat(200)} [mock:model-switch-hold]` }), run.id)
      // The picker (open since before the reply began) now knows the run is replying: wait for that, then choose.
      await view.waitForFunction(() => document.querySelector('[data-testid=live-model-switch]')?.getAttribute('data-run-status') === 'running', undefined, { timeout: t(15000) })
      check((await view.locator('[data-testid=live-model-pending]').innerText()).includes('interrupts'), 'a replying run says that choosing a model interrupts it')
      await sleep(400)
      check(await focusOnOption(), 'a re-render of the open picker (the run started replying) leaves focus on the model option, not the search box')
      // Choosing while the reply runs asks once; Cancel keeps the reply, the model and the picker.
      await option(held.next, held.connection).click()
      await view.locator('[data-testid=live-model-interrupt-confirm]').waitFor({ timeout: t(10000) })
      check((await view.locator('[data-testid=live-model-interrupt-confirm]').count()) === 1, 'choosing a model during a reply opens one interrupt confirmation')
      // The open dialog is one stable element while the reply keeps running: same node a second later, never remounted.
      const dialogNode = await view.locator('[data-testid=live-model-interrupt-confirm]').elementHandle()
      const traceBefore = await view.evaluate(() => window.dialogTrace.length)
      await sleep(1000)
      const dialogTrace = await view.evaluate((from) => window.dialogTrace.slice(from), traceBefore)
      check(await dialogNode.evaluate((el) => el.isConnected && el === document.querySelector('[data-testid=live-model-interrupt-confirm]')) && dialogTrace.length === 0, 'the interrupt confirmation stays one stable element for a second while the reply runs (no remount, no reopen)', JSON.stringify(dialogTrace))
      await view.getByRole('button', { name: 'Cancel', exact: true }).click()
      await view.locator('[data-testid=live-model-search]').waitFor({ timeout: t(10000) })
      check((await page.evaluate((id) => window.orgai.runs.get(id), run.id)).summary.status === 'running', 'cancelling the interrupt confirmation leaves the reply running')
      // A failure after the accepted interrupt: the modal dismissed the picker, so the picker must come back with the error
      // and the status region must say it too (the reply is already interrupted; a silent failure leaves the user guessing).
      await app.evaluate(({ ipcMain }) => {
        const handlers = ipcMain._invokeHandlers
        const originalSwitch = handlers.get('runs:switchModel')
        globalThis.modelInterruptGate = { originalSwitch }
        handlers.set('runs:switchModel', async () => { throw new Error('Injected interrupt failure') })
      })
      await option(held.next, held.connection).focus()
      await view.keyboard.press('Enter')
      await view.locator('[data-testid=live-model-interrupt-confirm]').click({ timeout: t(30_000) }).catch(async (error) => {
        log(`interrupt confirm click failed; dialog trace ${JSON.stringify(await view.evaluate(() => window.dialogTrace.slice(-30)).catch(() => []))}; focus ${await view.evaluate(() => document.activeElement?.getAttribute('data-testid') || document.activeElement?.tagName).catch(() => '?')}`)
        throw error
      })
      await page.waitForFunction(async (id) => (await window.orgai.runs.get(id))?.summary.status === 'idle', run.id)
      await view.locator('[data-testid=live-model-error]').filter({ hasText: 'Injected interrupt failure' }).waitFor({ state: 'visible', timeout: t(60_000) })
      check(await view.locator('[data-testid=live-model-picker]').isVisible() && (await view.locator('[data-testid=live-model-status]').innerText()).includes('Injected interrupt failure'), 'a failure after an accepted interrupt reopens the picker with the error and says it in the status region')
      await app.evaluate(({ ipcMain }) => ipcMain._invokeHandlers.set('runs:switchModel', globalThis.modelInterruptGate.originalSwitch))
      // Explicit recovery: the run is idle now, so choosing again applies at once.
      await option(held.next, held.connection).click()
      // The switch closes the picker once the run is idle and main has applied the model (a bounded wait of 100 reads inside
      // performModelSwitch). If it stays open say why (the line it shows, the run's status and selection), so a slow runner's
      // failure is a finding and not a bare timeout (macOS CI 2026-11-24: 30 s, no reason kept).
      await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden', timeout: t(60_000) }).catch(async (error) => {
        const why = await view.evaluate(() => ({
          error: document.querySelector('[data-testid=live-model-error]')?.textContent ?? null,
          pending: document.querySelector('[data-testid=live-model-pending]')?.textContent ?? null,
          busy: document.querySelector('[data-testid=live-model-switch]')?.getAttribute('aria-busy') ?? null,
          status: document.querySelector('[data-testid=live-model-switch]')?.getAttribute('data-run-status') ?? null
        })).catch(() => ({}))
        log(`busy interrupt: the picker stayed open: ${JSON.stringify(why)}`)
        throw error
      })
      check(await view.locator('[data-testid=live-model-change]').evaluate((el) => el === document.activeElement), 'busy interrupt then Apply restores keyboard focus')
      check(await view.locator('.composer textarea').inputValue() === 'Keep this unsent message while changing models.', 'busy interrupt retains unsent draft')
    }
    await page.evaluate((id) => window.orgai.runs.send({ runId: id, text: 'Verify the selected model.' }), run.id)
    await page.waitForFunction(async (id) => {
      const record = await window.orgai.runs.get(id)
      return JSON.stringify(record.transcript).includes(`Mock reply (${record.summary.modelSelection.model})`)
    }, run.id, { timeout: t(20000) })
    check(true, `${kind} next reply uses selected model`)
    if (kind === 'chat') {
      await page.waitForFunction(async (id) => (await window.orgai.runs.get(id))?.summary.status === 'idle', run.id)
      // A double click (two clicks in one task, before any render) sends exactly one switch.
      const rapid = await openPicker(primary)
      await app.evaluate(({ ipcMain }) => {
        const handlers = ipcMain._invokeHandlers
        const originalSwitch = handlers.get('runs:switchModel')
        globalThis.modelDoubleGate = { originalSwitch, switches: 0 }
        handlers.set('runs:switchModel', async (...args) => { globalThis.modelDoubleGate.switches++; return originalSwitch(...args) })
      })
      await option(rapid.next, rapid.connection).evaluate((el) => { el.click(); el.click() })
      await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden', timeout: t(30_000) })
      await view.waitForFunction(() => document.querySelector('[data-testid=live-model-switch]')?.getAttribute('aria-busy') === 'false')
      check(await app.evaluate(() => globalThis.modelDoubleGate.switches === 1), 'a double click on a model sends exactly one switch')
      await app.evaluate(({ ipcMain }) => ipcMain._invokeHandlers.set('runs:switchModel', globalThis.modelDoubleGate.originalSwitch))
      const before = await page.evaluate((id) => window.orgai.runs.get(id), run.id)
      const handoff = await openPicker(alternative)
      const next = handoff.next
      check(await view.locator(`[data-testid=live-model-choice][value="${next}"]`).count() >= 2, 'duplicate model ids retain separate connection identities')
      await option(next, alternative).focus()
      await view.keyboard.press('Enter')
      await view.locator('[data-testid=live-model-confirm]').waitFor({ timeout: t(30_000) }).catch((error) => whyStuck('handoff confirmation never appeared', error))
      await view.screenshot({ path: 'e2e/shots/model-switch-handoff-confirmation.png' })
      await view.getByRole('button', { name: 'Cancel', exact: true }).click()
      await view.locator('[data-testid=live-model-search]').waitFor()
      await view.waitForFunction(() => document.querySelectorAll('[data-testid=live-model-choice]').length > 0)
      check((await view.locator(`[data-testid=live-model-choice][aria-selected=true]`).getAttribute('value')) === before.summary.modelSelection.model, 'confirmation Cancel keeps the applied model marked')
      check((await page.evaluate((id) => window.orgai.runs.get(id), run.id)).summary.status === 'idle', 'confirmation Cancel leaves session live')
      // A double click on a handoff model opens one dialog; Cancel then reopens the picker as before.
      await option(next, alternative).evaluate((el) => { el.click(); el.click() })
      await view.locator('[data-testid=live-model-confirm]').waitFor({ timeout: t(30_000) })
      await sleep(300)
      check((await view.locator('[data-testid=live-model-confirm]').count()) === 1, 'a double click on a handoff model opens one confirmation')
      await view.getByRole('button', { name: 'Cancel', exact: true }).click()
      await view.locator('[data-testid=live-model-search]').waitFor()
      await view.waitForFunction(() => document.querySelectorAll('[data-testid=live-model-choice]').length > 0)
      // Fail apply after a successful stop; recovery must keep selection and never stop twice.
      await app.evaluate(({ ipcMain }) => {
        const handlers = ipcMain._invokeHandlers
        const originalSwitch = handlers.get('runs:switchModel')
        const originalStop = handlers.get('runs:stop')
        globalThis.modelFailureGate = { originalSwitch, originalStop, stops: 0, switches: 0 }
        handlers.set('runs:stop', async (...args) => { globalThis.modelFailureGate.stops++; return originalStop(...args) })
        handlers.set('runs:switchModel', async (...args) => { if (++globalThis.modelFailureGate.switches === 1) throw new Error('Injected apply failure'); return originalSwitch(...args) })
      })
      await option(next, alternative).click()
      await view.locator('[data-testid=live-model-confirm]').click()
      await page.waitForFunction(async (id) => (await window.orgai.runs.get(id))?.summary.status === 'finished', run.id)
      await view.locator('[data-testid=live-model-error]').filter({ hasText: 'The session ended, but the model was not selected.' }).waitFor()
      await view.screenshot({ path: 'e2e/shots/model-switch-partial-failure.png' })
      await view.waitForFunction(() => document.querySelectorAll('[data-testid=live-model-choice]').length > 0)
      check((await view.locator('[data-testid=live-model-picker]').isVisible()) && (await option(next, alternative).count()) === 1, 'partial failure reopens the picker with the error, so recovery is explicit')
      await option(next, alternative).click()
      await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden' })
      await view.waitForFunction((next) => document.querySelector('[data-testid=live-model-change]')?.title.includes(next), next)
      check(await app.evaluate(() => globalThis.modelFailureGate.stops === 1 && globalThis.modelFailureGate.switches === 2), 'explicit apply recovery does not stop a second time')
      await app.evaluate(({ ipcMain }) => { const gate = globalThis.modelFailureGate; ipcMain._invokeHandlers.set('runs:stop', gate.originalStop); ipcMain._invokeHandlers.set('runs:switchModel', gate.originalSwitch) })
      check(await view.locator('[data-testid=live-model-change]').evaluate((el) => el === document.activeElement), 'handoff success restores trigger focus')
      check((await view.locator('[data-testid=live-model-current]').innerText()).startsWith('Next message:'), 'ended connection selection is staged for next message')
      const draft = view.locator('.composer textarea').first()
      check(await draft.inputValue() === 'Keep this unsent message while changing models.', 'End session and Apply retain draft')
      await draft.focus()
      await view.keyboard.press('Enter')
      await page.waitForFunction(async (id) => (await window.orgai.runs.listLive()).some((item) => item.resumedFrom === id), run.id)
      const successor = await page.evaluate(async (id) => (await window.orgai.runs.listLive()).find((item) => item.resumedFrom === id), run.id)
      check(successor.modelSelection?.connection === alternative && successor.modelSelection?.model === next, 'composer Send uses staged connection and model')
      const after = await page.evaluate((id) => window.orgai.runs.get(id), run.id)
      check(after.transcript.length >= before.transcript.length, 'connection handoff retains earlier transcript')
      await page.evaluate((id) => window.orgai.runs.stop(id), successor.id)
    }
    await page.evaluate((id) => window.orgai.runs.stop(id), run.id)
  }
  for (const marker of ['[mock:model-switch-limit]', '[mock:model-switch-error]']) {
    const run = await start('chat', project.id, marker)
    await page.waitForFunction(async (id) => ['paused', 'error'].includes((await window.orgai.runs.get(id))?.summary.status), run.id, { timeout: t(20000) })
    await page.evaluate((id) => window.orgai.runs.cancelAutoResume(id), run.id)
    await open(run)
    const before = await page.evaluate((id) => window.orgai.runs.get(id), run.id)
    const next = await choose(alternative)
    await view.locator('[data-testid=live-model-picker]').waitFor({ state: 'hidden' })
    check((await view.locator('[data-testid=live-model-change]').getAttribute('title')).includes(next), `${marker} selected recovery model`)
    const successor = await page.evaluate(({ id }) => window.orgai.runs.continue({ runId: id, text: 'Continue the same conversation.' }), { id: run.id })
    check(successor.modelSelection?.model === next && successor.modelSelection?.connection === alternative && successor.resumedFrom === run.id, `${marker} continuation retains selected model, connection and chain`)
    const after = await page.evaluate((id) => window.orgai.runs.get(id), run.id)
    check(after.transcript.length >= before.transcript.length, `${marker} earlier transcript retained`)
    await page.evaluate((id) => window.orgai.runs.stop(id), successor.id)
  }
} catch (error) {
  if (view && !view.isClosed()) log('FOCUS TRACE', JSON.stringify(await view.evaluate(() => window.modelFocusTrace)))
  check(false, 'model switch script completes', error.stack || String(error))
  if (view && !view.isClosed()) await view.screenshot({ path: 'e2e/shots/model-switch-failure.png' }).catch(() => {})
  else await shot('failure').catch(() => {})
} finally {
  await app.close().catch(() => {})
  removeFixture(repo)
}
finish('model-switch')
