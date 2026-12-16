// Generates every artboard, the static previews and (with --index) canvas.json. Run: node build2.mjs
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { shell, doc } from './site.mjs'
import * as D from './p-dash.mjs'
import * as U from './p-usage.mjs'
import { applyMotion } from './p-motion.mjs'
import * as MB from './p-motionboard.mjs'
const opt = async (f) => (existsSync(new URL(f, import.meta.url)) ? import(f) : {})
const P = await opt('./p-pages.mjs'), R = await opt('./p-run.mjs'), S = await opt('./p-settings.mjs')

const W = 1440
const pg = (file, title, group, nav, topOpts, bodyHtml, h, extra = {}) => ({ file: file + '.dc.html', title, group, nav, ...topOpts, body: bodyHtml, h, ...extra })
const harbor = (tab) => ({ project: 'harbor', tab }), birch = (tab) => ({ project: 'birch', tab })
export const PAGES = [
  { file: 'System.dc.html', title: 'System: frame, figures, charts', group: 'system', bare: D.SYSTEM, h: 1240, w: 1320 },
  { file: 'Motion.dc.html', title: 'Motion · System (plays)', group: 'motion', bare: MB.MOTION_SYSTEM, h: 1500, w: 1440, script: MB.MOTION_SYSTEM_SCRIPT, frames: [{ name: 'a', state: { t: 4, k: 0 } }, { name: 'b', state: { t: 4, k: 1 } }] },
  { file: 'MotionMap.dc.html', title: 'Motion · By page', group: 'motion', bare: MB.MOTION_MAP, h: 2600, w: 1920 },
  pg('Main', 'Home', 'dash', 'home', { title: 'Home' }, D.HOME, 1500),
  pg('Usage', 'Usage', 'dash', 'usage', { title: 'Usage' }, U.USAGE_BODY, 1500, { script: U.USAGE_SCRIPT, frames: [{ name: 'pm', state: {} }, { name: 'pt', state: { period: 'pt' } }, { name: 'p7', state: { period: 'p7' } }, { name: 'pl', state: { period: 'pl', metric: 'tokens' } }, { name: 'mid', state: { period: 'pt', from: 'pm', anim: 0.4, gen: 1 } }] }),
  pg('Project', 'Project home (code)', 'dash', 'harbor', harbor('Home'), D.PROJECT, 1200),
  pg('Engagement', 'Project home (engagement)', 'dash', 'birch', birch('Home'), D.ENGAGEMENT, 1200),
  pg('Trends', 'History · Trends', 'dash', 'harbor', harbor('History'), D.TRENDS, 900),
  ...(P.PAGES?.(pg, harbor, birch) ?? []),
  ...(R.PAGES?.(pg, harbor, birch) ?? []),
  ...(S.PAGES?.(pg, harbor, birch) ?? [])
]

mkdirSync('project', { recursive: true }); mkdirSync('preview', { recursive: true })
const HT = existsSync('heights.json') ? JSON.parse(readFileSync('heights.json', 'utf8')) : {}
for (const p of PAGES) { const k = p.file.replace('.dc.html', ''); if (HT[k]) p.h = p.bare ? HT[k] + 100 : Math.max(['run'].includes(p.group) || k === 'Team' ? 920 : 840, HT[k] + 24) }
for (const p of PAGES) {
  let inner = p.bare ? `<div class="og is-bare" data-theme="{{theme}}" style="min-height: ${p.h}px">\n${p.bare}\n</div>` : shell(p)
  const plain = inner
  if (!p.script) { const mo = applyMotion(p.file.replace('.dc.html', ''), inner); if (mo) { inner = mo.html; p.script = mo.script; p.frames = mo.frames; p.cued = true } }
  writeFileSync('project/' + p.file, doc(p.title, inner, p.w ?? W, p.h, p.script))
  if (p.script) { // render frames of the scripted demo with a stand-in for the runtime: holes and one sc-for
    const Component = new Function('DCLogic', p.script + '; return Component')(class { setState() {} })
    const get = (o, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), o)
    const fill = (tpl, scope) => tpl.replace(/\{\{\s*([\w.$]+)\s*\}\}/g, (m, k) => { const v = get(scope, k); return typeof v === 'function' ? '' : v == null ? '' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;') })
    for (const fr of p.frames ?? [2, 6, 10, 13, 20, 25, 30].map((t) => ({ name: 't' + t, state: { t } }))) { const c = new Component(); c.props = { theme: 'dark' }; c.state = fr.state; const v = c.renderVals(); const html = inner.replace(/<sc-for list="\{\{ (\w+) \}\}" as="(\w+)"[^>]*>([\s\S]*?)<\/sc-for>/g, (m, l, as, tpl) => v[l].map((it) => fill(tpl, { ...v, [as]: it })).join('')); writeFileSync(`preview/${p.file.replace('.dc.html', '')}.${fr.name}.html`, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=JetBrains+Mono:wght@400;600&family=Space+Grotesk:wght@500;600&display=swap"><link rel="stylesheet" href="../project/orgai.css"><style>body{margin:0}</style>` + fill(html, v)) }
  }
  for (const theme of ['dark', 'light']) writeFileSync(`preview/${p.file.replace('.dc.html', '')}.${theme}.html`, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=JetBrains+Mono:wght@400;600&family=Space+Grotesk:wght@500;600&display=swap"><link rel="stylesheet" href="../project/orgai.css"><style>body{margin:0}</style>` + plain.replaceAll('{{theme}}', theme).replace(/href="(\w+)\.dc\.html"/g, `href="$1.${theme}.html"`))
}
writeFileSync('preview/_pages.json', JSON.stringify(PAGES.map((p) => [p.file.replace('.dc.html', ''), p.w ?? W, p.h])))
console.log(PAGES.length, 'pages')
