// New run: the settings are one banner of selectors under the task box, not a panel. Click a selector to open its menu.
import { spacer, av, btn, chip, count, row, list, card, ctx } from './site.mjs'

export const SELECTORS = {
  model: { label: 'Model', def: 0, groups: { 0: 'Claude · subscription', 3: 'OpenAI Codex · API key' }, search: 'Search models', foot: 'The lead agent. Other roles keep their own.',
    opts: [['Opus 5.5', 'claude-opus-5-5 · most capable'], ['Sonnet 5.5', 'claude-sonnet-5-5 · fast and capable'], ['Haiku 5.5', 'claude-haiku-5-5 · fastest, lowest cost'], ['Codex default', 'the connection’s default model']] },
  effort: { label: 'Effort', def: 0, opts: [['Model default', 'Let the model decide how hard to think'], ['Low', 'Quick answers, least cost'], ['Medium', 'A balance of speed and care'], ['High', 'Slower, more thorough'], ['Max', 'As thorough as it gets, costs most']] },
  ask: { label: 'Permissions', def: 0, foot: 'Only for this run. The project keeps its own setting.',
    opts: [['Ask before risky actions', 'Edits go ahead; installs, deletes and pushes ask'], ['Ask before every change', 'Every edit and command waits for you'], ['Follow the rules', 'Asks only when a rule or limit says so']] },
  plan: { label: 'Planning', def: 0, opts: [['Plan first', 'Writes a plan, then works through it'], ['Straight to work', 'No written plan; best for small tasks'], ['Plan only', 'Reads and plans; changes nothing']] },
  goal: { label: 'Goal', def: 0, opts: [['None', 'Stops when the team reports back'], ['Until tests pass', 'Keeps going until the test command passes'], ['Custom goal', 'Describe when the run is done']] },
  limit: { label: 'Spending limit', def: 1, foot: 'Pauses and asks at the limit. Only lower than the project’s $5.00.',
    opts: [['$1.00', 'A small task'], ['$5.00', 'The project default'], ['$2.50', 'Half the project limit'], ['Custom', 'Type an amount']] }
}
const chev = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'
const sel = (k) => {
  const s = SELECTORS[k]
  return `<div class="og-selwrap"><button class="og-sel {{sc.${k}}}" aria-haspopup="listbox" onClick="{{ tog.${k} }}"><span>${s.label}</span><b>{{val.${k}}}</b>${chev}</button><div class="og-pop {{sc.${k}}}" role="listbox" aria-label="${s.label}">${s.search ? `<input class="og-input" aria-label="${s.search}" placeholder="${s.search}" style="height: 28px; font-size: 12px; margin: 2px 2px 4px; width: auto">` : ''}${s.opts.map((o, i) => `${s.groups?.[i] ? `<span class="og-pop-g">${s.groups[i]}</span>` : ''}<button class="og-opt {{oc.${k}_${i}}}" role="option" onClick="{{ pick.${k}_${i} }}"><span class="og-opt-t"><b>${o[0]}</b><span>${o[1]}</span></span><i aria-hidden="true">✓</i></button>`).join('')}${s.foot ? `<span class="og-pop-f">${s.foot}</span>` : ''}</div></div>`
}

export const NEWRUN_BODY = `
${ctx('Nothing is sent until you start.', '', btn('Cancel', 'is-ghost', 'Project'))}
<div class="og-composer"><textarea aria-label="Task" rows="4" placeholder="What should the team do?"></textarea>
<div class="og-setbar" role="group" aria-label="Run settings">${Object.keys(SELECTORS).map(sel).join('')}${spacer}<button class="og-btn is-ghost is-sm" onClick="{{ reset }}">Reset</button></div></div>
<div class="og-line">${av('OR', 8)}${av('IM', 1)}${av('RE', 3)}${av('TE', 6)}<span class="og-muted">Orchestrator, Implementer, Reviewer and Tester · likely $0.60 to $1.40 · 8 to 15 min</span>${spacer}${btn('Save as a schedule', 'is-ghost', 'Schedules')}<span class="og-kbd">Ctrl Enter</span>${btn('Start run', 'is-primary', 'Live')}</div>
${card('Or pick up from', { n: count(2) }, list(
    row('Audit every route for missing auth', 'Failed on Tuesday · continues where it stopped', btn('Try again', 'is-sm')),
    row('Add a rate limit to POST /notes', 'To-do', btn('Start session', 'is-sm'))
  ))}`

export const NEWRUN_SCRIPT = `
class Component extends DCLogic {
  componentDidMount() {
    var self = this, order = ['model', 'effort', 'ask', 'plan', 'goal', 'limit'];
    this.auto = setInterval(function () { var s = self.state || {}, cur = s.open === undefined ? 'model' : s.open; if (s.auto_open !== undefined && cur !== s.auto_open) return; if (s.v) return; var next = order[(order.indexOf(cur) + 1) % order.length]; self.setState({ open: next, auto_open: next }); }, 2600);
  }
  componentWillUnmount() { clearInterval(this.auto); }
  renderVals() {
    var self = this, s = this.state || {};
    var O = ${JSON.stringify(Object.fromEntries(Object.entries(SELECTORS).map(([k, v]) => [k, { d: v.def, n: v.opts.map((o) => o[0]) }])))};
    var open = s.open === undefined ? 'model' : s.open, v = s.v || {};
    var val = {}, sc = {}, oc = {}, pick = {}, tog = {};
    Object.keys(O).forEach(function (k) {
      var cur = v[k] == null ? O[k].d : v[k];
      val[k] = O[k].n[cur];
      sc[k] = open === k ? 'is-open' : '';
      tog[k] = function () { self.setState({ open: open === k ? '' : k }); };
      O[k].n.forEach(function (name, i) {
        oc[k + '_' + i] = i === cur ? 'is-on' : '';
        pick[k + '_' + i] = function () { var nv = {}; Object.keys(v).forEach(function (x) { nv[x] = v[x]; }); nv[k] = i; self.setState({ v: nv, open: '' }); };
      });
    });
    return { theme: this.props.theme || 'dark', val: val, sc: sc, oc: oc, pick: pick, tog: tog, reset: function () { self.setState({ v: {}, open: '' }); } };
  }
}
`
