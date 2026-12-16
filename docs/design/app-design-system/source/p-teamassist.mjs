// Team assistant, redone. On the page it is one slim bar: ask the Architect, and one "Suggestions" button.
// "Recommend tools and skills" and "Re-check setup" returned the same list (one uses the AI, one is a free check),
// so they are one Check with a choice of how. The list opens in a pop-up with room for the cards, gaps and sources.
import { spacer, st, btn, tag, select } from './site.mjs'
import { ICO } from './p-live.mjs'
import { ROLE_VALS, ROLE_RETURN } from './p-role.mjs'

const sparkle = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16v4M17 18h4"/></svg>'
const gear = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>'
const go = '<svg class="og-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>'

export const TRAY = `<section class="og-card og-tray is-slim" aria-label="Team assistant">
<div class="og-askbar">${sparkle}<input class="og-input" aria-label="Ask the Architect" placeholder="Ask the Architect to change the team"><button class="og-btn is-primary is-sm">Ask</button><i class="og-vr" aria-hidden="true"></i><button class="og-btn is-sm" onClick="{{ openAssist }}">Suggestions <span class="og-count is-needs">{{nOpen}}</span></button><button class="og-btn is-ghost is-sm" aria-label="Team assistant settings" title="Team assistant settings">${gear}</button></div>
<span class="og-hint">You approve every change before it is made. Asking uses your plan.</span>
</section>`

const SUG = [
  { id: 's1', kind: 'skill', name: 'code-review', for: 'Reviewer', one: 'Reviews a change for bugs and missing tests', tags: ['Skill', 'On this computer'],
    why: 'Reviewer is asked to check changes in most runs and has no skill for it yet.', know: [], roles: [['Reviewer', true], ['Implementer', false], ['Orchestrator', false]], access: false, added: 'Added to Reviewer' },
  { id: 's2', kind: 'plug', name: 'GitHub', for: 'Reviewer and Implementer', one: 'Read issues and pull requests', tags: ['Connection', 'Your library'],
    why: 'Nine of the last twelve runs read or opened pull requests by hand.', know: ['Needs sign in'], roles: [['Reviewer', true], ['Implementer', true], ['Orchestrator', false]], access: true, added: 'Added to Reviewer and Implementer', setup: true },
  { id: 's3', kind: 'web', name: 'Web fetch', for: 'Researcher', one: 'Read pages from the web', tags: ['Connection', 'Curated list'],
    why: 'Researcher has no tools at all, so it cannot look anything up.', know: ['Sends requests to the internet'], cmd: 'npx -y @modelcontextprotocol/server-fetch', roles: [['Researcher', true], ['Orchestrator', false]], access: false, added: 'Added to Researcher' }
]
const sug = (s) => `<article class="og-sug {{sg.${s.id}}}">
<button class="og-sug-h" onClick="{{ exp.${s.id} }}"><span class="og-ico k-${s.kind}">${ICO}</span><span class="og-row-main"><span class="og-row-title">${s.name}</span><span class="og-row-meta">For ${s.for} · ${s.one}</span></span>${s.tags.map((t) => tag(t)).join('')}${go}</button>
<div class="og-sug-b">
<p class="og-p">${s.why}</p>
${s.cmd ? `<div class="og-stack" style="gap: 6px"><div class="og-line"><span class="og-hint">This exact command gets added</span><span class="og-chip" style="border-color: var(--danger-border, var(--danger)); color: var(--danger-text)">Runs code on this computer</span></div><pre class="og-code">${s.cmd}</pre></div>` : ''}
${s.know.length ? `<div class="og-line"><span class="og-label">Good to know</span>${s.know.map((k) => tag(k)).join('')}</div>` : ''}
<div class="og-sug-who"><span class="og-label">Give it to</span><div class="og-line">${s.roles.map(([r, on]) => `<button class="og-chip${on ? ' is-accent' : ''}" aria-pressed="${on}">${on ? '✓ ' : ''}${r}</button>`).join('')}</div>${s.access ? `<span class="og-label">Access</span><div class="og-line"><div class="og-seg"><button class="is-active">Can read</button><button>Can read and change</button></div></div>` : ''}</div>
<div class="og-line"><button class="og-btn is-primary is-sm" onClick="{{ apply.${s.id} }}">Apply</button><button class="og-btn is-ghost is-sm" onClick="{{ dismiss.${s.id} }}">Dismiss</button>${spacer}${btn('Details', 'is-ghost is-sm')}</div>
</div>
<div class="og-sug-done">${st('done', s.added)}<b>${s.name}</b>${spacer}${s.setup ? btn('Finish setup', 'is-sm', 'SetTools') : ''}<button class="og-btn is-ghost is-sm" onClick="{{ undo.${s.id} }}">Undo</button></div>
<div class="og-sug-gone"><span class="og-muted">Dismissed <b>${s.name}</b></span>${spacer}<button class="og-btn is-ghost is-sm" onClick="{{ undo.${s.id} }}">Undo</button></div>
</article>`
const pstep = (i, t) => `<div class="og-pstep {{ps.s${i}}}"><i aria-hidden="true"></i><span>${t}</span></div>`
const srow = (a, b) => `<div class="og-line" style="flex-wrap: nowrap"><span style="flex: 1; min-width: 0">${a}</span><span class="og-mono og-muted">${b}</span></div>`

export const MODAL = `<div class="og-overlay {{c.assist}}"><section class="og-card og-modal is-wide" role="dialog" aria-label="Tools and skills for this team">
<div class="og-card-h"><h2>Tools and skills for this team</h2><span class="og-muted">{{checkedLine}}</span>${spacer}<button class="og-btn is-ghost is-sm" aria-label="Close" onClick="{{ closeAssist }}">×</button></div>
<div class="og-assist-bar"><span class="og-label">For</span><div style="flex: 0 1 170px">${select('For', 'The whole team', 'Orchestrator', 'Implementer', 'Reviewer', 'Researcher')}</div>
<div class="og-seg" role="group" aria-label="How to check"><button class="{{fc.quick}}" onClick="{{ setMode.quick }}">Quick check · free</button><button class="{{fc.ai}}" onClick="{{ setMode.ai }}">AI review · uses your plan</button></div>
<label class="og-line" style="gap: 8px"><button class="og-switch" role="switch" aria-checked="{{outside}}" aria-label="Also look outside your library" onClick="{{ togOutside }}"></button><span>Also look outside your library</span></label>
${spacer}<button class="og-btn {{checkCls}}" onClick="{{ check }}">{{checkLabel}}</button></div>
<p class="og-assist-note">{{modeNote}}</p>
<div class="og-assist-work {{c.working}}" aria-live="polite"><div class="og-psteps">${pstep(0, 'Reading this repository')}${pstep(1, 'Checking your library and this computer')}${pstep(2, 'Looking at past runs')}${pstep(3, 'Matching what it found to roles')}</div><div class="og-pulse is-on"></div><span class="og-hint">Esc cancels. Anything already found is kept.</span></div>
<div class="og-modal-b is-assist {{c.results}}">
<div class="og-modal-main">
<div class="og-line"><h3 class="og-sect-h">{{headLine}}</h3>${spacer}<span class="og-muted">2 new since your last run</span></div>
${SUG.map(sug).join('\n')}
</div>
<aside class="og-assist-side">
<div class="og-stack" style="gap: 8px"><h3 class="og-sect-h">Gaps <span class="og-count">2</span></h3><span class="og-hint">What a role needs that nothing in your library covers.</span>
<div class="og-tile"><span><b class="og-strong">Researcher:</b> no way to read PDF files.</span><div class="og-line">${btn('Ask the Architect', 'is-sm')}${btn('Dismiss', 'is-ghost is-sm')}</div></div>
<div class="og-tile"><span><b class="og-strong">Tester:</b> nothing to run the mobile build.</span><div class="og-line">${btn('Ask the Architect', 'is-sm')}${btn('Dismiss', 'is-ghost is-sm')}</div></div></div>
<div class="og-stack" style="gap: 6px"><h3 class="og-sect-h">What was checked</h3>${srow('This repository', '3 found')}${srow('Your library', '8 found')}${srow('This computer', '2 found')}${srow('Past runs', '12 signals')}${srow('Outside sources', '{{outsideState}}')}</div>
<div class="og-stack" style="gap: 6px"><h3 class="og-sect-h">Dismissed <span class="og-count">1</span></h3><div class="og-line" style="flex-wrap: nowrap"><span style="flex: 1">Slack</span>${btn('Restore', 'is-ghost is-sm')}</div></div>
</aside>
</div>
<div class="og-dialog-foot"><span class="og-muted" style="margin-right: auto">Nothing is added until you press Apply. Every Apply can be undone.</span><button class="og-btn is-primary" onClick="{{ closeAssist }}">Done</button></div>
</section></div>`

export const teamScript = (openDefault) => `
class Component extends DCLogic {
  componentDidMount() {
    var self = this;
    this.setState(${openDefault ? "{ assist: true, phase: 'working', step: 0 }" : "{ assist: false, phase: 'results', step: 0 }"});
    this.timer = setInterval(function () {
      var s = self.state || {};
      if (s.phase !== 'working') return;
      if ((s.step || 0) >= 3) self.setState({ phase: 'results', checked: true }); else self.setState({ step: (s.step || 0) + 1 });
    }, 800);
    this.rauto = setInterval(function () { var s = self.state || {}, cur = s.rt || 'role'; if (s.auto_rt !== undefined && cur !== s.auto_rt) return; if (s.assist) return; var order = ['role', 'model', 'access', 'team'], next = order[(order.indexOf(cur) + 1) % 4]; self.setState({ rt: next, auto_rt: next }); }, 4000);
  }
  componentWillUnmount() { clearInterval(this.timer); clearInterval(this.rauto); }
  renderVals() {
    var self = this, s = this.state || {};${ROLE_VALS}
    var ids = ['s1', 's2', 's3'];
    var assist = s.assist == null ? ${openDefault} : !!s.assist, phase = s.phase || 'results', step = s.step || 0;
    var mode = s.mode || 'quick', outside = !!s.outside, cards = s.cards || {}, open = s.open === undefined ? 's1' : s.open;
    var set = function (id, v) { var n = {}; ids.forEach(function (x) { n[x] = cards[x] || ''; }); n[id] = v; return n; };
    var sg = {}, exp = {}, apply = {}, dismiss = {}, undo = {}, nOpen = 0;
    ids.forEach(function (id) {
      var c = cards[id] || '';
      if (!c) nOpen++;
      sg[id] = c === 'applied' ? 'is-applied' : c === 'gone' ? 'is-gone' : open === id ? 'is-open' : '';
      exp[id] = function () { self.setState({ open: open === id ? '' : id }); };
      var next = function () { return ids.filter(function (x) { return x !== id && !cards[x]; })[0] || ''; };
      apply[id] = function () { self.setState({ cards: set(id, 'applied'), open: next() }); };
      dismiss[id] = function () { self.setState({ cards: set(id, 'gone'), open: next() }); };
      undo[id] = function () { self.setState({ cards: set(id, ''), open: id }); };
    });
    var working = phase === 'working';
    var ps = {}; [0, 1, 2, 3].forEach(function (i) { ps['s' + i] = i < step ? 'is-done' : i === step ? 'is-now' : ''; });
    var hide = function (show) { return show ? '' : 'og-hide'; };
    return {
      ${ROLE_RETURN}
      theme: this.props.theme || 'dark', nOpen: String(nOpen), sg: sg, exp: exp, apply: apply, dismiss: dismiss, undo: undo, ps: ps,
      c: { assist: assist ? 'is-open' : '', working: hide(working), results: hide(!working) },
      fc: { quick: mode === 'quick' ? 'is-active' : '', ai: mode === 'ai' ? 'is-active' : '' },
      setMode: { quick: function () { self.setState({ mode: 'quick' }); }, ai: function () { self.setState({ mode: 'ai' }); } },
      outside: outside ? 'true' : 'false', togOutside: function () { self.setState({ outside: !outside }); },
      outsideState: outside ? '4 found' : 'not searched',
      modeNote: mode === 'quick' ? 'Quick check matches your library to each role by what the role does. Free, takes a few seconds.' : 'AI review reads the repository and past runs to choose. Counts toward your usage, likely under $0.10.',
      checkLabel: working ? 'Cancel' : 'Check again', checkCls: working ? '' : 'is-primary',
      checkedLine: working ? 'Checking…' : 'Checked just now · ' + (mode === 'quick' ? 'quick check' : 'AI review'),
      headLine: nOpen === 0 ? 'Nothing left to review' : nOpen + ' to review',
      check: function () { if (working) self.setState({ phase: 'results' }); else self.setState({ phase: 'working', step: 0, cards: {}, open: 's1' }); },
      openAssist: function () { self.setState({ assist: true }); },
      closeAssist: function () { self.setState({ assist: false }); }
    };
  }
}
`
export const ROLE_FRAMES = ['model', 'access', 'team'].map((rt) => ({ name: 'tab-' + rt, state: { assist: false, rt } }))
export const FRAMES = [{ name: 'closed', state: { assist: false } }, { name: 'working', state: { assist: true, phase: 'working', step: 1 } }, { name: 'results', state: { assist: true, phase: 'results' } }, { name: 'applied', state: { assist: true, phase: 'results', mode: 'ai', outside: true, cards: { s1: 'applied', s2: '', s3: 'gone' }, open: 's2' } }]
