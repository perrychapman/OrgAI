// "Needs you" (was Inbox): laid out like a message client. Agents write to you; a list of messages on the left,
// the open message on the right with its reply bar. Click a message to open it; answer and it moves on to the next.
import { spacer, btn, link, search, select, ctx } from './site.mjs'

const MSG = [
  { id: 'm1', kind: 'a', i: 'IM', hue: 'h1', who: 'Implementer', where: 'Harbor Notes API', run: 'R15 · Rename the notes route', time: '2m', at: 'Today 12:41', label: 'Permission',
    sub: 'Can I run npm install?', pre: 'The tests need one package that is not installed yet.',
    body: `<p class="og-p">The tests need one package that is not installed yet. I would like to run this in the project folder:</p><pre class="og-code">npm install express-rate-limit</pre><p class="og-p">It adds one dependency. Nothing else changes.</p>`,
    acts: [['Allow once', 'is-primary', 'Allowed once'], ['Allow for this session', '', 'Allowed for this session'], ['Always allow in this project', '', 'Always allowed in this project'], ['Deny', 'is-danger', 'Denied']] },
  { id: 'm2', kind: 'a', i: 'OR', hue: 'h8', who: 'Orchestrator', where: 'Harbor Notes API', run: 'R16 · Default page size', time: '14m', at: 'Today 12:29', label: 'Question',
    sub: 'Which default page size?', pre: 'GET /memos returns every note today. I suggest 50.',
    body: `<p class="og-p">GET /memos returns every note today. Before I add paging I need a default page size.</p><p class="og-p">I suggest 50. It matches the list in the mobile client.</p>`,
    acts: [['50, as suggested', 'is-primary', '50'], ['25', '', '25'], ['100', '', '100']], note: 'Or type another answer' },
  { id: 'm3', kind: 'a', i: 'OR', hue: 'h8', who: 'Orchestrator', where: 'Acme Corp FY25 audit', run: 'R9 · Plan the fieldwork', time: '31m', at: 'Today 12:12', label: 'Question',
    sub: 'Which subsidiaries are in scope?', pre: 'The engagement letter says “its UK subsidiaries”. The group chart lists five.',
    body: `<p class="og-p">The engagement letter names Acme Corp and “its UK subsidiaries”. The group chart lists five companies, three of them in the UK.</p><div class="og-line"><a class="og-attach" href="Files.dc.html"><span class="og-ficon">PDF</span><span><b>Group structure chart</b><span>1 page</span></span></a></div><p class="og-p">Which should the fieldwork cover?</p>`,
    acts: [['The three UK companies', 'is-primary', 'The three UK companies'], ['All five', '', 'All five']], note: 'Or type another answer' },
  { id: 'm4', kind: 'r', i: 'OR', hue: 'h8', who: 'Orchestrator', where: 'Birch Street Clinic tax review', run: 'R4 · Draft the partner draw', time: '1h', at: 'Today 11:38', label: 'Finished',
    sub: 'Finished: Draft the partner draw', pre: 'The draft is ready. Two figures need your check.',
    body: `<p class="og-p">The draft is ready. Two figures need your check before it goes to the partners: the 2024 carry-forward and the March distribution.</p><div class="og-line"><a class="og-attach" href="Files.dc.html"><span class="og-ficon">CSV</span><span><b>Partner draw</b><span>Sheet · 14 rows</span></span></a><a class="og-attach" href="Files.dc.html"><span class="og-ficon">MD</span><span><b>Cover memo</b><span>Document · 1 page</span></span></a></div><p class="og-p og-muted">12 minutes · $0.84 · 3 agents</p>`,
    links: [['Open the files', 'is-primary', 'Files'], ['Open the run', '', 'Live']] },
  { id: 'm5', kind: 'r', i: 'OR', hue: 'h8', who: 'Orchestrator', where: 'Lantern Mobile App', run: 'R22 · Port the settings screen', time: '3h', at: 'Today 09:50', label: 'Stopped',
    sub: 'Stopped: Port the settings screen', pre: 'The build failed twice on the same error, so I stopped.',
    body: `<p class="og-p">The build failed twice on the same error, so I stopped rather than keep spending.</p><pre class="og-code">error TS2307: Cannot find module './theme'</pre><p class="og-p og-muted">7 minutes · $0.31 · nothing was merged</p>`,
    links: [['Try again', 'is-primary', 'Live'], ['Open the run', '', 'Live']] },
  { id: 'm6', kind: 'd', i: 'TE', hue: 'h6', who: 'Tester', where: 'Harbor Notes API', run: 'R15 · Rename the notes route', time: 'Yesterday', at: 'Yesterday 16:05', label: 'Permission',
    sub: 'Can I run the test suite?', pre: 'I would like to run npm test.',
    body: `<p class="og-p">I would like to run the tests in the project folder:</p><pre class="og-code">npm test</pre>`, acts: [] }
]
const msgRow = (m) => `<button class="og-msg {{rc.${m.id}}}" onClick="{{ pick.${m.id} }}"><span class="og-avatar ${m.hue}">${m.i}</span><span class="og-msg-b"><span class="og-msg-top"><b>${m.who}</b><span>${m.where}</span><time>${m.time}</time></span><span class="og-msg-sub">${m.sub}</span><span class="og-msg-pre"><span>${m.pre}</span><span class="og-msg-tag">{{tg.${m.id}}}</span></span></span></button>`
const pane = (m) => `<article class="og-mailpane {{pc.${m.id}}}">
<header class="og-read-h"><span class="og-avatar is-lg ${m.hue}">${m.i}</span><div class="og-row-main"><span class="og-row-title">${m.who} <span class="og-muted" style="font-weight: 400">to you</span></span><span class="og-row-meta">${m.where} · ${m.run}</span></div><span class="og-mono og-muted">${m.at}</span></header>
<div class="og-read-b"><h2 class="og-read-sub">${m.sub}</h2>${m.body}</div>
<footer class="og-reply {{ac.${m.id}}}">${m.note ? `<div class="og-line"><input class="og-input" aria-label="${m.note}" placeholder="${m.note}" style="flex: 1 1 220px">${btn('Send', 'is-sm')}</div>` : ''}<div class="og-line">${(m.acts ?? []).map((a, k) => (a[1] === 'is-danger' ? spacer : '') + `<button class="og-btn ${a[1]}" onClick="{{ act.${m.id}_${k} }}">${a[0]}</button>`).join('')}${(m.links ?? []).map((a) => btn(a[0], a[1], a[2])).join('')}${m.links ? `${spacer}<button class="og-btn is-ghost" onClick="{{ done.${m.id} }}">Mark as read</button>` : ''}</div></footer>
<footer class="og-reply is-done {{dc.${m.id}}}"><div class="og-line"><span class="og-status is-done">{{an.${m.id}}}</span>${spacer}<button class="og-btn is-ghost is-sm" onClick="{{ undo.${m.id} }}">Undo</button>${link('Open the run', 'Live')}</div></footer>
</article>`
const tab = (k, label) => `<button class="{{fc.${k}}}" onClick="{{ setF.${k} }}">${label}</button>`

const fopt = (k, label) => `<button class="og-opt {{fo.${k}}}" role="option" onClick="{{ setF.${k} }}"><span class="og-opt-t"><b>${label}</b></span><span class="og-count">{{fn.${k}}}</span><i aria-hidden="true">✓</i></button>`
const FILTER = `<div class="og-selwrap"><button class="og-sel {{fsc}}" aria-haspopup="listbox" onClick="{{ togF }}"><span>Show</span><b>{{flabel}}</b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><div class="og-pop {{fsc}}" role="listbox" aria-label="Show" style="width: 220px">${fopt('all', 'All')}${fopt('a', 'To answer')}${fopt('r', 'To read')}${fopt('d', 'Answered')}</div></div>`
export const INBOX_BODY = `
${ctx('<b>{{nAnswer}} to answer</b> · {{nRead}} to read', FILTER + search('Search messages') + select('Project', 'All projects', 'Harbor Notes API', 'Acme Corp FY25 audit'), '<button class="og-btn" onClick="{{ readAll }}">Mark all as read</button>')}
<div class="og-live is-mail">
<section class="og-card og-dock" aria-label="Messages">
<div class="og-dock-scroll"><div class="og-list">${MSG.map(msgRow).join('\n')}</div><div class="og-empty {{emptyCls}}">Nothing here.</div></div>
</section>
<section class="og-card og-dock og-read" aria-label="Message">
<div class="og-pv-bar"><button class="og-btn is-sm" aria-label="Previous message" onClick="{{ prev }}">‹</button><button class="og-btn is-sm" aria-label="Next message" onClick="{{ next }}">›</button><span class="og-mono og-muted">{{pos}}</span>${spacer}${link('Open the run', 'Live')}</div>
${MSG.map(pane).join('\n')}
</section>
</div>`

export const INBOX_SCRIPT = `
class Component extends DCLogic {
  componentDidMount() {
    var self = this, order = ['m1', 'm2', 'm3', 'm4', 'm5'];
    this.auto = setInterval(function () { var s = self.state || {}, cur = s.sel === undefined ? 'm1' : s.sel; if (s.auto_sel !== undefined && cur !== s.auto_sel) return; if (s.ans || s.flt || s.fopen) return; var next = order[(order.indexOf(cur) + 1) % order.length]; self.setState({ sel: next, auto_sel: next }); }, 3500);
  }
  componentWillUnmount() { clearInterval(this.auto); }
  renderVals() {
    var self = this, s = this.state || {};
    var K = ${JSON.stringify(Object.fromEntries(MSG.map((m) => [m.id, m.kind])))};
    var L = ${JSON.stringify(Object.fromEntries(MSG.map((m) => [m.id, m.label])))};
    var A = ${JSON.stringify(Object.fromEntries(MSG.map((m) => [m.id, (m.acts ?? []).map((a) => a[2])])))};
    var ids = ${JSON.stringify(MSG.map((m) => m.id))};
    var ans = s.ans || { m6: 'Allowed for this session' }, read = s.read || {}, sel = s.sel || 'm1', flt = s.flt || 'all';
    var kindOf = function (id) { return ans[id] ? 'd' : K[id] === 'r' ? (read[id] ? 'x' : 'r') : K[id]; };
    var shown = ids.filter(function (id) { var k = kindOf(id); return flt === 'all' || k === flt; });
    var copy = function (o) { var n = {}; Object.keys(o).forEach(function (k) { n[k] = o[k]; }); return n; };
    var open = function (id) { var r = copy(read); if (K[id] === 'r') r[id] = true; self.setState({ sel: id, read: r }); };
    var rc = {}, tg = {}, pc = {}, ac = {}, dc = {}, an = {}, pick = {}, act = {}, done = {}, undo = {}, nA = 0, nR = 0;
    ids.forEach(function (id) {
      var k = kindOf(id);
      if (k === 'a') nA++; if (k === 'r') nR++;
      rc[id] = (id === sel ? 'is-selected ' : '') + (k === 'a' ? 'is-answer' : k === 'r' ? 'is-unread' : k === 'd' ? 'is-done' : '') + (L[id] === 'Stopped' ? ' is-stopped' : '') + (shown.indexOf(id) < 0 ? ' og-hide' : '');
      tg[id] = k === 'a' ? L[id] : k === 'd' ? '✓ ' + ans[id] : L[id];
      pc[id] = id === sel ? '' : 'og-hide';
      ac[id] = k === 'd' ? 'og-hide' : '';
      dc[id] = k === 'd' ? '' : 'og-hide';
      an[id] = ans[id] ? (K[id] === 'a' && A[id].length < 4 ? 'You answered: ' : 'You: ') + ans[id] : '';
      pick[id] = function () { open(id); };
      done[id] = function () { var r = copy(read); r[id] = true; self.setState({ read: r }); };
      undo[id] = function () { var a = copy(ans); delete a[id]; self.setState({ ans: a }); };
      A[id].forEach(function (label, i) {
        act[id + '_' + i] = function () {
          var a = copy(ans); a[id] = label;
          var nextId = ids.filter(function (x) { return x !== id && K[x] === 'a' && !a[x]; })[0];
          self.setState({ ans: a, sel: nextId || id });
        };
      });
    });
    var at = shown.indexOf(sel);
    var step = function (d) { return function () { if (!shown.length) return; var i = at < 0 ? 0 : Math.max(0, Math.min(shown.length - 1, at + d)); open(shown[i]); }; };
    var fo = {}, fn = {}, setF = {}, fopen = !!s.fopen, NAMES = { all: 'All', a: 'To answer', r: 'To read', d: 'Answered' };
    ['all', 'a', 'r', 'd'].forEach(function (k) {
      var list = ids.filter(function (id) { return k === 'all' || kindOf(id) === k; });
      fo[k] = flt === k ? 'is-on' : ''; fn[k] = String(list.length);
      setF[k] = function () { self.setState({ flt: k, fopen: false, sel: list.indexOf(sel) < 0 && list.length ? list[0] : sel }); };
    });
    return {
      theme: this.props.theme || 'dark', nAnswer: String(nA), nRead: String(nR), rc: rc, tg: tg, pc: pc, ac: ac, dc: dc, an: an, pick: pick, act: act, done: done, undo: undo,
      fo: fo, fn: fn, setF: setF, fsc: fopen ? 'is-open' : '', flabel: NAMES[flt], togF: function () { self.setState({ fopen: !fopen }); }, pos: at < 0 ? '' : (at + 1) + ' of ' + shown.length, emptyCls: shown.length ? 'og-hide' : '', prev: step(-1), next: step(1),
      readAll: function () { var r = {}; ids.forEach(function (id) { r[id] = true; }); self.setState({ read: r }); }
    };
  }
}
`
