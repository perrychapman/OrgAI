// Shared pieces of the file sheet boards: icons, the sheet, the bar each kind of file gets, the sample files.
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`
export const I = {
  expand: svg('<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>'),
  more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  pen: svg('<path d="M4 20h4l10-10-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
  hl: svg('<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>'),
  draw: svg('<path d="M3 17c3-7 6 4 9-2s5-3 9-6"/>'),
  box: svg('<rect x="4" y="5" width="16" height="14" rx="2"/>'),
  circle: svg('<circle cx="12" cy="12" r="8"/>'),
  erase: svg('<path d="m7 21-4.3-4.3a1 1 0 0 1 0-1.4l9.6-9.6a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L13 19"/><path d="M22 21H7M5 11l9 9"/>'),
  send: svg('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  check: svg('<path d="m5 12 5 5 9-10"/>'),
  caret: svg('<path d="m6 9 6 6 6-6"/>'),
  alert: svg('<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>'),
  find: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>')
}

// ---- the bar: one per kind, at the foot of the file ----
const B = (label, { cls = '', aria = '', title = '' } = {}) => `<button${cls ? ` class="${cls}"` : ''}${aria ? ` aria-label="${aria}"` : ''}${title ? ` title="${title}"` : ''}>${label}</button>`
const ZOOM = `${B('−', { aria: 'Zoom out' })}<span class="og-mono">100%</span>${B('+', { aria: 'Zoom in' })}`
const FIND = B(I.find, { aria: 'Find', title: 'Find' })
const NAV = (word, at, of, what) => `${B('‹', { aria: 'Previous ' + what })}<span class="og-mono">${word}${at} of ${of}</span>${B('›', { aria: 'Next ' + what })}`
const tools = (kind, active) => {
  const t = (id, label, title) => B(I[id], { cls: active === id ? 'is-active' : '', aria: label, title })
  const text = t('hl', 'Highlight', 'Highlight text or cells')
  const drawing = t('hl', 'Highlight', 'Highlight an area') + t('draw', 'Draw', 'Draw with a pen') + t('box', 'Box', 'Mark a box') + t('circle', 'Circle', 'Mark a circle')
  return `<span class="og-fbar-tools" role="group" aria-label="Mark-up tools">${kind === 'drawing' ? drawing : text}${t('erase', 'Erase', 'Erase a mark you have not sent')}<i></i></span>`
}
/** left = where you are, more = extras that fold away in mark-up, right = how you look at it, tools = which marks work. */
export const KINDS = {
  word: { name: 'Word', left: '<span class="og-mono">Page 1 of 3</span>', more: B('Outline') + FIND, right: ZOOM + B('Fit'), tools: 'text' },
  pdf: { name: 'PDF', left: NAV('', 1, 2, 'page'), more: B('Pages') + FIND, right: ZOOM + B('Fit'), tools: 'drawing' },
  xlsx: { name: 'Excel', left: B('Summary', { cls: 'is-active' }) + B('Raw data') + B('Limits'), more: FIND, right: ZOOM, tools: 'text' },
  csv: { name: 'CSV', left: '<span class="og-mono">5 rows · 4 columns</span>', more: B('Table', { cls: 'is-active' }) + B('Raw') + FIND, right: '', tools: 'text' },
  pptx: { name: 'PowerPoint', left: NAV('Slide ', 2, 8, 'slide'), more: B('Grid') + B('Notes'), right: B('Fit'), tools: 'drawing' },
  md: { name: 'Markdown', left: B('Read', { cls: 'is-active' }) + B('Source'), more: B('Outline') + FIND, right: '', tools: 'text' },
  diagram: { name: 'Diagram', left: B('Diagram', { cls: 'is-active' }) + B('Source'), more: '', right: ZOOM + B('Fit'), tools: 'drawing' },
  image: { name: 'Image', left: '', more: '<span class="og-mono">512 × 512 · 18 KB</span>' + B('Checker ▾', { aria: 'Background' }), right: ZOOM + B('Fit'), tools: 'drawing' },
  json: { name: 'JSON', left: B('Tree', { cls: 'is-active' }) + B('Raw'), more: B('Expand all') + B('Wrap'), right: B('Copy'), tools: 'text' }
}
export const bar = (kind, { cls = 'is-on', active = 'hl' } = {}) => {
  const k = KINDS[kind]
  return `<div class="og-fbar ${cls}" role="toolbar" aria-label="${k.name} controls">${tools(k.tools, active)}${k.left}<span class="og-spacer"></span>${k.more ? `<span class="og-fbar-more">${k.more}${k.right ? '<i></i>' : ''}</span>` : ''}${k.right}</div>`
}

/** The ask box at the foot of the sheet. Class and text arguments may be holes for the playing board. */
export const ask = ({ cls = '', markOn = false, markCls = '', markClick = '', ph = 'Ask for a change', typed = '', chip = '', chipCls = '', goClick = '', said = 'Sent. The team answers in the conversation.', saidIcon = I.check, saidAction = '', noMark = false } = {}) =>
  `<div class="og-fask ${cls}" role="group" aria-label="Ask the team for a change">${noMark ? '' : `<button class="og-btn is-ghost is-sm is-icon ${markCls || (markOn ? 'is-on' : '')}" aria-label="Mark up the file" title="Mark up the file"${markClick ? ` onClick="{{ ${markClick} }}"` : ''}>${I.pen}</button>`}<span class="og-fask-in"><input aria-label="Ask for a change" placeholder="${ph}">${typed ? `<span class="og-fask-ghost" aria-hidden="true">${typed}</span>` : ''}</span><button class="og-fask-chip ${chipCls}" aria-label="Show the marks">${chip}</button><button class="og-btn is-primary is-sm is-icon og-fask-go" aria-label="Send to the team" title="Send to the team"${goClick ? ` onClick="{{ ${goClick} }}"` : ''}>${I.send}</button><span class="og-fask-said" role="status">${saidIcon}<span>${said}</span>${saidAction}</span></div>`

export const verBtn = (label, of = '') => `<button class="og-fver" aria-haspopup="listbox" aria-label="Version ${label.replace('v', '')}${of}" title="Versions">${label}${I.caret}</button>`

/** One sheet: header, optional tabs, the file, the kind's bar, the ask box. Every argument is markup; holes are allowed. */
export const sheet = ({ cls = '', label = 'File', badge, title, meta, ver = verBtn('v1'), verPop = '', pill = '', tabs = '', body, bars = '', askBox = ask(), menu = '', on = {} }) => `<section class="og-fsheet ${cls}" aria-label="${label}">
<header class="og-fsheet-h"><span class="og-ficon">${badge}</span><div class="og-row-main"><span class="og-row-title">${title}</span><span class="og-row-meta"><span class="og-selwrap">${ver}${verPop}</span><span class="og-fmeta">${meta}</span>${pill}</span></div><button class="og-btn is-ghost is-sm is-icon" aria-label="Larger" title="Larger"${on.wide ? ` onClick="{{ ${on.wide} }}"` : ''}>${I.expand}</button><div class="og-selwrap is-end"><button class="og-btn is-ghost is-sm is-icon" aria-label="More" title="More" aria-haspopup="menu"${on.more ? ` onClick="{{ ${on.more} }}"` : ''}>${I.more}</button>${menu}</div><button class="og-btn is-ghost is-sm is-icon" aria-label="Close" title="Close (Esc)"${on.close ? ` onClick="{{ ${on.close} }}"` : ''}>${I.close}</button></header>
${tabs}
<div class="og-fsheet-b">${body}</div>
${bars}
${askBox}
</section>`

export const moreMenu = (cls = '') => `<div class="og-pop ${cls}" role="menu" aria-label="More"><button class="og-menu-i" role="menuitem">Edit</button><button class="og-menu-i" role="menuitem">Open in another app</button><button class="og-menu-i" role="menuitem">Show in folder</button><button class="og-menu-i" role="menuitem">Save as…</button><hr><button class="og-menu-i" role="menuitem">Rename…</button><button class="og-menu-i" role="menuitem">Copy path</button><button class="og-menu-i" role="menuitem">Copy source</button><hr><button class="og-menu-i" role="menuitem">Remove from list</button><button class="og-menu-i is-danger" role="menuitem">Delete file…</button></div>`

/** The card a file gets in the conversation, and in the peek. */
export const fcard = ({ badge, title, meta, state = 'Open', cls = '', click = '' }) => `<button class="og-fcard ${cls}"${click ? ` onClick="{{ ${click} }}"` : ''}><span class="og-ficon">${badge}</span><span class="og-fcard-t"><b>${title}</b><span>${meta}</span></span><span class="og-fcard-s">${state}</span></button>`
export const peek = ({ cls = '', card, closeClick = '' }) => `<div class="og-fpeek ${cls}" role="status">${card}<button class="og-btn is-ghost is-sm is-icon" aria-label="Dismiss" title="Dismiss"${closeClick ? ` onClick="{{ ${closeClick} }}"` : ''}>${I.close}</button></div>`

// ---- sample files. Each looks like the app it comes from. ----
const wordPage = (summary, redirect) => `<div class="og-wpage"><p class="w-title">Migrating from /notes to /memos</p><p class="w-sub">Harbor Notes API · release 0.2.0</p>${summary}<h2>What changes</h2><ul><li>Every <code>/notes</code> path becomes <code>/memos</code>.</li><li>Response bodies are unchanged.</li><li>${redirect}</li></ul><h2>Update a client</h2><table class="w-table"><thead><tr><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody><tr><td>GET /notes?cursor=abc</td><td>GET /memos?cursor=abc</td></tr><tr><td>POST /notes</td><td>POST /memos</td></tr><tr><td>DELETE /notes/:id</td><td>DELETE /memos/:id</td></tr></tbody></table><p>Run the test suite after the change. Twenty-four tests cover the new path.</p><div class="w-foot"><span>Harbor Notes API</span><span>Page 1 of 3</span></div></div><div class="og-wpage"><h2>Timeline</h2><p>The redirect stays for one release, so nothing has to change on the day.</p><div class="w-foot"><span>Harbor Notes API</span><span>Page 2 of 3</span></div></div>`
export const WORD_V1 = wordPage('<p>The public route was renamed on 10 December as part of the 0.2.0 release. <mark class="og-fhl">Every client that calls the old path should move to the new one when it can, although nothing breaks right away.</mark><span class="og-fpin" aria-label="Mark 1">1</span></p>', 'Old clients keep working through a redirect.')
export const WORD_V2 = wordPage('<p>The public route is now <code>/memos</code>. Old clients keep working until 0.3.0.</p>', 'The redirect from the old path ends in 0.3.0.')
export const PDF = `<div class="og-pdfpage"><div><h1>Harbor Notes API 0.2.0</h1><p class="p-sub">Release notes · 10 December</p><hr><h2>Highlights</h2><ul><li>The notes route is now the memos route.</li><li>Requests are rate limited per key: 120 a minute.</li><li>Lists page by cursor, 25 items by default.</li></ul><h2>Breaking changes</h2><p>Every path under /notes moved to /memos. A redirect keeps old clients working until 0.3.0, when it is removed.</p><h2>Upgrade</h2><p>Follow the migration guide, then run the test suite. Twenty-four tests cover the new path.</p></div><span class="p-foot"><span>Harbor Notes API</span><span>1</span></span></div><div class="og-pdfpage"><div><h2>Fixed</h2><ul><li>Cursor tokens no longer expire while a page is being read.</li><li>Deleting a memo twice now answers 404 both times.</li></ul></div><span class="p-foot"><span>Harbor Notes API</span><span>2</span></span></div>`
export const DOC_MD = `<article class="og-doc"><h1>Migrating from /notes to /memos</h1><p>The public route is now <code>/memos</code>. Old clients keep working until 0.3.0.</p><h2>What changes</h2><ul><li>Every <code>/notes</code> path becomes <code>/memos</code>.</li><li>Response bodies are unchanged.</li><li>The redirect from the old path ends in 0.3.0.</li></ul><h2>Update a client</h2><pre class="og-code">- GET /notes?cursor=abc
+ GET /memos?cursor=abc</pre><p>Run the test suite after the change. Twenty-four tests cover the new path.</p></article>`
/** A spreadsheet grid: column letters, row numbers, the file's cells, then empty cells to the edge. `head` bolds row 1 (a CSV). */
export const GRID = ({ head = true, hl = false, sel = '' } = {}) => {
  const rows = [['Endpoint', 'Requests', 'p95 ms', 'Limited'], ['GET /memos', '12,400', '41', '0'], ['POST /memos', '3,100', '58', '212'], ['GET /memos/:id', '8,900', '22', '0'], ['DELETE /memos/:id', '640', '35', '14']]
  const cols = ['A', 'B', 'C', 'D', 'E', 'F']
  const cell = (r, c) => {
    const v = rows[r]?.[c] ?? ''
    const num = r > 0 && c > 0 && v !== ''
    const marked = hl && ((r === 2 && c === 3) || (r === 4 && c === 3))
    const cls = [num ? 'is-num' : '', sel === cols[c] + (r + 1) ? 'is-sel' : ''].filter(Boolean).join(' ')
    return `<td${cls ? ` class="${cls}"` : ''}>${marked ? `<mark class="og-fhl is-on">${v}</mark>` : v}</td>`
  }
  return `<table class="og-xl"><thead><tr><th scope="col" aria-label="Row"></th>${cols.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${Array.from({ length: 16 }, (_, r) => `<tr${head && r === 0 ? ' class="is-head"' : ''}><th scope="row">${r + 1}</th>${cols.map((_, c) => cell(r, c)).join('')}</tr>`).join('')}</tbody></table>`
}
export const DECK = `<div class="og-slide"><span class="og-slide-k">Project kickoff</span><b>What ships in 0.2.0</b><span>Memos route, rate limits, cursor pagination</span></div>`
export const FLOW = `<div class="og-flow is-col" role="img" aria-label="Request flow: client, rate limiter, memos route, store"><div class="og-flow-box">Client</div><i></i><div class="og-flow-box is-accent">Rate limiter</div><i></i><div class="og-flow-box">Memos route</div><i></i><div class="og-flow-box">Store</div></div>`
export const IMAGE = `<div class="og-pv-img" role="img" aria-label="Logo preview"><span class="og-mark" style="width: 132px; height: 132px; border-radius: 34px"></span></div>`
export const JSONV = `<pre class="og-code og-json"><i>1</i>{
<i>2</i>  <b>"name"</b>: "harbor-notes-api",
<i>3</i>  <b>"version"</b>: "0.2.0",
<i>4</i>  <b>"rateLimit"</b>: {
<i>5</i>    <b>"windowMs"</b>: 60000,
<i>6</i>    <b>"max"</b>: 120
<i>7</i>  },
<i>8</i>  <b>"pagination"</b>: {
<i>9</i>    <b>"defaultSize"</b>: 25,
<i>10</i>    <b>"maxSize"</b>: 100
<i>11</i>  }
<i>12</i>}</pre>`
export const NONE = (badge, title, line, btn = 'Open', click = '') => `<div class="og-fnone"><span class="og-ficon">${badge}</span><b>${title}</b><span>${line}</span><button class="og-btn"${click ? ` onClick="{{ ${click} }}"` : ''}>${btn}</button></div>`
/** `look` picks the backdrop: page (Word), pdf, grid, stage (slides, diagrams, images) or none (text kinds). */
export const pane = (inner, cls = 'is-on', look = '') => `<div class="og-fpane ${look ? 'is-' + look + ' ' : ''}${cls}" tabindex="0">${inner}</div>`
