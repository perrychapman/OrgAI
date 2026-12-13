
class Component extends DCLogic {
  componentDidMount() {
    var self = this;
    this.setState({ t: 0, paused: false, ui: null });
    this.timer = setInterval(function () {
      var s = self.state || {};
      if (s.paused) return;
      var t = (s.t || 0) + 1;
      if (t > 34) self.setState({ t: 0, ui: null }); else self.setState({ t: t });
    }, 1000);
  }
  componentWillUnmount() { clearInterval(this.timer); }
  renderVals() {
    var EV = [
      [0, 'user', { text: 'Write a migration guide for the /notes rename as a Word file, and attach the load test numbers.' }],
      [1, 'tool', { a: 'or', tool: 'Read', target: 'docs/api.md', len: 1, res: '212 lines' }],
      [2, 'say', { a: 'or', text: 'Two files for you: a migration guide and the load test table. Implementer writes the guide while Tester runs the test.' }],
      [2, 'step', { n: 1, text: 'Write the migration guide' }],
      [2, 'hand', { a: 'or', text: 'Orchestrator handed step 1 to Implementer' }],
      [3, 'tool', { a: 'im', tool: 'Read', target: 'src/routes/memos.ts', len: 1, res: '42 lines' }],
      [4, 'tool', { a: 'im', tool: 'Write', target: 'docs/migration-guide.docx', len: 2, res: '3 pages' }],
      [6, 'file', { a: 'im', f: 'g', v: 1 }],
      [7, 'step', { n: 2, text: 'Run the load test' }],
      [7, 'hand', { a: 'or', text: 'Orchestrator handed step 2 to Tester' }],
      [7, 'tool', { a: 'te', tool: 'Bash', target: 'npm run loadtest', len: 4, res: '4 endpoints' }],
      [11, 'file', { a: 'te', f: 'c', v: 1 }],
      [13, 'user', { text: 'Shorter summary, and say when the redirect ends.', sub: '1 mark on Migration guide', fk: 'DOCX' }],
      [13, 'tool', { a: 'im', tool: 'Edit', target: 'docs/migration-guide.docx', len: 2, res: '+3 −6' }],
      [15, 'file', { a: 'im', f: 'g', v: 2 }],
      [20, 'step', { n: 3, text: 'Package the release notes' }],
      [20, 'hand', { a: 'or', text: 'Orchestrator handed step 3 to Implementer' }],
      [20, 'tool', { a: 'im', tool: 'Write', target: 'release-notes.pdf', len: 3, res: '2 pages' }],
      [23, 'file', { a: 'im', f: 'p', v: 1 }],
      [26, 'say', { a: 'or', text: 'Done. The guide is at version 2, and the load test table and the release notes are in Files.' }]
    ];
    var DONE_AT = 26, V2_AT = 15;
    var WHO = { or: ['OR', 'Orchestrator', 'Opus 5.5', 'h8', 14200, 540, 'Last:', 'Read docs/api.md'], im: ['IM', 'Implementer', 'Sonnet 5.5', 'h1', 22800, 420, 'Last:', 'Bash npm test'], re: ['RE', 'Reviewer', 'Sonnet 5.5', 'h3', 6400, 120, 'Last:', 'Merge orgai/r15 into main'], te: ['TE', 'Tester', 'Haiku 5.5', 'h6', 3100, 70, 'Last:', 'Bash npm run build -w client'] };
    var FILES = {
      g: { badge: 'DOCX', title: 'Migration guide', word: 'Word', size: '3 pages', by: 'Implementer', at: 6 },
      c: { badge: 'CSV', title: 'Load test report', word: 'CSV', size: '5 rows', by: 'Tester', at: 11 },
      p: { badge: 'PDF', title: 'Release notes', word: 'PDF', size: '2 pages', by: 'Implementer', at: 23 }
    };
    var self = this, s = this.state || {};
    var t = s.t == null ? 11 : s.t, paused = !!s.paused;
    var finished = t >= DONE_AT;
    var gver = t >= V2_AT ? 2 : 1;

    // What the sheet is doing at this second, when nobody has touched it.
    var script = {
      open: t >= 6 && t < 22, shown: t >= 17 ? 'c' : 'g', marking: t >= 9 && t < 13, mark: t >= 10 && t < V2_AT,
      typed: t === 12, sent: t >= 13 && t < 15, wide: false, more: false, peek: t >= 23 && t < 31,
      seenC: t >= 17, seenP: false, updated: t >= V2_AT && t < 17
    };
    var cur = s.ui || script;
    var arrived = function (k) { return t >= FILES[k].at; };
    var shown = arrived(cur.shown) ? cur.shown : 'g';
    var open = cur.open && arrived('g');
    // Your own click takes over and stops the clock; Play or a jump hands it back to the script.
    var act = function (patch) {
      return function () {
        var next = {}; Object.keys(cur).forEach(function (k) { next[k] = cur[k]; });
        Object.keys(patch).forEach(function (k) { next[k] = patch[k]; });
        self.setState({ ui: next, paused: true });
      };
    };
    var show = function (k) { return act({ open: true, shown: k, peek: false, more: false, marking: false, sent: false, updated: false, seenC: cur.seenC || k === 'c', seenP: cur.seenP || k === 'p' }); };

    var agents = {}, feed = [], step = 0, stepText = 'Reading the request';
    Object.keys(WHO).forEach(function (k) {
      var w = WHO[k];
      agents[k] = { i: w[0], name: w[1], model: w[2], hue: w[3], cls: '', stCls: '', stWord: 'Idle', tool: w[6], target: w[7], kind: 'none', pulse: '', toks: w[4], secs: w[5] };
    });
    EV.forEach(function (e) {
      var at = e[0], kind = e[1], d = e[2];
      if (at > t) return;
      var w = d.a ? WHO[d.a] : null, a = d.a ? agents[d.a] : null;
      if (kind === 'user') feed.push({ cls: 'is-user' + (d.sub ? ' has-sub' : ''), text: d.text, sub: d.sub, fk: d.fk });
      if (kind === 'say') feed.push({ cls: 'is-say', i: w[0], hue: w[3], who: w[1], text: d.text });
      if (kind === 'step') { step = d.n; stepText = d.text; feed.push({ cls: 'is-step', kind: 'step', text: 'Step ' + d.n + ' of 3 · ' + d.text }); }
      if (kind === 'hand') feed.push({ cls: 'is-hand', i: w[0], hue: w[3], kind: 'hand', text: d.text });
      if (kind === 'tool') {
        var running = t < at + d.len && !finished;
        var kd = { Read: 'read', Search: 'search', Edit: 'edit', Write: 'edit', Bash: 'run' }[d.tool] || 'run';
        feed.push({ cls: 'is-tool' + (running ? ' is-running' : ''), i: w[0], hue: w[3], tool: d.tool, target: d.target, kind: kd, res: running ? 'Running' : d.res });
        a.toks += 900 * d.len; a.secs += 14 * Math.min(d.len, t - at + 1);
        a.tool = d.tool; a.target = d.target; a.kind = kd;
        if (running) { a.cls = 'is-working'; a.stCls = 'is-working'; a.stWord = 'Running'; a.pulse = 'is-on'; }
        else { a.cls = ''; a.stCls = ''; a.stWord = 'Idle'; a.pulse = ''; a.tool = 'Last:'; a.target = d.tool + ' ' + d.target; }
      }
      if (kind === 'file') {
        var f = FILES[d.f], latest = d.f !== 'g' || d.v === gver;
        var isOpen = open && shown === d.f && latest;
        feed.push({ cls: 'is-file', i: w[0], hue: w[3], who: w[1] + (d.v > 1 ? ' · version ' + d.v : ' · new file'), fk: f.badge, ft: f.title,
          fm: f.word + ' · ' + f.size + (d.f === 'g' ? ' · v' + d.v : ''), fcls: isOpen ? 'is-open' : '', fs: isOpen ? 'Showing' : 'Open', open: show(d.f) });
      }
    });
    var noop = function () {};
    feed = feed.map(function (x) { return { cls: x.cls, kind: x.kind || 'none', i: x.i || '', hue: x.hue || '', who: x.who || '', tool: x.tool || '', target: x.target || '', text: x.text || '', res: x.res || '', sub: x.sub || '', fk: x.fk || '', ft: x.ft || '', fm: x.fm || '', fcls: x.fcls || '', fs: x.fs || '', open: x.open || noop }; });
    var or = agents.or;
    if (!finished && t >= 2 && or.cls === '') { or.stCls = 'is-working'; or.stWord = 'Running'; or.kind = 'watch'; or.tool = 'Watching'; or.target = 'step ' + step + ' of 3'; }
    if (finished) Object.keys(agents).forEach(function (k) { var x = agents[k]; x.stCls = 'is-done'; x.stWord = 'Finished'; });
    Object.keys(agents).forEach(function (k) { var x = agents[k]; x.tok = (x.toks / 1000).toFixed(1) + 'k tok'; x.time = Math.floor(x.secs / 60) + 'm ' + (x.secs % 60) + 's'; });
    var anyReport = agents.im.cls === 'is-working' || agents.re.cls === 'is-working' || agents.te.cls === 'is-working';

    var doneSteps = finished ? 3 : Math.max(step - 1, 0);
    var seg = function (n) { return n <= doneSteps ? 'is-done' : n === step && !finished ? 'is-now' : ''; };
    var secs = 540 + Math.min(t, DONE_AT) * 12;
    var sum = { cls: finished ? 'is-done' : 'is-working', word: finished ? 'Finished' : 'Running', step: step ? 'step ' + Math.min(step, 3) + ' of 3' : 'planning',
      time: Math.floor(secs / 60) + 'm ' + (secs % 60) + 's', cost: '$' + (1.42 + Math.min(t, DONE_AT) * 0.03).toFixed(2) };

    // The sheet
    var f = FILES[shown], isDoc = shown === 'g';
    var marking = open && cur.marking, hasMark = cur.mark && isDoc && gver === 1, sent = cur.sent;
    var nFiles = ['g', 'c', 'p'].filter(arrived).length;
    var tab = function (k, seen) { return !arrived(k) ? 'og-hide' : shown === k ? 'is-active' : seen ? '' : 'is-new'; };
    var on = function (yes) { return yes ? 'is-on' : ''; };
    var sh = { badge: f.badge, title: f.title, meta: f.word + ' · ' + f.by, ver: isDoc ? 'v' + gver : 'v1',
      pill: 'Updated to v2', pillCls: isDoc && cur.updated ? 'is-on is-done' : '' };
    var jumps = { a: 5, b: 8, c: 10, d: 12, e: 14, f: 16, g: 21, h: 22 }, jump = {}, j = {};
    var spans = { a: [5, 8], b: [9, 10], c: [11, 11], d: [12, 14], e: [15, 16], f: [17, 21], g: [22, 22], h: [23, 31] };
    Object.keys(jumps).forEach(function (k) {
      jump[k] = function () { self.setState({ t: jumps[k], paused: false, ui: null }); };
      j[k] = !s.ui && t >= spans[k][0] && t <= spans[k][1] ? 'is-active' : '';
    });
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };

    return {
      theme: this.props.theme || 'dark', or: or, im: agents.im, re: agents.re, te: agents.te, tierCls: anyReport ? 'is-live' : '', feed: feed, sum: sum,
      plan: { label: finished ? 'All 3 steps done' : step ? 'Step ' + step + ' of 3' : 'Planning', text: finished ? '' : stepText, c1: seg(1), c2: seg(2), c3: seg(3) },
      filesN: nFiles, filesCls: nFiles ? '' : 'og-hide',
      canvasCls: (open ? 'is-fopen' : '') + (open && cur.wide ? ' is-fwide' : ''),
      sheetCls: (open ? 'is-open' : '') + (marking ? ' is-marking' : '') + (hasMark ? ' has-mark' : '') + (cur.wide ? ' is-wide' : ''),
      sh: sh,
      tabsCls: nFiles > 1 ? 'is-on' : '', tg: tab('g', true), tc: tab('c', cur.seenC), tp: tab('p', cur.seenP),
      pn: { g1: on(isDoc && gver === 1), g2: on(isDoc && gver === 2), c: on(shown === 'c'), p: on(shown === 'p') },
      br: { g: on(isDoc), c: on(shown === 'c'), p: on(shown === 'p') },
      moreCls: open && cur.more ? 'is-open' : '',
      askCls: sent ? 'is-sent' : '', markBtn: marking ? 'is-on' : '', chipCls: hasMark && !sent ? 'is-on' : '',
      askPh: cur.typed ? '' : marking ? 'Say what to change' : 'Ask for a change', askTyped: cur.typed && !sent ? 'Shorter summary, and say when the redirect ends.' : '',
      peekCls: cur.peek && !open && arrived('p') ? 'is-on' : '',
      pick: { g: show('g'), c: show('c'), p: show('p') },
      close: act({ open: false, more: false, marking: false, wide: false }), tgWide: act({ wide: !cur.wide, more: false }), tgMore: act({ more: !cur.more }),
      tgMark: act({ marking: !cur.marking, more: false, sent: false }), send: act({ sent: true, marking: false, typed: false, more: false }),
      peekOpen: show('p'), peekClose: act({ peek: false }),
      jump: jump, j: j, clock: '0:' + pad(t) + ' of 0:34', playLabel: paused ? 'Play' : 'Pause',
      toggle: function () { self.setState(paused ? { paused: false, ui: null } : { paused: true }); },
      restart: function () { self.setState({ t: 0, paused: false, ui: null }); }
    };
  }
}
