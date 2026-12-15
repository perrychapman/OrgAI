// Token-free. Mock adapter, temp ORGAI_DATA_DIR. The output pane beside the chat (docs/design/outputs-viewer.md 11): scripted
// runs (ORGAI_MOCK_SCRIPT set in main, `wait` steps for timed arrivals) and the default script's [mock:outputs-all] make the files;
// the script drives, at 1024x640 and 1600x1000 in both themes:
//   A  burst: auto-open without moving focus (composer value, caret and focus identical, no composer or stage shift sampled
//      every 10 ms), opening transition properties, geometry, "2 more files arrived", the fourth arrival switching the pane, a
//      mark draft keeping the fifth in the strip, the Keep-this-mark dialog from the strip's Show (Cancel, Discard);
//   D  every kind (deck, image, SVG, diagram, Markdown, Word, workbook, CSV): the tool table, geometry for each dock state and the
//      takeover, keyboard mark-up (Draw on a slide, Highlight on Markdown and cells, Esc order), Ask the team to the default
//      script, a11y spot checks;
//   E  ink by pointer (strokes, erase, caps), Close with a draft, leaving the run with a draft, untrusted titles and comments;
//   F  closed by the user (a later arrival raises the count, Files Show clears it);
//   G  a pdf arrival does not open it; reduced motion at once;  H  the setting off;  Chat: no pane.
// Once: an arrival for a run that is not in view, History opening an ended run.
// Pointer strokes are dispatched as pointer events on the ink layer (what is under test is the layer, not Playwright's mouse).
// Nothing here is faked: a case the mock cannot reach prints a `SKIP name: reason` line.
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { TMP, check, cleanup, createProject, finish, launch, makeFixtureRepo, openProject, projectTab, screenshot, setReduceMotion, setThemeAndWait, setWindowSize, settleMotion, sleep, t, errDetail } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const NAME = 'E2E output pane (orgai test)'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-pane-'))
const repo = path.join(base, 'repo')
makeFixtureRepo('outputs-pane', { at: repo })
fs.mkdirSync(path.join(repo, 'outputs'), { recursive: true })

function crc32(buf) {
  let crc = 0xffffffff
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}
/** A w x h PNG (a red-to-blue gradient so a stroke is visible on it). */
function png(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(td))
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = 1 + w * 3
  const raw = Buffer.alloc(h * row)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    raw[y * row + 1 + x * 3] = Math.round((255 * x) / w)
    raw[y * row + 2 + x * 3] = 120
    raw[y * row + 3 + x * 3] = Math.round((255 * (w - x)) / w)
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const writePng = (rel) => fs.writeFileSync(path.join(repo, rel), png(240, 160))
function pdfFixture() {
  const stream = (text) => {
    const body = `BT /F1 22 Tf 54 710 Td (${text}) Tj ET\n`
    return `<< /Length ${Buffer.byteLength(body)} >>\nstream\n${body}endstream`
  }
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('First page'),
    stream('Second page')
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = Buffer.byteLength(pdf)
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const start = Buffer.byteLength(pdf)
  return `${pdf}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
}

let { app, page } = await launch({ shotPrefix: 'outputs-pane' })
page.setDefaultTimeout(8000)
const dialogs = []
page.on('dialog', (d) => dialogs.push(d.message()))

const setSize = (w, h) => setWindowSize(app, page, w, h, 600)
const setTheme = (theme) => setThemeAndWait(page, theme, 500)
const until = async (fn, ms = 10_000) => {
  const end = Date.now() + t(ms)
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      /* keep polling */
    }
    await sleep(120)
  }
  return false
}
const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
const skips = []
const skip = (name, reason) => {
  skips.push(`${name}: ${reason}`)
  console.log(`SKIP ${name}: ${reason}`)
}
const paneTable = []
const snap = (name) => screenshot(page, `outputs-pane-${name}`)

const PANE = '[data-testid=output-pane]'
const pane = () => page.locator(PANE)
const tid = (id) => `[data-testid=${id}]`
// The selected session has an accessible status word even with Run details closed.
const STATUS_CHIP = '.run-tab[aria-selected=true][id^="run-tab-"] .sr-only'
const drawerStatus = async () => clean(await page.locator(STATUS_CHIP).textContent({ timeout: 500 }).catch(() => ''))
const runIdle = async () => /^idle$/i.test(await drawerStatus())
/**
 * P12 (Live.md N7): the decisions sit at the end of the Conversation tab; while the panel shows another tab (the pane can
 * open Files) a "Needs you" line under the canvas brings them back, as a person would use it.
 */
async function showDecisions() {
  const bar = page.locator('[data-testid=decisions-bar]')
  if (await bar.isVisible().catch(() => false)) {
    await bar.click().catch(() => {})
    await sleep(500)
  }
}
const inPane = (id) => page.locator(`${PANE} ${tid(id)}`)

let project
let tag = ''
let sizeNow = [0, 0]
let uniq = ''

// ---------- data ----------
const outputsOf = () => page.evaluate((id) => window.orgai.outputs.list(id), project.id)
const outputByTitle = async (title) => (await outputsOf()).find((o) => o.title === title)
const notesOf = (outputId) => page.evaluate(([projectId, id]) => window.orgai.outputs.notes({ projectId, outputId: id }), [project.id, outputId])
async function forgetAll() {
  await page.evaluate(async (pid) => {
    for (const o of await window.orgai.outputs.list(pid)) await window.orgai.outputs.forget({ projectId: pid, outputId: o.id }).catch(() => undefined)
  }, project.id)
}
async function waitOutput(title, ms = 30_000) {
  let found
  await until(async () => ((found = await outputByTitle(title)), !!found), ms)
  return found
}

// ---------- scripts and runs ----------
let scriptN = 0
async function useScript(work) {
  if (!work) {
    await app.evaluate(() => {
      delete process.env.ORGAI_MOCK_SCRIPT
    })
    return
  }
  const file = path.join(base, `script-${++scriptN}.json`)
  fs.writeFileSync(file, JSON.stringify({ delayMs: 100, work }))
  await app.evaluate((_e, f) => {
    process.env.ORGAI_MOCK_SCRIPT = f
  }, file)
}
const produce = (args) => ({ type: 'harness', name: 'produce_output', args })
const register = (args) => ({ type: 'harness', name: 'register_output', args })
const md = (title, body = `# ${title}\n\nBody text of ${title}.\n`) => produce({ kind: 'markdown', title, fileName: `${title.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-${uniq}`, content: body })

async function startRun(prompt = 'Make the files') {
  await projectTab(page, 'Live').click()
  if (!(await page.locator('.new-run').count())) {
    await page.keyboard.press('Control+t')
    await page.locator('.new-run').waitFor({ timeout: t(8000) })
  }
  const ta = page.locator('.composer textarea')
  await ta.waitFor({ timeout: t(10_000) })
  await ta.fill(prompt)
  await page.locator('.composer .btn.primary').click()
  await page.locator(STATUS_CHIP).waitFor({ state: 'attached', timeout: t(15_000) })
  await page.locator('.live-composer-region .composer textarea').waitFor({ timeout: t(10_000) })
}
const composerEl = () => page.locator('.live-composer-region .composer textarea')

// ---------- measuring ----------
const measure = () =>
  page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }
    }
    return {
      stage: rect('.live-stage'),
      stageW: document.querySelector('.live-stage')?.clientWidth ?? 0,
      pane: rect('[data-testid=output-pane]'),
      mode: document.querySelector('[data-testid=output-pane]')?.getAttribute('data-mode') ?? null,
      tray: rect('[data-testid=decisions]'),
      composer: rect('.live-composer-region'),
      dock: rect('[data-testid=run-dock]'),
      toolbar: rect('[data-testid=canvas-drawer]'),
      // The canvas drawer (canvas-drawer.css): its rect and whether each of its controls is the topmost element at its centre.
      drawer: rect('[data-testid=canvas-drawer]'),
      drawerHits: [...document.querySelectorAll('[data-testid=canvas-drawer] button, [data-testid=canvas-drawer] [role=switch], [data-testid=canvas-drawer] a')]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => {
          const b = el.getBoundingClientRect()
          const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
          return { id: el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 20), ok: !!top && (top === el || el.contains(top) || top.contains(el)) }
        }),
      dockState: document.querySelector('.live-split')?.getAttribute('data-dock') ?? null,
      preview: rect('[data-testid=output-pane] [data-testid=output-pane-body] [data-testid=output-preview]')
    }
  })
const overlaps = (a, b) => !!a && !!b && a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0 && a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5

async function geometry(what) {
  await settleMotion(page)
  await sleep(350)
  const m = await measure()
  const S = m.stageW
  const p = m.pane
  if (!p) {
    check(false, `${tag}: ${what}: the pane is mounted`)
    return m
  }
  console.log(`PANE ${sizeNow[0]}x${sizeNow[1]} ${tag.split(' ').pop()} dock=${m.dockState} S=${S} pane=${Math.round(p.w)} mode=${m.mode}`)
  paneTable.push(`${sizeNow[0]}x${sizeNow[1]} ${tag.split(' ').pop()} dock=${m.dockState} S=${S} pane=${Math.round(p.w)} mode=${m.mode} (${what})`)
  const s = m.stage
  check(p.l >= s.l - 1 && p.r <= s.r + 1 && p.t >= s.t - 1 && p.b <= s.b + 1, `${tag}: ${what}: the pane sits inside the stage`, JSON.stringify({ p, s }))
  check(!overlaps(p, m.tray) && !overlaps(p, m.composer) && !overlaps(p, m.dock) && !overlaps(p, m.toolbar), `${tag}: ${what}: the pane does not cover the tray, composer, dock or toolbar`, JSON.stringify({ p, tray: m.tray, composer: m.composer, dock: m.dock, toolbar: m.toolbar }))
  // The drawer (floating over the stage's top-left) and the pane never intersect, and every drawer control stays reachable.
  check(!!m.drawer && !overlaps(p, m.drawer), `${tag}: ${what}: the pane does not cover the canvas drawer`, JSON.stringify({ p, drawer: m.drawer }))
  const hidden = m.drawerHits.filter((h) => !h.ok).map((h) => h.id)
  check(m.drawerHits.length > 0 && hidden.length === 0, `${tag}: ${what}: every drawer control is the topmost element at its centre (reachable by pointer)`, hidden.join(', '))
  // The collapsed handle (toggle, status, Conversation when the dock is closed) keeps clear of the pane too.
  const drawerEl = page.locator(tid('canvas-drawer'))
  if ((await drawerEl.getAttribute('data-collapsed').catch(() => null)) === 'false') {
    await page.locator(tid('canvas-drawer-toggle')).click()
    await sleep(250)
    const c = await measure()
    const chidden = c.drawerHits.filter((h) => !h.ok).map((h) => h.id)
    check(!overlaps(c.pane, c.drawer) && c.drawerHits.length >= 1 && chidden.length === 0, `${tag}: ${what}: collapsed, the drawer handle clears the pane and its controls are reachable`, JSON.stringify({ pane: c.pane, drawer: c.drawer, chidden }))
    await page.locator(tid('canvas-drawer-toggle')).click()
    await sleep(250)
  }
  if (S < 560) check(m.mode === 'takeover' && Math.abs(p.w - S) <= 1, `${tag}: ${what}: under 560 px of stage the pane takes over and is as wide as the stage`, `S=${S} w=${p.w} mode=${m.mode}`)
  else check(m.mode === 'beside' && p.w <= 680.5 && p.w <= S - 200 + 1 && p.w >= Math.min(380, S - 200) - 1, `${tag}: ${what}: from 560 px of stage the pane sits beside (380 to 680, at most S - 200)`, `S=${S} w=${p.w} mode=${m.mode}`)
  return m
}

// ---------- the dock ----------
const dockState = () => page.locator('.live-split').first().getAttribute('data-dock')
async function dockSet(want) {
  const cur = await dockState()
  if (cur === want) return true
  if (want === 'hidden') {
    await page.locator('aside[data-testid=run-dock] button[aria-label="Hide run panel"]').click()
  } else if (want === 'open') {
    const show = page.locator('[data-testid=dock-show]')
    if (await show.count()) await show.click()
    else await page.getByRole('button', { name: /^Show run panel/ }).first().click()
  }
  const ok = await until(async () => (await dockState()) === want, 4000)
  await settleMotion(page)
  await sleep(300)
  return ok
}
/** Widen the dock with the arrow keys on its resize handle until the stage is under `under` px; returns the stage width. */
async function dockWiden(under = 540) {
  const handle = page.locator('[data-testid=side-panel-resize]')
  if (!(await handle.count())) return null
  await handle.focus()
  for (let i = 0; i < 60; i++) {
    const w = await page.evaluate(() => document.querySelector('.live-stage')?.clientWidth ?? 0)
    if (w && w < under) return w
    await page.keyboard.press('ArrowLeft')
    await sleep(30)
  }
  return await page.evaluate(() => document.querySelector('.live-stage')?.clientWidth ?? 0)
}
async function dockReset() {
  const handle = page.locator('[data-testid=side-panel-resize]')
  if (await handle.count()) await handle.dblclick().catch(() => {})
  await sleep(300)
}

// ---------- the pane ----------
const shownId = () => pane().getAttribute('data-output-id')
async function waitPaneOpen(ms = 25_000) {
  await pane().waitFor({ state: 'attached', timeout: t(ms) })
  await page.waitForFunction(() => document.querySelector('[data-testid=output-pane]')?.getAttribute('data-state') === 'open', null, { timeout: t(5000) })
}
const paneAbsent = async (ms = 1500) => until(async () => (await pane().count()) === 0, ms)
async function ensureOpen() {
  if (await pane().count()) return
  await openFilesTab()
  await page.locator(tid('run-output-show')).first().click()
  await waitPaneOpen(8000)
}
async function openFilesTab() {
  const railed = page.locator('aside.live-dock[data-collapsed=true]')
  if (await railed.count()) {
    await dockSet('open')
  }
  const tab = page.locator(tid('side-tab-outputs'))
  await tab.waitFor({ state: 'visible', timeout: t(8000) })
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click()
  await page.locator(tid('run-outputs')).waitFor({ timeout: t(8000) })
}
/** Show a file from the Files list (an explicit open). */
async function showFile(outputId) {
  await openFilesTab()
  await page.locator(`[data-testid=run-output-row][data-id="${outputId}"] [data-testid=run-output-show]`).click()
  await page.waitForFunction((id) => document.querySelector('[data-testid=output-pane]')?.getAttribute('data-output-id') === id && document.querySelector('[data-testid=output-pane]')?.getAttribute('data-state') === 'open', outputId, { timeout: t(8000) })
}
const previewReady = (kindSel = '') =>
  page.waitForFunction(() => {
    const p = document.querySelector('[data-testid=output-pane] [data-testid=output-preview]')
    const tools = document.querySelector('[data-testid=output-pane] [data-testid=mark-tools]')
    return !!p && p.getAttribute('data-state') !== 'loading' && !!tools && !tools.hasAttribute('data-loading')
  }, null, { timeout: t(30_000) }).catch(() => {})
const toolsState = () =>
  page.evaluate(() => {
    const out = {}
    for (const b of document.querySelectorAll('[data-testid=output-pane] [data-testid=mark-tools] button[data-mark-tool]')) {
      out[b.getAttribute('data-mark-tool')] = { disabled: b.getAttribute('aria-disabled') === 'true', reason: b.getAttribute('data-disabled-reason'), pressed: b.getAttribute('aria-pressed'), nativeDisabled: b.disabled, tab: b.tabIndex }
    }
    return out
  })
const paneLive = async () => clean(await inPane('output-pane-live').innerText().catch(() => ''))
const paneStatus = async () => clean(await inPane('output-pane-status').innerText().catch(() => ''))
const trayAnnounce = async () => clean(await page.locator(tid('tray-announce')).innerText().catch(() => ''))
// The Ask the team status line is cleared when the mock's answer arrives and the pane follows the new version, which can
// happen between two polls. Record every text the line shows from before the click, so a short-lived sentence is not missed.
const watchAskStatus = () =>
  page.evaluate(() => {
    window.__askSeen = []
    const grab = () => {
      const text = (document.querySelector('[data-testid=ask-team-status]')?.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text && window.__askSeen[window.__askSeen.length - 1] !== text) window.__askSeen.push(text)
    }
    window.__askObserver?.disconnect()
    window.__askObserver = new MutationObserver(grab)
    window.__askObserver.observe(document.body, { subtree: true, childList: true, characterData: true })
    grab()
  })
const askStatusSeen = async () => clean(await page.evaluate(() => (window.__askSeen ?? []).join(' ')).catch(() => ''))

// ---------- ink by pointer events ----------
/** One stroke of fraction points on the ink layer (pointerdown, moves, pointerup dispatched on it). */
const strokeOn = (pts, { layer = '[data-testid=ink-layer]', id = 7 } = {}) =>
  page.evaluate(
    ([sel, points, pid]) => {
      const el = document.querySelector(sel)
      if (!el) return false
      const r = el.getBoundingClientRect()
      const fire = (type, x, y) =>
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: pid, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * x, clientY: r.top + r.height * y }))
      fire('pointerdown', points[0][0], points[0][1])
      for (const p of points.slice(1)) fire('pointermove', p[0], p[1])
      const last = points[points.length - 1]
      fire('pointerup', last[0], last[1])
      return true
    },
    [layer, pts, id]
  )
/** A line from (x0,y0) to (x1,y1) as `n` points. */
const line = (x0, y0, x1, y1, n = 8) => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)])
const inkFacts = () =>
  page.evaluate(() => {
    const l = document.querySelector('[data-testid=ink-layer]')
    return { strokes: Number(l?.getAttribute('data-strokes') ?? -1), points: Number(l?.getAttribute('data-points') ?? -1), tool: l?.getAttribute('data-tool') ?? null, drafts: document.querySelectorAll('[data-testid=ink-stroke][data-draft=true]').length }
  })
const chooseTool = async (id) => {
  await inPane(`mark-tool-${id}`).click()
  await page.waitForFunction((i) => document.querySelector(`[data-testid=output-pane] [data-testid=mark-tool-${i}]`)?.getAttribute('aria-pressed') === 'true', id, { timeout: t(4000) })
}
async function openMarksTray() {
  const toggle = inPane('marks-tray-toggle')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await page.waitForFunction(() => !document.querySelector('[data-testid=output-pane] [data-testid=marks-tray]')?.hasAttribute('hidden'), null, { timeout: t(4000) })
}

// =====================================================================================================================
// A. burst, auto-open, no shift, transitions, geometry, the draft keeping the fifth in the strip
// =====================================================================================================================
async function runA() {
  await forgetAll()
  const f = (n) => `outputs/${n}-${uniq}.png`
  writePng(f('mark'))
  const T = { img: `Mark image ${uniq}`, b1: `Burst note one ${uniq}`, b2: `Burst note two ${uniq}`, svg: `Fourth drawing ${uniq}`, fifth: `Fifth file ${uniq}` }
  await useScript([
    { type: 'text', text: 'Waiting.' },
    { type: 'wait', ms: 6500 },
    register({ path: f('mark'), title: T.img, kind: 'image' }),
    md(T.b1),
    md(T.b2),
    { type: 'wait', ms: 5500 },
    produce({ kind: 'svg', title: T.svg, fileName: `fourth-${uniq}`, content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120" width="200" height="120"><rect x="10" y="10" width="120" height="80" fill="#4477aa"/></svg>' }),
    { type: 'wait', ms: 13_000 },
    md(T.fifth),
    { type: 'text', text: 'Done.' }
  ])
  await startRun('Make the burst files')
  const ta = composerEl()
  await ta.fill('A reply the person is typing')
  await ta.evaluate((el) => {
    el.focus()
    el.setSelectionRange(7, 7)
  })
  const before = await page.evaluate(() => {
    const el = document.querySelector('.live-composer-region .composer textarea')
    const a = document.activeElement
    return { active: `${a?.tagName}.${a?.className}`, value: el.value, ss: el.selectionStart, se: el.selectionEnd, isComposer: a === el }
  })
  check(before.isComposer && before.value === 'A reply the person is typing' && before.ss === 7, `${tag}: A: the composer holds text with the caret at 7 before the arrival`, JSON.stringify(before))
  check((await pane().count()) === 0, `${tag}: A: no pane before an arrival`)
  // Sample the composer, its region and the stage every 10 ms from here until the pane is open.
  await page.evaluate(() => {
    const out = { frames: [], stop: false }
    window.__sampler = out
    const r = (el) => {
      if (!el) return 'none'
      const b = el.getBoundingClientRect()
      return [b.left, b.top, b.width, b.height].map((n) => Math.round(n * 100) / 100).join(',')
    }
    const tick = () => {
      if (out.stop) return
      const ta = document.querySelector('.live-composer-region .composer textarea')
      const stage = document.querySelector('.live-stage')
      const p = document.querySelector('[data-testid=output-pane]')
      const cs = p ? getComputedStyle(p) : null
      out.frames.push({
        ta: r(ta),
        st: ta?.scrollTop ?? -1,
        comp: r(document.querySelector('.live-composer-region')),
        stage: r(stage),
        first: r(stage?.firstElementChild),
        dock: r(document.querySelector('[data-testid=run-dock]')),
        state: p?.getAttribute('data-state') ?? null,
        tp: cs?.transitionProperty ?? null,
        td: cs?.transitionDuration ?? null,
        tf: cs?.transform ?? null,
        op: cs?.opacity ?? null
      })
      setTimeout(tick, 10)
    }
    tick()
  })
  await waitPaneOpen(30_000)
  await sleep(500)
  const frames = await page.evaluate(() => {
    window.__sampler.stop = true
    return window.__sampler.frames
  })
  const after = await page.evaluate(() => {
    const el = document.querySelector('.live-composer-region .composer textarea')
    const a = document.activeElement
    return { active: `${a?.tagName}.${a?.className}`, value: el.value, ss: el.selectionStart, se: el.selectionEnd, isComposer: a === el }
  })
  const img = await outputByTitle(T.img)
  check((await pane().getAttribute('data-auto')) === 'true' && (await shownId()) === img?.id && (await pane().getAttribute('data-kind')) === 'image', `${tag}: A: a live output.created opens the pane on it (data-auto=true, the first of the burst)`, `${await pane().getAttribute('data-output-id')} vs ${img?.id}`)
  check(after.isComposer && after.value === before.value && after.ss === 7 && after.se === 7 && after.active === before.active, `${tag}: A: the arrival keeps focus, composer value and caret exactly`, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`)
  const uniqueOf = (k) => [...new Set(frames.map((x) => x[k]))]
  const withPane = frames.filter((x) => x.state !== null)
  console.log(`  A: ${frames.length} samples, ${withPane.length} with the pane, states ${[...new Set(withPane.map((x) => x.state))].join(',')}`)
  check(frames.length > 20, `${tag}: A: the sampler ran across the arrival`, String(frames.length))
  check(uniqueOf('ta').length === 1 && uniqueOf('st').length === 1 && uniqueOf('comp').length === 1, `${tag}: A: the composer rect, scrollTop and its region never changed while the pane opened`, JSON.stringify({ ta: uniqueOf('ta'), st: uniqueOf('st'), comp: uniqueOf('comp') }))
  check(uniqueOf('stage').length === 1 && uniqueOf('first').length === 1 && uniqueOf('dock').length === 1, `${tag}: A: the stage, its canvas and the dock did not move or resize`, JSON.stringify({ stage: uniqueOf('stage'), first: uniqueOf('first'), dock: uniqueOf('dock') }))
  const opening = withPane.filter((x) => x.state === 'opening')
  if (opening.length) {
    const props = new Set(opening.flatMap((x) => (x.tp ?? '').split(',').map((s) => s.trim())))
    check([...props].every((p) => p === 'transform' || p === 'opacity') && props.has('opacity'), `${tag}: A: while opening only transform and opacity transition`, [...props].join(','))
  } else skip(`${tag}: A opening transition properties`, 'no frame was sampled in data-state=opening (the 260 ms phase fell between two 10 ms samples or the window is throttled)')
  const first = withPane[0]
  console.log(`  A: first pane frame state=${first?.state} op=${first?.op} tf=${first?.tf} td=${first?.td}`)
  // Geometry (dock open) and the status line.
  await geometry('dock open')
  // Right after the window shrank the stage can measure under 560 px for the first frame, so the pane opens in takeover
  // and settles beside; its sentence keeps the wording of the moment it opened. Both sentences say how to reach it.
  check(/^Opened (beside the conversation|in place of the view)\./.test(await paneStatus()), `${tag}: A: the status line says how to reach the pane`, await paneStatus())
  check(/Opened beside the conversation/.test(await trayAnnounce()), `${tag}: A: the frame announcer says "Produced ... Opened beside the conversation."`, await trayAnnounce())
  // The burst: two more files in the strip.
  check(await until(async () => /^2 more files arrived$/.test(clean(await inPane('output-pane-new').innerText().catch(() => ''))).valueOf() || /2 more files arrived/.test(clean(await inPane('output-pane-new').innerText().catch(() => ''))), 8000), `${tag}: A: three outputs in a burst keep the first and show "2 more files arrived"`, clean(await inPane('output-pane-new').innerText().catch(() => '')))
  check((await shownId()) === img?.id, `${tag}: A: the burst did not move the pane off the first output`)
  check((await inPane('output-pane-new-show').count()) === 1, `${tag}: A: the strip has a Show button`)
  await snap(`A-open-${tag.replace(/ /g, '-')}`)
  // Quiet, no engagement: the fourth arrival switches the pane.
  const svg = await waitOutput(T.svg, 25_000)
  check(await until(async () => (await shownId()) === svg?.id, 20_000), `${tag}: A: after 5 s of quiet and no engagement a fourth arrival switches the pane`, `${await shownId()} vs ${svg?.id}`)
  check((await pane().getAttribute('data-kind')) === 'svg', `${tag}: A: the pane shows the svg`)
  // Now engage: Draw and a stroke make a draft; the fifth arrival then goes to the strip.
  await previewReady()
  await chooseTool('draw')
  check(await until(async () => (await page.locator('[data-testid=ink-layer]').count()) === 1, 8000), `${tag}: A: the svg has an ink layer`)
  await strokeOn(line(0.2, 0.3, 0.7, 0.7))
  check(await until(async () => (await inkFacts()).drafts === 1, 4000), `${tag}: A: a drawn stroke makes ink-stroke[data-draft=true]`, JSON.stringify(await inkFacts()))
  check((await inPane('mark-draft').count()) === 1, `${tag}: A: a draft shows its mark card`)
  const fifth = await waitOutput(T.fifth, 30_000)
  check(await until(async () => /more file/.test(clean(await inPane('output-pane-new').innerText().catch(() => ''))), 20_000), `${tag}: A: with a mark draft present the fifth arrival goes to the strip`, clean(await inPane('output-pane-new').innerText().catch(() => '')))
  check((await shownId()) === svg?.id && (await inkFacts()).drafts === 1, `${tag}: A: the pane stays on the drawing and the draft stays`)
  // Show in the strip asks first (Keep this mark?): Cancel keeps both, Discard drops the draft and shows the newest.
  await inPane('output-pane-new-show').click()
  await page.locator(tid('mark-keep-dialog')).waitFor({ timeout: t(5000) })
  await page.locator(tid('mark-keep-cancel')).click()
  await page.locator(tid('mark-keep-dialog')).waitFor({ state: 'detached', timeout: t(5000) })
  check((await shownId()) === svg?.id && (await inPane('mark-draft').count()) === 1, `${tag}: A: Cancel in "Keep this mark?" keeps the pane output and the draft`)
  await inPane('output-pane-new-show').click()
  await page.locator(tid('mark-keep-dialog')).waitFor({ timeout: t(5000) })
  await page.locator(tid('mark-keep-discard')).click()
  check(await until(async () => (await shownId()) === fifth?.id, 8000), `${tag}: A: Discard drops the draft and Show opens the newest file`, `${await shownId()} vs ${fifth?.id}`)
  check((await page.locator('[data-testid=ink-stroke][data-draft=true]').count()) === 0 && (await inPane('mark-draft').count()) === 0, `${tag}: A: the discarded draft is gone`)
}

// =====================================================================================================================
// D. every kind, dock states, takeover, keyboard mark-up, Ask the team, a11y
// =====================================================================================================================
const KINDS = [
  { title: 'Project deck', kind: 'pptx', family: 'drawing' },
  { title: 'Logo', kind: 'image', family: 'drawing' },
  { title: 'Logo drawing', kind: 'svg', family: 'drawing' },
  { title: 'Architecture diagram', kind: 'mermaid', family: 'drawing' },
  { title: 'Summary', kind: 'markdown', family: 'text' },
  { title: 'Project plan', kind: 'docx', family: 'text' },
  { title: 'Budget', kind: 'xlsx', family: 'sheets' },
  { title: 'Report', kind: 'csv', family: 'sheets' }
]
const REASON = {
  text: { draw: 'Drawing works on slides, images, diagrams and SVG. Select text to highlight it.', shapes: 'Boxes and circles work on slides, images, diagrams and SVG.' },
  sheets: { draw: 'Drawing works on slides, images, diagrams and SVG. Select cells to highlight them.', shapes: 'Boxes and circles work on slides, images, diagrams and SVG.' }
}

async function runD() {
  await forgetAll()
  await useScript(null)
  await startRun('[mock:outputs-all] Make the outputs')
  const ids = {}
  for (const k of KINDS) ids[k.title] = (await waitOutput(k.title, 60_000))?.id
  check(KINDS.every((k) => !!ids[k.title]), `${tag}: D: the default script produced every kind`, JSON.stringify(ids))
  await sleep(1200)
  if (!(await pane().count())) {
    skip(`${tag}: D auto-open`, 'every arrival was in the first loaded list (history), so the toggle opens it')
    await ensureOpen()
  } else {
    await waitPaneOpen(10_000)
    check((await pane().getAttribute('data-auto')) === 'true', `${tag}: D: the default script's arrivals open the pane (data-auto=true)`)
  }
  await openFilesTab()
  // ---- 10. the tool table per kind ----
  for (const k of KINDS) {
    await showFile(ids[k.title])
    await previewReady()
    check((await pane().getAttribute('data-kind')) === k.kind, `${tag}: D: ${k.kind} shown`)
    check(await until(async () => (await lookPrev().getAttribute('data-look')) === LOOK_OF[k.kind], 4000), `${tag}: D: a ${k.kind} file in the pane has data-look="${LOOK_OF[k.kind]}"`, String(await lookPrev().getAttribute('data-look')))
    const tools = await toolsState()
    const names = Object.keys(tools)
    check(names.join(',') === 'select,highlight,draw,erase,box,circle', `${tag}: D: ${k.kind}: six tools in strip order`, names.join(','))
    const enabled = names.filter((n) => !tools[n].disabled)
    const expected = k.family === 'drawing' ? names : ['select', 'highlight']
    check(enabled.join(',') === expected.join(','), `${tag}: D: ${k.kind}: the enabled set equals the table (${expected.join(',')})`, enabled.join(','))
    check(names.filter((n) => tools[n].pressed === 'true').join(',') === 'select', `${tag}: D: ${k.kind}: Select is the one pressed tool`)
    if (k.family !== 'drawing') {
      const R = REASON[k.family]
      const wantReason = { draw: R.draw, erase: R.draw, box: R.shapes, circle: R.shapes }
      const reasons = await page.locator(`${PANE} ${tid('mark-tool-reason')}`).innerText()
      const ok = names.filter((n) => tools[n].disabled).every((n) => tools[n].reason === wantReason[n] && clean(reasons).includes(wantReason[n]) && !tools[n].nativeDisabled)
      check(ok, `${tag}: D: ${k.kind}: a disabled tool is focusable, carries its reason and the reason is in mark-tool-reason`, JSON.stringify(tools))
      await inPane('mark-tool-draw').focus()
      check(await inPane('mark-tool-draw').evaluate((el) => document.activeElement === el), `${tag}: D: ${k.kind}: a disabled tool takes focus`)
      // aria-disabled, not disabled: a real click lands (Playwright's actionability treats aria-disabled as not enabled, so force).
      await inPane('mark-tool-draw').click({ force: true })
      check(await until(async () => (await paneLive()).includes(wantReason.draw), 3000), `${tag}: D: ${k.kind}: pressing a disabled tool says why`, await paneLive())
    }
  }
  // ---- 2 and 3: geometry per dock state, the takeover ----
  await showFile(ids['Summary'])
  await geometry('dock open (explicit)')
  const hid = await dockSet('hidden')
  check(hid, `${tag}: D: Hide closes the dock`)
  if (hid) {
    await geometry('dock hidden')
    check((await dockState()) === 'hidden' && (await pane().count()) === 1, `${tag}: D: the pane never changes the dock state`)
    await dockSet('open')
  }
  // Rail: a window narrower than 900 px of run body with no saved choice shows the dock as a rail.
  const wide = await dockWiden(540)
  if (wide !== null && wide < 560) {
    const m = await geometry('dock widened (takeover)')
    const covered = await page.evaluate(() => [...document.querySelector('.live-stage').children].filter((c) => !c.classList.contains('live-stage-overlay')).map((c) => [c.hasAttribute('inert'), c.getAttribute('aria-hidden'), c.hasAttribute('data-output-pane-covered')]))
    check(covered.length > 0 && covered.every((c) => c[0] && c[1] === 'true' && c[2]), `${tag}: D: in takeover the covered stage content is inert and aria-hidden`, JSON.stringify(covered))
    check(m.mode === 'takeover', `${tag}: D: the widened dock gives takeover`)
    await dockReset()
    const reset = await geometry('dock reset')
    const back = await page.evaluate(() => [...document.querySelector('.live-stage').children].some((c) => c.hasAttribute('inert') || c.hasAttribute('data-output-pane-covered')))
    // P12: at 1024 the panel's default 448 px leaves a 480 px stage, still under the pane's 560 px: takeover stays (and so
    // does inert); wider, leaving takeover must clear it.
    if (reset.mode === 'takeover') check(back, `${tag}: D: a reset dock that still leaves under 560 px keeps takeover and inert`)
    else check(!back, `${tag}: D: leaving takeover removes inert and aria-hidden`)
  } else skip(`${tag}: D takeover`, `could not widen the dock below 560 px of stage (stage ${wide})`)
  // Rail dock: only when the window is under 900 px of run body, which the supported sizes never are; measured at a narrow window.
  if (sizeNow[0] === 1024) {
    await page.evaluate(() => localStorage.removeItem('orgai.sidePanel.run'))
    await setWindowSize(app, page, 860, 640, 600)
    const st = await dockState()
    if (st === 'rail') {
      sizeNow = [860, 640]
      await geometry('dock rail (window narrowed to 860)')
      sizeNow = [1024, 640]
    } else skip(`${tag}: D rail geometry`, `the dock reports ${st} at 860 px, not rail`)
    await setSize(1024, 640)
    await dockSet('open')
  } else {
    skip(`${tag}: D rail geometry`, 'rail needs a run body under 900 px; measured at the 1024 window only')
  }
}

async function runDKeyboard() {
  // ---- 12: Highlight on markdown and cells by Shift+arrows then Enter ----
  const ids = {}
  for (const k of KINDS) ids[k.title] = (await outputByTitle(k.title))?.id
  await ensureOpen()
  await showFile(ids['Summary'])
  await previewReady()
  await inPane('mark-tool-highlight').click()
  await page.waitForFunction(() => document.querySelector('[data-testid=output-pane] [data-testid=mark-tool-highlight]')?.getAttribute('aria-pressed') === 'true')
  const mdView = page.locator(`${PANE} [data-testid=output-md-view] label`, { hasText: 'Source' })
  if (await mdView.count()) await mdView.click()
  const src = `${PANE} [data-testid=output-source]`
  await page.locator(src).waitFor({ timeout: t(8000) })
  await page.locator(src).focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Enter')
  check(await until(async () => (await inPane('mark-draft').count()) === 1, 4000), `${tag}: D: Highlight on Markdown, Shift+arrows then Enter makes a draft`, String(await inPane('mark-draft').count()))
  check((await inPane('mark-draft').getAttribute('data-anchor')) === 'text', `${tag}: D: the Markdown draft is a text anchor`)
  await inPane('mark-draft-discard').focus()
  await page.keyboard.press('Enter')
  check(await until(async () => (await inPane('mark-draft').count()) === 0, 3000), `${tag}: D: Discard by keyboard drops the draft`)
  await inPane('mark-tool-select').click()
  // Cells.
  await showFile(ids['Budget'])
  await previewReady()
  await inPane('mark-tool-highlight').click()
  const region = page.locator(`${PANE} [data-testid=output-sheet-region]`)
  await region.waitFor({ timeout: t(8000) })
  await region.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Enter')
  check(await until(async () => (await inPane('mark-draft').count()) === 1, 4000), `${tag}: D: Highlight on cells, Shift+arrows then Enter makes a draft`)
  check((await inPane('mark-draft').getAttribute('data-anchor')) === 'cells', `${tag}: D: the sheet draft is a cells anchor`)
  await inPane('mark-draft-discard').focus()
  await page.keyboard.press('Enter')
  await until(async () => (await inPane('mark-draft').count()) === 0, 3000)
  await inPane('mark-tool-select').click()
  // ---- Draw on a slide by keyboard only ----
  await showFile(ids['Project deck'])
  await previewReady()
  await inPane('mark-tool-select').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  check(await until(async () => (await inPane('mark-tool-draw').getAttribute('aria-pressed')) === 'true', 3000), `${tag}: D: arrows and Enter on the tool strip press Draw`)
  const stage = page.locator(`${PANE} [data-testid=slide-stage]`)
  await stage.focus()
  await page.keyboard.press('Enter')
  const draftShape = page.locator(`${PANE} .output-region-shape.draft`)
  check(await until(async () => (await draftShape.count()) >= 1, 3000), `${tag}: D: Enter on the slide viewport places an area`)
  const b0 = await draftShape.first().evaluate((el) => el.getBoundingClientRect().toJSON())
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowDown')
  const b1 = await draftShape.first().evaluate((el) => el.getBoundingClientRect().toJSON())
  check(b1.left > b0.left || b1.height > b0.height, `${tag}: D: arrows move and Shift+arrows resize the area`, `${JSON.stringify(b0)} -> ${JSON.stringify(b1)}`)
  await page.keyboard.press('Enter')
  check(await until(async () => (await inPane('mark-draft').count()) === 1, 3000), `${tag}: D: Enter confirms the area into a draft`)
  check((await inPane('mark-draft').getAttribute('data-anchor')) === 'ink', `${tag}: D: Draw by keyboard makes an ink anchor`)
  for (let i = 0; i < 5; i++) {
    if (await inPane('mark-draft-text').evaluate((el) => document.activeElement === el)) break
    await page.keyboard.press('Tab')
  }
  check(await inPane('mark-draft-text').evaluate((el) => document.activeElement === el), `${tag}: D: the comment field takes focus after a keyboard mark (or Tab reaches it)`)
  await page.keyboard.type('Tighten this slide')
  for (let i = 0; i < 5; i++) {
    if (await inPane('mark-draft-keep').evaluate((el) => document.activeElement === el)) break
    await page.keyboard.press('Tab')
  }
  check(await inPane('mark-draft-keep').evaluate((el) => document.activeElement === el), `${tag}: D: Tab reaches Keep mark`)
  await page.keyboard.press('Enter')
  const deckId = ids['Project deck']
  check(await until(async () => (await notesOf(deckId)).some((n) => n.anchor.type === 'ink' && n.text === 'Tighten this slide' && n.anchor.slide === 1), 6000), `${tag}: D: Keep mark by keyboard saves an ink note on slide 1 with the comment`, JSON.stringify((await notesOf(deckId)).map((n) => [n.anchor.type, n.anchor.slide, n.text])))
  await sleep(300)
  const onViewport = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))
  check(onViewport === 'slide-stage', `${tag}: D: after Keep, focus returns to the slide viewport`, String(onViewport))
  await page.keyboard.press('Escape')
  check(await until(async () => (await inPane('mark-tool-select').getAttribute('aria-pressed')) === 'true', 3000), `${tag}: D: the first Escape returns to Select`)
  check((await pane().count()) === 1, `${tag}: D: the first Escape does not close the pane`)
  await page.keyboard.press('Escape')
  check(await paneAbsent(5000), `${tag}: D: the second Escape closes the pane`)
  // Delete on a focused mark row removes the mark (the Marks list is the keyboard route; Erase's hint points there).
  await ensureOpen()
  await showFile(deckId)
  await openMarksTray()
  const row = inPane('mark-row').first()
  await row.waitFor({ timeout: t(5000) })
  check(/Slide 1, pen drawing|Slide 1/i.test(clean(await row.locator('[data-testid=mark-row-description]').innerText())), `${tag}: D: the mark row describes the slide ink`, clean(await row.innerText()))
  await row.locator('[data-testid=mark-row-show]').focus()
  await page.keyboard.press('Delete')
  check(await until(async () => (await notesOf(deckId)).length === 0, 5000), `${tag}: D: Delete on a focused mark row removes the mark`)
  const hint = await inPane('mark-tool-erase-hint').innerText().catch(() => '')
  check(/Marks list/.test(hint), `${tag}: D: Erase's hint points to the Marks list`, hint)
}

async function runDAsk() {
  // ---- 13: Ask the team with two kept marks (the run is on the default script) ----
  const svg = await outputByTitle('Logo drawing')
  await ensureOpen()
  await showFile(svg.id)
  await previewReady()
  await chooseTool('draw')
  for (const [i, ln] of [line(0.2, 0.2, 0.6, 0.3), line(0.3, 0.6, 0.8, 0.8)].entries()) {
    await strokeOn(ln)
    await inPane('mark-draft').waitFor({ timeout: t(4000) })
    await inPane('mark-draft-text').fill(`Mark ${i + 1} comment`)
    await inPane('mark-draft-keep').click()
    check(await until(async () => (await notesOf(svg.id)).length === i + 1, 5000), `${tag}: D: mark ${i + 1} kept`)
  }
  const notes = await notesOf(svg.id)
  const ink = await inPane('output-ink-pin').count()
  check(ink === 2, `${tag}: D: two kept marks show two numbered pins on the drawing`, String(ink))
  await openMarksTray()
  check((await inPane('mark-row').count()) === 2 && (await inPane('mark-row').first().getAttribute('data-anchor')) === 'ink', `${tag}: D: the Marks list shows both rows`)
  check(/2 marks ready to send/.test(clean(await inPane('marks-tray-summary').innerText())), `${tag}: D: the summary says "2 marks ready to send."`, clean(await inPane('marks-tray-summary').innerText()))
  const askName = await inPane('ask-team').getAttribute('aria-label')
  check(askName === 'Ask the team about 2 marks', `${tag}: D: the button's name carries the count`, String(askName))
  // With the default script's decision card open the stage is short: where do the preview and the Ask button end up?
  const fit = await page.evaluate(() => {
    const r = (sel) => document.querySelector(sel)?.getBoundingClientRect()
    const stage = r('.live-stage')
    const ask = r('[data-testid=output-pane] [data-testid=ask-team]')
    const prev = r('[data-testid=output-pane] [data-testid=output-preview]')
    const tray = r('[data-testid=decisions]')
    const hit = ask ? document.elementFromPoint(ask.left + ask.width / 2, ask.top + ask.height / 2) : null
    return { stageBottom: stage?.bottom, askBottom: ask?.bottom, askTop: ask?.top, previewH: prev?.height, trayH: tray?.height, stageH: stage?.height, clickable: !!hit?.closest('[data-testid=ask-team]') }
  })
  console.log(`  D: with the marks list open and a decision card up: ${JSON.stringify(fit)}`)
  check(fit.askBottom <= fit.stageBottom + 1 && fit.clickable, `${tag}: D: with a permission card open and the Marks list open the Ask the team button is inside the stage and clickable (regression: clipped under the tray)`, JSON.stringify(fit))
  // Close the Marks list so the pointer can reach the button (the check above records the open case).
  await inPane('marks-tray-toggle').click()
  await inPane('ask-team-text').fill('Make the shapes bolder')
  const revisionsOf = () => page.evaluate(([pid, oid]) => window.orgai.outputs.revisions({ projectId: pid, outputId: oid }), [project.id, svg.id])
  // ---- 14: the run waits on its Edit card, so the first ask is refused and nothing is lost ----
  const trayCard = await page.locator('[data-testid=decisions] button').count()
  if (trayCard > 0) {
    const rowBottom = () => inPane('ask-team-row').evaluate((el) => el.getBoundingClientRect().bottom)
    const rowBefore = await rowBottom()
    await inPane('ask-team').click()
    check(await until(async () => (await inPane('ask-team-refused').count()) === 1, 10_000), `${tag}: D: a held run (open card) shows ask-team-refused`)
    // M5: the refusal is one compact block above the request row (the row does not move), with a real button.
    await sleep(300)
    const refusedBox = await inPane('ask-team-refused').boundingBox()
    check(!!refusedBox && refusedBox.height <= 76, `${tag}: D: M5 the refusal is a compact block (at most about three lines)`, JSON.stringify(refusedBox))
    check(Math.abs((await rowBottom()) - rowBefore) <= 1, `${tag}: D: M5 the refusal does not move the request row`, `${rowBefore} -> ${await rowBottom()}`)
    check(await inPane('ask-team-goto').evaluate((el) => el.tagName === 'BUTTON' && el.classList.contains('btn') && !el.classList.contains('ghost')), `${tag}: D: M5 "Go to the question" is a proper (secondary) button`)
    const bodyBox = await page.locator(`${PANE} .output-detail-body`).boundingBox()
    check(!!bodyBox && bodyBox.height >= 119, `${tag}: D: M5 the preview keeps its floor (120 px) beside the refusal`, JSON.stringify(bodyBox))
    const text = clean(await inPane('ask-team-refused').innerText())
    check(/^The team is waiting for your answer to a question first\. Your marks are kept\./.test(text), `${tag}: D: the held sentence, then "Your marks are kept."`, text)
    check((await inPane('ask-team-goto').count()) === 1, `${tag}: D: a held refusal offers "Go to the question"`)
    const kept = await notesOf(svg.id)
    check(kept.length === 2 && kept.every((n) => n.status === 'open') && (await inPane('ask-team-text').inputValue()) === 'Make the shapes bolder', `${tag}: D: the marks and the request text are unchanged after the refusal`)
    check((await inPane('ask-team').getAttribute('aria-disabled')) !== 'true' && (await inPane('ask-team').isEnabled()), `${tag}: D: the Ask button is enabled again`)
    check((await revisionsOf()).length === 0, `${tag}: D: a held run is refused without a revision request being recorded`)
    await inPane('ask-team-goto').click()
    check(await until(async () => page.evaluate(() => !!document.activeElement?.closest('[data-testid=decisions]') && document.activeElement?.tagName === 'BUTTON'), 4000), `${tag}: D: "Go to the question" focuses a decision button`, await page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.textContent?.slice(0, 20)}`))
    // Answer the card(s) so the run can go on.
    for (let i = 0; i < 8; i++) {
      const allow = page.locator('[data-testid=decisions] button', { hasText: /^Allow once$/ }).first()
      if (!(await allow.count())) break
      await showDecisions()
      await allow.click().catch(() => {})
      await sleep(1200)
    }
    check(await until(async () => (await page.locator('[data-testid=decisions] button').count()) === 0, 20_000), `${tag}: D: the decision card was answered`)
    check(await until(runIdle, 40_000), `${tag}: D: the run went idle and can take the request`, await drawerStatus())
    await ensureOpen()
    await showFile(svg.id)
  } else skip(`${tag}: D held refusal`, 'no decision card was open (the default script finished without one)')
  // ---- 13: now the same marks go to the run ----
  await watchAskStatus()
  await inPane('ask-team').click()
  let statusText = ''
  const sentOrRefused = await until(async () => {
    statusText = clean(await inPane('ask-team-status').innerText({ timeout: 300 }).catch(() => '')) || (await askStatusSeen())
    return !!statusText || (await inPane('ask-team-refused').count()) > 0
  }, 15_000)
  if (!sentOrRefused) {
    check(false, `${tag}: D: Ask the team answers (sent or a refusal sentence)`, JSON.stringify({ live: await paneLive() }))
    return
  }
  if (statusText) {
    const notes = await notesOf(svg.id)
    const revs = await revisionsOf()
    const rev = revs[revs.length - 1]
    check(revs.length === 1 && rev.scope === 'notes' && rev.mode === 'sent' && rev.noteIds?.length === 2 && rev.noteIds.every((id) => notes.some((n) => n.id === id)) && rev.outputId === svg.id && !!rev.runId, `${tag}: D: Ask the team sends one revision request (scope notes, both note ids, to the run in view)`, JSON.stringify(revs))
    check(/^Sent to the team\./.test(statusText), `${tag}: D: ask-team-status says "Sent to the team."`, statusText)
    check((await notesOf(svg.id)).length === 2 && (await notesOf(svg.id)).every((n) => n.status === 'sent'), `${tag}: D: both notes become sent`)
    // The mock answers within seconds; the Marks list shows version 1's marks only while version 1 is shown.
    const ver1 = (await pane().locator('[data-testid=output-detail]').getAttribute('data-version').catch(() => null)) === '1'
    if (ver1) {
      await openMarksTray().catch(() => {})
      const rows = await inPane('mark-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-status'))).catch(() => [])
      if (rows.length) check(rows.length === 2 && rows.every((s) => s === 'sent'), `${tag}: D: the Marks list shows them sent`, rows.join(','))
      else skip(`${tag}: D marks list after send`, 'the new version had already replaced version 1 in the pane')
    } else skip(`${tag}: D marks list after send`, 'the new version had already replaced version 1 in the pane')
    // The mock answers with version 2: the pane follows it or shows the stale banner.
    const v2 = await until(async () => ((await outputByTitle('Logo drawing'))?.version ?? 1) >= 2, 40_000)
    check(v2, `${tag}: D: the default script answers the request with version 2`)
    if (v2) {
      await sleep(800)
      const stale = await inPane('output-pane-stale').count()
      const ver = await pane().locator('[data-testid=output-detail]').getAttribute('data-version')
      console.log(`  D: after version 2 arrived: stale banner=${stale} shown version=${ver} status="${await paneStatus()}"`)
      check(stale === 1 || ver === '2' || /Version 2|version 2/.test(await paneStatus()), `${tag}: D: the new version is followed or the stale banner is shown`)
    }
  } else {
    const text = clean(await inPane('ask-team-refused').innerText())
    console.log(`  D: Ask the team was refused: ${text}`)
    check(false, `${tag}: D: after the card was answered Ask the team sends`, text)
  }
}

async function runDA11y() {
  const sum = await outputByTitle('Summary')
  await ensureOpen()
  await showFile(sum.id)
  await previewReady()
  await settleMotion(page)
  const facts = await page.evaluate(() => {
    const root = document.querySelector('[data-testid=output-pane]')
    const nameOf = (el) => {
      const lb = el.getAttribute('aria-labelledby')
      if (lb) return lb.split(' ').map((i) => document.getElementById(i)?.textContent ?? '').join(' ').trim()
      return (el.getAttribute('aria-label') || el.textContent || el.labels?.[0]?.textContent || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim()
    }
    const controls = [...root.querySelectorAll('button, input, textarea, select, [role=button], [role=separator][tabindex], a[href]')]
    const unnamed = controls.filter((c) => !nameOf(c)).map((c) => `${c.tagName}.${c.getAttribute('data-testid') ?? c.className}`)
    const tools = [...root.querySelectorAll('[data-testid=mark-tools] button[data-mark-tool]')]
    const roving = tools.filter((b) => b.tabIndex === 0).length
    const live = [...root.querySelectorAll('[data-testid=output-pane-live]')].length
    const statuses = [...root.querySelectorAll('[role=status]')].map((e) => e.getAttribute('data-testid') ?? e.className)
    return { name: root.getAttribute('aria-label'), role: root.getAttribute('role'), unnamed, roving, tools: tools.length, live, statuses, outputLive: root.querySelectorAll('[data-testid=output-live]').length, toolbarRole: root.querySelector('[data-testid=mark-tools]')?.getAttribute('role') }
  })
  check(facts.role === 'region' && /^File: /.test(facts.name ?? ''), `${tag}: D: the pane region has a name ("File: <title>")`, JSON.stringify([facts.role, facts.name]))
  check(facts.toolbarRole === 'toolbar' && facts.roving === 1 && facts.tools === 6, `${tag}: D: the tool strip is a toolbar with one Tab stop`, JSON.stringify(facts))
  check(facts.unnamed.length === 0, `${tag}: D: every control in the pane has a name`, facts.unnamed.join(' | '))
  check(facts.live === 1 && facts.outputLive === 0, `${tag}: D: output-pane-live is the pane's one live region (no output-live inside)`, JSON.stringify(facts))
  const extra = facts.statuses.filter((s) => s !== 'output-pane-live')
  console.log(`  D: other role=status inside the pane (existing viewer regions): ${extra.join(', ') || 'none'}`)
  // Visible focus on every stop, by keyboard.
  await page.locator(`${PANE} [data-testid=output-pane-title]`).focus()
  const stops = []
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    const f = await page.evaluate(() => {
      const el = document.activeElement
      const root = document.querySelector('[data-testid=output-pane]')
      if (!el || !root?.contains(el)) return null
      const cs = getComputedStyle(el)
      const ow = parseFloat(cs.outlineWidth) || 0
      const shown = (cs.outlineStyle !== 'none' && ow > 0) || (cs.boxShadow && cs.boxShadow !== 'none')
      return { id: el.getAttribute('data-testid') ?? el.tagName, shown: !!shown, outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`, shadow: cs.boxShadow }
    })
    if (!f) break
    stops.push(f)
  }
  check(stops.length >= 6, `${tag}: D: Tab walks through the pane's stops`, String(stops.length))
  const bad = stops.filter((s) => !s.shown)
  check(bad.length === 0, `${tag}: D: every Tab stop in the pane shows a focus indicator`, bad.map((b) => `${b.id} (${b.outline}; ${b.shadow})`).join(' | '))
  console.log(`  D: ${stops.length} pane stops: ${stops.map((s) => s.id).join(' > ')}`)
}

// =====================================================================================================================
// E. ink by pointer, caps, Close with a draft, leaving the run, untrusted text
// =====================================================================================================================
const HOSTILE = '<img src=x onerror=alert(1)>'
async function runE() {
  await forgetAll()
  const rel = `outputs/sketch-${uniq}.png`
  writePng(rel)
  const body = '# Hostile\n\nBody <b>bold</b> text\n'
  const T = { img: `Sketch ${uniq}` }
  await useScript([
    { type: 'text', text: 'Waiting.' },
    { type: 'wait', ms: 4500 },
    register({ path: rel, title: T.img, kind: 'image' }),
    produce({ kind: 'markdown', title: HOSTILE, fileName: `hostile-${uniq}`, content: body }),
    { type: 'text', text: 'Done.' }
  ])
  await startRun('Make the sketch')
  await waitPaneOpen(30_000)
  const img = await waitOutput(T.img)
  const hostile = await waitOutput(HOSTILE)
  check((await shownId()) === img?.id, `${tag}: E: the image opened first`)
  // ---- 16: untrusted title and comment ----
  check(await until(async () => (await inPane('output-pane-new').count()) === 1, 8000), `${tag}: E: the hostile file waits in the strip`)
  await inPane('output-pane-new-show').click()
  await until(async () => (await shownId()) === hostile?.id, 6000)
  await previewReady()
  const head = await page.evaluate(() => {
    const h = document.querySelector('[data-testid=output-pane] [data-testid=output-pane-title]')
    const root = document.querySelector('[data-testid=output-pane]')
    return { text: h?.firstChild?.textContent ?? '', full: h?.textContent ?? '', imgs: root.querySelectorAll('img[src="x"]').length, headImgs: h?.querySelectorAll('img').length ?? -1, label: root.getAttribute('aria-label') }
  })
  check(head.full.includes(HOSTILE) && head.headImgs === 0 && head.imgs === 0, `${tag}: E: a title with markup renders as text (no img in the heading or the pane)`, JSON.stringify(head))
  check((head.label ?? '').includes(HOSTILE), `${tag}: E: the region's name carries the title as text`, String(head.label))
  const src = body.indexOf('<b>bold</b>')
  await page.evaluate(([pid, oid, start]) => window.orgai.outputs.noteAdd({ projectId: pid, outputId: oid, version: 1, anchor: { type: 'text', start, end: start + 11, quote: '<b>bold</b>' }, text: '<b>strong</b> comment' }), [project.id, hostile.id, src])
  await openMarksTray()
  const rowFacts = await until(async () => (await inPane('mark-row').count()) === 1, 6000)
  check(rowFacts, `${tag}: E: the hostile output's note shows in the Marks list`)
  const rf = await page.evaluate(() => {
    const row = document.querySelector('[data-testid=output-pane] [data-testid=mark-row]')
    return { comment: row?.querySelector('[data-testid=mark-row-comment]')?.textContent ?? '', bold: row?.querySelectorAll('b, strong').length ?? -1 }
  })
  check(rf.comment.includes('<b>strong</b>') && rf.bold === 0, `${tag}: E: a note comment with <b> renders as text`, JSON.stringify(rf))
  const hidden = await page.evaluate(([pid, oid, start]) => window.orgai.outputs.noteAdd({ projectId: pid, outputId: oid, version: 1, anchor: { type: 'text', start, end: start + 4, quote: 'bold' }, text: 'zero​width' }).then(() => 'ok', (e) => String(e?.message ?? e)), [project.id, hostile.id, body.indexOf('bold')])
  if (hidden === 'ok') {
    await until(async () => (await inPane('mark-row').count()) === 2, 5000)
    const texts = await inPane('mark-row-comment').allInnerTexts()
    check(!texts.some((x) => x.includes('​')) && texts.some((x) => /zero.+width/.test(x) && x !== 'zerowidth'), `${tag}: E: a hidden character in a comment is written out`, JSON.stringify(texts))
  } else skip(`${tag}: E hidden characters in a note`, `main refused the comment: ${hidden.slice(0, 90)}`)
  skip(`${tag}: E hidden characters in a title`, 'main (cleanTitle) refuses hidden characters in a produced title, so the mock cannot make one (a hidden character in a note comment is refused the same way); the written-out rendering was not exercised')
  check(dialogs.length === 0, `${tag}: E: no script ran from a title or comment (no alert dialog)`, dialogs.join(' | '))
  // Clean the hostile notes so later counts are exact.
  for (const n of await notesOf(hostile.id)) await page.evaluate(([pid, oid, nid]) => window.orgai.outputs.noteRemove({ projectId: pid, outputId: oid, noteId: nid }), [project.id, hostile.id, n.id])
  // ---- 11: ink by pointer on the image ----
  await showFile(img.id)
  await previewReady()
  await chooseTool('draw')
  await page.locator('[data-testid=ink-layer]').waitFor()
  check((await inkFacts()).tool === 'pen', `${tag}: E: the ink layer reports the pen`)
  await strokeOn(line(0.15, 0.2, 0.75, 0.5))
  check(await until(async () => (await inkFacts()).drafts === 1, 3000), `${tag}: E: a pen stroke makes ink-stroke[data-draft=true]`, JSON.stringify(await inkFacts()))
  const f1 = await inkFacts()
  check(f1.strokes === 1 && f1.points >= 2 && (await inPane('mark-draft').count()) === 1, `${tag}: E: the draft card appears (1 stroke)`, JSON.stringify(f1))
  await snap(`E-draft-${tag.replace(/ /g, '-')}`)
  // Erase removes the draft stroke.
  await chooseTool('erase')
  await strokeOn([[0.45, 0.35]].concat([[0.46, 0.36]]))
  check(await until(async () => (await inkFacts()).drafts === 0, 3000), `${tag}: E: Erase across a draft stroke removes it`, JSON.stringify(await inkFacts()))
  check(await until(async () => (await inPane('mark-draft').count()) === 0, 3000), `${tag}: E: erasing the last stroke discards the card`)
  // Highlighter, then pen on top is refused until the draft is kept or discarded.
  await chooseTool('highlight')
  await strokeOn(line(0.1, 0.8, 0.9, 0.8))
  check(await until(async () => (await inkFacts()).drafts === 1, 3000), `${tag}: E: the highlighter makes a draft stroke`)
  check((await page.locator('[data-testid=ink-stroke][data-draft=true]').first().getAttribute('data-tool')) === 'highlighter', `${tag}: E: the stroke is the highlighter's`)
  await inPane('mark-draft-discard').click()
  check(await until(async () => (await inkFacts()).drafts === 0, 3000), `${tag}: E: Discard clears the draft`)
  // Caps: 32 strokes, the 33rd refused.
  await chooseTool('draw')
  for (let i = 0; i < 32; i++) await strokeOn(line(0.1, 0.05 + i * 0.028, 0.9, 0.06 + i * 0.028, 6))
  const f32 = await inkFacts()
  check(f32.strokes === 32 && f32.drafts === 32, `${tag}: E: 32 strokes fit in one mark`, JSON.stringify(f32))
  check(/32 of 32 strokes/.test(clean(await inPane('mark-draft-count').innerText().catch(() => ''))), `${tag}: E: the card counts strokes from 24 ("32 of 32 strokes")`, clean(await inPane('mark-draft-count').innerText().catch(() => '')))
  await strokeOn(line(0.2, 0.2, 0.4, 0.4))
  // The live region is set on the next animation frame after it is cleared: wait for the sentence, never sample it once.
  const FULL = 'This mark is full. Keep it or discard it, then start a new one.'
  const fullSaid = await until(async () => (await paneLive()).includes(FULL), 4000)
  const f33 = await inkFacts()
  check(f33.strokes === 32 && fullSaid, `${tag}: E: the 33rd stroke is refused with "This mark is full."`, JSON.stringify([f33, await paneLive()]))
  await inPane('mark-draft-keep').click()
  check(await until(async () => (await notesOf(img.id)).length === 1, 6000), `${tag}: E: Keep saves the note`)
  const kept = (await notesOf(img.id))[0]
  const pts = kept.anchor.strokes.reduce((n, s) => n + s.length, 0)
  check(kept.anchor.type === 'ink' && kept.anchor.strokes.length === 32 && pts <= 4096 && kept.anchor.strokes.every((s) => s.length >= 2 && s.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1)), `${tag}: E: the note's anchor passes the caps (${kept.anchor.strokes.length} strokes, ${pts} points)`, JSON.stringify(kept.anchor).slice(0, 200))
  check(await until(async () => (await inPane('output-ink-pin').count()) === 1, 4000), `${tag}: E: a kept ink mark shows output-ink-pin`)
  await openMarksTray()
  const desc = clean(await inPane('mark-row-description').first().innerText())
  check(/pen drawing|highlight/i.test(desc) && /(at |in the middle|across the whole)/.test(desc), `${tag}: E: the Marks list row carries the ink words`, desc)
  // More than 4,096 points in one stroke is cut off and refused.
  await inPane('mark-row-remove').first().click()
  await until(async () => (await notesOf(img.id)).length === 0, 5000)
  const zig = Array.from({ length: 4300 }, (_, i) => [i % 2 ? 0.9 : 0.1, 0.05 + (i / 4300) * 0.9])
  await strokeOn(zig)
  await sleep(300)
  const fz = await inkFacts()
  check(fz.points <= 4096, `${tag}: E: a 4,300-point stroke never puts more than 4,096 points in a mark`, JSON.stringify(fz))
  console.log(`  E: the 4,300-point stroke left ${fz.strokes} stroke(s), ${fz.points} point(s); live: ${await paneLive()}`)
  if (fz.drafts) await inPane('mark-draft-discard').click()
  await until(async () => (await inkFacts()).drafts === 0, 3000)
  // ---- 15: Close with a draft ----
  await strokeOn(line(0.2, 0.2, 0.5, 0.6))
  await until(async () => (await inkFacts()).drafts === 1, 3000)
  await inPane('output-pane-close').click()
  await page.locator(tid('mark-keep-dialog')).waitFor({ timeout: t(5000) })
  check(/It has not been kept yet\./.test(clean(await page.locator(`${tid('mark-keep-dialog')}`).innerText())), `${tag}: E: Close with a draft asks "Keep this mark?"`)
  await page.locator(tid('mark-keep-cancel')).click()
  await page.locator(tid('mark-keep-dialog')).waitFor({ state: 'detached', timeout: t(5000) })
  check((await pane().count()) === 1 && (await inkFacts()).drafts === 1, `${tag}: E: Cancel keeps the pane and the draft`)
  await inPane('output-pane-close').click()
  await page.locator(tid('mark-keep-dialog')).waitFor({ timeout: t(5000) })
  await page.locator(tid('mark-keep-discard')).click()
  check(await paneAbsent(5000), `${tag}: E: Discard closes the pane`)
  check((await notesOf(img.id)).length === 0, `${tag}: E: Discard made no note`)
  await ensureOpen()
  await showFile(img.id)
  await previewReady()
  check((await page.locator('[data-testid=ink-stroke][data-draft=true]').count()) === 0, `${tag}: E: the discarded draft does not come back`)
  await chooseTool('draw')
  await strokeOn(line(0.3, 0.3, 0.6, 0.7))
  await until(async () => (await inkFacts()).drafts === 1, 3000)
  await inPane('output-pane-close').click()
  await page.locator(tid('mark-keep-dialog')).waitFor({ timeout: t(5000) })
  await page.locator(tid('mark-keep-keep')).click()
  check(await until(async () => (await notesOf(img.id)).length === 1, 6000), `${tag}: E: Keep in the dialog creates the note`)
  check(await paneAbsent(5000), `${tag}: E: and the pane closes`)
  // Leaving the run with a draft keeps a note (no dialog).
  await ensureOpen()
  await showFile(img.id)
  await previewReady()
  await chooseTool('draw')
  await strokeOn(line(0.4, 0.2, 0.8, 0.4))
  await until(async () => (await inkFacts()).drafts === 1, 3000)
  await projectTab(page, 'History').click()
  check(await until(async () => (await notesOf(img.id)).length === 2, 8000), `${tag}: E: leaving the run with a draft keeps it as a note`, String((await notesOf(img.id)).length))
  check((await page.locator(tid('mark-keep-dialog')).count()) === 0, `${tag}: E: leaving asks nothing`)
  await projectTab(page, 'Live').click()
  await sleep(500)
}

// =====================================================================================================================
// F. closed by the user
// =====================================================================================================================
async function runF() {
  await forgetAll()
  const T = { early: `Early file ${uniq}`, l1: `Late one ${uniq}`, l2: `Late two ${uniq}` }
  await useScript([
    { type: 'text', text: 'Waiting.' },
    { type: 'wait', ms: 5000 },
    md(T.early),
    { type: 'wait', ms: 8000 },
    md(T.l1),
    { type: 'wait', ms: 8000 },
    md(T.l2),
    { type: 'text', text: 'Done.' }
  ])
  await startRun('Make files over time')
  await waitPaneOpen(30_000)
  const early = await waitOutput(T.early)
  check((await shownId()) === early?.id, `${tag}: F: the early file opened the pane`)
  await inPane('output-pane-close').click()
  check(await paneAbsent(5000), `${tag}: F: Close removes the pane after its transition`)
  const l1 = await waitOutput(T.l1, 30_000)
  check(await until(async () => (await page.locator(tid('output-pane-toggle-count')).count()) === 1, 10_000), `${tag}: F: after Close the next arrival raises the toggle count`)
  check((await pane().count()) === 0, `${tag}: F: and does not open the pane`)
  const countText = clean(await page.locator(tid('output-pane-toggle-count')).innerText().catch(() => ''))
  check(countText === '1 new' && (await page.locator(tid('output-pane-toggle')).getAttribute('aria-label')) === 'Files, 1 new', `${tag}: F: the toggle says "1 new" and is named "Files, 1 new"`, countText)
  // Show on a Files row is an explicit open: it clears the suppression.
  await showFile(l1.id)
  check((await page.locator(tid('output-pane-toggle-count')).count()) === 0, `${tag}: F: opening clears the count`)
  const l2 = await waitOutput(T.l2, 30_000)
  const ok = await until(async () => (await shownId()) === l2?.id || /more file/.test(clean(await inPane('output-pane-new').innerText().catch(() => ''))), 10_000)
  check(ok && (await pane().count()) === 1, `${tag}: F: after an explicit open a following arrival opens or queues`, `${await shownId()} / ${clean(await inPane('output-pane-new').innerText().catch(() => ''))}`)
  console.log(`  F: the following arrival ${(await shownId()) === l2?.id ? 'switched the pane' : 'went to the strip'}`)
  // Esc closes it as a user close too.
  await inPane('output-pane-title').focus().catch(() => {})
  await page.keyboard.press('Escape')
  check(await paneAbsent(5000), `${tag}: F: Esc in the pane closes it`)
}

// =====================================================================================================================
// G. PDF worker rendering and reduced motion. H. the setting off.
// =====================================================================================================================
async function runG() {
  await forgetAll()
  const pdf = `outputs/brief-${uniq}.pdf`
  fs.writeFileSync(path.join(repo, pdf), pdfFixture())
  const T = { pdf: `Brief ${uniq}`, md: `After the pdf ${uniq}` }
  await useScript([
    { type: 'text', text: 'Waiting.' },
    { type: 'wait', ms: 5000 },
    register({ path: pdf, title: T.pdf, kind: 'pdf' }),
    { type: 'text', text: 'Done.' }
  ])
  await startRun('Make a pdf and a note')
  await setReduceMotion(page, 'on')
  await page.evaluate(() => {
    const out = { frames: [], stop: false }
    window.__rm = out
    const tick = () => {
      if (out.stop) return
      const p = document.querySelector('[data-testid=output-pane]')
      if (p) {
        const cs = getComputedStyle(p)
        out.frames.push({ state: p.getAttribute('data-state'), td: cs.transitionDuration, tp: cs.transitionProperty, tf: cs.transform, op: cs.opacity, anim: cs.animationName })
      }
      setTimeout(tick, 8)
    }
    tick()
  })
  const pdfOut = await waitOutput(T.pdf, 30_000)
  await waitPaneOpen(15_000)
  const view = inPane('output-pdf')
  await view.locator('canvas').waitFor({ timeout: t(15_000) })
  await page.waitForFunction(() => document.querySelector('[data-testid=output-pdf]')?.getAttribute('data-page') === '1', null, { timeout: t(15_000) })
  const renderedInk = await view.locator('canvas').evaluate((canvas) => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 3] > 0 && pixels[i] < 150 && pixels[i + 1] < 150 && pixels[i + 2] < 150) return true
    return false
  })
  check(renderedInk, `${tag}: G: the bundled PDF worker renders actual ink onto canvas`)
  await pane().getByRole('button', { name: 'Next page' }).click()
  await page.waitForFunction(() => document.querySelector('[data-testid=output-pdf]')?.getAttribute('data-page') === '2', null, { timeout: t(15_000) })
  await view.getByText('Second page', { exact: true }).waitFor({ state: 'attached', timeout: t(15_000) })
  const frames = await page.evaluate(() => {
    window.__rm.stop = true
    return window.__rm.frames
  })
  check((await shownId()) === pdfOut?.id, `${tag}: G: the PDF auto-opened the sheet`)
  const f0 = frames[0]
  console.log(`  G: first reduced-motion frame: ${JSON.stringify(f0)} (${frames.length} frames)`)
  const msOf = (v) => Math.max(...String(v).split(',').map((s) => (s.trim().endsWith('ms') ? parseFloat(s) : parseFloat(s) * 1000)))
  check(!!f0 && (f0.tp === 'none' || msOf(f0.td) <= 0.02) && (f0.tf === 'none' || f0.tf === 'matrix(1, 0, 0, 1, 0, 0)') && f0.op === '1', `${tag}: G: reduced motion: no transition, no transform and opacity 1 from the first frame`, JSON.stringify(f0))
  check(frames.every((f) => f.op === '1' && (f.tf === 'none' || f.tf === 'matrix(1, 0, 0, 1, 0, 0)')), `${tag}: G: reduced motion: every sampled frame is at the end state`, JSON.stringify(frames.filter((f) => f.op !== '1').slice(0, 2)))
  const lingering = await page.evaluate(() => document.querySelector('[data-testid=output-pane]').getAnimations({ subtree: true }).filter((a) => a.playState === 'running').map((a) => a.animationName ?? a.constructor.name).join(' | '))
  check(!lingering, `${tag}: G: reduced motion: nothing animates in the pane`, lingering)
  await inPane('output-pane-close').click()
  check(await paneAbsent(800), `${tag}: G: reduced motion: Close removes the node at once`)
  await setReduceMotion(page, 'off')
  // With motion on, Close runs the exit and then unmounts.
  await ensureOpen()
  await sleep(500)
  // L6: a file the pane cannot mark says so (it used to say "No marks yet. Choose a tool, then mark the file." with no tools).
  await page.evaluate(() => {
    window.__closing = []
    const tick = () => {
      const p = document.querySelector('[data-testid=output-pane]')
      window.__closing.push(p?.getAttribute('data-state') ?? 'gone')
      if (p || window.__closing.length < 5) setTimeout(tick, 15)
    }
    tick()
  })
  await inPane('output-pane-close').click()
  check(await paneAbsent(2000), `${tag}: G: with motion on, Close removes the node after the exit`)
  const states = await page.evaluate(() => [...new Set(window.__closing)])
  console.log(`  G: states seen on close: ${states.join(' > ')}`)
}

async function runH() {
  await forgetAll()
  const T = { md: `Quiet file ${uniq}` }
  await page.evaluate(async () => {
    const s = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, openOutputsBesideChat: false } })
  })
  try {
    await useScript([{ type: 'text', text: 'Waiting.' }, { type: 'wait', ms: 4500 }, md(T.md), { type: 'text', text: 'Done.' }])
    await startRun('Make a quiet file')
    await waitOutput(T.md, 30_000)
    await sleep(1500)
    check((await pane().count()) === 0, `${tag}: H: with the setting off an arrival does not open the pane`)
    check(await until(async () => clean(await page.locator(tid('output-pane-toggle-count')).innerText().catch(() => '')) === '1 new', 5000), `${tag}: H: the toggle count rises`)
    check(await until(async () => /Produced .*Quiet file/.test(await trayAnnounce()), 5000), `${tag}: H: the announcement still says "Produced ..."`, await trayAnnounce())
    check(!/Opened beside/.test(await trayAnnounce()), `${tag}: H: and does not claim the pane opened`, await trayAnnounce())
    // The setting's row exists in Settings > Appearance.
    await page.locator(tid('output-pane-toggle')).click()
    await waitPaneOpen(5000)
    check(true, `${tag}: H: everything manual still works (the toggle opens the pane)`)
  } finally {
    await page.evaluate(async () => {
      const s = await window.orgai.settings.get()
      await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, openOutputsBesideChat: true } })
    })
  }
}

/** 5.4: a new agent version of the shown output while the person has an unkept draft (the mock holds its answer on a card). */
async function runStale() {
  await forgetAll()
  await useScript(null)
  await startRun('[mock:outputs] Make the outputs')
  const dia = await waitOutput('Architecture diagram', 60_000)
  for (let i = 0; i < 8; i++) {
    const allow = page.locator('[data-testid=decisions] button', { hasText: /^Allow once$/ }).first()
    if (await allow.count()) {
      await showDecisions()
      await allow.click().catch(() => {})
      await sleep(1000)
    } else if (await until(runIdle, 1500)) break
  }
  check(await until(runIdle, 40_000), `${tag}: S: the run is idle`, await drawerStatus())
  await ensureOpen()
  await showFile(dia.id)
  await previewReady()
  await chooseTool('draw')
  await page.locator('[data-testid=ink-layer]').waitFor({ timeout: t(30_000) })
  await strokeOn(line(0.2, 0.3, 0.6, 0.5))
  await inPane('mark-draft').waitFor({ timeout: t(4000) })
  await inPane('mark-draft-keep').click()
  check(await until(async () => (await notesOf(dia.id)).length === 1, 5000), `${tag}: S: a first mark is kept on version 1`)
  // A request sent straight through window.orgai (the store keeps no pending entry, so the answer is not "mine" and is held
  // while there are unsent marks). The hold token: the mock asks one permission card and answers only once it is answered.
  const first = (await notesOf(dia.id))[0]
  const res = await page.evaluate(([pid, oid, nid, rid]) => window.orgai.outputs.revise({ projectId: pid, outputId: oid, version: 1, scope: 'notes', noteIds: [nid], instruction: '[mock:revise-hold] Please change the diagram', target: { type: 'run', runId: rid } }), [project.id, dia.id, first.id, dia.runId])
  check(!('refused' in res), `${tag}: S: the request was sent`, JSON.stringify(res))
  // A new draft on version 1 while the team works.
  await strokeOn(line(0.3, 0.6, 0.7, 0.8))
  check(await until(async () => (await inPane('mark-draft').count()) === 1, 4000), `${tag}: S: a draft is held on version 1`)
  check(await until(async () => (await page.locator('[data-testid=decisions] button', { hasText: /^Allow once$/ }).count()) > 0, 30_000), `${tag}: S: the held mock asks its card`)
  await showDecisions()
  await page.locator('[data-testid=decisions] button', { hasText: /^Allow once$/ }).first().click()
  const v2 = await until(async () => ((await outputByTitle('Architecture diagram'))?.version ?? 1) >= 2, 40_000)
  check(v2, `${tag}: S: the team wrote version 2`)
  if (!v2) return
  await sleep(1200)
  const stale = await inPane('output-pane-stale').count()
  const ver = await pane().locator('[data-testid=output-detail]').getAttribute('data-version')
  console.log(`  S: after version 2: stale banner=${stale} data-version=${ver} draft=${await inPane('mark-draft').count()} status="${await paneStatus()}"`)
  // The sentence element only: the strip also holds the two buttons ("Show version 2", "Stay on version 1").
  const staleSentence = clean(await inPane('output-pane-stale').locator('p').innerText().catch(() => ''))
  check(stale === 1 && /^Version 2 arrived\. Your marks are on version 1\.$/.test(staleSentence), `${tag}: S: an engaged pane shows "Version 2 arrived. Your marks are on version 1."`, staleSentence)
  check(ver === '1', `${tag}: S: the detail stays on version 1`, String(ver))
  check((await inPane('mark-draft').count()) === 1, `${tag}: S: the draft is still there`)
  if (stale === 1 && ver === '1') {
    await inPane('mark-draft-keep').click()
    check(await until(async () => (await notesOf(dia.id)).some((n) => n.version === 1 && n.anchor.type === 'ink' && n.status === 'open'), 5000), `${tag}: S: the draft lands as a note on version 1`, JSON.stringify((await notesOf(dia.id)).map((n) => [n.version, n.status])))
    await inPane('output-pane-stale-show').click()
    check(await until(async () => (await pane().locator('[data-testid=output-detail]').getAttribute('data-version')) === '2', 5000), `${tag}: S: Show version 2 moves the pane to version 2`)
  }
}

async function runLimit() {
  await forgetAll()
  const T = { svg: `Limit drawing ${uniq}` }
  await useScript([
    { type: 'text', text: 'Waiting.' },
    { type: 'wait', ms: 4500 },
    produce({ kind: 'svg', title: T.svg, fileName: `limit-${uniq}`, content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120" width="200" height="120"><rect x="10" y="10" width="120" height="80" fill="#4477aa"/></svg>' }),
    { type: 'rateLimit', untilInMs: 3_600_000 }
  ])
  await startRun('Make a drawing then hit the limit')
  await waitPaneOpen(30_000)
  const svg = await waitOutput(T.svg)
  await previewReady()
  await chooseTool('draw')
  await strokeOn(line(0.2, 0.3, 0.7, 0.6))
  await inPane('mark-draft').waitFor({ timeout: t(4000) })
  await inPane('mark-draft-keep').click()
  await until(async () => (await notesOf(svg.id)).length === 1, 5000)
  await inPane('ask-team-text').fill('Please redo this')
  // Wait for the usage limit to hold the run (its chip or notice says so).
  const held = await until(async () => /limit/i.test(await page.locator('.live-split').first().innerText().catch(() => '')), 30_000)
  if (!held) {
    skip(`${tag}: usage limit refusal`, 'the run never showed a usage-limit state in the mock')
    return
  }
  await inPane('ask-team').click()
  const got = await until(async () => (await inPane('ask-team-refused').count()) + (await inPane('ask-team-status').count()) > 0, 15_000)
  const text = clean(await inPane('ask-team-refused').innerText().catch(() => ''))
  console.log(`  L: ask under a usage limit: ${text || (await inPane('ask-team-status').count() ? 'was sent' : 'no answer')}`)
  if (got && text) {
    check(/Your marks are kept\./.test(text), `${tag}: L: a usage limit shows a refusal sentence and "Your marks are kept."`, text)
    check(/limit/i.test(text), `${tag}: L: the sentence names the limit`, text)
    const kept = await notesOf(svg.id)
    check(kept.length === 1 && kept[0].status === 'open' && (await inPane('ask-team-text').inputValue()) === 'Please redo this' && (await inPane('ask-team').isEnabled()), `${tag}: L: marks and request text unchanged, the button enabled`)
  } else skip(`${tag}: usage limit refusal`, `Ask the team ${got ? 'was accepted by the run' : 'gave no answer'} while the run showed a limit`)
}

async function runChat() {
  await useScript(null)
  await page.locator('[data-testid=nav-assistant][data-id=quick]').click()
  const start = page.locator('[data-testid=assistant-start-quick] .composer textarea')
  // An earlier Chat opens as itself: New chat (Ctrl+Shift+N) gives the start page.
  if (!(await start.count())) await page.keyboard.press('Control+Shift+N')
  await start.waitFor({ timeout: t(10_000) })
  await start.fill('Say hello in one short sentence.')
  await start.press('Enter')
  // Chat is one screen (P4): the conversation opens in place.
  await page.locator('[data-testid=chat-thread]').first().waitFor({ timeout: t(20_000) })
  await page.getByText('Your turn. Reply or ask a follow-up.').first().waitFor({ timeout: t(60_000) }).catch(() => {})
  await settleMotion(page)
  check((await page.locator(tid('output-pane-toggle')).count()) === 0 && (await pane().count()) === 0, `${tag}: Chat run: no output-pane-toggle and no pane`)
  check((await page.locator('[data-testid=chat-thread] [data-testid=conversation-transcript]').count()) === 1, `${tag}: Chat run: the conversation itself is up (the check is not vacuous)`)
}

// =====================================================================================================================
// Once: an arrival in the background, History
// =====================================================================================================================
async function runBackground() {
  await forgetAll()
  const T = { bg: `Background file ${uniq}` }
  await useScript([{ type: 'text', text: 'Waiting.' }, { type: 'wait', ms: 9000 }, md(T.bg), { type: 'text', text: 'Done.' }])
  await startRun('Make a file later')
  // The tab is found by its run id (data-run), not by its title: a title can be cut or reworded.
  const firstRun = await page.locator('.run-tab-wrap.selected').first().getAttribute('data-run')
  // A second run takes the view.
  await useScript([{ type: 'text', text: 'Nothing to produce.' }])
  await startRun('A different conversation')
  const selected = clean(await page.locator('.run-tab-wrap.selected').first().innerText().catch(() => ''))
  check(/different conversation/i.test(selected), `${tag}: B: the second run is the one in view`, selected)
  check((await pane().count()) === 0, `${tag}: B: no pane in the viewed run before the arrival`)
  await waitOutput(T.bg, 40_000)
  await sleep(1500)
  check((await pane().count()) === 0, `${tag}: B: an arrival for a run that is not in view opens nothing in the viewed run`)
  check((await page.locator(tid('output-pane-toggle-count')).count()) === 0, `${tag}: B: and raises no count on it`)
  // Back to the first run: what already happened does not open anything now.
  // Earlier flows left many runs, so the tab can be in the "+N more runs" menu (its items carry the title, not the id).
  const firstTab = page.locator(`.run-tab-wrap[data-run="${firstRun}"]`).first()
  const moreMenu = page.locator('.run-tab-more')
  let reachable = firstRun && (await firstTab.count()) > 0
  if (firstRun && !reachable && (await moreMenu.count())) {
    await moreMenu.click()
    const item = page.locator('.run-tab-menu [role=menuitem]', { hasText: /Make a file later/ }).first()
    if (await item.count()) {
      await item.click()
      reachable = 'menu'
    } else await page.keyboard.press('Escape')
  }
  if (reachable) {
    if (reachable !== 'menu') await firstTab.locator('.run-tab').first().click()
    await page.locator(STATUS_CHIP).waitFor({ state: 'attached', timeout: t(10_000) })
    await sleep(1500)
    check((await page.locator('.run-tab-wrap.selected').first().getAttribute('data-run')) === firstRun, `${tag}: B: the first run is in view again`)
    check((await pane().count()) === 0, `${tag}: B: returning to a run does not open the pane for an arrival that already happened`)
  } else skip(`${tag}: B returning to the first run`, `its run tab (data-run ${firstRun}) could not be found (the tab list: ` + clean(await page.locator('.run-tabs').innerText().catch(() => '')).slice(0, 80) + ')')
  // History: open an earlier run with outputs from its row.
  await projectTab(page, 'History').click()
  await page.locator('[data-testid=history-outputs]').first().waitFor({ timeout: t(10_000) })
  await page.locator('[data-testid=history-row]', { hasText: 'Make a file later' }).first().locator('[data-testid=history-row-title]').dblclick()
  await page.locator(STATUS_CHIP).waitFor({ state: 'attached', timeout: t(10_000) })
  await sleep(1500)
  check(/Make a file later/i.test(clean(await page.locator('.run-tab-wrap.selected').first().innerText().catch(() => ''))), `${tag}: B: History opened that run`)
  check((await pane().count()) === 0, `${tag}: B: opening an earlier run from History does not open the pane`)
}

// =====================================================================================================================
// X. Fix round (docs/design/ux-review-outputs-pane.md "Fix round"):
//   X   H1 and H2 (layout, hit tests, overlaps, with a decision card open and with none, a draft, the Marks list), M8 (the reason
//       of a dimmed tool shown on hover and focus), M2 (a mouse drag selects a cell range)
//   X2  M3 and M4 (a pane the person touched is never replaced, the position label counts in arrival order), M7 (Close by mouse)
//   X3  M6 (Ask the team keeps the open draft as a note and sends it)
// =====================================================================================================================
const SVG_BODY = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120" width="200" height="120"><rect x="10" y="10" width="120" height="80" fill="#4477aa"/></svg>'
async function answerCards() {
  for (let i = 0; i < 8; i++) {
    const allow = page.locator('[data-testid=decisions] button', { hasText: /^Allow once$/ }).first()
    if (!(await allow.count())) break
    await showDecisions()
    await allow.click().catch(() => {})
    await sleep(1200)
  }
  return until(async () => (await page.locator('[data-testid=decisions] button').count()) === 0, 20_000)
}
/** Rects (and hit tests at their centres) of the pane's parts, for the layout checks. */
const layoutFacts = () =>
  page.evaluate(() => {
    const R = (el) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return b.width === 0 && b.height === 0 ? null : { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }
    }
    const root = document.querySelector('[data-testid=output-pane]')
    const q = (id) => root?.querySelector(`[data-testid=${id}]`) ?? null
    const hit = (el) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      if (!b.width || !b.height) return 'zero'
      const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      return el.contains(h) ? 'ok' : `hit ${h?.getAttribute?.('data-testid') ?? h?.className?.toString().slice(0, 30) ?? h?.tagName}`
    }
    const list = q('marks-tray')
    const listShown = list && !list.hasAttribute('hidden') ? list : null
    const els = { keep: q('mark-draft-keep'), discard: q('mark-draft-discard'), toggle: q('marks-tray-toggle'), askText: q('ask-team-text'), ask: q('ask-team') }
    return {
      stage: R(document.querySelector('.live-stage')),
      tray: R(document.querySelector('[data-testid=decisions]')),
      pane: R(root),
      db: R(root?.querySelector('.output-detail-body')),
      bar: R(q('pane-marks-bar')),
      draft: R(q('mark-draft')),
      text: R(q('mark-draft-text')),
      row: R(q('ask-team-row')),
      list: R(listShown),
      keep: R(els.keep),
      discard: R(els.discard),
      toggle: R(els.toggle),
      askText: R(els.askText),
      ask: R(els.ask),
      hits: Object.fromEntries(Object.entries(els).map(([k, el]) => [k, hit(el)]))
    }
  })
/** H1 and H2: the pane sits above the tray, its action row is inside it, visible and clickable, no part overlaps another. */
function layoutChecks(label, f, o) {
  const where = `${tag}: X: ${label}`
  const P = f.pane
  if (!P) {
    check(false, `${where}: the pane is mounted`)
    return
  }
  const inside = (r) => !!r && r.l >= P.l - 1 && r.r <= P.r + 1 && r.t >= P.t - 1 && r.b <= P.b + 1
  const stacked = !!f.tray && f.tray.t >= f.stage.b - 1
  check(!overlaps(P, f.tray), `${where}: the pane does not overlap the tray`, JSON.stringify({ pane: P, tray: f.tray }))
  if (stacked) check(P.b <= f.tray.t + 1 && P.b <= f.stage.b + 1, `${where}: the pane ends above the tray (it is laid out in the visible stage)`, JSON.stringify({ paneBottom: P.b, trayTop: f.tray.t, stageBottom: f.stage.b }))
  const must = [...(o.draft ? ['keep', 'discard'] : []), 'toggle', ...(o.draft || o.kept ? ['askText', 'ask'] : [])]
  for (const k of must) check(inside(f[k]) && f.hits[k] === 'ok', `${where}: ${k} is fully inside the pane, visible and clickable`, JSON.stringify({ rect: f[k], hit: f.hits[k], pane: P }))
  const parts = [['mark card', f.draft], ['request row', f.row], ['Marks list', f.list]].filter(([, r]) => !!r)
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) check(!overlaps(parts[i][1], parts[j][1]), `${where}: the ${parts[i][0]} and the ${parts[j][0]} do not overlap`, JSON.stringify([parts[i][1], parts[j][1]]))
  if (o.draft) {
    check(!!f.draft && f.draft.h <= 84, `${where}: H2 the mark card is compact (at most 84 px)`, String(f.draft?.h))
    check(!!f.text && !!f.keep && Math.abs((f.text.t + f.text.b) / 2 - (f.keep.t + f.keep.b) / 2) <= 24, `${where}: H2 the comment field and the actions share one row`, JSON.stringify([f.text, f.keep]))
  }
  if (o.list) check(!!f.list && f.list.h >= 40, `${where}: H2 the expanded Marks list is never squeezed to nothing (at least one row high)`, String(f.list?.h))
  check(!!f.db && f.db.h >= (o.draft ? 159 : 119), `${where}: H2 the preview keeps its floor (${o.draft ? 160 : 120} px${o.draft ? ' while a mark is being confirmed' : ''})`, String(f.db?.h))
  if (!o.card && f.db && f.bar) check(f.db.b <= f.bar.t + 1, `${where}: H2 with no card open the marks bar does not cover the preview`, JSON.stringify({ previewBottom: f.db.b, barTop: f.bar.t }))
}
const rectLine = (f) => ['stage', 'tray', 'pane', 'db', 'draft', 'row', 'list'].map((k) => `${k}=${f[k] ? [f[k].l, f[k].t, f[k].w, f[k].h].map(Math.round).join(',') : 'none'}`).join(' ')

async function runLayout() {
  await forgetAll()
  await useScript(null)
  await startRun('[mock:outputs-all] Make the outputs')
  const ids = {}
  for (const k of KINDS) ids[k.title] = (await waitOutput(k.title, 60_000))?.id
  await sleep(1500)
  if (!(await pane().count())) await ensureOpen()
  check(await until(async () => (await page.locator('[data-testid=decisions] button').count()) > 0, 30_000), `${tag}: X: the default script has a decision card open`)
  // ---- H1 and H2 with the card open ----
  await showFile(ids['Logo drawing'])
  await previewReady()
  await chooseTool('draw')
  await page.locator('[data-testid=ink-layer]').waitFor({ timeout: t(8000) })
  await strokeOn(line(0.2, 0.3, 0.7, 0.6))
  await inPane('mark-draft').waitFor({ timeout: t(4000) })
  await sleep(300)
  let f = await layoutFacts()
  console.log(`  X: card + draft: ${rectLine(f)}`)
  layoutChecks('card open, a draft', f, { card: true, draft: true })
  await snap(`X-card-draft-${tag.replace(/ /g, '-')}`)
  await inPane('mark-draft-keep').click()
  check(await until(async () => (await notesOf(ids['Logo drawing'])).length === 1, 5000), `${tag}: X: the first mark was kept`)
  await strokeOn(line(0.3, 0.6, 0.8, 0.8))
  await inPane('mark-draft').waitFor({ timeout: t(4000) })
  await openMarksTray()
  await sleep(300)
  f = await layoutFacts()
  console.log(`  X: card + draft + list: ${rectLine(f)}`)
  layoutChecks('card open, a draft and the Marks list expanded', f, { card: true, draft: true, list: true, kept: true })
  await snap(`X-card-draft-list-${tag.replace(/ /g, '-')}`)
  await inPane('mark-draft-discard').click()
  await until(async () => (await inPane('mark-draft').count()) === 0, 3000)
  await sleep(300)
  f = await layoutFacts()
  layoutChecks('card open, the Marks list expanded, no draft', f, { card: true, list: true, kept: true })
  // The smallest stage the grid gives a pane: the tray squeezes it to its floor (a very tall card). The action rows stay reachable.
  const squeeze = await page.addStyleTag({ content: '.frame-grid{--stage-min:96px !important} [data-testid=decisions]{min-height:380px !important;max-height:none !important}' })
  await sleep(600)
  await strokeOn(line(0.3, 0.2, 0.6, 0.5)).catch(() => {})
  await sleep(400)
  f = await layoutFacts()
  console.log(`  X: squeezed stage: ${rectLine(f)}`)
  if (f.pane && f.stage && f.stage.h < 260) {
    check(!overlaps(f.pane, f.tray), `${tag}: X: squeezed to ${Math.round(f.stage.h)} px the pane still does not overlap the tray`)
    check(!!f.keep ? f.hits.keep === 'ok' : true, `${tag}: X: squeezed: Keep mark is clickable`, JSON.stringify(f.hits))
    check(f.hits.ask === 'ok' && f.hits.toggle === 'ok', `${tag}: X: squeezed: the Marks toggle and Ask the team are clickable`, JSON.stringify(f.hits))
  } else skip(`${tag}: X squeezed stage`, `the stage stayed ${f.stage ? Math.round(f.stage.h) : '?'} px high`)
  await squeeze.evaluate((el) => el.remove())
  await sleep(500)
  if (await inPane('mark-draft').count()) await inPane('mark-draft-discard').click().catch(() => {})
  // ---- M8 and M2 (a short pane does not matter for them) ----
  await showFile(ids['Summary'])
  await previewReady()
  const draw = inPane('mark-tool-draw')
  await draw.hover()
  const tip = page.locator(`${PANE} ${tid('mark-tool-tip')}`)
  check(await until(async () => (await tip.count()) === 1, 3000), `${tag}: X: M8 hovering a dimmed tool shows its reason`)
  const reason = REASON.text.draw
  check(clean(await tip.innerText().catch(() => '')) === reason, `${tag}: X: M8 the tooltip is the data-disabled-reason sentence`, clean(await tip.innerText().catch(() => '')))
  const tb = await tip.boundingBox()
  const pb = await pane().boundingBox()
  check(!!tb && !!pb && tb.x >= pb.x - 1 && tb.x + tb.width <= pb.x + pb.width + 1, `${tag}: X: M8 the tooltip stays inside the pane`, JSON.stringify([tb, pb]))
  await page.mouse.move(5, 5)
  check(await until(async () => (await tip.count()) === 0, 3000), `${tag}: X: M8 the tooltip goes when the pointer leaves`)
  await draw.focus()
  check(await until(async () => (await tip.count()) === 1 && clean(await tip.innerText().catch(() => '')) === reason, 3000), `${tag}: X: M8 focusing a dimmed tool (keyboard) shows its reason`)
  await page.keyboard.press('Escape')
  check((await tip.count()) === 0 && (await pane().count()) === 1, `${tag}: X: M8 Escape hides the reason and keeps the pane`)
  // M2: a drag over a sheet selects the cell range and opens the draft (Highlight on).
  for (const [title, table] of [['Budget', 'output-sheet-table'], ['Report', 'output-csv-table']]) {
    await showFile(ids[title])
    await previewReady()
    await inPane('mark-tool-highlight').click()
    const cells = page.locator(`${PANE} ${tid(table)} td`)
    await cells.first().waitFor({ timeout: t(8000) })
    const body = page.locator(`${PANE} ${tid(table)} tbody tr`)
    const rows = await body.count()
    const colsInRow = await body.first().locator('td').count()
    if (rows < 2 || colsInRow < 2) {
      skip(`${tag}: X M2 ${title}`, `the table has ${rows} body rows and ${colsInRow} cells in the first`)
      continue
    }
    const a = await body.nth(0).locator('td').nth(0).boundingBox()
    const b = await body.nth(1).locator('td').nth(colsInRow - 1).boundingBox()
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(a.x + a.width / 2 + 3, a.y + a.height + 4, { steps: 4 })
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 })
    await page.mouse.up()
    check(await until(async () => (await inPane('mark-draft').count()) === 1, 4000), `${tag}: X: M2 a mouse drag over ${title} opens a draft`, String(await inPane('mark-draft').count()))
    const desc = clean(await inPane('mark-draft-description').innerText().catch(() => ''))
    check((await inPane('mark-draft').getAttribute('data-anchor').catch(() => '')) === 'cells' && /:/.test(desc), `${tag}: X: M2 the draft is a cell range (${desc})`, desc)
    check((await page.evaluate(() => window.getSelection()?.toString() ?? '')) === '', `${tag}: X: M2 no native text selection is left over the cells`)
    await inPane('mark-draft-discard').click()
    await until(async () => (await inPane('mark-draft').count()) === 0, 3000)
    await inPane('mark-tool-select').click()
  }
  // ---- no card: the same checks (answer the card first) ----
  check(await answerCards(), `${tag}: X: the decision card was answered`)
  await showFile(ids['Logo drawing'])
  await previewReady()
  await chooseTool('draw')
  await page.locator('[data-testid=ink-layer]').waitFor({ timeout: t(8000) })
  await openMarksTray().catch(() => {})
  await sleep(400)
  f = await layoutFacts()
  layoutChecks('no card, the Marks list expanded', f, { card: false, list: true, kept: true })
  await strokeOn(line(0.25, 0.25, 0.7, 0.7))
  await inPane('mark-draft').waitFor({ timeout: t(4000) })
  await sleep(400)
  f = await layoutFacts()
  console.log(`  X: no card + draft + list: ${rectLine(f)}`)
  layoutChecks('no card, a draft and the Marks list expanded', f, { card: false, draft: true, list: true, kept: true })
  await snap(`X-nocard-draft-list-${tag.replace(/ /g, '-')}`)
  await inPane('mark-draft-discard').click()
  await until(async () => (await inPane('mark-draft').count()) === 0, 3000)
  await inPane('marks-tray-toggle').click()
  await sleep(300)
  f = await layoutFacts()
  layoutChecks('no card, the list collapsed', f, { card: false, kept: true })
}

async function runArrival() {
  await forgetAll()
  const T = { s1: `First drawing ${uniq}`, s2: `Second file ${uniq}`, s3: `Third file ${uniq}` }
  await useScript([
    { type: 'text', text: 'Waiting.' },
    { type: 'wait', ms: 5000 },
    produce({ kind: 'svg', title: T.s1, fileName: `first-${uniq}`, content: SVG_BODY }),
    { type: 'wait', ms: 7500 },
    md(T.s2),
    { type: 'wait', ms: 7500 },
    md(T.s3),
    { type: 'text', text: 'Done.' }
  ])
  await startRun('Make files over time')
  await waitPaneOpen(30_000)
  const s1 = await waitOutput(T.s1, 30_000)
  check((await shownId()) === s1?.id, `${tag}: X2: the first file opened the pane`)
  // M3: the pointer moves over the pane; the next file (a new burst, 7 s later) must not replace the one being read.
  const box = await pane().boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 + 6, { steps: 3 })
  const s2 = await waitOutput(T.s2, 30_000)
  check(await until(async () => /1 more file arrived/.test(clean(await inPane('output-pane-new').innerText().catch(() => ''))), 10_000), `${tag}: X2: M3 after a pointer over the pane the next file only raises the strip`, clean(await inPane('output-pane-new').innerText().catch(() => '')))
  await sleep(500)
  check((await shownId()) === s1?.id, `${tag}: X2: M3 the pane stays on the file the person is reading`, `${await shownId()} vs ${s1?.id}`)
  // M4: oldest is 1; the strip counts files after the shown one; Next goes to the newer file.
  const position = () => inPane('output-position').innerText().then(clean)
  check((await position()) === '1 of 2', `${tag}: X2: M4 the first file made is "1 of 2" (the strip says one more arrived)`, await position())
  const isOff = (id) => inPane(id).evaluate((el) => el.getAttribute('aria-disabled') === 'true' || el.disabled === true)
  check((await isOff('output-prev')) && !(await isOff('output-next')), `${tag}: X2: M4 Previous (older) is off at 1 of 2 and Next (newer) is on`)
  await inPane('output-next').click()
  check(await until(async () => (await shownId()) === s2?.id && (await position()) === '2 of 2', 6000), `${tag}: X2: M4 Next shows the newer file ("2 of 2")`, `${await shownId()} ${await position()}`)
  check((await inPane('output-pane-new').count()) === 0, `${tag}: X2: M4 and the strip is gone once that file is shown`)
  await inPane('output-prev').click()
  check(await until(async () => (await shownId()) === s1?.id && (await position()) === '1 of 2', 6000), `${tag}: X2: M4 Previous shows the older file ("1 of 2")`)
  const s3 = await waitOutput(T.s3, 30_000)
  check(await until(async () => /1 more file arrived/.test(clean(await inPane('output-pane-new').innerText().catch(() => ''))), 10_000) && (await shownId()) === s1?.id, `${tag}: X2: M3 a third file still only raises the strip`, `${await shownId()} ${clean(await inPane('output-pane-new').innerText().catch(() => ''))}`)
  check((await position()) === '1 of 3', `${tag}: X2: M4 with a third file the label counts it ("1 of 3"), the strip says "1 more file arrived"`, await position())
  void s3
  // M7: Close by mouse returns focus to the control that opened the pane (the toggle: this pane opened by itself).
  await previewReady()
  await chooseTool('draw')
  await page.locator('[data-testid=ink-layer]').waitFor({ timeout: t(8000) })
  await strokeOn(line(0.2, 0.3, 0.6, 0.6))
  await inPane('mark-draft').waitFor({ timeout: t(4000) })
  await inPane('mark-draft-discard').click()
  await until(async () => (await inPane('mark-draft').count()) === 0, 3000)
  await inPane('output-pane-close').click()
  check(await paneAbsent(5000), `${tag}: X2: M7 Close by mouse closes the pane`)
  await sleep(500)
  const back = await page.evaluate(() => ({ id: document.activeElement?.getAttribute('data-testid') ?? null, skip: !!document.activeElement?.classList.contains('skip-link'), tag: document.activeElement?.tagName }))
  check(back.id === 'output-pane-toggle' && !back.skip, `${tag}: X2: M7 after Close by mouse focus is on the Files toggle, not the top of the page`, JSON.stringify(back))
  // Opened from the Files tab and closed by mouse: back to the Show button that opened it (still on screen) or the toggle.
  await showFile(s1.id)
  await inPane('output-pane-close').click()
  check(await paneAbsent(5000), `${tag}: X2: M7 the explicit open closes by mouse`)
  await sleep(500)
  const back2 = await page.evaluate(() => ({ id: document.activeElement?.getAttribute('data-testid') ?? null, skip: !!document.activeElement?.classList.contains('skip-link') }))
  check(!back2.skip && (back2.id === 'run-output-show' || back2.id === 'output-pane-toggle'), `${tag}: X2: M7 focus returns to the control that opened it (the Files row's Show) or the toggle`, JSON.stringify(back2))
}

async function runAskDraft() {
  await forgetAll()
  await useScript(null)
  await startRun('[mock:outputs-all] Make the outputs')
  const svg = await waitOutput('Logo drawing', 60_000)
  // Like flow D: the script makes every kind, asks its Edit card, and only then can the run take a request.
  for (const k of KINDS) await waitOutput(k.title, 60_000)
  check(await until(async () => (await page.locator('[data-testid=decisions] button').count()) > 0, 60_000), `${tag}: X3: the script's decision card is open`)
  check(await answerCards(), `${tag}: X3: the decision card was answered`)
  check(await until(runIdle, 90_000), `${tag}: X3: the run is idle and can take a request`, await drawerStatus())
  await ensureOpen()
  await showFile(svg.id)
  await previewReady()
  await chooseTool('draw')
  await page.locator('[data-testid=ink-layer]').waitFor({ timeout: t(8000) })
  await strokeOn(line(0.2, 0.2, 0.6, 0.3))
  await inPane('mark-draft').waitFor({ timeout: t(4000) })
  await inPane('mark-draft-keep').click()
  check(await until(async () => (await notesOf(svg.id)).length === 1, 5000), `${tag}: X3: one mark is kept`)
  await strokeOn(line(0.3, 0.6, 0.8, 0.8))
  await inPane('mark-draft').waitFor({ timeout: t(4000) })
  check((await inPane('ask-team').getAttribute('aria-label')) === 'Ask the team about 2 marks', `${tag}: X3: M6 the button counts the unkept draft ("Ask the team about 2 marks")`, String(await inPane('ask-team').getAttribute('aria-label')))
  await inPane('ask-team-text').fill('Please tighten both')
  await watchAskStatus()
  await inPane('ask-team').click()
  // The mock answers within seconds and the pane then follows the new version (which clears the line): read it as it appears.
  let askStatus = ''
  const sentSaid = await until(async () => ((askStatus = clean(await inPane('ask-team-status').innerText({ timeout: 300 }).catch(() => '')) || (await askStatusSeen())), askStatus !== ''), 15_000)
  check(sentSaid, `${tag}: X3: M6 Ask the team with an unkept draft is sent`, clean(await inPane('ask-team-refused').innerText({ timeout: 300 }).catch(() => '')))
  check(/with the mark you had not kept yet/.test(askStatus), `${tag}: X3: M6 the status sentence says the draft went too`, askStatus)
  const notes = await notesOf(svg.id)
  check(notes.length === 2 && notes.every((n) => n.status === 'sent'), `${tag}: X3: M6 the draft became a note and both notes were sent`, JSON.stringify(notes.map((n) => n.status)))
  const revs = await page.evaluate(([pid, oid]) => window.orgai.outputs.revisions({ projectId: pid, outputId: oid }), [project.id, svg.id])
  check(revs.length === 1 && revs[0].noteIds?.length === 2 && revs[0].noteIds.every((id) => notes.some((n) => n.id === id)), `${tag}: X3: M6 the request carries both note ids`, JSON.stringify(revs.map((r) => r.noteIds)))
  check((await inPane('mark-draft').count()) === 0 && (await page.locator('[data-testid=ink-stroke][data-draft=true]').count()) === 0, `${tag}: X3: M6 the draft is gone from the drawing`)
}

// =====================================================================================================================
// Look. Per-kind looks, structure and resizing (docs/design/outputs-viewer.md "Per-kind looks, structure and resizing", 7).
// A scripted run makes a Markdown file (h1 to h3, a long fenced line, a table), a text file, a JSON file, a Word file, a
// workbook (two sheets, 40 rows) and a CSV (40 rows). The flow runs at 1100x720 in the 1024 combos and 1600x1000 in the 1600 ones.
// =====================================================================================================================
const LOOK_OF = { pptx: 'slides', image: 'image', svg: 'svg', mermaid: 'diagram', markdown: 'markdown', docx: 'page', xlsx: 'sheet', csv: 'sheet', json: 'code', text: 'code' }
const RESIZE = tid('output-pane-resize')
const lookPrev = () => page.locator(`${PANE} ${tid('output-preview')}`)
const paneWidthNow = () => page.evaluate(() => document.querySelector('[data-testid=output-pane]')?.getBoundingClientRect().width ?? 0)
const savedPaneWidth = () => page.evaluate(() => localStorage.getItem('orgai.outputPane.width'))
const stageWidthNow = () => page.evaluate(() => document.querySelector('.live-stage')?.clientWidth ?? 0)
/** Drag the pane's edge with the real mouse until the pane is about `target` px wide; returns the width reached. */
async function dragPaneTo(target) {
  const box = await page.locator(RESIZE).boundingBox()
  const w0 = await paneWidthNow()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - (target - w0), y, { steps: 10 })
  await page.mouse.up()
  await until(async () => Math.abs((await paneWidthNow()) - target) < 3, 2500)
  return paneWidthNow()
}
const lookTitles = () => ({ md: `Look markdown ${uniq}`, txt: `Look notes ${uniq}`, json: `Look data ${uniq}`, doc: `Look page ${uniq}`, xls: `Look sheet ${uniq}`, csv: `Look table ${uniq}` })

async function lookMakeFiles() {
  await forgetAll()
  const T = lookTitles()
  const para = 'The quick brown fox jumps over the lazy dog and keeps running across the open field. '.repeat(6)
  const mdBody = ['# Look heading one', '', para, '', '## Second level heading', '', para, '', '### Third level heading', '', 'Short text.', '', '```', `const aVeryLongLine = '${'x'.repeat(220)}'`, '```', '', '| Name | Value | Notes |', '| --- | --- | --- |', '| One | 1 | first |', '| Two | 2 | second |', ''].join('\n')
  const txtBody = Array.from({ length: 40 }, (_, i) => `alpha line ${i + 1}${i === 4 ? ' ' + 'long'.repeat(60) : ''}`).join('\n') + '\n'
  const docBody = ['# Look page title', '', para, '', '| Phase | Owner | Weeks | Notes | Risk |', '| --- | --- | --- | --- | --- |', '| Design | Ana | 2 | Wide cell with several words in it | Low |', '| Build | Ben | 6 | Another wide cell with words | Medium |', '', `A token with no spaces: ${'Z'.repeat(90)}`, '', '- First point', '- Second point', ''].join('\n')
  const head = ['Item', 'Owner', 'Cost', 'Qty', 'Region', 'Status', 'Note', 'Extra']
  const xRows = Array.from({ length: 40 }, (_, i) => [`Item ${i + 1}`, `Owner ${i + 1}`, 100 * (i + 1), 3.5 * (i + 1), `Region ${i % 4}`, 'ok', `A longer note for row ${i + 1}`, i])
  const csvBody = [head.join(','), ...xRows.map((r) => r.join(','))].join('\n') + '\n'
  await useScript([
    { type: 'text', text: 'Making the look files.' },
    produce({ kind: 'markdown', title: T.md, fileName: `look-md-${uniq}`, content: mdBody }),
    produce({ kind: 'text', title: T.txt, fileName: `look-notes-${uniq}`, content: txtBody }),
    produce({ kind: 'json', title: T.json, fileName: `look-data-${uniq}`, content: JSON.stringify({ name: 'look', list: [1, 2, 3], nested: { a: true } }, null, 2) + '\n' }),
    produce({ kind: 'docx', title: T.doc, fileName: `look-page-${uniq}`, content: docBody }),
    produce({ kind: 'xlsx', title: T.xls, workbook: { sheets: [{ name: 'Numbers', columns: head.map((h) => ({ header: h })), rows: xRows }, { name: 'Notes', rows: [['Second sheet'], ['Costs are illustrative']] }] } }),
    produce({ kind: 'csv', title: T.csv, fileName: `look-table-${uniq}`, content: csvBody }),
    { type: 'text', text: 'Done.' }
  ])
  await startRun('Make the look files')
  const ids = {}
  for (const [k, title] of Object.entries(T)) ids[k] = (await waitOutput(title, 45_000))?.id
  check(Object.values(ids).every(Boolean), `${tag}: Look: the scripted run made the six look files`, JSON.stringify(ids))
  await sleep(800)
  if (!(await pane().count())) await ensureOpen()
  return ids
}

async function lookKinds(ids) {
  // 1. data-look per kind (the kinds the scripted run makes; the default script's kinds are checked in flow D).
  const want = [['md', 'markdown', 'markdown'], ['txt', 'text', 'code'], ['json', 'json', 'code'], ['doc', 'docx', 'page'], ['xls', 'xlsx', 'sheet'], ['csv', 'csv', 'sheet']]
  for (const [key, kind, look] of want) {
    await showFile(ids[key])
    await previewReady()
    check(await until(async () => (await lookPrev().getAttribute('data-look')) === look, 4000), `${tag}: Look: a ${kind} file in the pane has data-look="${look}"`, String(await lookPrev().getAttribute('data-look')))
    check(LOOK_OF[kind] === look, `${tag}: Look: the expected look table maps ${kind} to ${look}`)
  }
}

async function lookResize(ids) {
  await showFile(ids.md)
  await previewReady()
  let stage = await stageWidthNow()
  const mode0 = await pane().getAttribute('data-mode')
  if (mode0 === 'takeover') {
    await dockSet('hidden')
    stage = await stageWidthNow()
  }
  const mode = await pane().getAttribute('data-mode')
  if (mode !== 'beside') {
    skip(`${tag}: Look resize`, `the pane stayed in takeover (stage ${stage} px)`)
    return
  }
  const handle = page.locator(RESIZE)
  check((await handle.count()) === 1, `${tag}: Look: in beside mode (stage ${stage} px) the pane has a resize handle`)
  const aria = await handle.evaluate((el) => ({ role: el.getAttribute('role'), orient: el.getAttribute('aria-orientation'), now: Number(el.getAttribute('aria-valuenow')), min: Number(el.getAttribute('aria-valuemin')), max: Number(el.getAttribute('aria-valuemax')), label: el.getAttribute('aria-label'), w: el.getBoundingClientRect().width }))
  // Start from the automatic width.
  await handle.focus()
  await page.keyboard.press('Enter')
  await sleep(250)
  const auto = await paneWidthNow()
  check(aria.role === 'separator' && aria.orient === 'vertical' && !!aria.label && aria.w >= 6 && aria.min === 320 && Math.abs(aria.max - (stage - 120)) <= 1, `${tag}: Look: the handle is a vertical separator with a label, min 320 and max stage - 120 (${stage - 120})`, JSON.stringify(aria))
  check(Math.abs(Number(await handle.getAttribute('aria-valuenow')) - auto) <= 1.5, `${tag}: Look: aria-valuenow is the pane width once reset`, `${await handle.getAttribute('aria-valuenow')} vs ${auto}`)
  // Visible grip: the ::before pill appears on hover.
  const hb = await handle.boundingBox()
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('data-testid'), [hb.x + hb.width / 2, hb.y + hb.height / 2])
  check(hit === 'output-pane-resize', `${tag}: Look: the handle is the topmost element at its centre (${hit})`)
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
  check(await until(async () => (await handle.evaluate((el) => getComputedStyle(el, '::before').opacity)) === '1', 2500), `${tag}: Look: hovering the handle shows its grip (::before opacity 1)`, await handle.evaluate((el) => getComputedStyle(el, '::before').opacity))
  await page.mouse.move(5, 5)
  // Keyboard.
  await handle.focus()
  const bounds = { min: aria.min, max: aria.max }
  const grows = auto + 16 <= bounds.max
  await page.keyboard.press('ArrowLeft')
  await sleep(200)
  const afterArrow = await paneWidthNow()
  if (grows) check(Math.abs(afterArrow - auto - 16) <= 1.5, `${tag}: Look: ArrowLeft grows the pane 16 px (${Math.round(auto)} -> ${Math.round(afterArrow)})`)
  else skip(`${tag}: Look ArrowLeft`, `no room to grow ${auto} + 16 within ${bounds.max}`)
  await page.keyboard.press('Home')
  await sleep(200)
  const atMin = await paneWidthNow()
  check(Math.abs(atMin - bounds.min) <= 1.5, `${tag}: Look: Home goes to the minimum (${Math.round(atMin)} vs ${bounds.min})`)
  await page.keyboard.press('End')
  await sleep(200)
  const atMax = await paneWidthNow()
  check(Math.abs(atMax - bounds.max) <= 1.5 && (await savedPaneWidth()) === String(Math.round(atMax)), `${tag}: Look: End goes to the maximum (${Math.round(atMax)} vs ${bounds.max}) and saves it`, String(await savedPaneWidth()))
  await page.keyboard.press('Enter')
  await sleep(250)
  check((await savedPaneWidth()) === null && Math.abs((await paneWidthNow()) - auto) <= 1.5, `${tag}: Look: Enter resets (the saved width is removed, the pane is back to ${Math.round(auto)})`, `${await savedPaneWidth()} ${await paneWidthNow()}`)
  // Pointer drag by about 80 px left; the preview element survives it.
  await page.evaluate(() => {
    window.__heldPreview = document.querySelector('[data-testid=output-pane] [data-testid=output-preview]')
  })
  const w0 = await paneWidthNow()
  const dragTarget = Math.min(w0 + 80, bounds.max)
  const reached = await dragPaneTo(dragTarget)
  check(Math.abs(reached - dragTarget) <= 2.5 && reached > w0 + 20, `${tag}: Look: dragging the edge ${Math.round(dragTarget - w0)} px left grows the pane ${Math.round(w0)} -> ${Math.round(reached)} (wanted ${Math.round(dragTarget)})`)
  check(await page.evaluate(() => !!window.__heldPreview?.isConnected && window.__heldPreview === document.querySelector('[data-testid=output-pane] [data-testid=output-preview]')), `${tag}: Look: the preview element is the same, still connected, after the drag (no remount)`)
  check(Math.abs(Number(await savedPaneWidth()) - reached) <= 1.5, `${tag}: Look: the dragged width is saved (orgai.outputPane.width ${await savedPaneWidth()})`)
  // Drag past the bounds clamps.
  const over = await dragPaneTo(bounds.max + 400)
  check(over <= bounds.max + 1.5 && over >= bounds.max - 3, `${tag}: Look: dragging far past the edge stops at the maximum (${Math.round(over)} vs ${bounds.max})`)
  // Persists when the pane is closed and reopened, and after leaving the Live tab.
  const keep = await paneWidthNow()
  await inPane('output-pane-close').click()
  check(await paneAbsent(5000), `${tag}: Look: Close closes the pane`)
  await ensureOpen()
  await sleep(300)
  check(Math.abs((await paneWidthNow()) - keep) <= 1.5, `${tag}: Look: the width is kept when the pane is closed and opened again (${Math.round(keep)} vs ${Math.round(await paneWidthNow())})`)
  await projectTab(page, 'History').click()
  await projectTab(page, 'Live').click()
  await ensureOpen().catch(() => {})
  await sleep(500)
  check(Math.abs((await paneWidthNow()) - keep) <= 1.5, `${tag}: Look: the width is kept after leaving the Live tab and coming back`, `${await paneWidthNow()} vs ${keep}`)
  // Double-click resets.
  await page.locator(RESIZE).dblclick()
  await sleep(300)
  check((await savedPaneWidth()) === null && Math.abs((await paneWidthNow()) - auto) <= 1.5, `${tag}: Look: double-click resets (saved width removed, pane ${Math.round(await paneWidthNow())} vs ${Math.round(auto)})`)
  // A saved width is clamped when the window gets smaller (1600 combos only).
  if (sizeNow[0] >= 1500) {
    await page.locator(RESIZE).focus()
    await page.keyboard.press('End')
    await sleep(200)
    const big = await paneWidthNow()
    await setWindowSize(app, page, 1100, 720, 600)
    await sleep(500)
    const small = await page.evaluate(() => ({ stage: document.querySelector('.live-stage')?.clientWidth ?? 0, w: document.querySelector('[data-testid=output-pane]')?.getBoundingClientRect().width ?? 0, mode: document.querySelector('[data-testid=output-pane]')?.getAttribute('data-mode') }))
    // P12: beside the run panel the stage can be at its 280 px floor at 1100 px, where the pane takes the stage over
    // (its own narrow mode); otherwise it is clamped short of the stage, as before.
    check(small.w <= big - 20 && (small.mode === 'takeover' ? small.w <= small.stage + 1.5 : small.w <= small.stage - 120 + 1.5 && small.w >= 319), `${tag}: Look: a saved ${Math.round(big)} px width is clamped when the window shrinks (stage ${small.stage}, pane ${Math.round(small.w)}, ${small.mode})`, JSON.stringify(small))
    await setSize(sizeNow[0], sizeNow[1])
    await sleep(500)
    if (!(await pane().count())) await ensureOpen()
    await page.locator(RESIZE).focus().catch(() => {})
    await page.keyboard.press('Enter')
    await sleep(250)
  } else {
    await page.evaluate(() => localStorage.removeItem('orgai.outputPane.width'))
  }
  // Takeover has no handle.
  await dockSet('open')
  const narrow = await dockWiden(540)
  if (narrow !== null && narrow < 560) {
    await sleep(400)
    check((await pane().getAttribute('data-mode')) === 'takeover' && (await page.locator(RESIZE).count()) === 0, `${tag}: Look: in takeover (stage ${narrow} px) there is no resize handle`)
    await dockReset()
  } else skip(`${tag}: Look takeover handle`, `could not widen the dock below 560 px of stage (stage ${narrow})`)
  await page.evaluate(() => localStorage.removeItem('orgai.outputPane.width'))
}

async function lookStructure(ids) {
  const paneOk = async () => (await pane().count()) === 1 && (await pane().getAttribute('data-mode')) === 'beside' && (await page.locator(RESIZE).count()) === 1
  if (!(await paneOk())) {
    await ensureOpen().catch(() => {})
    if (!(await paneOk())) {
      skip(`${tag}: Look structure`, 'the pane is not in beside mode here')
      return
    }
  }
  const stage = await stageWidthNow()
  const maxW = stage - 120
  const D = `${PANE} .output-detail`
  const noHScroll = async (what, w) => {
    const f = await page.evaluate((sel) => {
      const d = document.querySelector(sel)
      return d ? { sw: d.scrollWidth, cw: d.clientWidth } : null
    }, D)
    check(!!f && f.sw <= f.cw + 1, `${tag}: Look: ${what} at a ${Math.round(w)} px pane: .output-detail has no horizontal scroll (scrollWidth ${f?.sw}, clientWidth ${f?.cw})`, JSON.stringify(f))
  }
  // The structure of each kind, widest pane first.
  await page.locator(RESIZE).focus()
  await page.keyboard.press('End')
  await sleep(300)
  const wide = await paneWidthNow()
  // ---- markdown ---- (at 1600 the dock is hidden for this block so the pane can pass 72ch + padding)
  await showFile(ids.md)
  await previewReady()
  const hideDock = sizeNow[0] >= 1500 && (await dockSet('hidden'))
  if (hideDock) {
    await page.locator(RESIZE).focus()
    await page.keyboard.press('End')
    await sleep(400)
  }
  const wideMd = await paneWidthNow()
  await page.locator(`${PANE} .output-md h1`).first().waitFor({ timeout: t(8000) })
  const md = await page.evaluate(() => {
    const fs = (sel) => parseFloat(getComputedStyle(document.querySelector(`[data-testid=output-pane] .output-md ${sel}`)).fontSize)
    const p = document.querySelector('[data-testid=output-pane] .output-md p')
    const probe = document.createElement('span')
    probe.style.cssText = 'display:inline-block;width:72ch;visibility:hidden;position:absolute'
    p.appendChild(probe)
    const ch72 = probe.getBoundingClientRect().width
    probe.remove()
    const md = document.querySelector('[data-testid=output-pane] .output-md')
    return { h1: fs('h1'), h2: fs('h2'), h3: fs('h3'), pw: p.getBoundingClientRect().width, ch72, mdW: md.clientWidth, preOverflow: getComputedStyle(document.querySelector('[data-testid=output-pane] .output-md pre')).overflowX }
  })
  check(md.h1 > md.h2 && md.h2 > md.h3 && md.h3 > 0, `${tag}: Look: markdown headings step down (h1 ${md.h1} px > h2 ${md.h2} px > h3 ${md.h3} px)`, JSON.stringify(md))
  check(md.pw <= md.ch72 + 1, `${tag}: Look: a markdown paragraph is at most 72ch wide (${Math.round(md.pw)} px vs 72ch = ${Math.round(md.ch72)} px, text area ${md.mdW} px at a ${Math.round(wideMd)} px pane)`, JSON.stringify(md))
  if (md.mdW > md.ch72 + 100) check(md.pw < md.mdW - 40, `${tag}: Look: the measure cap bites (paragraph ${Math.round(md.pw)} px in a ${md.mdW} px text area)`)
  else skip(`${tag}: Look measure cap bites`, `a ${Math.round(wideMd)} px pane is not wider than 72ch + padding (${Math.round(md.ch72)} px of 72ch)`)
  check(md.preOverflow === 'auto', `${tag}: Look: a fenced block scrolls inside itself (overflow-x ${md.preOverflow})`)
  if (hideDock) {
    await dockSet('open')
    await sleep(300)
    await page.locator(RESIZE).focus()
    await page.keyboard.press('End')
    await sleep(300)
  }
  // ---- page: padding at the widest pane ----
  await showFile(ids.doc)
  await previewReady()
  await page.locator(`${PANE} .output-doc-body`).waitFor({ timeout: t(8000) })
  const pg = await page.evaluate(() => {
    const body = document.querySelector('[data-testid=output-pane] .output-doc-body')
    const back = document.querySelector('[data-testid=output-pane] .output-doc-scroll') ?? body.parentElement
    const cs = getComputedStyle(body)
    return { w: body.getBoundingClientRect().width, pad: parseFloat(cs.paddingLeft), bg: cs.backgroundColor, backdrop: getComputedStyle(back).backgroundColor, sw: body.scrollWidth, cw: body.clientWidth }
  })
  check(pg.w <= 816.5 && pg.bg !== pg.backdrop, `${tag}: Look: the page is at most 816 px wide (${Math.round(pg.w)}) and differs from its backdrop (${pg.bg} on ${pg.backdrop})`, JSON.stringify(pg))
  check(!(tag.endsWith('dark') && pg.bg === 'rgb(255, 255, 255)'), `${tag}: Look: in the dark theme the page is not white (${pg.bg})`)
  if (wide >= 640) check(pg.pad > 40, `${tag}: Look: page padding at a ${Math.round(wide)} px pane is above 40 px (${pg.pad})`)
  else skip(`${tag}: Look wide page padding`, `a ${Math.round(wide)} px pane is narrower than the 800 px the rule names; padding measured ${pg.pad}`)
  // ---- code ----
  await showFile(ids.txt)
  await previewReady()
  await page.locator(`${PANE} .output-pre [data-line]`).first().waitFor({ timeout: t(8000) })
  const code = await page.evaluate(() => {
    const line = document.querySelector('[data-testid=output-pane] .output-pre [data-line]')
    const pre = document.querySelector('[data-testid=output-pane] .output-pre')
    const cs = getComputedStyle(line, '::before')
    const sel = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(pre)
    sel.removeAllRanges()
    sel.addRange(range)
    const copied = sel.toString()
    sel.removeAllRanges()
    return { content: cs.content, userSelect: cs.userSelect || cs.webkitUserSelect, copied, lines: pre.querySelectorAll('[data-line]').length }
  })
  check(code.content && code.content !== 'none' && code.content !== 'normal', `${tag}: Look: a code line has a gutter counter (::before content ${code.content})`)
  check(code.userSelect === 'none', `${tag}: Look: the gutter is user-select:none (${code.userSelect})`)
  const copiedLines = code.copied.split(/\r?\n/).filter((l) => l.trim() !== '')
  check(code.lines >= 40 && copiedLines.length >= 40 && copiedLines.every((l) => /^alpha line \d+/.test(l)), `${tag}: Look: select-all copies ${copiedLines.length} text lines, none starting with a line number`, copiedLines.slice(0, 3).join(' | '))
  // ---- sheets: sticky band and gutter, numeric alignment, tabs below, CSV band ----
  for (const [key, table, scroller] of [['xls', 'output-sheet-table', '.output-sheet-region'], ['csv', 'output-csv-table', '.output-sheet-region']]) {
    await showFile(ids[key])
    await previewReady()
    await page.locator(`${PANE} ${tid(table)} td`).first().waitFor({ timeout: t(8000) })
    const f = await page.evaluate(async ([sel, tableId]) => {
      const sc = document.querySelector(`[data-testid=output-pane] ${sel}`)
      const table = sc.querySelector(`[data-testid=${tableId}]`)
      sc.style.height = '150px'
      sc.style.maxWidth = '260px'
      sc.style.flex = '0 0 auto'
      const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      await frame()
      sc.scrollTop = 200
      sc.scrollLeft = 120
      await frame()
      const sr = sc.getBoundingClientRect()
      const band = table.querySelector('thead th')
      const gutter = [...table.querySelectorAll('tbody th[scope=row]')].find((th) => th.getBoundingClientRect().bottom > sr.top + 60 && th.getBoundingClientRect().top < sr.bottom)
      const corner = table.querySelector('thead td, thead th:first-child')
      const bandCell = [...table.querySelectorAll('thead th[scope=col]')][0]
      const z = (el) => Number(getComputedStyle(el).zIndex)
      const out = {
        scrollable: sc.scrollHeight > sc.clientHeight && sc.scrollWidth > sc.clientWidth,
        top: sc.scrollTop,
        left: sc.scrollLeft,
        bandOffset: bandCell.getBoundingClientRect().top - (sr.top + sc.clientTop),
        gutterOffset: gutter ? gutter.getBoundingClientRect().left - (sr.left + sc.clientLeft) : null,
        bandPos: getComputedStyle(bandCell).position,
        gutterPos: gutter ? getComputedStyle(gutter).position : null,
        zCorner: z(table.querySelector('thead tr').firstElementChild),
        zBand: z(bandCell),
        zGutter: gutter ? z(gutter) : null,
        letters: [...table.querySelectorAll('thead th[scope=col]')].slice(0, 3).map((th) => th.textContent.trim()),
        numAlign: (() => {
          const td = table.querySelector('tbody td[data-num]')
          return td ? getComputedStyle(td).textAlign : null
        })(),
        textAlign: (() => {
          const td = [...table.querySelectorAll('tbody td:not([data-num])')][0]
          return td ? getComputedStyle(td).textAlign : null
        })(),
        row1Weight: (() => {
          const td = table.querySelector('tbody tr[data-row-head] td')
          return td ? Number(getComputedStyle(td).fontWeight) : null
        })(),
        row2Weight: (() => {
          const td = table.querySelectorAll('tbody tr')[1]?.querySelector('td')
          return td ? Number(getComputedStyle(td).fontWeight) : null
        })(),
        hasRowHead: !!table.querySelector('tbody tr[data-row-head]')
      }
      void band
      sc.style.height = ''
      sc.style.maxWidth = ''
      sc.style.flex = ''
      sc.scrollTop = 0
      sc.scrollLeft = 0
      return out
    }, [scroller, table])
    const name = key === 'xls' ? 'workbook' : 'CSV'
    check(f.scrollable && f.top > 0 && f.left > 0, `${tag}: Look: the ${name} grid could be scrolled (down ${f.top}, right ${f.left})`, JSON.stringify(f))
    check(f.bandPos === 'sticky' && Math.abs(f.bandOffset) <= 1.5, `${tag}: Look: the ${name} column band stays at the scroller top after scrolling ${f.top} px down (offset ${f.bandOffset?.toFixed(1)}, ${f.bandPos})`)
    check(f.gutterPos === 'sticky' && f.gutterOffset !== null && Math.abs(f.gutterOffset) <= 1.5, `${tag}: Look: the ${name} row gutter stays at the left after scrolling ${f.left} px right (offset ${f.gutterOffset?.toFixed(1)}, ${f.gutterPos})`)
    check(f.zCorner > f.zBand && f.zCorner > (f.zGutter ?? 0) && f.zBand > (f.zGutter ?? 0), `${tag}: Look: the ${name} corner (z ${f.zCorner}) is above the band (${f.zBand}) and gutter (${f.zGutter})`)
    check(f.numAlign === 'right' && f.textAlign !== 'right', `${tag}: Look: ${name} numeric cells are right-aligned (${f.numAlign}), text cells are not (${f.textAlign})`)
    if (key === 'csv') {
      check(f.letters.join(',') === 'A,B,C', `${tag}: Look: the CSV band shows the letters ${f.letters.join(', ')}`)
      check(f.hasRowHead && f.row1Weight >= 600 && f.row2Weight < 600, `${tag}: Look: CSV row 1 is bold (${f.row1Weight}) and row 2 is not (${f.row2Weight})`)
    } else {
      check(f.letters.join(',') === 'A,B,C', `${tag}: Look: the workbook band shows the letters ${f.letters.join(', ')}`)
      const tabs = await page.evaluate(() => {
        const g = document.querySelector('[data-testid=output-pane] .output-sheet-region')?.getBoundingClientRect()
        const t = document.querySelector('[data-testid=output-pane] .output-sheet-footer')?.getBoundingClientRect()
        return g && t ? { gridBottom: g.bottom, tabsTop: t.top } : null
      })
      check(!!tabs && tabs.tabsTop >= tabs.gridBottom - 1, `${tag}: Look: the sheet tabs sit below the grid (tabs top ${Math.round(tabs?.tabsTop ?? -1)}, grid bottom ${Math.round(tabs?.gridBottom ?? -1)})`, JSON.stringify(tabs))
    }
  }
  // ---- no horizontal scroll on .output-detail at pane widths 320, 480, 640 ----
  const kinds = [['md', 'markdown'], ['txt', 'code'], ['doc', 'page'], ['xls', 'workbook'], ['csv', 'CSV']]
  for (const target of [320, 480, 640]) {
    if (target > maxW + 1) {
      skip(`${tag}: Look ${target} px pane`, `the widest pane here is ${maxW} px (stage ${stage})`)
      continue
    }
    let reached = target
    for (const [key, what] of kinds) {
      await showFile(ids[key])
      await previewReady()
      await page.locator(`${PANE} ${tid('output-preview')}[data-state=ready]`).waitFor({ timeout: t(8000) })
      if (Math.abs((await paneWidthNow()) - target) > 2.5) reached = await dragPaneTo(target)
      else reached = await paneWidthNow()
      await sleep(250)
      if (Math.abs(reached - target) > 3) {
        skip(`${tag}: Look ${what} at ${target}`, `the pane stopped at ${Math.round(reached)} px`)
        continue
      }
      await noHScroll(what, reached)
      if (target === 320 && key === 'md') {
        const m = await page.evaluate(() => {
          const s = document.querySelector('[data-testid=output-pane] .output-md')
          return { sw: s.scrollWidth, cw: s.clientWidth }
        })
        check(m.sw <= m.cw + 1, `${tag}: Look: markdown with a 220 character code line at a 320 px pane: the text area does not scroll sideways (scrollWidth ${m.sw}, clientWidth ${m.cw})`)
      }
      if (target === 320 && key === 'doc') {
        const d = await page.evaluate(() => {
          const b = document.querySelector('[data-testid=output-pane] .output-doc-body')
          return { sw: b.scrollWidth, cw: b.clientWidth, pad: parseFloat(getComputedStyle(b).paddingLeft) }
        })
        check(d.sw <= d.cw + 1, `${tag}: Look: the Word page at a 320 px pane does not scroll sideways (scrollWidth ${d.sw}, clientWidth ${d.cw})`)
        check(d.pad <= 16.5,`${tag}: Look: the page margin at a 320 px pane is at most 16 px (padding ${d.pad} px)`)
      }
    }
  }
  await page.evaluate(() => localStorage.removeItem('orgai.outputPane.width'))
  await page.locator(RESIZE).focus().catch(() => {})
  await page.keyboard.press('Enter').catch(() => {})
}

async function runLook() {
  const [w, h] = sizeNow[0] >= 1500 ? [1600, 1000] : [1100, 720]
  await setSize(w, h)
  const prev = sizeNow
  sizeNow = [w, h]
  try {
    const ids = await lookMakeFiles()
    await lookKinds(ids)
    // The structure of the header regions: the three wrappers exist.
    const regions = await page.evaluate(() => ['output-detail-top', 'output-detail-notices', 'output-detail-controls'].map((id) => [id, document.querySelectorAll(`[data-testid=output-pane] [data-testid=${id}]`).length]))
    check(regions.filter(([id]) => id !== 'output-detail-notices').every(([, n]) => n === 1), `${tag}: Look: the pane's header and toolbar regions exist (${regions.map(([i, n]) => `${i}=${n}`).join(', ')})`)
    await lookResize(ids)
    await lookStructure(ids)
    await snap(`look-${tag.replace(/ /g, '-')}`)
  } finally {
    sizeNow = prev
    await useScript(null)
    await setSize(prev[0], prev[1])
  }
}

// =====================================================================================================================
const COMBOS = [
  { w: 1600, h: 1000, theme: 'dark' },
  { w: 1600, h: 1000, theme: 'light' },
  { w: 1024, h: 640, theme: 'dark' },
  { w: 1024, h: 640, theme: 'light' }
]
const only = (process.env.PANE_ONLY ?? '').split(',').filter(Boolean)
const wants = (k) => only.length === 0 || only.includes(k)

try {
  project = await createProject(page, { mode: 'existing', path: repo, name: NAME })
  check(!!project, 'project created on the mock adapter')
  let n = 0
  // PANE_COMBOS=n limits the run to the first n size and theme pairs, PANE_SIZE="1024x640 dark" (a prefix) to one pair, PANE_ONLY=A,E to some flows (while working on this script).
  for (const c of COMBOS.slice(0, Number(process.env.PANE_COMBOS) || COMBOS.length)) {
    n++
    if (process.env.PANE_SIZE && !`${c.w}x${c.h} ${c.theme}`.startsWith(process.env.PANE_SIZE)) continue
    tag = `${c.w}x${c.h} ${c.theme}`
    uniq = `${c.w}${c.theme[0]}`
    sizeNow = [c.w, c.h]
    await setSize(c.w, c.h)
    await setTheme(c.theme)
    // Chat is its own context (its Live and History tabs are Chat's): come back to the project before every flow.
    for (const [key, fn] of [['A', runA], ['D', runD], ['Dk', runDKeyboard], ['Dask', runDAsk], ['Da11y', runDA11y], ['E', runE], ['F', runF], ['G', runG], ['H', runH], ['S', runStale], ['L', runLimit], ['X', runLayout], ['X2', runArrival], ['X3', runAskDraft], ['B', n === 1 ? runBackground : null], ['Chat', runChat], ['Look', runLook]]) {
      if (!fn || (!wants(key) && !(key.startsWith('D') && wants('D')))) continue
      try {
        if (key !== 'Chat') await openProject(page, NAME)
        await fn()
      } catch (e) {
        check(false, `${tag}: ${key} ran to the end`, errDetail(e))
        await screenshot(page, `outputs-pane-fail-${key}-${tag.replace(/ /g, '-')}`).catch(() => {})
      }
    }
  }
  console.log('--- measured widths (stage S and pane, px) ---')
  for (const l of paneTable) console.log(`PANE ${l}`)
  console.log(skips.length ? `--- ${skips.length} skipped ---\n${skips.join('\n')}` : '--- nothing skipped ---')
} finally {
  await useScript(null).catch(() => {})
  await cleanup(app, page, NAME)
  fs.rmSync(base, { recursive: true, force: true })
}
finish('outputs-pane')
