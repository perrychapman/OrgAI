// Files: the file's content is the page. A compact list on the left (the default view), the selected file large on the
// right with viewing controls that fit its type. Click a row to switch file and controls.
import { spacer, btn, chip, tag, count, seg, search, select, tabsInset, ctx } from './site.mjs'

const FILES = [
  ['m1', 'MD', 'Migration guide', 'Markdown · v3 · 2 hours ago'],
  ['d1', 'DGM', 'Request flow', 'Diagram · v1 · 1 open note'],
  ['s1', 'DECK', 'Project deck', 'Deck · v2 · 8 slides'],
  ['c1', 'CSV', 'Load test report', 'CSV · v2 · 4 rows'],
  ['i1', 'IMG', 'Logo', 'Image · v1 · 512 × 512'],
  ['j1', 'JSON', 'Config', 'JSON · v1 · 14 lines'],
  ['m2', 'MD', 'API reference', 'Markdown · v7 · yesterday'],
  ['d2', 'DGM', 'Large system map', 'Diagram · v1 · 1 open note']
]
const rowOf = ([id, k, name, meta]) => `<button class="og-row {{c.${id}}}" onClick="{{ pick.${id} }}"><span class="og-ficon">${k}</span><div class="og-row-main"><span class="og-row-title">${name}</span><span class="og-row-meta">${meta}</span></div></button>`
const zoom = `${btn('−', 'is-sm')}<span class="og-mono">100%</span>${btn('+', 'is-sm')}${btn('Fit', 'is-ghost is-sm')}`
const bar = (...x) => `<div class="og-pv-bar">${x.join('')}</div>`
const pane = (k, toolbar, stage, after = '') => `<div class="og-pv-pane k-${k}">${toolbar}<div class="og-pv-stage">${stage}</div>${after}</div>`

const DOC = pane('doc', bar(seg(['Read', 'Source']), btn('Outline', 'is-ghost is-sm'), btn('A−', 'is-sm'), btn('A+', 'is-sm'), spacer, btn('Find', 'is-ghost is-sm'), btn('Copy', 'is-ghost is-sm')),
  `<article class="og-doc"><h1>Migrating from /notes to /memos</h1><p>The public route was renamed on 10 December. Old clients keep working for one release through a redirect.</p><h2>What changes</h2><ul><li>Every <code>/notes</code> path becomes <code>/memos</code>.</li><li>Response bodies are unchanged.</li><li>The redirect from the old path is removed in 0.3.0.</li></ul><h2>Update a client</h2><pre class="og-code">- GET /notes?cursor=abc\n+ GET /memos?cursor=abc</pre><p>Run the test suite after the change. Twenty-four tests cover the new path.</p></article>`)
const box = (t, cls = '') => `<div class="og-flow-box ${cls}">${t}</div>`
const DIAGRAM = pane('diagram', bar(seg(['Diagram', 'Split', 'Source']), zoom, spacer, btn('Export', 'is-ghost is-sm')),
  `<div class="og-flow" role="img" aria-label="Request flow: client, rate limiter, memos route, store">${box('Client')}<i></i>${box('Rate limiter', 'is-accent')}<i></i>${box('Memos route')}<i></i>${box('Store')}</div>`)
const DECK = pane('deck', bar(btn('‹', 'is-sm'), '<span class="og-mono">Slide 2 of 8</span>', btn('›', 'is-sm'), seg(['Slide', 'Grid']), btn('Speaker notes', 'is-ghost is-sm'), spacer, btn('Present', 'is-sm')),
  `<div class="og-slide"><span class="og-slide-k">Project kickoff</span><b>What ships in 0.2.0</b><span>Memos route, rate limits, cursor pagination</span></div>`,
  `<div class="og-thumbs" aria-label="Slides"><i></i><i class="is-on"></i><i></i><i></i><i></i><i></i><i></i><i></i></div>`)
const SHEET = pane('sheet', bar(seg(['Table', 'Raw']), search('Filter rows'), '<span class="og-mono og-muted">4 rows · 4 columns</span>', spacer, btn('Wrap', 'is-ghost is-sm'), btn('Copy', 'is-ghost is-sm')),
  `<div class="og-scroll" style="flex: 1"><table class="og-table" style="min-width: 480px">
<thead><tr><th scope="col" style="width: 34%">Endpoint</th><th scope="col" class="is-num" style="width: 22%">Requests</th><th scope="col" class="is-num" style="width: 22%">p95 ms</th><th scope="col" class="is-num" style="width: 22%">Limited</th></tr></thead>
<tbody>
<tr><th scope="row">GET /memos</th><td class="is-num">12,400</td><td class="is-num">41</td><td class="is-num">0</td></tr>
<tr><th scope="row">POST /memos</th><td class="is-num">3,100</td><td class="is-num">58</td><td class="is-num">212</td></tr>
<tr><th scope="row">GET /memos/:id</th><td class="is-num">8,900</td><td class="is-num">22</td><td class="is-num">0</td></tr>
<tr><th scope="row">DELETE /memos/:id</th><td class="is-num">640</td><td class="is-num">35</td><td class="is-num">14</td></tr>
</tbody></table></div>`)
const IMAGE = pane('image', bar(zoom, btn('Actual size', 'is-ghost is-sm'), seg(['Checker', 'Dark', 'Light']), spacer, '<span class="og-mono og-muted">512 × 512 · 18 KB</span>'),
  `<div class="og-pv-img" role="img" aria-label="Logo preview"><span class="og-mark" style="width: 160px; height: 160px; border-radius: 40px"></span></div>`)
const JSONV = pane('json', bar(seg(['Tree', 'Raw']), btn('Expand all', 'is-ghost is-sm'), btn('Collapse all', 'is-ghost is-sm'), spacer, btn('Wrap', 'is-ghost is-sm'), btn('Copy', 'is-ghost is-sm')),
  `<pre class="og-code og-json">{\n  <b>"name"</b>: "harbor-notes-api",\n  <b>"version"</b>: "0.2.0",\n  <b>"rateLimit"</b>: {\n    <b>"windowMs"</b>: 60000,\n    <b>"max"</b>: 100\n  },\n  <b>"features"</b>: {\n    <b>"cursorPagination"</b>: true,\n    <b>"memosRoute"</b>: true\n  }\n}</pre>`)

export const FILES_BODY = `
${ctx('<b>12 files</b> from 7 runs · 3 open notes', search('Title, file, kind or role') + select('Kind', 'All kinds', 'Markdown · 3', 'Diagram · 4', 'Deck · 1') + select('Run', 'All runs') + seg(['List', 'Grid']), btn('Select'))}
<div class="og-live is-files">
<section class="og-card og-dock"><div class="og-card-h"><h2>Files</h2>${count(12)}${spacer}${select('Sort', 'Newest first', 'Name', 'Kind')}</div>
<div class="og-dock-scroll"><div class="og-list">${FILES.map(rowOf).join('\n')}</div></div></section>
<section class="og-card og-dock og-pv is-{{pv.kind}}">
<div class="og-card-h"><h2>{{pv.title}}</h2><span class="og-mono og-muted">{{pv.meta}}</span>${spacer}${btn('Edit', 'is-sm')}${btn('Ask the team to revise', 'is-sm')}${btn('Open', 'is-ghost is-sm')}</div>
<nav class="og-tabs is-inset"><button class="og-tab is-active">Preview</button><button class="og-tab">{{pv.ver}}</button><button class="og-tab">{{pv.notes}}</button></nav>
${DOC}${DIAGRAM}${DECK}${SHEET}${IMAGE}${JSONV}
</section>
</div>`

export const FILES_SCRIPT = `
class Component extends DCLogic {
  componentDidMount() {
    var self = this, order = ['m1', 'd1', 's1', 'c1', 'i1', 'j1'];
    this.auto = setInterval(function () { var s = self.state || {}, cur = s.sel === undefined ? 'm1' : s.sel; if (s.auto_sel !== undefined && cur !== s.auto_sel) return; var next = order[(order.indexOf(cur) + 1) % order.length]; self.setState({ sel: next, auto_sel: next }); }, 3500);
  }
  componentWillUnmount() { clearInterval(this.auto); }
  renderVals() {
    var self = this;
    var F = {
      m1: ['doc', 'Migration guide', 'Markdown · v3 · Implementer · R13', 'Versions · 3', 'Notes · 0'],
      d1: ['diagram', 'Request flow', 'Diagram · v1 · Orchestrator · R7', 'Versions · 1', 'Notes · 1'],
      s1: ['deck', 'Project deck', 'Deck · v2 · Orchestrator · R9', 'Versions · 2', 'Notes · 0'],
      c1: ['sheet', 'Load test report', 'CSV · v2 · Tester · R12', 'Versions · 2', 'Notes · 0'],
      i1: ['image', 'Logo', 'Image · v1 · Implementer · R5', 'Versions · 1', 'Notes · 0'],
      j1: ['json', 'Config', 'JSON · v1 · Implementer · R5', 'Versions · 1', 'Notes · 0'],
      m2: ['doc', 'API reference', 'Markdown · v7 · Implementer · R13', 'Versions · 7', 'Notes · 0'],
      d2: ['diagram', 'Large system map', 'Diagram · v1 · Orchestrator · R7', 'Versions · 1', 'Notes · 1']
    };
    var sel = (this.state && this.state.sel) || 'm1';
    var c = {}, pick = {};
    Object.keys(F).forEach(function (k) {
      c[k] = k === sel ? 'is-selected' : '';
      pick[k] = function () { self.setState({ sel: k }); };
    });
    var f = F[sel];
    return { theme: this.props.theme || 'dark', c: c, pick: pick, pv: { kind: f[0], title: f[1], meta: f[2], ver: f[3], notes: f[4] } };
  }
}
`
