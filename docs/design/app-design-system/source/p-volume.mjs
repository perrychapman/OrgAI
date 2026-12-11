// Live with volume: a 22-agent run plays. Agents pop in as they are started, their lines draw, working lines carry a
// moving dot, and the chart grows down instead of sideways: a lead's reports stack in a column under it, and finished
// reports fold into a count. The side panel's Agents tab lists the same agents, busiest first.
import { spacer, btn, chip, link, tabsInset } from './site.mjs'
import { dockComposer, resizer } from './p-dock.mjs'
import { drawer, stage, minimap, PZ_MOUNT, PZ_UNMOUNT, PZ_VALS, PZ_RETURN } from './p-panzoom.mjs'

const TABS = ['Conversation', 'Agents', 'Plan', 'Usage', 'Files', 'Knowledge', 'Logs']
const HREF = ['Live', 'RunAgents', 'RunPlan', 'RunUsage', 'RunFiles', 'RunKnowledge', 'RunLogs']
// lead: id, initials, hue, name, started at. report: initials, name, started at, ticks of work, what it does (cycled), asks at
const LEADS = [
  ['L0', 'BL', 'h1', 'Backend lead', 2, [
    ['IM', 'Implementer 1', 4, 12, ['Read src/routes/notes.ts', 'Edit src/routes/memos.ts', 'Bash npm test']],
    ['IM', 'Implementer 2', 5, 9, ['Edit src/store/memos.ts', 'Bash npm test']],
    ['IM', 'Implementer 3', 6, 15, ['Edit src/app.ts', 'Edit openapi.yaml']],
    ['DB', 'Database specialist', 7, 10, ['Read migrations/', 'Edit 0042_memos.sql']],
    ['IM', 'Implementer 4', 12, 8, ['Edit tests/memos.test.ts']]]],
  ['L1', 'WL', 'h3', 'Web lead', 2, [
    ['IM', 'Implementer 5', 5, 14, ['Edit web/pages/Memos.tsx', 'Bash npm test -w web']],
    ['IM', 'Implementer 6', 6, 10, ['Edit web/api/client.ts']],
    ['DE', 'Designer', 7, 8, ['Read design/tokens.json', 'Edit web/styles/memos.css']],
    ['IM', 'Implementer 7', 13, 9, ['Edit web/routes.ts']]]],
  ['L2', 'ML', 'h5', 'Mobile lead', 3, [
    ['IM', 'Implementer 8', 6, 13, ['Edit app/screens/Memos.tsx']],
    ['IM', 'Implementer 9', 8, 12, ['Edit app/api.ts', 'Bash npm run build -w app']],
    ['RS', 'Researcher', 9, 6, ['Web expo-router rename guide', 'Read docs/navigation.md']]]],
  ['L3', 'QL', 'h6', 'QA lead', 14, [
    ['TE', 'Tester 1', 16, 12, ['Bash npm test', 'Bash npm run e2e'], 20],
    ['TE', 'Tester 2', 17, 10, ['Bash npm test -w web']],
    ['TE', 'Tester 3', 18, 9, ['Bash npm run build -w app']],
    ['RE', 'Reviewer 1', 24, 8, ['Skill Pull request review', 'Read diff of 14 files']],
    ['RE', 'Reviewer 2', 25, 8, ['Read diff of 9 files']]]]
]
const dot = (h) => `<i class="og-dotm {{${h}.dot}}"></i>`
const rowOf = (L, hue, r, j) => `<div class="og-vrow {{${L}.r${j}.cls}}"><span class="og-avatar ${hue}">${r[0]}</span><b>${r[1]}</b><span class="og-vact">{{${L}.r${j}.act}}</span></div>`
const col = ([id, i, hue, name, , reports]) => `<div class="og-vcol {{${id}.cls}}"><i class="og-vflow" aria-hidden="true"></i>
<div class="og-vnode {{${id}.ncls}}"><span class="og-avatar ${hue}">${i}</span><b>${name}</b>${dot(id)}<span class="og-vact">{{${id}.act}}</span></div>
<div class="og-vstack {{${id}.scls}}">${reports.map((r, j) => rowOf(id, hue, r, j)).join('')}<button class="og-vmore {{${id}.mcls}}" onClick="{{ ${id}.toggle }}">{{${id}.more}}</button></div></div>`

export const VOL_BODY = `
<nav class="og-runtabs" aria-label="Sessions in Harbor Notes API"><a class="og-runtab is-active" href="#"><i class="og-dotm is-working"></i><span>R17 · Rename notes to memos everywhere</span><span class="og-runtab-x" aria-label="Close">×</span></a><a class="og-runtab is-new" href="NewRun.dc.html" aria-label="New session">+</a>${spacer}<span class="og-muted">1 session</span></nav>
<div class="og-ctx"><p class="og-sum"><span class="og-status {{sum.cls}}">{{sum.word}}</span> <b>R17</b> · {{sum.agents}} · {{sum.time}} · {{sum.cost}} of $20</p>${spacer}<button class="og-btn is-ghost" onClick="{{ restart }}">Replay demo</button><button class="og-btn" onClick="{{ toggle }}">{{pauseLabel}}</button>${btn('End session', 'is-ghost')}</div>
<div class="og-live has-split">
<div class="og-canvas is-pz">
${drawer(true, `<span class="og-chip">{{sum.count}}</span><span class="og-chip {{sum.wcls}}">{{sum.working}}</span><span class="og-chip {{sum.ncls}}">{{sum.needs}}</span>`)}
${stage(`<div class="og-vol {{volCls}}">
<div class="og-vnode is-root {{R.ncls}}"><span class="og-avatar h8">OR</span><b>Orchestrator</b>${dot('R')}<span class="og-vact">{{R.act}}</span></div>
<div class="og-vleads">${LEADS.map(col).join('\n')}</div>
</div>`)}
${minimap}
<div class="og-planstrip"><span class="og-strong">{{plan.label}}</span><span class="og-muted">{{plan.text}}</span><div class="og-meter is-steps" role="img" aria-label="Plan progress"><i class="{{plan.c1}}"></i><i class="{{plan.c2}}"></i><i class="{{plan.c3}}"></i><i class="{{plan.c4}}"></i><i class="{{plan.c5}}"></i></div>${link('Plan', 'RunPlan')}</div>
</div>
${resizer}
<section class="og-card og-dock" style="width: 448px">
${tabsInset(TABS, 1, HREF)}
<div class="og-pv-bar"><div class="og-seg"><button class="is-active">All {{sum.n}}</button><button>Working {{sum.nw}}</button><button>Finished {{sum.nd}}</button></div>${spacer}<span class="og-muted">Busiest first</span></div>
<div class="og-dock-scroll"><div class="og-list" aria-live="polite">
<sc-for list="{{ agents }}" as="a" hint-placeholder-count="6">
<div class="og-row {{a.cls}}"><span class="og-avatar {{a.hue}}">{{a.i}}</span><div class="og-row-main"><span class="og-row-title">{{a.name}}</span><span class="og-row-meta">{{a.act}}</span></div><span class="og-status {{a.stCls}}">{{a.stWord}}</span></div>
</sc-for>
</div></div>
${dockComposer()}
</section>
</div>`

export const VOL_SCRIPT = `
class Component extends DCLogic {
  componentDidMount() {
    var self = this;
    this.setState({ t: 0, paused: false, open: {} });
    this.timer = setInterval(function () {
      var s = self.state || {};
      if (s.paused) return;
      var t = (s.t || 0) + 1;
      if (t > 50) self.setState({ t: 0, open: {} }); else self.setState({ t: t });
    }, 600);${PZ_MOUNT}  }
  componentWillUnmount() { clearInterval(this.timer); ${PZ_UNMOUNT} }
  renderVals() {
    var LEADS = ${JSON.stringify(LEADS)};
    var DONE_AT = 40, self = this, s = this.state || {};
    var t = s.t == null ? 19 : s.t, paused = !!s.paused, open = s.open || {};
    var out = {}, agents = [], nW = 0, nN = 0, nD = 0, n = 1, visible = [];
    LEADS.forEach(function (L) {
      var id = L[0], at = L[4], reps = L[5], shown = t >= at, o = { cls: shown ? '' : 'og-hide' };
      var work = 0, done = 0, needs = 0, started = 0, lastEnd = 0;
      reps.forEach(function (r, j) {
        var st = r[2], end = r[2] + r[3], ask = r[5], rs = t >= st, fin = t >= end, asking = ask != null && t >= ask && t < ask + 4;
        if (end > lastEnd) lastEnd = end;
        var act = fin ? 'Finished' : asking ? 'Asked: allow npm install?' : r[4][Math.floor((t - st) / 3) % r[4].length];
        if (rs) { started++; n++; if (fin) { done++; nD++; } else if (asking) { needs++; nN++; } else { work++; nW++; } }
        o['r' + j] = { state: !rs ? 'none' : fin ? 'done' : asking ? 'needs' : 'working', act: rs ? act : '', dot: fin ? '' : asking ? 'is-needs' : 'is-working' };
        if (rs) agents.push({ rank: fin ? 2 : asking ? 0 : 1, i: r[0], hue: L[2], name: r[1], act: (fin ? 'Finished' : act) + ' · under ' + L[3], cls: asking ? 'is-needs-row' : '', stCls: fin ? 'is-done' : asking ? 'is-needs' : 'is-working', stWord: fin ? 'Finished' : asking ? 'Needs you' : 'Working' });
      });
      var fold = done >= 3 && !open[id], lfin = started === reps.length && done === reps.length && t >= lastEnd + 1;
      reps.forEach(function (r, j) { var x = o['r' + j]; x.cls = x.state === 'none' || (x.state === 'done' && fold) ? 'og-hide' : 'is-' + x.state; });
      o.ncls = !shown ? '' : lfin ? 'is-done' : needs ? 'is-needs' : 'is-working';
      o.dot = lfin ? '' : needs ? 'is-needs' : 'is-working';
      o.act = lfin ? reps.length + ' of ' + reps.length + ' finished' : started === 0 ? 'Planning its part' : needs ? needs + ' waiting on you' : work === 0 ? 'Wrapping up' : work + ' of ' + started + ' working';
      o.scls = started === 0 ? 'og-hide' : '';
      o.mcls = done >= 3 ? '' : 'og-hide';
      o.more = fold ? '+ ' + done + ' finished' : 'Fold ' + done + ' finished';
      o.toggle = function () { var nv = {}; Object.keys(open).forEach(function (k) { nv[k] = open[k]; }); nv[id] = !open[id]; self.setState({ open: nv }); };
      if (shown) {
        n++; visible.push(o); if (lfin) nD++; else nW++;
        o.cls = (!lfin && (work || needs) ? 'is-live' : '') + (needs ? ' is-needs' : '');
        agents.push({ rank: lfin ? 2 : needs ? 0 : 1, i: L[1], hue: L[2], name: L[3], act: o.act, cls: '', stCls: lfin ? 'is-done' : needs ? 'is-needs' : 'is-working', stWord: lfin ? 'Finished' : needs ? 'Needs you' : 'Working' });
      }
      out[id] = o;
    });
    if (visible.length) { visible[0].cls += ' is-first'; visible[visible.length - 1].cls += ' is-last'; }
    var finished = t >= DONE_AT;
    if (finished) nD++; else nW++;
    agents.push({ rank: finished ? 2 : 1, i: 'OR', hue: 'h8', name: 'Orchestrator', act: finished ? 'Finished' : visible.length ? 'Watching ' + visible.length + ' leads' : 'Planning', cls: '', stCls: finished ? 'is-done' : 'is-working', stWord: finished ? 'Finished' : 'Working' });
    agents.sort(function (a, b) { return a.rank - b.rank; });
    var step = t < 2 ? 1 : t < 14 ? 2 : t < 24 ? 3 : t < 34 ? 4 : 5, texts = ['Plan the rename', 'Change the API, web and mobile apps', 'Test all three', 'Review the changes', 'Merge'];
    var seg = function (k) { return finished || k < step ? 'is-done' : k === step ? 'is-now' : ''; };
    var secs = Math.min(t, DONE_AT) * 14;${PZ_VALS}    return {
      ${PZ_RETURN}
      theme: this.props.theme || 'dark', L0: out.L0, L1: out.L1, L2: out.L2, L3: out.L3, agents: agents,
      R: { ncls: finished ? 'is-done' : 'is-working', dot: finished ? '' : 'is-working', act: finished ? 'Finished · merged to main' : visible.length ? 'Watching ' + visible.length + ' leads' : 'Planning the rename' },
      volCls: visible.length ? '' : 'is-solo',
      sum: { cls: finished ? 'is-done' : nN ? 'is-needs' : 'is-working', word: finished ? 'Finished' : nN ? 'Needs you' : paused ? 'Paused' : 'Running', agents: n + ' agents', count: n + ' agents', n: String(n), nw: String(finished ? 0 : nW), nd: String(nD),
        working: (finished ? 0 : nW) + ' working', wcls: finished || !nW ? 'og-hide' : 'is-working', needs: nN + ' needs you', ncls: nN ? 'is-needs' : 'og-hide',
        time: Math.floor(secs / 60) + 'm ' + (secs % 60) + 's', cost: '$' + (Math.min(t, DONE_AT) * 0.11).toFixed(2) },
      plan: { label: finished ? 'All 5 steps done' : 'Step ' + step + ' of 5', text: finished ? '' : texts[step - 1], c1: seg(1), c2: seg(2), c3: seg(3), c4: seg(4), c5: seg(5) },
      pauseLabel: paused ? 'Resume' : 'Interrupt',
      toggle: function () { self.setState({ paused: !paused }); },
      restart: function () { self.setState({ t: 0, paused: false, open: {} }); }
    };
  }
}
`
export const VOL_FRAMES = [1, 3, 8, 14, 19, 22, 30, 42].map((t) => ({ name: 't' + t, state: { t } }))
