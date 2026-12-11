// Motion on every page. Each board that has no script of its own gets a small loop that plays the page's cues with
// the app's motion recipes (orgai.css section 34): the page or tab arriving, a row arriving, a count rising, a switch
// flipping, a status changing, a chart redrawing. Cues are declared per page below and attached to the built HTML,
// so the page templates stay as they are. The "Motion playing" pill is a canvas helper, not part of the app.
import { PROVIDER_MODALS, providerExtra } from './p-providers.mjs'
import { row, st, mono, btn, link, av } from './site.mjs'

/* ---- attaching cues to built HTML ---- */
const find = (html, text, from = 0) => { const i = html.indexOf(text, from); if (i < 0) throw new Error('motion: not found: ' + text.slice(0, 70)); return i }
const elStart = (html, near, el) => {
  let j = find(html, near)
  for (;;) {
    j = html.lastIndexOf('<', j - 1)
    if (j < 0) throw new Error(`motion: no .${el} before "${near}"`)
    if (html[j + 1] === '/') continue
    const m = html.slice(j, html.indexOf('>', j) + 1).match(/class="([^"]*)"/)
    if (m && m[1].split(/\s+/).includes(el)) return j
  }
}
const swap = (exact, repl, { all = false, after = '' } = {}) => (html) => {
  if (all) { find(html, exact); return html.split(exact).join(repl) }
  const i = find(html, exact, after ? find(html, after) : 0)
  return html.slice(0, i) + repl + html.slice(i + exact.length)
}
const cls = (near, el, hole, style = '') => (html) => { const j = elStart(html, near, el), k = html.indexOf('class="', j); return html.slice(0, k) + (style ? `style="${style}" ` : '') + `class="{{m.${hole}}} ` + html.slice(k + 7) }
const before = (near, el, add) => (html) => { const j = elStart(html, near, el); return html.slice(0, j) + add + html.slice(j) }

/* ---- timeline shorthands (ticks are 500 ms) ---- */
const HIDE = 'og-hide', IN = 'motion-enter motion-ring', OUT = 'motion-exit', PING = 'motion-ping'
const arrives = (at, leaves = 0) => (leaves ? [[0, HIDE], [at, IN], [leaves, OUT], [leaves + 1, HIDE]] : [[0, HIDE], [at, IN]])
const pings = (at) => [[0, ''], [at, PING], [at + 3, '']]
const pageView = [[0, ''], [1, 'motion-view']], pageArrive = [[0, ''], [1, 'is-arriving']]
const PILL = '<button class="og-demo {{demoCls}}" onClick="{{ demoToggle }}" title="Canvas only: plays this page’s motion on a loop. Click to pause."><i></i>{{demoLabel}}</button>'
const shellOps = [swap('<div class="og" data-theme="{{theme}}">', '<div class="og {{rootCls}}" data-theme="{{theme}}">'), swap('</header>', PILL + '</header>'), swap('<div class="og-page ', '<div class="og-page {{m.page}} ')]
const tabOps = [swap('<div class="og" data-theme="{{theme}}">', '<div class="og {{rootCls}}" data-theme="{{theme}}">'), swap('</header>', PILL + '</header>'), swap('<div class="og-dock-scroll">', '<div class="og-dock-scroll {{m.page}}">')]
const paneOps = [swap('<div class="og" data-theme="{{theme}}">', '<div class="og {{rootCls}}" data-theme="{{theme}}">'), swap('</header>', PILL + '</header>'), swap('<div class="c9"><div class="og-stack" style="gap: 16px">', '<div class="c9"><div class="og-stack {{m.page}}" style="gap: 16px">'),
  swap('<span class="og-spacer"></span>', '<span class="og-spacer"></span><span class="og-saved {{m.saved}}">Saved</span>', { after: 'placeholder="Search ' })]
const sideBadge = swap('<span class="og-count is-needs og-right" aria-label="3 to answer">3</span>', '<span class="og-count is-needs og-right {{m.bp}}" aria-label="to answer">{{x.bn}}</span>')
const needsRow = (hole, title, meta, right = btn('Deny', 'is-sm') + btn('Allow once', 'is-primary is-sm')) => row(title, meta, right, { cls: `{{m.${hole}}}` })
const saved = (...at) => [[0, HIDE], ...at.flatMap((t) => [[t, 'motion-enter'], [t + 4, OUT], [t + 5, HIDE]])]
// A settings pane: the pane body fades in, one switch flips and "Saved" comes and goes.
const flipPane = (label, start) => ({ len: 24, ops: [...paneOps, swap(`aria-checked="${start}" aria-label="${label}"`, `aria-checked="{{x.sw}}" aria-label="${label}"`)],
  tl: { page: pageView, saved: saved(8, 16) }, tx: { sw: [[0, String(start)], [8, String(!start)], [16, String(start)]] },
  what: [['Pane body', 'fades in with a 4 px rise when you pick a pane', 'motion-view'], ['Switch', 'thumb slides with a small overshoot; the track changes colour', 'switch'], ['“Saved”', 'rises in beside the search, fades out after two seconds', 'motion-enter, motion-exit']] })

const PROV = { len: 30, ops: [...paneOps, cls('<span class="og-strong">LiteLLM proxy</span>', 'og-tile', 'pt'),
      swap('<span class="og-status is-idle">Not connected</span>', '<span class="og-status {{m.ps}}">{{x.pw}}</span>'), swap('Bedrock, Vertex and others', '{{x.ph}}'),
      swap('<button class="og-btn is-sm">Connect</button>', '<button class="og-btn is-sm {{m.pb}}">{{x.pl}}</button>'), (html) => { const i = html.lastIndexOf('</div>'); return html.slice(0, i) + PROVIDER_MODALS + html.slice(i) },
      swap('aria-checked="true" aria-label="Ask before using a more capable model"', 'aria-checked="{{x.sw}}" aria-label="Ask before using a more capable model"')],
    tl: { page: pageView, saved: saved(13, 22), pt: [[0, ''], [13, 'motion-ring']], ps: [[0, 'is-idle'], [7, 'is-working'], [13, 'is-done']], pb: [[0, ''], [7, 'is-pressed'], [8, ''], [13, HIDE]] },
    tx: { pw: [[0, 'Not connected'], [7, 'Connecting'], [13, 'Connected']], ph: [[0, 'Bedrock, Vertex and others'], [7, 'Checking the proxy and its models'], [13, '14 models found']], pl: [[0, 'Connect'], [7, 'Cancel']], sw: [[0, 'true'], [22, 'false']] },
    what: [['Pane body', 'fades in with a 4 px rise when you pick the pane', 'motion-view'], ['Connect', 'the button presses; the status turns to “Connecting” and its dot pulses', 'press, motion-pulse'], ['Connected', 'the status swaps at once, the tile gets one accent ring, “Saved” comes and goes', 'instant, motion-ring'], ['Provider tiles', 'lift 2 px on hover', 'motion-lift'], ['Switch', 'thumb slides with a small overshoot', 'switch'], ['Provider pop-up', 'Settings opens it: rises 8 px and scales from 96% as the backdrop fades in; leaves by fading in 100 ms', 'dialog'], ['Sign-in choice', 'the fields for the other way to sign in swap at once; nothing slides', 'instant'], ['Proxy test', 'each check pulses while it runs, then turns to a tick; the results fade in and the models rise in', 'motion-pulse, motion-fade, motion-enter']] }
const provCue = (open) => ({ ...PROV, extra: providerExtra(open), what: open ? undefined : PROV.what,
  frames: open === 'litellm' ? [{ name: 'test', state: { pt: 'testing', ps: 3 } }, { name: 'ok', state: { pt: 'ok' } }, { name: 'idle', state: {} }] : open === 'openai' ? [{ name: 'key', state: {} }, { name: 'device', state: { au: { o: 'chat' }, me: 'device' } }] : open ? [{ name: 'open', state: {} }, { name: 'key', state: { au: { c: 'key' } } }] : undefined })
export const MOTION = {
  Main: { len: 28, ops: [...shellOps, sideBadge, swap(' 3 decisions need you', ' {{x.cn}} decisions need you'),
      swap('<h2>Needs you</h2><span class="og-count is-needs">3</span>', '<h2>Needs you</h2><span class="og-count is-needs {{m.cp}}">{{x.cn}}</span>'),
      before('Allow npm install?', 'og-row', needsRow('nr', 'Merge R14 into main?', 'Reviewer · Harbor Notes API · now')),
      swap('<i class="is-done"></i><i class="is-now"></i><i></i><i></i>', '<i class="is-done"></i><i class="{{m.s2}}"></i><i class="{{m.s3}}"></i><i></i>', { after: '<h2>Working now</h2>' })],
    tl: { page: pageArrive, nr: arrives(9, 24), cp: pings(9), bp: pings(9), s2: [[0, 'is-now'], [17, 'is-done']], s3: [[0, ''], [17, 'is-now']] },
    tx: { cn: [[0, '3'], [9, '4'], [24, '3']], bn: [[0, '3'], [9, '4'], [24, '3']] },
    what: [['Page', 'cards rise in reading order, at most six steps; sparklines, bars and meters draw once', 'motion-arrive-band, motion-draw-*'], ['New request', 'the row rises in with one accent ring; the count and the sidebar badge ping', 'motion-enter, motion-ring, motion-ping'], ['Answered request', 'fades out, the rows below close up', 'motion-exit, motion-collapse'], ['Running step', 'the step marker moves on', 'colour, 260 ms'], ['Working and waiting marks', 'working dots pulse; waiting marks breathe', 'motion-pulse, motion-breathe']] },
  Project: { len: 28, ops: [...shellOps, swap('<span class="og-count is-needs og-right">2</span>', '<span class="og-count is-needs og-right {{m.bp}}">{{x.cn}}</span>'),
      swap('Needs you · 2</a>', 'Needs you · {{x.cn}}</a>'),
      swap('<h2>Needs you</h2><span class="og-count is-needs">2</span>', '<h2>Needs you</h2><span class="og-count is-needs {{m.cp}}">{{x.cn}}</span>'),
      before('Allow npm install?', 'og-row', needsRow('nr', 'Merge R14 into main?', 'Reviewer · R14 · now')),
      swap('<i class="is-done"></i><i class="is-now"></i><i></i><i></i>', '<i class="is-done"></i><i class="{{m.s2}}"></i><i class="{{m.s3}}"></i><i></i>', { after: '<h2>Running now</h2>' })],
    tl: { page: pageArrive, nr: arrives(9, 24), cp: pings(9), bp: pings(9), s2: [[0, 'is-now'], [17, 'is-done']], s3: [[0, ''], [17, 'is-now']] },
    tx: { cn: [[0, '2'], [9, '3'], [24, '2']] },
    what: [['Page', 'cards rise in reading order; charts draw once', 'motion-arrive-band, motion-draw-*'], ['New request', 'row rises in with a ring; the card count, the top bar chip and the sidebar badge update together', 'motion-enter, motion-ring, motion-ping'], ['Start run', 'the button presses, then the Live view fades in', 'press, motion-view'], ['Running step', 'the step marker moves on', 'colour, 260 ms']] },
  Engagement: { len: 26, ops: [...shellOps,
      swap('<h2>Needs you</h2><span class="og-count is-needs">1</span>', '<h2>Needs you</h2><span class="og-count is-needs {{m.cp}}">{{x.cn}}</span>'),
      before('Draft the partner draw schedule memo?', 'og-row', needsRow('nr', 'Which year end applies to the locum invoices?', 'Analyst · R4 · now', btn('Answer', 'is-primary is-sm', 'Inbox')))],
    tl: { page: pageArrive, nr: arrives(9, 22), cp: pings(9) }, tx: { cn: [[0, '1'], [9, '2'], [22, '1']] },
    what: [['Page', 'cards rise in reading order; charts draw once', 'motion-arrive-band, motion-draw-*'], ['New question', 'row rises in with a ring; the count pings', 'motion-enter, motion-ring, motion-ping'], ['Answered', 'fades out, rows close up', 'motion-exit, motion-collapse']] },
  Trends: { len: 28, ops: [...shellOps, swap('<button>7 days</button><button class="is-active">30 days</button>', '<button class="{{m.p7}}">7 days</button><button class="{{m.p30}}">30 days</button>')],
    tl: { page: [[0, ''], [1, 'is-arriving'], [10, ''], [11, 'is-redraw'], [19, ''], [20, 'is-redraw']], p7: [[0, ''], [11, 'is-active'], [20, '']], p30: [[0, 'is-active'], [11, ''], [20, 'is-active']] }, tx: {},
    what: [['Page', 'cards rise in reading order; bars grow from the baseline and lines wipe in once', 'motion-arrive-band, motion-draw-*'], ['Period or view switch', 'the selected segment fades across; every chart redraws', 'selection 100 ms, motion-draw-*'], ['Hover a bar', 'the column highlights at once; the read-out fades in', 'instant, motion-fade']] },
  History: { len: 26, ops: [...shellOps, swap('<b>14 runs</b> · 1 running now', '<b>{{x.n}} runs</b> · {{x.r}} running now'),
      before('R15 · Rename the notes route to memos', 'og-row', row('R17 · Fix the flaky upload test', '1 agent · starting', `${st('working', 'Running')}<span class="og-mono og-muted" style="flex: 0 0 44px; text-align: right">0m</span><span class="og-mono" style="flex: 0 0 80px; text-align: right; white-space: nowrap">$0.00</span>`, { cls: '{{m.nr}}' })),
      swap('<span class="og-status is-working">Running</span>', '<span class="og-status {{m.st}}">{{x.st}}</span>', { after: 'R15 · Rename the notes route to memos' })],
    tl: { page: pageView, nr: arrives(9), st: [[0, 'is-working'], [17, 'is-done']] }, tx: { n: [[0, '14'], [9, '15']], r: [[0, '1'], [9, '2'], [17, '1']], st: [[0, 'Running'], [17, 'Finished']] },
    what: [['Tab', 'the body fades in with a 4 px rise', 'motion-view'], ['New run', 'its row rises in at the top; the count in the status line changes', 'motion-enter'], ['Run finishes', 'the status word and colour swap at once; the pulse stops', 'instant'], ['Select a run', 'selection is instant; the detail card fades in', 'motion-view'], ['Sessions under a run', 'open and close by height', 'motion-collapse']] },
  Todos: { len: 26, ops: [...shellOps,
      cls('Write the 0.2.0 release notes', 'og-row', 'dr', '--i: 0'), cls('Add a redirect from /notes for one release', 'og-row', 'dr', '--i: 1'), cls('Run the load test against the new rate limit', 'og-row', 'dr', '--i: 2'),
      swap('<input type="checkbox" class="og-check" aria-label="Done"><div class="og-row-main"><span class="og-row-title">Decide the default page size', '<span class="og-check2 {{m.ck}}" role="checkbox" aria-label="Done"></span><div class="og-row-main"><span class="og-row-title">Decide the default page size'),
      cls('Decide the default page size', 'og-row', 'tr'),
      before('Add cursor pagination to the notes list', 'og-row', row('Decide the default page size', 'Orchestrator · finished just now', '', { pre: '<span class="og-check2 is-on" role="checkbox" aria-label="Done"></span>', cls: '{{m.dn}} og-strike' })),
      swap('<h2>Open</h2><span class="og-count ">2</span>', '<h2>Open</h2><span class="og-count ">{{x.on}}</span>'), swap('<h2>Done</h2><span class="og-count ">3</span>', '<h2>Done</h2><span class="og-count ">{{x.dc}}</span>')],
    tl: { page: pageView, dr: [[0, HIDE], [4, 'motion-enter']], ck: [[0, ''], [12, 'is-on']], tr: [[0, ''], [12, 'og-strike'], [16, 'og-strike motion-exit'], [17, HIDE]], dn: [[0, HIDE], [17, 'motion-enter']] },
    tx: { on: [[0, '2'], [17, '1']], dc: [[0, '3'], [17, '4']] },
    what: [['Tab', 'the body fades in', 'motion-view'], ['Drafted items', 'arrive together, staggered 30 ms each, at most six', 'motion-enter with stagger'], ['Tick an item', 'the tick scales in, the title strikes through', 'checkbox 100 ms'], ['Done', 'the row fades out of Open and rises into Done; both counts change', 'motion-exit, motion-enter']] },
  RunAgents: { len: 24, ops: [...tabOps,
      swap('<span class="og-status is-needs">Needs you</span><span class="og-mono og-muted">1.1k</span></div>', '<span class="og-status is-needs">Needs you</span><span class="og-mono og-muted">1.1k</span></div>' + row('Researcher', 'Haiku 5.5 · reading the client code', st('working', 'Running') + mono('0.2k'), { pre: av('RS', 5), cls: '{{m.nr}}' })),
      swap('Sonnet 5.5 · not started</span></div><span class="og-status is-idle">Idle</span>', 'Sonnet 5.5 · {{x.rm}}</span></div><span class="og-status {{m.rs}}">{{x.rw}}</span>')],
    tl: { page: pageView, nr: arrives(9), rs: [[0, 'is-idle'], [16, 'is-working']] }, tx: { rm: [[0, 'not started'], [16, 'reading the diff']], rw: [[0, 'Idle'], [16, 'Running']] },
    what: [['Tab', 'the panel body fades in', 'motion-view'], ['New agent', 'its row rises in; on the chart its card pops in and its line draws', 'motion-enter, motion-pop, motion-draw-line'], ['Agent starts work', 'status swaps at once; its dot starts to pulse', 'instant, motion-pulse']] },
  RunPlan: { len: 24, ops: [...tabOps,
      swap('<span class="og-strong">Step 2 of 4</span>', '<span class="og-strong">Step {{x.sn}} of 4</span>', { all: true }), swap('· step 2 of 4 ·', '· step {{x.sn}} of 4 ·'),
      swap('<i class="is-done"></i><i class="is-now"></i><i></i><i></i>', '<i class="is-done"></i><i class="{{m.s2}}"></i><i class="{{m.s3}}"></i><i></i>', { all: true }),
      swap('<span class="og-muted">Update the tests</span>', '<span class="og-muted">{{x.pt}}</span>'), swap('>1 done<', '>{{x.dn}} done<'),
      swap('<div class="og-row is-selected"><div class="og-row-main"><span class="og-row-title">Update the tests</span><span class="og-row-meta">Implementer · 4m so far</span></div><span class="og-status is-working">Running</span></div>', '<div class="og-row {{m.r2}}"><div class="og-row-main"><span class="og-row-title">Update the tests</span><span class="og-row-meta">Implementer · {{x.m2}}</span></div><span class="og-status {{m.c2}}">{{x.w2}}</span></div>'),
      cls('Check the mobile client still builds', 'og-row', 'r3'),
      swap('<span class="og-status is-idle">Idle</span>', '<span class="og-status {{m.c3}}">{{x.w3}}</span>', { after: 'Check the mobile client still builds' })],
    tl: { page: pageView, s2: [[0, 'is-now'], [10, 'is-done']], s3: [[0, ''], [10, 'is-now']], r2: [[0, 'is-selected'], [10, '']], c2: [[0, 'is-working'], [10, 'is-done']], r3: [[0, ''], [10, 'is-selected']], c3: [[0, 'is-idle'], [10, 'is-working']] },
    tx: { sn: [[0, '2'], [10, '3']], pt: [[0, 'Update the tests'], [10, 'Check the mobile client still builds']], dn: [[0, '1'], [10, '2']], m2: [[0, '4m so far'], [10, '5m']], w2: [[0, 'Running'], [10, 'Finished']], w3: [[0, 'Idle'], [10, 'Running']] },
    what: [['Tab', 'the panel body fades in', 'motion-view'], ['Step finishes', 'its marker fills, the next one lights; the status words swap at once', 'colour 260 ms, instant'], ['Current step', 'the highlight moves to the next row', 'selection 100 ms'], ['Plan strip', 'follows the same step, under the chart', 'colour 260 ms']] },
  RunUsage: { len: 26, ops: [...tabOps, swap('<span class="og-figure">$0.84</span>', '<span class="og-figure">{{x.fg}}</span>')],
    tl: { page: [[0, ''], [1, 'motion-view'], [9, ''], [10, 'is-redraw'], [17, ''], [18, 'is-redraw']] }, tx: { fg: [[0, '$0.84'], [10, '$0.87'], [18, '$0.91']] },
    what: [['Tab', 'the panel body fades in', 'motion-view'], ['New usage arrives', 'bars grow from the baseline, the line wipes in, the meter fills', 'motion-draw-*'], ['Figures', 'count to the new value', 'count-up, 480 ms'], ['Cost or Tokens', 'the selected segment fades across; the chart redraws', 'selection 100 ms, motion-draw-*']] },
  RunFiles: { len: 22, ops: [...tabOps, swap('<span class="og-mono">4 files</span>', '<span class="og-mono">{{x.fc}} files</span>'),
      before('src/routes/memos.ts', 'og-row', row('src/redirects.ts', 'Added · Implementer', mono('+11 −0'), { cls: '{{m.nr}}' }))],
    tl: { page: pageView, nr: arrives(9) }, tx: { fc: [[0, '4'], [9, '5']] },
    what: [['Tab', 'the panel body fades in', 'motion-view'], ['File changed', 'its row rises in; the count changes', 'motion-enter']] },
  RunKnowledge: { len: 22, ops: [...tabOps, swap('<span class="og-mono">1 item</span>', '<span class="og-mono">{{x.kc}}</span>'),
      before('memos replaces notes in the public API', 'og-row', row('Keep a redirect from /notes for one release', 'Decision · Reviewer · now', link('Open', 'Knowledge'), { cls: '{{m.nr}}' }))],
    tl: { page: pageView, nr: arrives(9) }, tx: { kc: [[0, '1 item'], [9, '2 items']] },
    what: [['Tab', 'the panel body fades in', 'motion-view'], ['Item recorded', 'its row rises in; the count changes', 'motion-enter']] },
  RunLogs: { len: 24, ops: [...tabOps,
      swap('<span>Permission asked: npm install express-rate-limit</span></div>', '<span>Permission asked: npm install express-rate-limit</span></div>\n<div class="og-log {{m.l1}}"><span>21:59:41</span><span>info</span><span>Permission allowed once</span></div>\n<div class="og-log {{m.l2}}"><span>21:59:44</span><span>info</span><span>npm install finished: 1 package</span></div>\n<div class="og-log is-warn {{m.l3}}"><span>21:59:58</span><span>warn</span><span>Tests: 1 failed, retrying</span></div>')],
    tl: { page: pageView, l1: [[0, HIDE], [7, 'motion-enter']], l2: [[0, HIDE], [12, 'motion-enter']], l3: [[0, HIDE], [17, 'motion-enter is-warn']] }, tx: {},
    what: [['Tab', 'the panel body fades in', 'motion-view'], ['New line', 'rises in at the end while you are following; a burst of more than six does not animate', 'motion-enter at 80 ms']] },
  SetGeneral: flipPane('Show notifications', true), SetAppearance: flipPane('See-through panels', true),
  SetProviders: provCue(''), SetProvidersClaude: provCue('claude'), SetProvidersOpenAI: provCue('openai'), SetProvidersProxy: provCue('litellm'),
  PsBasics: flipPane('Add known items to what agents receive', true), PsModels: flipPane('Ask before using a more capable model', false), PsRuns: flipPane('Keep going until the plan is complete', true),
  SetAbout: { len: 24, ops: [...paneOps, swap('Up to date. Checked 2 hours ago.', '{{x.up}}')],
    tl: { page: pageView, saved: [[0, HIDE]] }, tx: { up: [[0, 'Up to date. Checked 2 hours ago.'], [8, 'Checking for updates…'], [13, 'Up to date. Checked just now.']] },
    what: [['Pane body', 'fades in when you pick the pane', 'motion-view'], ['Check now', 'the button presses; the status line text changes in place', 'press, instant'], ['Switch', 'thumb slides with a small overshoot', 'switch']] },
  SetTools: { len: 24, ops: [...paneOps, swap('<h2>Your own tools</h2><span class="og-count ">1</span>', '<h2>Your own tools</h2><span class="og-count ">{{x.n}}</span>'),
      before('postgres-readonly', 'og-row', row('sentry-issues', 'Local command · 3 tools', st('done', 'Connected') + btn('Edit', 'is-sm'), { cls: '{{m.nr}}' }))],
    tl: { page: pageView, saved: saved(9), nr: arrives(9) }, tx: { n: [[0, '1'], [9, '2']] },
    what: [['Pane body', 'fades in when you pick the pane', 'motion-view'], ['Tool added', 'its row rises in with a ring; “Saved” comes and goes', 'motion-enter, motion-ring'], ['Service tiles', 'lift 2 px on hover', 'motion-lift'], ['Connect dialog', 'rises 8 px and scales from 96%; the backdrop fades', 'dialog']] },
  SetSkills: { len: 24, ops: [...paneOps, swap('<h2>Your skills</h2><span class="og-count ">3</span>', '<h2>Your skills</h2><span class="og-count ">{{x.n}}</span>'),
      before('Used by Orchestrator and Writer', 'og-row', row('Pull request checklist', 'Used by Reviewer · saved just now', btn('Edit', 'is-sm'), { cls: '{{m.nr}}' }))],
    tl: { page: pageView, saved: saved(9), nr: arrives(9) }, tx: { n: [[0, '3'], [9, '4']] },
    what: [['Pane body', 'fades in when you pick the pane', 'motion-view'], ['Skill saved', 'its row rises in with a ring; the count changes', 'motion-enter, motion-ring']] },
  SetTemplates: { len: 24, ops: [...paneOps, swap('<h2>Team templates</h2><span class="og-count ">2</span>', '<h2>Team templates</h2><span class="og-count ">{{x.n}}</span>'),
      before('Small product team', 'og-tile', `<div class="og-tile {{m.nr}}"><div class="og-line"><span class="og-strong">Harbor team, December</span><span class="og-spacer"></span><span class="og-chip ">4 roles</span></div><span class="og-hint">Saved from Harbor Notes API just now</span><div class="og-line">${btn('Use', 'is-sm')}</div></div>`)],
    tl: { page: pageView, saved: saved(9), nr: arrives(9) }, tx: { n: [[0, '2'], [9, '3']] },
    what: [['Pane body', 'fades in when you pick the pane', 'motion-view'], ['Template saved', 'its tile rises in with a ring', 'motion-enter, motion-ring'], ['Tiles', 'lift 2 px on hover', 'motion-lift']] },
  PsPermissions: { len: 26, ops: [...paneOps, cls('Every edit and command asks. Most prompts.', 'og-tile', 't1'), swap('<button class="og-tile is-selected">', '<button class="og-tile {{m.t3}}">')],
    tl: { page: pageView, saved: saved(9, 18), t1: [[0, ''], [9, 'is-selected'], [18, '']], t3: [[0, 'is-selected'], [9, ''], [18, 'is-selected']] }, tx: {},
    what: [['Pane body', 'fades in when you pick the pane', 'motion-view'], ['Pick a mode', 'the selected outline fades from one tile to the other', 'selection 100 ms'], ['A mode that asks less', 'the confirm dialog rises in before anything changes', 'dialog'], ['Rule removed', 'the row fades out and the list closes up', 'motion-exit, motion-collapse']] },
  PsLimits: { len: 24, ops: [...paneOps], tl: { page: [[0, ''], [1, 'motion-view'], [10, 'motion-view is-redraw']], saved: saved(10) }, tx: {},
    what: [['Pane body', 'fades in when you pick the pane', 'motion-view'], ['Limit changed', 'the meter fills to its new share; “Saved” comes and goes', 'motion-draw-grow'], ['Near the limit', 'the meter turns amber at once; nothing blinks', 'instant']] },
  PsBranches: { len: 24, ops: [...paneOps, swap('<h2>Report branches waiting</h2><span class="og-count ">2</span>', '<h2>Report branches waiting</h2><span class="og-count ">{{x.n}}</span>'), cls('orgai/r14-nightly-check', 'og-row', 'br')],
    tl: { page: pageView, saved: [[0, HIDE]], br: [[0, ''], [10, OUT], [11, HIDE]] }, tx: { n: [[0, '2'], [11, '1']] },
    what: [['Pane body', 'fades in when you pick the pane', 'motion-view'], ['Branch merged', 'its row fades out and the list closes up; the count changes', 'motion-exit, motion-collapse'], ['Danger zone', 'a confirm dialog always comes first', 'dialog']] },
  NewProject: { len: 24, bare: true, ops: [swap('<div class="og is-bare" data-theme="{{theme}}"', '<div class="og is-bare {{rootCls}}" data-theme="{{theme}}"'), swap('<section class="og-card og-dialog" role="dialog"', PILL + '<section class="og-card og-dialog {{m.page}}" role="dialog"'),
      swap('<button class="og-tile is-selected"><span class="og-strong">Code project</span>', '<button class="og-tile {{m.k1}}"><span class="og-strong">Code project</span>'), cls('<span class="og-strong">Engagement</span>', 'og-tile', 'k2')],
    tl: { page: [[0, HIDE], [1, 'is-opening']], k1: [[0, 'is-selected'], [10, ''], [18, 'is-selected']], k2: [[0, ''], [10, 'is-selected'], [18, '']] }, tx: {},
    what: [['Dialog', 'rises 8 px and scales from 96% as the backdrop fades in; leaves by fading in 100 ms', 'dialog'], ['Kind of project', 'the selected outline fades across; fields that differ open and close by height', 'selection 100 ms, motion-collapse'], ['Clone progress', 'the bar fills; the status text changes in place', 'width 260 ms']] }
}

export const motionScript = (d) => { const e = d.extra ?? { mount: '', tick: '', vals: '', ret: '' }; return `
class Component extends DCLogic {
  componentDidMount() {
    var self = this;
    this.setState({ t: 0, paused: false${e.mount} });
    this.timer = setInterval(function () { var s = self.state || {}; if (s.paused) return; ${e.tick} var t = (s.t || 0) + 1; self.setState({ t: t > ${d.len} ? 0 : t }); }, 500);
  }
  componentWillUnmount() { clearInterval(this.timer); }
  renderVals() {
    var TL = ${JSON.stringify(d.tl)}, TX = ${JSON.stringify(d.tx)};
    var self = this, s = this.state || {}, t = s.t == null ? ${d.len} : s.t, paused = !!s.paused;
    var at = function (list) { var v = ''; for (var i = 0; i < list.length; i++) { if (list[i][0] <= t) v = list[i][1]; } return v; };
    var m = {}, x = {};
    Object.keys(TL).forEach(function (k) { m[k] = at(TL[k]); });
    Object.keys(TX).forEach(function (k) { x[k] = at(TX[k]); });${e.vals}
    return { theme: this.props.theme || 'dark', ${e.ret} m: m, x: x, rootCls: paused ? 'is-motion-paused' : '', demoCls: paused ? 'is-paused' : '', demoLabel: paused ? 'Motion paused' : 'Motion playing', demoToggle: function () { self.setState({ paused: !paused }); } };
  }
}
` }
// Applies a page's cues to its built HTML. Returns the new HTML, the script and frames for the local previews.
export const applyMotion = (name, inner) => {
  const d = MOTION[name]
  if (!d) return null
  let html = inner
  for (const op of d.ops) html = op(html)
  const marks = [...new Set(Object.values(d.tl).flat().map((e) => e[0]).filter((t) => t > 1))].sort((a, b) => a - b)
  return { html, script: motionScript(d), frames: d.frames ?? [{ name: 'rest', state: {} }, ...marks.slice(0, 3).map((t) => ({ name: 't' + t, state: { t } }))] }
}
