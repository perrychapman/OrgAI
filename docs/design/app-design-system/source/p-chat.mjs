// Chat and the two helpers: one screen that never switches. The chat box is fixed at the bottom with its three
// selectors; the middle shows recent chats, and the same middle becomes the conversation when you open or start one.
// A scripted demo plays (pick a model, type, send, tool calls, a streamed reply, back to the list) and loops.
import { spacer, st, count, link } from './site.mjs'
import { ICO } from './p-live.mjs'

const SEL = {
  model: { label: 'Model', def: 0, opts: [['Opus 5.5', 'Most capable'], ['Sonnet 5.5', 'Fast and capable'], ['Haiku 5.5', 'Fastest, lowest cost']], foot: 'Applies from your next message.' },
  perm: { label: 'Permissions', def: 0, opts: [['Ask before risky actions', 'Edits go ahead; installs, deletes and sends ask'], ['Ask before every change', 'Every edit and command waits for you'], ['Follow the rules', 'Asks only when a rule or limit says so']] },
  effort: { label: 'Effort', def: 0, opts: [['Model default', 'Let the model decide how hard to think'], ['Low', 'Quick answers, least cost'], ['Medium', 'A balance of speed and care'], ['High', 'Slower, more thorough'], ['Max', 'As thorough as it gets, costs most']] }
}
const chev = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'
const go = '<svg class="og-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>'
const sel = (k) => {
  const s = SEL[k]
  return `<div class="og-selwrap"><button class="og-sel {{sc.${k}}}" aria-haspopup="listbox" onClick="{{ tog.${k} }}"><span>${s.label}</span><b>{{val.${k}}}</b>${chev}</button><div class="og-pop {{sc.${k}}}" role="listbox" aria-label="${s.label}">${s.opts.map((o, i) => `<button class="og-opt {{oc.${k}_${i}}}" role="option" onClick="{{ opt.${k}_${i} }}"><span class="og-opt-t"><b>${o[0]}</b><span>${o[1]}</span></span><i aria-hidden="true">✓</i></button>`).join('')}${s.foot ? `<span class="og-pop-f">${s.foot}</span>` : ''}</div></div>`
}
const ITEM = `<div class="og-item {{f.cls}}"><span class="og-avatar h8">{{f.i}}</span><span class="og-ico h8 k-{{f.kind}}">${ICO}</span><div class="og-item-b"><span class="og-item-who">{{f.who}}</span><span class="og-item-tool"><b>{{f.tool}}</b><span>{{f.target}}</span></span><p class="og-item-text">{{f.text}}</p><div class="og-item-card"><span class="og-status is-done">{{f.cardSt}}</span><b>{{f.cardT}}</b><span class="og-muted">{{f.cardM}}</span><span class="og-spacer"></span><button class="og-btn is-sm">{{f.cardAlt}}</button><button class="og-btn is-primary is-sm">{{f.cardBtn}}</button></div><div class="og-line og-item-chips"><button class="og-chip">{{f.chip1}}</button><button class="og-chip">{{f.chip2}}</button></div></div><span class="og-item-s">{{f.res}}</span></div>`

export const chatPage = (c) => {
  const recent = (r) => `<button class="og-row {{rc.${r.id}}}" onClick="{{ pick.${r.id} }}"><div class="og-row-main"><span class="og-row-title">${r.title}</span><span class="og-row-meta">${r.meta}</span></div>${r.st ? st(r.st[0], r.st[1]) : ''}<span class="og-mono og-muted">${r.cost}</span>${go}</button>`
  const body = `
<div class="og-chat">
<div class="og-chat-home {{c.home}}"><div class="og-chat-col">
<div class="og-chat-hero"><span class="og-mark" aria-hidden="true"></span><h2 class="og-chat-hi">${c.hi}</h2><p class="og-muted" style="margin: 0">${c.sub}</p></div>
${c.extras ?? ''}
<section class="og-card"><div class="og-card-h"><h2>${c.recentLabel}</h2><span class="og-count">{{nRecent}}</span>${spacer}${link(c.allLabel, 'History')}</div><div class="og-list">
<button class="og-row is-new {{rc.fresh}}" onClick="{{ pick.fresh }}"><div class="og-row-main"><span class="og-row-title">${c.demo.title}</span><span class="og-row-meta">Just now · 2 messages</span></div>${st('done', 'Finished')}<span class="og-mono og-muted">${c.demo.cost}</span>${go}</button>
${c.recents.map(recent).join('\n')}
</div></section>
</div></div>
<div class="og-chat-thread {{c.thread}}"><div class="og-chat-col">
<div class="og-chat-head"><button class="og-btn is-ghost is-sm" onClick="{{ home }}">‹ ${c.backLabel}</button><b>{{th.title}}</b><span class="og-status {{th.stCls}}">{{th.stWord}}</span>${spacer}<span class="og-mono og-muted">{{th.meta}}</span></div>
<div class="og-chat-scroll"><div class="og-feed" aria-live="polite">
<sc-for list="{{ feed }}" as="f" hint-placeholder-count="3">
${ITEM}
</sc-for>
</div></div>
</div></div>
<div class="og-chat-box"><div class="og-chat-col">
<div class="og-line og-chat-try {{c.home}}">${c.tries.map((t) => `<button class="og-chip" onClick="{{ send }}">${t}</button>`).join('')}</div>
<div class="og-composer"><div class="og-chat-in {{draftCls}}" role="textbox" aria-label="Message" tabindex="0"><span>{{draft}}</span><i aria-hidden="true"></i><em>${c.ph}</em></div>
<div class="og-setbar is-up" role="group" aria-label="Chat settings">${Object.keys(SEL).map(sel).join('')}${spacer}<span class="og-kbd">Ctrl Enter</span><button class="og-btn is-primary" onClick="{{ send }}">{{sendLabel}}</button></div></div>
</div></div>
</div>`
  const data = { who: c.who, i: c.i, prompt: c.demo.prompt, title: c.demo.title, cost: c.demo.cost, ev: c.demo.ev, chats: Object.fromEntries(c.recents.map((r) => [r.id, { title: r.title, meta: r.meta + ' · ' + r.cost, st: r.st ?? ['', ''], feed: r.feed }])), sel: Object.fromEntries(Object.entries(SEL).map(([k, v]) => [k, { d: v.def, n: v.opts.map((o) => o[0]) }])) }
  const script = `
class Component extends DCLogic {
  componentDidMount() {
    var self = this;
    this.setState({ t: 0, mode: 'auto' });
    this.timer = setInterval(function () {
      var s = self.state || {};
      if ((s.mode || 'auto') !== 'auto') return;
      var t = (s.t || 0) + 1;
      if (t > 70) self.setState({ t: 0 }); else self.setState({ t: t });
    }, 450);
  }
  componentWillUnmount() { clearInterval(this.timer); }
  renderVals() {
    var D = ${JSON.stringify(data)};
    var MENU_AT = 4, MENU_PICK = 7, MENU_END = 8, TYPE_AT = 10, SEND_AT = 22, BACK_AT = 60;
    var self = this, s = this.state || {};
    var auto = (s.mode || 'auto') === 'auto', t = s.t == null ? 2 : s.t;
    var view = auto ? (t >= SEND_AT && t < BACK_AT ? 'thread' : 'home') : (s.view || 'home');
    var chat = auto ? 'fresh' : (s.chat || 'fresh');
    var made = auto ? t >= BACK_AT : !!s.made;
    var open = auto ? (t >= MENU_AT && t < MENU_END ? 'model' : '') : (s.open || '');
    var v = auto ? (t >= MENU_PICK ? { model: 1 } : {}) : (s.v || {});
    var freeze = function (extra) { var n = { mode: 'manual', view: view, chat: chat, made: auto ? t >= SEND_AT : made, open: '', v: v }; Object.keys(extra).forEach(function (k) { n[k] = extra[k]; }); self.setState(n); };

    var blank = { cls: '', i: D.i, kind: 'none', who: '', tool: '', target: '', text: '', res: '', cardSt: '', cardT: '', cardM: '', cardBtn: '', cardAlt: '', chip1: '', chip2: '' };
    var item = function (o) { var n = {}; Object.keys(blank).forEach(function (k) { n[k] = o[k] == null ? blank[k] : o[k]; }); return n; };
    var build = function (ev, now) {
      var out = [], busy = false;
      ev.forEach(function (e) {
        var at = e[0], kind = e[1], d = e[2];
        if (at > now) return;
        if (kind === 'user') out.push(item({ cls: 'is-user', text: d.text }));
        if (kind === 'think') { if (now < at + d.len) { busy = true; out.push(item({ cls: 'is-tool is-running', kind: 'watch', tool: 'Thinking', res: 'Running' })); } }
        if (kind === 'tool') { var run = now < at + d.len; if (run) busy = true; out.push(item({ cls: 'is-tool' + (run ? ' is-running' : ''), kind: d.kind, tool: d.tool, target: d.target, res: run ? 'Running' : d.res })); }
        if (kind === 'say') {
          var words = d.text.split(' '), n = Math.ceil(words.length * Math.min(1, (now - at + 1) / d.len)), streaming = n < words.length;
          if (streaming) busy = true;
          out.push(item({ cls: 'is-say' + (streaming ? ' is-streaming' : d.chips ? ' has-chips' : ''), who: D.who, text: words.slice(0, n).join(' '), chip1: d.chips ? d.chips[0] : '', chip2: d.chips ? d.chips[1] : '' }));
        }
        if (kind === 'card') out.push(item({ cls: 'is-card', cardSt: d.st, cardT: d.title, cardM: d.meta, cardBtn: d.btn, cardAlt: d.alt }));
      });
      return { feed: out, busy: busy };
    };
    var demoEv = [[SEND_AT, 'user', { text: D.prompt }]].concat(D.ev.map(function (e) { return [SEND_AT + e[0], e[1], e[2]]; }));
    var feed = [], busy = false, th = { title: '', meta: '', stCls: '', stWord: '' };
    if (view === 'thread') {
      if (chat === 'fresh') {
        var b = build(demoEv, auto ? t : 999); feed = b.feed; busy = b.busy;
        th = { title: D.title, meta: busy ? 'Just now' : 'Just now · ' + D.cost, stCls: busy ? 'is-working' : 'is-done', stWord: busy ? 'Working' : 'Finished' };
      } else {
        var c = D.chats[chat];
        feed = build(c.feed.map(function (e) { return [0, e[0], e[1]]; }), 999).feed;
        th = { title: c.title, meta: c.meta, stCls: c.st[0] ? 'is-' + c.st[0] : '', stWord: c.st[1] || 'Finished' };
      }
    }
    var typed = auto && t >= TYPE_AT && t < SEND_AT ? D.prompt.slice(0, Math.ceil(D.prompt.length * (t - TYPE_AT + 1) / (SEND_AT - TYPE_AT - 1))) : '';

    var val = {}, sc = {}, oc = {}, opt = {}, tog = {};
    Object.keys(D.sel).forEach(function (k) {
      var cur = v[k] == null ? D.sel[k].d : v[k];
      val[k] = D.sel[k].n[cur]; sc[k] = open === k ? 'is-open' : '';
      tog[k] = function () { freeze({ open: open === k ? '' : k }); };
      D.sel[k].n.forEach(function (name, i) {
        oc[k + '_' + i] = i === cur ? 'is-on' : '';
        opt[k + '_' + i] = function () { var nv = {}; Object.keys(v).forEach(function (x) { nv[x] = v[x]; }); nv[k] = i; freeze({ v: nv, open: '' }); };
      });
    });
    var rc = { fresh: (made ? '' : 'og-hide') + (auto ? ' is-new' : '') }, pick = { fresh: function () { freeze({ view: 'thread', chat: 'fresh', made: true }); } };
    Object.keys(D.chats).forEach(function (id) { rc[id] = ''; pick[id] = function () { freeze({ view: 'thread', chat: id }); }; });
    return {
      theme: this.props.theme || 'dark', feed: feed, th: th, val: val, sc: sc, oc: oc, opt: opt, tog: tog, rc: rc, pick: pick,
      c: { home: view === 'home' ? '' : 'og-hide', thread: view === 'thread' ? '' : 'og-hide' },
      nRecent: String(Object.keys(D.chats).length + (made ? 1 : 0)),
      draft: typed, draftCls: typed ? '' : 'is-empty', sendLabel: busy ? 'Stop' : 'Send',
      home: function () { freeze({ view: 'home' }); },
      send: function () { self.setState({ mode: 'auto', t: SEND_AT }); },
      replay: function () { self.setState({ mode: 'auto', t: 0 }); }
    };
  }
}
`
  return { body, script, frames: [{ name: 'home', state: { t: 2 } }, { name: 'menu', state: { t: 6 } }, { name: 'typing', state: { t: 17 } }, { name: 'tools', state: { t: 27 } }, { name: 'stream', state: { t: 38 } }, { name: 'done', state: { t: 52 } }, { name: 'back', state: { t: 63 } }, { name: 'old', state: { mode: 'manual', view: 'thread', chat: c.recents[0].id } }] }
}

const tile = (name, meta, right) => `<div class="og-tile"><div class="og-line" style="flex-wrap: nowrap"><div class="og-row-main"><span class="og-row-title">${name}</span><span class="og-row-meta">${meta}</span></div>${right}</div></div>`
const strip = (label, href, tiles) => `<div class="og-stack" style="gap: 8px"><div class="og-line"><span class="og-label">${label}</span>${spacer}${link('Manage', href)}</div><div class="og-auto" style="--min: 220px; gap: 8px">${tiles.join('')}</div></div>`
const sbtn = '<button class="og-btn is-sm">Improve</button>'

export const CHAT = chatPage({
  who: 'Assistant', i: 'AS', hi: 'What can I help with?', sub: 'One assistant. No folder, no team.', ph: 'Ask anything, or describe a task', recentLabel: 'Recent chats', allLabel: 'All chats', backLabel: 'Chats',
  tries: ['Plan my week', 'Summarise a document', 'How do schedules work?'],
  recents: [
    { id: 'c1', title: 'Help me plan the quarter', meta: 'Today · 6 messages', st: ['working', 'Working'], cost: '$0.04', feed: [
      ['user', { text: 'Help me plan the quarter. Start from last quarter’s review.' }],
      ['tool', { kind: 'read', tool: 'Read', target: 'reviews/q3-review.md', len: 0, res: '96 lines' }],
      ['say', { text: 'Three themes came out of the review: ship the mobile app, cut support load, and finish the audit on time. Do you want goals for all three, or one first?', len: 1 }],
      ['user', { text: 'All three, two goals each.' }],
      ['say', { text: 'Here are six goals, two for each theme. I kept each one to something you can check at the end of the quarter.', len: 1, chips: ['Save as a document', 'Turn into to-dos'] }]] },
    { id: 'c2', title: 'Write my weekly notes', meta: 'Today · waiting on you', st: ['needs', 'Needs you'], cost: '$0.02', feed: [
      ['user', { text: 'Write my weekly notes from what the teams did.' }],
      ['tool', { kind: 'search', tool: 'Search', target: 'runs from the last 7 days', len: 0, res: '14 runs' }],
      ['say', { text: 'I have the notes drafted. Should they go to your notes folder, or stay here in the chat?', len: 1, chips: ['Save to my notes folder', 'Keep them here'] }]] },
    { id: 'c3', title: 'Draft a release note for 0.1.9', meta: 'Mon · 11 messages', st: ['done', 'Finished'], cost: '$0.21', feed: [
      ['user', { text: 'Draft a release note for 0.1.9.' }],
      ['tool', { kind: 'skill', tool: 'Skill', target: 'Release notes', len: 0, res: 'loaded' }],
      ['say', { text: 'Done. The note covers the startup fix, the gateway error wording and the two proxy fixes.', len: 1 }],
      ['card', { st: 'Saved', title: 'Release 0.1.9', meta: 'Document · 1 page', btn: 'Open', alt: 'Copy' }]] }
  ],
  demo: { prompt: 'Plan my week from my notes and my open to-dos', title: 'Plan my week', cost: '$0.03', ev: [
    [1, 'think', { len: 3 }],
    [4, 'tool', { kind: 'read', tool: 'Read', target: 'notes/week-49.md', len: 2, res: '38 lines' }],
    [6, 'tool', { kind: 'step', tool: 'To-dos', target: 'your Chat list', len: 2, res: '6 open' }],
    [8, 'say', { text: 'Here is a week that fits. Monday: finish the release note and send it. Tuesday and Wednesday: the two reviews that are blocking other people. Thursday: prepare for the audit call. Friday is left free for whatever slips.', len: 16, chips: ['Add these as to-dos', 'Make it shorter'] }]] }
})

export const TOOLS = chatPage({
  who: 'Tools helper', i: 'TH', hi: 'Which tool or service do you want to set up?', sub: 'Connects tools and services your teams can use.', ph: 'Name a tool or service, or say what you need it for', recentLabel: 'Recent sessions', allLabel: 'All sessions', backLabel: 'Sessions',
  tries: ['GitHub', 'Slack', 'A database'],
  extras: strip('Connected', 'SetTools', [tile('GitHub', 'Issues and pull requests · all projects', st('done', 'Connected')), tile('Filesystem', 'Read only · Birch Street Clinic', st('done', 'Connected'))]),
  recents: [
    { id: 'c1', title: 'Connect the GitHub tools', meta: '2 Dec · 9 messages', st: ['done', 'Finished'], cost: '$0.09', feed: [
      ['user', { text: 'Connect GitHub so teams can read issues and open pull requests.' }],
      ['tool', { kind: 'search', tool: 'Search', target: 'the tool library for GitHub', len: 0, res: '1 match' }],
      ['tool', { kind: 'plug', tool: 'GitHub', target: 'sign in and list tools', len: 0, res: '14 tools' }],
      ['say', { text: 'GitHub is connected for every project. Teams can read issues and open pull requests; merging still asks you.', len: 1 }],
      ['card', { st: 'Connected', title: 'GitHub', meta: '14 tools · all projects', btn: 'Open', alt: 'Limit to a project' }]] },
    { id: 'c2', title: 'Add a read-only Postgres connection', meta: '28 Nov · stopped', st: ['', 'Stopped'], cost: '$0.03', feed: [
      ['user', { text: 'Add a read-only connection to the reporting database.' }],
      ['say', { text: 'I need the host name and a read-only user before I can test it. You stopped this session before adding them.', len: 1, chips: ['Add the details', 'Start again'] }]] }
  ],
  demo: { prompt: 'Connect Slack so teams can read #support', title: 'Connect Slack', cost: '$0.05', ev: [
    [1, 'think', { len: 3 }],
    [4, 'tool', { kind: 'search', tool: 'Search', target: 'the tool library for Slack', len: 2, res: '1 match' }],
    [6, 'tool', { kind: 'plug', tool: 'Slack', target: 'sign in in your browser', len: 4, res: 'signed in' }],
    [10, 'tool', { kind: 'plug', tool: 'Slack', target: 'list channels', len: 2, res: '14 channels' }],
    [12, 'say', { text: 'Slack is connected with read access to public channels only. Any team can now read #support. Posting is off until you turn it on.', len: 10 }],
    [23, 'card', { st: 'Connected', title: 'Slack', meta: '6 tools · read only', btn: 'Open', alt: 'Allow posting' }]] }
})

export const SKILLS = chatPage({
  who: 'Skills helper', i: 'SH', hi: 'What should your agents know how to do?', sub: 'Writes and improves skills your agents can use.', ph: 'Describe a skill, or name one to improve', recentLabel: 'Recent sessions', allLabel: 'All sessions', backLabel: 'Sessions',
  tries: ['Write release notes', 'Review a pull request', 'Improve an existing skill'],
  extras: strip('Your skills', 'SetSkills', [tile('Release notes', 'Orchestrator, Writer', sbtn), tile('Pull request review', 'Reviewer', sbtn), tile('Audit working papers', 'Analyst', sbtn)]),
  recents: [
    { id: 'c1', title: 'Tighten the release notes skill', meta: '2 Dec · 7 messages', st: ['done', 'Finished'], cost: '$0.12', feed: [
      ['user', { text: 'The release notes are too long. Tighten the skill.' }],
      ['tool', { kind: 'skill', tool: 'Skill', target: 'Release notes', len: 0, res: 'version 3' }],
      ['say', { text: 'Version 4 caps each note at five bullets and drops the thank-you section.', len: 1 }],
      ['card', { st: 'Saved', title: 'Release notes', meta: 'Version 4 · used by 2 roles', btn: 'Open', alt: 'See changes' }]] }
  ],
  demo: { prompt: 'Teach the Reviewer our pull request checklist', title: 'Pull request checklist', cost: '$0.08', ev: [
    [1, 'think', { len: 3 }],
    [4, 'tool', { kind: 'read', tool: 'Read', target: 'docs/CONTRIBUTING.md', len: 2, res: '212 lines' }],
    [6, 'tool', { kind: 'skill', tool: 'Skill', target: 'Pull request review', len: 2, res: 'version 1' }],
    [8, 'tool', { kind: 'edit', tool: 'Draft', target: 'Pull request review, version 2', len: 3, res: '+3 rules' }],
    [11, 'say', { text: 'I drafted version 2. It adds your three checklist items: tests for every change, no secrets in the diff, and a note in the changelog. The tone is unchanged.', len: 10 }],
    [22, 'card', { st: 'Draft', title: 'Pull request review', meta: 'Version 2 · used by Reviewer', btn: 'Save skill', alt: 'See changes' }]] }
})
