// Live · Conversation as a working demo: a scripted run plays so tool calls and plan steps appear as they happen,
// on the canvas (each agent shows what it is doing now) and in the dock (one stream of messages, steps and tool calls).
import { spacer, btn, chip, link, tabsInset, ctx, runtabs } from './site.mjs'
import { dockComposer, resizer, DOCK_MOUNT, DOCK_UNMOUNT, DOCK_VALS } from './p-dock.mjs'
import { drawer, stage, minimap, PZ_MOUNT, PZ_UNMOUNT, PZ_VALS, PZ_RETURN } from './p-panzoom.mjs'

// One icon per kind of thing that happens. All are present in the markup; the k-<kind> class shows the right one.
const ICON = {
  read: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  edit: '<path d="M4 20h4l10-10-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  run: '<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  merge: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="12" r="2.5"/><path d="M6 8.5v7M8.5 6c5 0 4 6 7 6"/>',
  skill: '<path d="M3 5h6a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H3zM21 5h-6a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h7z"/>',
  plug: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
  web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  hand: '<path d="M5 5v7a3 3 0 0 0 3 3h11"/><path d="m15 11 4 4-4 4"/>',
  step: '<path d="m3 7 2 2 3-3M3 17l2 2 3-3M12 7h9M12 17h9"/>',
  ask: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h.01"/>',
  watch: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'
}
export const ICO = Object.entries(ICON).map(([k, d]) => `<svg class="i-${k}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`).join('')
const TABS = ['Conversation', 'Agents', 'Plan', 'Usage', 'Files', 'Knowledge', 'Logs']
const HREF = ['Live', 'RunAgents', 'RunPlan', 'RunUsage', 'RunFiles', 'RunKnowledge', 'RunLogs']
const node = (k) => `<div class="og-node {{${k}.cls}}"><i class="og-vflow" aria-hidden="true"></i><span class="og-avatar {{${k}.hue}}">{{${k}.i}}</span><span class="og-strong">{{${k}.name}}</span><span class="og-row-meta">{{${k}.model}}</span><span class="og-status {{${k}.stCls}}">{{${k}.stWord}}</span><div class="og-node-act"><span class="og-ico is-bare k-{{${k}.kind}}">${ICO}</span><b>{{${k}.tool}}</b><span>{{${k}.target}}</span></div><div class="og-pulse {{${k}.pulse}}"></div><div class="og-foot og-mono og-muted"><span>{{${k}.tok}}</span><span>{{${k}.time}}</span></div></div>`

export const LIVE_BODY = `
${runtabs()}
<div class="og-ctx"><p class="og-sum"><span class="og-status {{sum.cls}}">{{sum.word}}</span> <b>R15</b> · {{sum.step}} · {{sum.time}} · {{sum.cost}} of $5</p>${spacer}<button class="og-btn is-ghost" onClick="{{ restart }}">Replay demo</button><button class="og-btn" onClick="{{ toggle }}">{{pauseLabel}}</button>${btn('End session', 'is-ghost')}</div>
<div class="og-live has-split">
<div class="og-canvas is-pz">
${drawer(true)}
${stage(`<div class="og-tree is-spawn {{treeCls}}">
<div class="og-tier">${node('or')}</div>
<div class="og-tier {{tierCls}}">${node('im')}${node('re')}${node('te')}</div>
</div>`)}
${minimap}
<div class="og-planstrip"><span class="og-strong">{{plan.label}}</span><span class="og-muted">{{plan.text}}</span><div class="og-meter is-steps" role="img" aria-label="Plan progress"><i class="{{plan.c1}}"></i><i class="{{plan.c2}}"></i><i class="{{plan.c3}}"></i><i class="{{plan.c4}}"></i></div>${link('Plan', 'RunPlan')}</div>
</div>
${resizer}
<section class="og-card og-dock" style="width: {{dockW}}">
${tabsInset(TABS, 0, HREF)}
<div class="og-dock-scroll is-tail"><div class="og-feed" aria-live="polite">
<sc-for list="{{ feed }}" as="f" hint-placeholder-count="4">
<div class="og-item {{f.cls}}"><span class="og-avatar {{f.hue}}">{{f.i}}</span><span class="og-ico {{f.hue}} k-{{f.kind}}">${ICO}</span><div class="og-item-b"><span class="og-item-who">{{f.who}}</span><span class="og-item-tool"><b>{{f.tool}}</b><span>{{f.target}}</span></span><p class="og-item-text">{{f.text}}</p><pre class="og-code og-item-cmd">{{f.cmd}}</pre><div class="og-line og-item-ask"><button class="og-btn is-primary is-sm" onClick="{{ f.allow }}">Allow once</button><button class="og-btn is-sm" onClick="{{ f.allow }}">For session</button><span class="og-spacer"></span><button class="og-btn is-sm is-danger" onClick="{{ f.deny }}">Deny</button></div></div><span class="og-item-s">{{f.res}}</span></div>
</sc-for>
</div></div>
${dockComposer({ live: true })}
</section>
</div>`

// Classic JS for the artboard's logic class. No imports. State is read defensively because it starts undefined.
export const LIVE_SCRIPT = `
class Component extends DCLogic {
  componentDidMount() {
    var self = this;
    this.setState({ t: 0, paused: false, denied: false });
    this.timer = setInterval(function () {
      var s = self.state || {};
      if (s.paused) return;
      var t = (s.t || 0) + 1;
      if (t > 36) self.setState({ t: 0, denied: false }); else self.setState({ t: t });
    }, 1000);${DOCK_MOUNT}${PZ_MOUNT}  }
  componentWillUnmount() { clearInterval(this.timer); ${DOCK_UNMOUNT} ${PZ_UNMOUNT} }
  renderVals() {
    var EV = [
      [0, 'user', { text: 'Rename the notes route to memos and update the tests.' }],
      [1, 'tool', { a: 'or', tool: 'Read', target: 'src/routes/notes.ts', len: 1, res: '42 lines' }],
      [2, 'tool', { a: 'or', tool: 'Search', target: '"/notes" in the repository', len: 1, res: '9 matches' }],
      [3, 'say', { a: 'or', text: 'Four steps: rename the route, update the tests, check the client, then review. Implementer starts.' }],
      [4, 'step', { n: 1, text: 'Rename the route and its handler' }],
  [4, 'hand', { a: 'or', text: 'Orchestrator handed steps 1 and 2 to Implementer' }],
      [4, 'tool', { a: 'im', tool: 'Read', target: 'src/routes/notes.ts', len: 1, res: '42 lines' }],
      [5, 'tool', { a: 'im', tool: 'Edit', target: 'src/routes/memos.ts', len: 2, res: '+6 −6' }],
      [7, 'tool', { a: 'im', tool: 'Edit', target: 'src/app.ts', len: 1, res: '+2 −2' }],
      [8, 'step', { n: 2, text: 'Update the tests' }],
      [8, 'tool', { a: 'im', tool: 'Edit', target: 'tests/memos.test.ts', len: 2, res: '+14 −9' }],
      [10, 'tool', { a: 'im', tool: 'Bash', target: 'npm test', len: 2, res: '1 failed', fail: true }],
      [12, 'ask', { a: 'im', text: 'Allow npm install?', cmd: 'npm install express-rate-limit' }],
      [17, 'tool', { a: 'im', tool: 'Bash', target: 'npm install express-rate-limit', len: 2, res: '1 package' }],
      [19, 'tool', { a: 'im', tool: 'Bash', target: 'npm test', len: 2, res: '24 passed' }],
      [21, 'step', { n: 3, text: 'Check the mobile client still builds' }],
  [21, 'hand', { a: 'or', text: 'Orchestrator handed step 3 to Tester' }],
      [21, 'tool', { a: 'te', tool: 'Bash', target: 'npm run build -w client', len: 3, res: 'built in 11s' }],
      [24, 'step', { n: 4, text: 'Review and merge' }],
      [24, 'hand', { a: 'or', text: 'Orchestrator handed step 4 to Reviewer' }],
  [24, 'tool', { a: 're', tool: 'Skill', target: 'Pull request review', len: 1, res: 'loaded' }],
  [25, 'tool', { a: 're', tool: 'Read', target: 'diff of 3 files', len: 1, res: '+22 −17' }],
      [26, 'say', { a: 're', text: 'Looks right. Keep a redirect from /notes for one release.' }],
      [27, 'tool', { a: 're', tool: 'Merge', target: 'orgai/r15 into main', len: 1, res: '445e280' }],
  [28, 'tool', { a: 're', tool: 'GitHub', target: 'close issue #42', len: 1, res: 'closed' }],
      [29, 'say', { a: 'or', text: 'Done. Route renamed, three files and the tests updated, 24 passing, merged to main.' }]
    ];
    var ASK_AT = 12, ASK_END = 17, DONE_AT = 29, LOOP_AT = 36;
    var WHO = { or: ['OR', 'Orchestrator', 'Opus 5.5', 'h8'], im: ['IM', 'Implementer', 'Sonnet 5.5', 'h1'], re: ['RE', 'Reviewer', 'Sonnet 5.5', 'h3'], te: ['TE', 'Tester', 'Haiku 5.5', 'h6'] };
    var self = this, s = this.state || {};
    var t = s.t == null ? 10 : s.t, denied = !!s.denied, paused = !!s.paused;
    var finished = t >= DONE_AT, asking = !denied && t >= ASK_AT && t < ASK_END;
    var allow = function () { self.setState({ t: ASK_END, paused: false }); };
    var deny = function () { self.setState({ t: DONE_AT, denied: true, paused: false }); };

    var agents = {}, feed = [], step = 0, stepText = 'Reading the request';
    Object.keys(WHO).forEach(function (k) {
      agents[k] = { i: WHO[k][0], name: WHO[k][1], model: WHO[k][2], hue: WHO[k][3], cls: '', stCls: '', stWord: 'Idle', tool: '', target: 'Not started', kind: 'none', pulse: '', toks: 0, secs: 0 };
    });
    EV.forEach(function (e) {
      var at = e[0], kind = e[1], d = e[2];
      if (at > t) return;
      if (denied && at > ASK_AT) return;
      var w = d.a ? WHO[d.a] : null, a = d.a ? agents[d.a] : null;
      if (kind === 'user') feed.push({ cls: 'is-user', text: d.text });
      if (kind === 'say') feed.push({ cls: 'is-say', i: w[0], hue: w[3], who: w[1], text: d.text });
      if (kind === 'step') { step = d.n; stepText = d.text; feed.push({ cls: 'is-step', kind: 'step', text: 'Step ' + d.n + ' of 4 · ' + d.text }); }
      if (kind === 'hand') feed.push({ cls: 'is-hand', i: w[0], hue: w[3], kind: 'hand', text: d.text });
      if (kind === 'tool') {
        var running = t < at + d.len && !finished;
        var kd = { Read: 'read', Search: 'search', Edit: 'edit', Bash: 'run', Merge: 'merge', Skill: 'skill', GitHub: 'plug', Web: 'web' }[d.tool] || 'run';
        feed.push({ cls: 'is-tool' + (running ? ' is-running' : d.fail ? ' is-failed' : ''), i: w[0], hue: w[3], tool: d.tool, target: d.target, kind: kd, res: running ? 'Running' : d.res });
        a.toks += 900 * d.len; a.secs += 14 * Math.min(d.len, t - at + 1);
        a.tool = d.tool; a.target = d.target; a.kind = kd;
        if (running) { a.cls = 'is-working'; a.stCls = 'is-working'; a.stWord = 'Running'; a.pulse = 'is-on'; }
        else { a.cls = ''; a.stCls = ''; a.stWord = 'Idle'; a.pulse = ''; a.tool = 'Last:'; a.target = d.tool + ' ' + d.target; }
      }
      if (kind === 'ask') {
        var open = asking;
        feed.push({ cls: 'is-ask' + (open ? '' : ' is-answered'), kind: 'ask', i: w[0], hue: w[3], who: open ? 'Needs you' : denied ? 'You denied this' : 'You allowed this once', text: d.text, cmd: d.cmd, allow: allow, deny: deny });
        if (open) { a.cls = 'is-needs'; a.stCls = 'is-needs'; a.stWord = 'Needs you'; a.tool = 'Asked:'; a.target = d.cmd; a.kind = 'ask'; }
      }
    });
    if (denied) feed.push({ cls: 'is-say', i: 'OR', hue: 'h8', who: 'Orchestrator', text: 'Stopped. The tests still need that package, so nothing was merged.' });
    var noop = function () {};
    feed = feed.map(function (f) { return { cls: f.cls, kind: f.kind || 'none', i: f.i || '', hue: f.hue || '', who: f.who || '', tool: f.tool || '', target: f.target || '', text: f.text || '', cmd: f.cmd || '', res: f.res || '', allow: f.allow || noop, deny: f.deny || noop }; });
    var or = agents.or;
    if (!finished && !denied && t >= 4 && or.cls === '') { or.stCls = 'is-working'; or.stWord = 'Running'; or.kind = 'watch'; or.tool = 'Watching'; or.target = asking ? 'Implementer is waiting on you' : 'step ' + step + ' of 4'; }
    if (finished && !denied) Object.keys(agents).forEach(function (k) { var x = agents[k]; if (x.toks > 0) { x.stCls = 'is-done'; x.stWord = 'Finished'; } });
    Object.keys(agents).forEach(function (k) { var x = agents[k]; x.tok = (x.toks / 1000).toFixed(1) + 'k tok'; x.time = x.secs ? Math.floor(x.secs / 60) + 'm ' + (x.secs % 60) + 's' : '—'; });

    var doneSteps = denied ? Math.max(step - 1, 0) : finished ? 4 : Math.max(step - 1, 0);
    var seg = function (n) { return n <= doneSteps ? 'is-done' : n === step && !finished && !denied ? 'is-now' : ''; };
    var secs = Math.min(t, DONE_AT) * 12;
    var sum = { cls: denied ? '' : finished ? 'is-done' : asking ? 'is-needs' : 'is-working', word: denied ? 'Stopped' : finished ? 'Finished' : asking ? 'Needs you' : paused ? 'Paused' : 'Running',
      step: step ? 'step ' + Math.min(step, 4) + ' of 4' : 'planning', time: Math.floor(secs / 60) + 'm ' + (secs % 60) + 's', cost: '$' + (Math.min(t, DONE_AT) * 0.03).toFixed(2) };
    var anyReport = agents.im.cls === 'is-working' || agents.re.cls === 'is-working' || agents.te.cls === 'is-working';
    var seen = { im: t >= 4, te: t >= 21 && !denied, re: t >= 24 && !denied };
    Object.keys(seen).forEach(function (k) { if (!seen[k]) agents[k].cls = 'og-hide'; });
${DOCK_VALS}${PZ_VALS}    return {
      ${PZ_RETURN}
      dockW: s.dockW || '448px', dsc: dsc, dval: dval, doc: doc, dopt: dopt, dtog: dtog,
      theme: this.props.theme || 'dark', or: or, im: agents.im, re: agents.re, te: agents.te, tierCls: anyReport ? 'is-live' : '', treeCls: seen.im ? '' : 'is-solo', feed: feed, sum: sum,
      plan: { label: denied ? 'Stopped' : finished ? 'All 4 steps done' : step ? 'Step ' + step + ' of 4' : 'Planning', text: finished || denied ? '' : stepText, c1: seg(1), c2: seg(2), c3: seg(3), c4: seg(4) },
      pauseLabel: paused ? 'Resume' : 'Interrupt',
      toggle: function () { self.setState({ paused: !paused }); },
      restart: function () { self.setState({ t: 0, paused: false, denied: false }); }
    };
  }
}
`
