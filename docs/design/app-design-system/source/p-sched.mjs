// Schedules as a working flow: Draft schedule -> the assistant works through four steps -> a draft you can read as a
// sentence -> Create. "Add from library" opens a pop-up with every connector and skill, organised.
import { spacer, st, mono, btn, link, chip, tag, count, row, list, group, body, card, search, tileStat, marks, g, wrap, ctx } from './site.mjs'
import { ICO } from './p-live.mjs'

const sparkle = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16v4M17 18h4"/></svg>'
export const LIB = [
  ['gh', 'plug', 'GitHub', 'Issues and pull requests', 'Connected', 'Services', true],
  ['slack', 'plug', 'Slack', 'Read and post messages', 'Not connected', 'Services', true],
  ['fs', 'plug', 'Filesystem', 'Read files in a folder', 'Connected', 'Services', false],
  ['drive', 'plug', 'Google Drive', 'Read documents', 'Not connected', 'Services', false],
  ['pg', 'run', 'postgres-readonly', 'Local command · 4 tools', 'Connected', 'Your own tools', false],
  ['rel', 'skill', 'Release notes', 'Writes notes from merged work', 'Skill', 'Skills', true],
  ['pr', 'skill', 'Pull request review', 'Reviews a diff against your rules', 'Skill', 'Skills', false],
  ['audit', 'skill', 'Audit working papers', 'Formats findings as working papers', 'Skill', 'Skills', false]
]
const useChip = ([id, kind, name]) => `<span class="og-chip {{uc.${id}}}"><span class="og-ico is-bare k-${kind}">${ICO}</span>${name}</span>`
const libTile = ([id, kind, name, meta, state]) => `<div class="og-tile {{lc.${id}}}"><div class="og-line"><span class="og-ico k-${kind}">${ICO}</span><div class="og-row-main"><span class="og-row-title">${name}</span><span class="og-row-meta">${meta}</span></div></div><div class="og-line"><span class="og-status ${state === 'Not connected' ? '' : 'is-done'}">${state}</span>${spacer}<button class="og-btn is-sm {{lb.${id}}}" onClick="{{ tg.${id} }}">{{lt.${id}}}</button></div></div>`
const libGroup = (name) => `<div class="og-stack" style="gap: 8px"><h3 class="og-sect-h">${name}</h3><div class="og-auto" style="--min: 210px; gap: 8px">${LIB.filter((x) => x[5] === name).map(libTile).join('')}</div></div>`
const pstep = (i, t) => `<div class="og-pstep {{ps.s${i}}}"><i aria-hidden="true"></i><span>${t}</span></div>`
const inl = (t) => `<button class="og-inl">${t}</button>`

export const SCHED_BODY = `
${ctx('<b>{{n}} schedules</b> · about {{weekly}} a week · next run tomorrow 07:30', '', btn('Pause all') + btn('New schedule'))}
<div class="og-composer"><textarea aria-label="Describe a schedule" rows="2" placeholder="Describe what should happen and when">Every Monday at 9, read Slack #support and the open GitHub issues and write me a summary</textarea><div class="og-line"><span class="og-hint">Nothing is scheduled until you create it.</span>${spacer}${btn('Write it myself')}<button class="og-btn is-primary" onClick="{{ draft }}">${sparkle}Draft schedule</button></div></div>

<section class="og-card og-arrive {{c.drafting}}" aria-live="polite"><div class="og-card-h"><h2>Drafting your schedule</h2>${spacer}<button class="og-btn is-ghost is-sm" onClick="{{ discard }}">Cancel</button></div><div class="og-card-b"><div class="og-psteps">${pstep(0, 'Reading what you asked for')}${pstep(1, 'Working out when it runs')}${pstep(2, 'Choosing what it needs from your library')}${pstep(3, 'Estimating what it costs')}</div><div class="og-pulse is-on"></div></div></section>

<section class="og-card is-hero og-arrive {{c.drafted}}"><div class="og-card-h"><h2>Drafted for you</h2>${spacer}<span class="og-mono og-muted">by the assistant · $0.01</span></div><div class="og-card-b" style="gap: 16px">
<input class="og-title-in" aria-label="Name" value="Monday support summary">
<p class="og-sent">Every ${inl('Monday ▾')} at ${inl('09:00 ▾')}, ${inl('one assistant ▾')} reads new messages in Slack #support and GitHub issues opened since the last run, groups them by theme, and writes you a one-page summary.</p>
<div class="og-facts">
<div><span class="og-label">Next runs</span><div class="og-line">${tag('Mon 15 Dec · 09:00', 'is-accent')}${tag('Mon 22 Dec')}${tag('Mon 29 Dec')}</div></div>
<div><span class="og-label">Uses</span><div class="og-line">${LIB.map(useChip).join('')}<button class="og-btn is-sm" onClick="{{ openLib }}">Add from library</button></div></div>
<div><span class="og-label">Cost</span><div class="og-line"><span><b class="og-strong">$0.40</b> a run · about $0.40 a week</span>${inl('stops at $1.00 a run ▾')}</div></div>
</div>
<div class="og-tile {{c.slackWarn}}" style="border-color: var(--warning-border)"><div class="og-line"><span class="og-strong">Slack is not connected yet</span>${spacer}${btn('Connect Slack', 'is-sm', 'SetTools')}</div><span class="og-hint">You can create the schedule now. It will ask you again if Slack is still missing when it runs.</span></div>
<details class="og-det"><summary>What the assistant will be told</summary><p class="og-p">Read new messages in Slack #support and GitHub issues opened since the last run. Group them by theme and write a one-page summary with the three most urgent first.</p></details>
<div class="og-line"><button class="og-btn is-primary" onClick="{{ create }}">Create schedule</button><button class="og-btn" onClick="{{ draft }}">Draft again</button>${btn('Edit details')}${spacer}<button class="og-btn is-ghost" onClick="{{ discard }}">Discard</button></div>
</div></section>

<div class="og-notice og-arrive {{c.created}}">${st('done', 'Scheduled')}<span><b class="og-strong">Monday support summary</b> · first run Mon 15 Dec at 09:00</span>${spacer}<button class="og-btn is-ghost is-sm" onClick="{{ discard }}">Undo</button></div>

${g(
  card('Schedules', { n: '<span class="og-count">{{n}}</span>', span: 'c8' }, `<div class="og-scroll"><table class="og-table" style="min-width: 640px">
<thead><tr><th scope="col" style="width: 30%">Schedule</th><th scope="col" style="width: 15%">When</th><th scope="col" style="width: 15%">Next run</th><th scope="col" style="width: 20%">Uses</th><th scope="col" style="width: 10%">Last runs</th><th scope="col" class="is-num" style="width: 10%">Weekly</th></tr></thead>
<tbody>
<tr class="og-newrow {{c.newrow}}"><th scope="row">Monday support summary ${tag('New', 'is-accent')}<div class="og-row-meta">Chat · one assistant</div></th><td>Mondays 09:00</td><td>Mon 15 Dec</td><td><span class="og-line" style="gap: 4px">${tag('Slack')}${tag('GitHub')}${tag('Release notes')}</span></td><td><span class="og-muted">None yet</span></td><td class="is-num">$0.40</td></tr>
<tr class="is-selected"><th scope="row">Morning repository digest<div class="og-row-meta">Harbor Notes API · team run</div></th><td>Weekdays 07:30</td><td>Tomorrow 07:30</td><td><span class="og-line" style="gap: 4px">${tag('GitHub')}${tag('Release notes')}</span></td><td>${marks('dddfd')}</td><td class="is-num">$2.10</td></tr>
<tr><th scope="row">Weekly audit status for Acme<div class="og-row-meta">Acme Corp FY25 audit · team run</div></th><td>Mondays 09:00</td><td>Mon 09:00</td><td><span class="og-line" style="gap: 4px">${tag('Filesystem')}${tag('Audit working papers')}</span></td><td>${marks('dd')}</td><td class="is-num">$7.30</td></tr>
</tbody></table></div>`),
  card('Morning repository digest', { right: st('done', 'Finished'), span: 'c4' }, body(
    '<p class="og-p">Summarise yesterday’s commits and open pull requests, and flag anything that touches the store.</p>',
    `<div class="og-line"><span class="og-label">Uses</span>${tag('GitHub')}${tag('Release notes · skill')}</div>`,
    `<div class="og-auto" style="--min: 110px">${tileStat('Weekly cost', '$2.10')}${tileStat('Last 5 runs', '4 of 5', 'finished')}</div>`,
    `<div class="og-line">${btn('Run now', 'is-primary')}${btn('Edit')}${spacer}${btn('Delete', 'is-ghost is-danger')}</div>`
  ))
)}

<div class="og-overlay {{c.lib}}"><section class="og-card og-modal" role="dialog" aria-label="Add from your library">
<div class="og-card-h"><h2>Add from your library</h2><span class="og-muted">for “Monday support summary”</span>${spacer}<button class="og-btn is-ghost is-sm" aria-label="Close" onClick="{{ closeLib }}">×</button></div>
<div class="og-modal-b">
<nav class="og-nav og-modal-nav" aria-label="Kinds"><a href="#" class="is-active">Everything ${count(8)}</a><a href="#">Services ${count(4)}</a><a href="#">Your own tools ${count(1)}</a><a href="#">Skills ${count(3)}</a><span class="og-spacer"></span>${link('Manage library', 'SetTools')}</nav>
<div class="og-modal-main"><div class="og-line">${search('Search services, tools and skills')}${spacer}${chip('Connected only')}</div>${libGroup('Services')}${libGroup('Your own tools')}${libGroup('Skills')}</div>
</div>
<div class="og-dialog-foot"><span class="og-muted" style="margin-right: auto">{{libCount}} in use by this schedule</span><button class="og-btn is-primary" onClick="{{ closeLib }}">Done</button></div>
</section></div>`

export const SCHED_SCRIPT = `
class Component extends DCLogic {
  componentDidMount() {
    var self = this;
    this.setState({ phase: 'idle', step: 0 });
    this.auto = setTimeout(function () { var s = self.state || {}; if (s.phase === 'idle') self.setState({ phase: 'drafting', step: 0 }); }, 1600);
    this.timer = setInterval(function () {
      var s = self.state || {};
      if (s.phase === 'drafting') { if ((s.step || 0) >= 3) self.setState({ phase: 'drafted', hold: 0 }); else self.setState({ step: (s.step || 0) + 1 }); return; }
      if (s.manual || s.lib) return;
      var h = (s.hold || 0) + 1;
      if (s.phase === 'drafted' && h > 9) self.setState({ phase: 'created', hold: 0 });
      else if (s.phase === 'created' && h > 6) self.setState({ phase: 'idle', hold: 0 });
      else if (s.phase === 'idle' && h > 3) self.setState({ phase: 'drafting', step: 0, hold: 0 });
      else self.setState({ hold: h });
    }, 750);
  }
  componentWillUnmount() { clearTimeout(this.auto); clearInterval(this.timer); }
  renderVals() {
    var self = this, s = this.state || {};
    var phase = s.phase || 'drafted', step = s.step || 0, lib = !!s.lib;
    var ids = ${JSON.stringify(LIB.map((x) => x[0]))}, def = ${JSON.stringify(Object.fromEntries(LIB.map((x) => [x[0], x[6]])))};
    var added = s.added || def;
    var hide = function (show) { return show ? '' : 'og-hide'; };
    var uc = {}, lc = {}, lb = {}, lt = {}, tg = {}, n = 0;
    ids.forEach(function (id) {
      var on = !!added[id]; if (on) n++;
      uc[id] = hide(on); lc[id] = on ? 'is-selected' : ''; lb[id] = on ? '' : 'is-primary'; lt[id] = on ? 'Added ✓' : 'Add';
      tg[id] = function () { var a = {}; ids.forEach(function (x) { a[x] = !!added[x]; }); a[id] = !on; self.setState({ added: a }); };
    });
    var ps = {}; [0, 1, 2, 3].forEach(function (i) { ps['s' + i] = i < step ? 'is-done' : i === step ? 'is-now' : ''; });
    var created = phase === 'created';
    return {
      theme: this.props.theme || 'dark', n: created ? '3' : '2', weekly: created ? '$9.80' : '$9.40',
      c: { drafting: hide(phase === 'drafting'), drafted: hide(phase === 'drafted'), created: hide(created), newrow: hide(created), slackWarn: hide(!!added.slack), lib: lib ? 'is-open' : '' },
      ps: ps, uc: uc, lc: lc, lb: lb, lt: lt, tg: tg, libCount: String(n),
      draft: function () { self.setState({ phase: 'drafting', step: 0, manual: true }); },
      discard: function () { self.setState({ phase: 'idle', step: 0, manual: true }); },
      create: function () { self.setState({ phase: 'created', manual: true }); },
      openLib: function () { self.setState({ lib: true, manual: true }); },
      closeLib: function () { self.setState({ lib: false }); }
    };
  }
}
`
