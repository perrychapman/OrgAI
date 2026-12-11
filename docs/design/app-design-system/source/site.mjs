// Shared parts for every artboard: shell (sidebar, top bar, context row), cards, rows, figures, charts.
export const spacer = '<span class="og-spacer"></span>'
export const st = (k, w) => `<span class="og-status is-${k}">${w}</span>`
export const av = (i, h) => `<span class="og-avatar" style="--hue: var(--project-${h})">${i}</span>`
export const pav = (i, h) => `<span class="og-avatar is-project" style="--hue: var(--project-${h})">${i}</span>`
export const mono = (t) => `<span class="og-mono og-muted">${t}</span>`
export const btn = (label, cls = '', href = '') => (href ? `<a class="og-btn ${cls}" href="${href}.dc.html">${label}</a>` : `<button class="og-btn ${cls}">${label}</button>`)
export const link = (t, href) => `<a class="og-link" href="${href}.dc.html">${t}</a>`
export const chip = (t, cls = '') => `<button class="og-chip ${cls}">${t}</button>`
export const tag = (t, cls = '') => `<span class="og-chip ${cls}">${t}</span>`
export const count = (n, cls = '') => `<span class="og-count ${cls}">${n}</span>`
export const row = (t, m, r = '', { cls = '', pre = '', href = '' } = {}) => `<${href ? `a href="${href}.dc.html"` : 'div'} class="og-row ${cls}">${pre}<div class="og-row-main"><span class="og-row-title">${t}</span>${m ? `<span class="og-row-meta">${m}</span>` : ''}</div>${r}</${href ? 'a' : 'div'}>`
export const list = (...rows) => `<div class="og-list">${rows.join('\n')}</div>`
export const group = (t, r = '') => `<div class="og-group"><span>${t}</span>${r ? `${spacer}<span class="og-mono">${r}</span>` : ''}</div>`
export const body = (...x) => `<div class="og-card-b">${x.join('\n')}</div>`
export const card = (title, { n = '', right = '', cls = '', span = '' } = {}, inner = '') => `<section class="og-card ${cls} ${span}"><div class="og-card-h"><h2>${title}</h2>${n}${right ? spacer + right : ''}</div>${inner}</section>`
export const empty = (t) => `<div class="og-empty">${t}</div>`
export const seg = (xs, active = 0) => `<div class="og-seg">${xs.map((x, i) => `<button${i === active ? ' class="is-active"' : ''}>${x}</button>`).join('')}</div>`
export const search = (ph) => `<div class="og-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input class="og-input" aria-label="${ph}" placeholder="${ph}"></div>`
export const select = (label, ...opts) => `<select class="og-select" aria-label="${label}">${opts.map((o) => `<option>${o}</option>`).join('')}</select>`
export const input = (label, val, ph = '') => `<input class="og-input" aria-label="${label}" value="${val}" placeholder="${ph}">`
export const sw = (on, label) => `<button class="og-switch" role="switch" aria-checked="${on}" aria-label="${label}"></button>`
export const setting = (label, hint, control) => `<div class="og-setting"><div><div class="og-strong">${label}</div>${hint ? `<div class="og-hint">${hint}</div>` : ''}</div>${control}</div>`
export const settings = (title, rows, right = '') => card(title, { right }, `<div>${rows.join('\n')}</div>`)
export const composer = (ph, foot, rows = 2) => `<div class="og-composer"><textarea aria-label="Message" rows="${rows}" placeholder="${ph}"></textarea><div class="og-line">${foot}</div></div>`
export const tabsInset = (xs, active, hrefs = []) => `<nav class="og-tabs is-inset">${xs.map((x, i) => (hrefs[i] ? `<a class="og-tab${i === active ? ' is-active' : ''}" href="${hrefs[i]}.dc.html">${x}</a>` : `<button class="og-tab${i === active ? ' is-active' : ''}">${x}</button>`)).join('')}</nav>`
export const g = (...x) => `<div class="og-g">${x.join('\n')}</div>`
export const wrap = (span, inner) => `<div class="${span}">${inner}</div>`

/* ---- Figures and charts ---- */
export const meter = (pct, cls = '', color = '') => `<div class="og-meter ${cls}"${color ? ` style="--c: ${color}"` : ''}><span style="--v: ${pct}%"></span></div>`
export const steps = (done, total) => `<div class="og-meter is-steps" role="img" aria-label="Step ${done + 1} of ${total}">${Array.from({ length: total }, (_, i) => `<i${i < done ? ' class="is-done"' : i === done ? ' class="is-now"' : ''}></i>`).join('')}</div>`
export const spark = (vals) => {
  const max = Math.max(...vals), n = vals.length
  const pts = vals.map((v, i) => `${((i / (n - 1)) * 100).toFixed(1)},${(27 - (v / max) * 24).toFixed(1)}`)
  return `<div class="og-spark" aria-hidden="true"><svg viewBox="0 0 100 28" preserveAspectRatio="none"><path class="a" d="M0,28 L${pts.join(' L')} L100,28Z"/><path class="l" d="M${pts.join(' L')}"/></svg><i style="bottom: ${((((vals[n - 1] / max) * 24 + 1) / 28) * 100).toFixed(1)}%"></i></div>`
}
export const stat = (label, value, { delta = '', dir = '', line = null, extra = '', span = 'c3' } = {}) =>
  `<div class="og-card ${span}"><div class="og-card-b" style="padding-top: 14px; gap: 2px"><span class="og-stat-label">${label}</span><span class="og-stat-value">${value}</span>${delta ? `<span class="og-delta ${dir ? 'is-' + dir : ''}">${delta}</span>` : ''}${line ? spark(line) : ''}${extra}</div></div>`
export const tileStat = (label, value, note = '') => `<div class="og-tile"><span class="og-stat-label">${label}</span><span class="og-stat-value">${value}</span>${note ? `<span class="og-delta">${note}</span>` : ''}</div>`
export const cols = (vals, { max, ticks = [], x = [], h = 180, colors = [], now = true, part = [], label = 'Chart' } = {}) => {
  const tot = (v) => (Array.isArray(v) ? v.reduce((a, b) => a + b, 0) : v)
  const m = max ?? Math.max(...vals.map(tot))
  const bars = vals.map((v, i) => {
    const p = ((tot(v) / m) * 100).toFixed(1)
    if (Array.isArray(v)) return `<div class="og-slot"><div class="og-bar is-stack" style="--v: ${p}%">${v.map((s, j) => (s > 0 ? `<i style="--f: ${s}; --c: var(--chart-${colors[j]})"></i>` : '')).join('')}</div></div>`
    return `<div class="og-slot"><div class="og-bar${now && i === vals.length - 1 ? ' is-now' : ''}${part.includes(i) ? ' is-part' : ''}" style="--v: ${p}%"></div></div>`
  }).join('')
  return `<div class="og-chart" style="--h: ${h}px" role="img" aria-label="${label}"><div class="og-yaxis">${ticks.map((t) => `<span>${t}</span>`).join('')}</div><div class="og-plot">${bars}</div><div class="og-xaxis">${x.map((t, i) => (i === x.length - 1 && now ? `<b>${t}</b>` : `<span>${t}</span>`)).join('')}</div></div>`
}
export const mini = (vals) => { const m = Math.max(...vals, 1); return `<div class="og-mini" aria-hidden="true">${vals.map((v, i) => `<i${i === vals.length - 1 ? ' class="is-now"' : ''} style="--v: ${Math.round((v / m) * 100)}%"></i>`).join('')}</div>` }
export const heat = () => {
  const rows = ['00', '04', '08', '12', '16', '20'], base = [4, 2, 30, 62, 78, 40]
  return `<div class="og-heat" role="img" aria-label="Runs by time of day over 14 days. Busiest between noon and 8 pm.">${rows.map((r, ri) => `<span>${r}</span>` + Array.from({ length: 14 }, (_, c) => { const v = Math.max(0, Math.min(100, base[ri] + (((c * 37 + ri * 53) % 41) - 20) * (ri > 1 ? 1.4 : 0.3) - (c % 7 > 4 ? 30 : 0))); return `<i${c === 13 ? ' class="is-now"' : ''} style="--v: ${Math.round(v)}"></i>` }).join('')).join('')}</div>`
}
export const rank = (rows) => `<div class="og-rank">${rows.map(([name, value, pct, color]) => `<div><b>${color ? `<i class="og-sw" style="--c: var(--chart-${color})"></i>` : ''}${name}</b><span class="og-mono">${value}</span>${meter(pct, '', color ? `var(--chart-${color})` : '')}</div>`).join('')}</div>`
export const legend = (items) => `<div class="og-legend">${items.map(([n, c]) => `<span style="--c: var(--chart-${c})">${n}</span>`).join('')}</div>`
export const marks = (s) => `<span class="og-marks" role="img" aria-label="Last ${s.length} runs">${[...s].map((c) => `<i${c === 'f' ? ' class="is-failed"' : c === 's' ? ' class="is-stopped"' : c === 'w' ? ' class="is-working"' : ''}></i>`).join('')}</span>`

/* ---- Shell ---- */
const I = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>', inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', tools: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
  skills: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16v4M17 18h4"/>', usage: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  schedules: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', plus: '<path d="M12 5v14M5 12h14"/>'
}
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`
const navA = (id, active, href, inner) => `<a href="${href}.dc.html"${id === active ? ' class="is-active"' : ''}>${inner}</a>`
const item = (id, active, href, icon, label, extra = '') => navA(id, active, href, `${svg(icon)}<span class="og-nl">${label}</span>${extra}`)
const proj = (id, active, href, label, dot = '', extra = '') => navA(id, active, href, `<i class="og-grip" aria-hidden="true"></i><i class="og-dotm ${dot}"></i><span class="og-nl">${label}</span>${extra}`)
const sub = (id, session, href, dot, label) => `<a class="og-sub${id === session ? ' is-active' : ''}" href="${href}.dc.html"><i class="og-dotm ${dot}"></i><span class="og-nl">${label}</span></a>`
export const side = (a, session = '') => `<aside class="og-side" aria-label="Sidebar">
<div class="og-brand"><span class="og-mark" aria-hidden="true"></span><span>OrgAI</span></div>
<a class="og-jump" href="#" aria-label="Search or jump to">${svg('search')}<span class="og-nl">Search or jump to</span><span class="og-kbd og-right">Ctrl K</span></a>
<nav class="og-nav" aria-label="Main">${item('home', a, 'Main', 'home', 'Home')}${item('inbox', a, 'Inbox', 'bell', 'Needs you', '<span class="og-count is-needs og-right" aria-label="3 to answer">3</span>')}${item('chat', a, 'Chat', 'chat', 'Chat')}</nav>
<nav class="og-nav" aria-label="Helpers"><span class="og-nav-label">Helpers</span>${item('tools', a, 'ToolsHelper', 'tools', 'Tools helper')}${item('skills', a, 'SkillsHelper', 'skills', 'Skills helper')}</nav>
<nav class="og-nav" aria-label="Code projects"><span class="og-nav-label">Code projects<a class="og-right" href="NewProject.dc.html" aria-label="New code project" style="min-height: 0; padding: 0">${svg('plus')}</a></span>
${proj('harbor', a, 'Project', 'Harbor Notes API', 'is-working', '<span class="og-count is-needs og-right">2</span>')}${sub('r15', session, 'Live', 'is-working', 'R15 · Rename the notes route')}${sub('r16', session, 'Live', 'is-needs', 'R16 · Default page size')}${sub('r14', session, 'History', '', 'R14 · Nightly check')}${proj('quarry', a, 'Project', 'Quarry Data Pipeline')}${proj('lantern', a, 'Project', 'Lantern Mobile App')}</nav>
<nav class="og-nav" aria-label="Engagements"><span class="og-nav-label">Engagements<a class="og-right" href="NewProject.dc.html" aria-label="New engagement" style="min-height: 0; padding: 0">${svg('plus')}</a></span>
${proj('birch', a, 'Engagement', 'Birch Street Clinic tax review', 'is-working')}${sub('r4', session, 'Live', 'is-working', 'R4 · Draft the partner draw')}${proj('acme', a, 'Engagement', 'Acme Corp FY25 audit', 'is-needs', '<span class="og-count is-needs og-right">1</span>')}</nav>
<nav class="og-nav og-side-foot" aria-label="App">${item('usage', a, 'Usage', 'usage', 'Usage')}${item('schedules', a, 'Schedules', 'schedules', 'Schedules')}${item('settings', a, 'SetGeneral', 'settings', 'Settings')}</nav>
<div class="og-account"><i class="og-dotm" style="background: var(--success)"></i><span>Claude · Max</span>${meter(61, 'is-sm')}<span class="og-mono">61%</span></div>
</aside>`

const CODE_TABS = [['Home', 'Project'], ['Live', 'Live'], ['History', 'History'], ['Files', 'Files'], ['To-dos', 'Todos', 2], ['Team', 'Team'], ['Settings', 'PsBasics']]
const ENG_TABS = [['Home', 'Engagement'], ['Live', 'Live'], ['History', 'History'], ['Files', 'Files'], ['Knowledge', 'Knowledge'], ['To-dos', 'Todos', 1], ['Team', 'Team'], ['Settings', 'PsBasics']]
const HELPER_TABS = { chat: [['Live', 'Chat'], ['History', 'History'], ['To-dos', 'Todos']], tools: [['Live', 'ToolsHelper'], ['History', 'History']], skills: [['Live', 'SkillsHelper'], ['History', 'History']] }
export const top = (p) => {
  const tabs = p.project === 'harbor' ? CODE_TABS : p.project === 'birch' ? ENG_TABS : HELPER_TABS[p.helper]
  const name = p.project === 'harbor' ? 'Harbor Notes API' : p.project === 'birch' ? 'Birch Street Clinic tax review' : p.title
  const kind = p.project === 'harbor' ? tag('Code project') : p.project === 'birch' ? tag('Engagement') : ''
  const needs = p.project === 'harbor' ? `<a class="og-chip" style="border-color: var(--warning-border); color: var(--warning-text)" href="Inbox.dc.html">Needs you · 2</a>` : ''
  return `<header class="og-top"><div class="og-hist" role="group" aria-label="History"><button class="og-btn is-ghost is-sm" aria-label="Back" title="Back (Alt Left)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button><button class="og-btn is-ghost is-sm" aria-label="Forward" title="Forward (Alt Right)" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button></div><h1>${name}</h1>${kind}${tabs ? `<nav class="og-tabs" aria-label="Sections">${tabs.map(([t, h, n]) => `<a class="og-tab${t === p.tab ? ' is-active' : ''}" href="${h}.dc.html">${t}${n ? count(n) : ''}</a>`).join('')}</nav>` : ''}${spacer}${needs}${p.right ?? ''}</header>`
}
const rt = (on, dot, label, href) => `<a class="og-runtab${on ? ' is-active' : ''}" href="${href}.dc.html"><i class="og-dotm ${dot}"></i><span>${label}</span><span class="og-runtab-x" aria-label="Close">×</span></a>`
export const runtabs = () => `<nav class="og-runtabs" aria-label="Sessions in Harbor Notes API">${rt(true, 'is-working', 'R15 · Rename the notes route', 'Live')}${rt(false, 'is-needs', 'R16 · Default page size', 'Live')}${rt(false, '', 'R14 · Nightly check', 'History')}<a class="og-runtab is-new" href="NewRun.dc.html" aria-label="New session">+</a>${spacer}<span class="og-muted">3 sessions · 1 running · 1 needs you</span></nav>`
export const ctx = (sum, mid = '', actions = '') => `<div class="og-ctx"><p class="og-sum">${sum}</p>${mid}${spacer}${actions}</div>`
export const shell = (p) => `<div class="og" data-theme="{{theme}}">
${side(p.nav, p.session)}
<main class="og-main">
${top(p)}
<div class="og-page ${p.cls ?? ''}">
${p.body}
</div>
</main>
</div>`

const FONTS = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=JetBrains+Mono:wght@400;600&family=Space+Grotesk:wght@500;600&display=swap">'
export const doc = (title, inner, w, h, script = '') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="./orgai.css">
</head>
<body>
<x-dc>
<helmet>
${FONTS}
<style>
body{margin:0}
</style>
</helmet>
${inner}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"theme":{"editor":"enum","options":["dark","light"],"default":"dark"},"$preview":{"width":${w},"height":${h}}}'>
${script || `class Component extends DCLogic {
renderVals() {
return { theme: this.props.theme ?? 'dark' };
}
}`}
</script>
</body>
</html>
`
