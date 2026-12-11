// Two boards for the motion system. "Motion · System" plays every token and recipe on a loop. "Motion · By page"
// lists what moves on each page, when, and with which recipe (the cue pages read it from p-motion.mjs).
import { spacer, row, list, card, tag, g, wrap, ctx } from './site.mjs'
import { MOTION } from './p-motion.mjs'

/* ---------------- Motion · System ---------------- */
const DUR = [['--dur-instant', '50 ms', 'hover colour, press'], ['--dur-fade', '80 ms', 'opacity-only fades, feed lines'], ['--dur-fast', '100 ms', 'every exit, press release, ticks'],
  ['--dur-base', '160 ms', 'rows, menus, dialogs, view switch'], ['--dur-slow', '260 ms', 'cards, panels, slides, sidebar'], ['--dur-draw', '480 ms', 'charts drawing, figures counting'],
  ['--dur-pulse', '1800 ms', 'the one live-cue rate (loop)'], ['--dur-signal', '2400 ms', 'signal dot, working sheen (loop)']]
const EASE = [['--ease-out', 'entering, responding'], ['--ease-in', 'leaving'], ['--ease-in-out', 'moving, resizing, sliding'], ['--ease-spring', 'switch thumb only']]
const durRow = ([t, v, use], i) => `<div class="og-mo-dur"><code>${t}</code><span class="og-mono">${v}</span><div class="og-mo-track"><i class="d${i}"></i></div><span class="og-hint">${use}</span></div>`
const easeRow = ([t, use], i) => `<div class="og-mo-dur"><code>${t}</code><span></span><div class="og-mo-track"><i class="e${i}"></i></div><span class="og-hint">${use}</span></div>`
const line = (w = 70) => `<i class="ln" style="width: ${w}%"></i>`
const mini = (cls = '', inner = line(64) + line(40)) => `<div class="mr ${cls}">${inner}</div>`
const demo = (name, stage, use, when) => `<div class="og-card og-mo-tile"><div class="og-mo-stage">${stage}</div><div class="og-mo-cap"><div class="og-line"><b>${name}</b>${spacer}<span class="og-mono og-muted">${when}</span></div><span class="og-hint">${use}</span></div></div>`
const DEMOS = [
  demo('Enter', `<div class="mlist">${mini()}${mini()}${mini('d-enter')}</div>`, 'A row, line or notice that arrives while you are looking. Rises 4 px and fades in.', '160 ms · ease-out'),
  demo('Enter together', `<div class="mlist">${[0, 1, 2, 3].map((i) => `<div class="mr d-stag" style="--i: ${i}">${line(60 - i * 8)}</div>`).join('')}</div>`, 'A batch arriving at once steps 30 ms apart, six steps at most.', '160 ms + 30 ms steps'),
  demo('Enter, large', `<div class="mcard d-enter-lg">${line(50)}${line(80)}${line(64)}</div>`, 'A card or panel that arrives: a decision, a draft. Rises 8 px.', '260 ms · ease-out'),
  demo('View switch', `<div class="mtabs"><span class="{{ta}}">One</span><span class="{{tb}}">Two</span><i class="mind {{ind}}"></i></div><div class="mcard is-flat {{view}}">${line(70)}${line(46)}</div>`, 'Page, tab or pane you switched to. The new body fades in; the underline slides. Nothing leaves first.', '160 ms body · 260 ms slide'),
  demo('Menu', `<div class="mbtn">Model ▾</div><div class="mmenu d-pop">${line(70)}${line(54)}${line(62)}</div>`, 'Menus, selectors and hover cards scale from 96% at the trigger. They leave by fading.', '160 ms in · 100 ms out'),
  demo('Dialog', `<div class="mscrim d-scrim"></div><div class="mcard mdlg d-dialog">${line(46)}${line(80)}<span class="mbtn is-p">OK</span></div>`, 'Rises 8 px and scales from 96% while the backdrop fades. Leaves by fading.', '160 ms in · 100 ms out'),
  demo('Exit', `<div class="mlist">${mini()}<div class="motion-collapse {{gone}}"><div>${mini('d-out')}</div></div>${mini()}</div>`, 'Something you dismissed or answered fades, then the rows below close up.', '100 ms fade · 160 ms close'),
  demo('Open and close', `<div class="mlist"><div class="mr"><b class="mchev {{chev}}">›</b>${line(40)}</div><div class="motion-collapse {{fold}}"><div><div class="mr is-in">${line(70)}${line(50)}</div></div></div>${mini('', line(56))}</div>`, 'A region you open grows by height and fades; the chevron turns.', '160 ms · ease-in-out'),
  demo('Count rises', `<div class="mrowc"><span>Needs you</span><span class="og-count is-needs d-ping">{{cnt}}</span></div><div class="mcard is-flat d-ring">${line(60)}${line(40)}</div>`, 'The badge pings once when its number goes up, and the new item gets one accent ring. Never a loop.', '260 ms · 600 ms ring'),
  demo('Draw', `<div class="mchart"><div class="mbars">${[40, 64, 52, 88, 70, 96].map((h, i) => `<i class="d-grow" style="height: ${h}%; --i: ${i}"></i>`).join('')}</div><svg class="mspark d-wipe" viewBox="0 0 100 28" preserveAspectRatio="none"><path d="M0,22 L18,18 L36,20 L54,10 L72,13 L100,4"/></svg><b class="d-count"></b></div>`, 'Charts draw once when a page arrives or you change a filter: bars grow, lines wipe in, figures count.', '480 ms · ease-out'),
  demo('Select', `<div class="mseg"><span class="{{ta}}">Week</span><span class="{{tb}}">Month</span></div><div class="mrow2"><span class="mtile {{sa}}"></span><span class="mtile {{sb}}"></span></div>`, 'The chosen option of a filter, a selected tile or a selected row changes colour. Nothing moves and nothing around it shifts.', '160 ms colour'),
  demo('Switch, tick, press', `<div class="mrow2"><span class="og-switch" role="img" aria-checked="{{sw}}"></span><span class="og-check2 {{ck}}"></span><span class="mbtn is-p {{pr}}">Save</span></div>`, 'The switch thumb slides with a small overshoot. The tick scales in. A button presses to 98%.', '160 ms · 100 ms · 50 ms'),
  demo('Live: working', `<div class="mrow2"><span class="og-status is-working">Working</span><div class="msig"><i class="og-vflow"></i></div><div class="msheen og-pulse is-on"></div></div>`, 'True right now, so it loops: the dot pulses, a working line carries a signal dot, a progress bar sheens.', '1800 ms · 2400 ms'),
  demo('Live: waiting on you', `<div class="mrow2"><span class="og-status is-needs">Needs you</span><span class="og-count is-needs is-live">2</span></div>`, 'Amber and a word carry the state. The mark breathes at the same rate as the pulse.', '1800 ms'),
  demo('Hover', `<div class="mrow2"><span class="mtile is-lift {{lift}}"></span><div class="mr {{hov}}" style="flex: 1">${line(60)}</div></div>`, 'Rows and buttons change colour at once. Tiles you can open lift 2 px.', '50 ms · 160 ms'),
  demo('Hands-on', `<div class="mrow2"><span class="mgrip"></span><span class="og-hint" style="flex: 1">Dragging, resizing, panning and zooming follow the pointer exactly.</span></div>`, 'Direct manipulation is never animated. Focus rings and selection are instant too.', 'no transition')
]
export const MOTION_SYSTEM = `<div class="og-page og-mo {{run}} {{ph}}">
${ctx('<b>Motion.</b> One system for the whole app, taken from the app’s own motion tokens and recipes. Everything below plays on a loop.')}
${g(
  card('Rules', { span: 'c4' }, list(
    row('Motion explains a change or shows something is alive', 'It never decorates.'),
    row('Fast', 'Things enter in 160 or 260 ms and leave in 100 ms. Presses take 50 to 100 ms.'),
    row('Enter slower than exit', 'Entering eases out, leaving eases in, moving eases both ways.'),
    row('Start close to the end', 'Move 4 or 8 px, scale from 96%. Never from nothing.'),
    row('Only arrivals animate', 'A page you open is at rest, except a dashboard drawing its data once.'),
    row('Two loops, one rate each', 'The live pulse and the signal dot. Nothing else repeats.'),
    row('Never in the way', 'No motion blocks a click, moves focus late or carries meaning alone.'),
    row('Reduce motion', 'Every distance becomes 0 and every duration 0.01 ms. Loops stop.')
  )),
  card('Durations', { span: 'c4', right: '<span class="og-mono og-muted">shown at true speed</span>' }, `<div class="og-card-b">${DUR.map(durRow).join('')}</div>`),
  card('Easings', { span: 'c4', right: '<span class="og-mono og-muted">shown at one third speed</span>' }, `<div class="og-card-b">${EASE.map(easeRow).join('')}<div class="og-stack" style="gap: 4px; margin-top: 6px"><span class="og-label">Distances</span><span class="og-hint">Small moves 4 px, large moves 8 px, scale starts at 96%, steps in a batch are 30 ms apart.</span></div></div>`)
)}
<div class="og-mo-grid">${DEMOS.join('\n')}</div>
</div>`
export const MOTION_SYSTEM_SCRIPT = `
class Component extends DCLogic {
  componentDidMount() { var self = this; this.setState({ t: 0, k: 0 }); this.timer = setInterval(function () { var s = self.state || {}, t = (s.t || 0) + 1; if (t > 7) self.setState({ t: 0, k: (s.k || 0) + 1 }); else self.setState({ t: t }); }, 500); }
  componentWillUnmount() { clearInterval(this.timer); }
  renderVals() {
    var s = this.state || {}, t = s.t == null ? 7 : s.t, k = s.k || 0, b = k % 2 === 1, on = t >= 1;
    return { theme: this.props.theme || 'dark', run: on ? 'is-run' : '', ph: b ? 'is-b' : 'is-a',
      ta: b ? '' : 'is-on', tb: b ? 'is-on' : '', ind: b ? 'is-b' : '', view: on ? (b ? 'mv1' : 'mv0') : '',
      gone: on && t >= 3 ? 'is-collapsed' : '', fold: b ? '' : 'is-collapsed', chev: b ? 'is-open' : '',
      cnt: on && t >= 2 ? '4' : '3', sa: b ? '' : 'is-selected', sb: b ? 'is-selected' : '',
      sw: b ? 'true' : 'false', ck: b ? 'is-on' : '', pr: t === 2 ? 'is-pressed' : '', lift: t >= 2 && t <= 5 ? 'is-up' : '', hov: t >= 2 && t <= 5 ? 'is-hov' : '' };
  }
}
`

/* ---------------- Motion · By page ---------------- */
const SHELL = [['Going to another page or tab', 'the new body fades in with a 4 px rise; nothing leaves first', 'motion-view'], ['Tab underline', 'slides to the tab you picked', 'slide 260 ms'],
  ['Hover and press', 'colours change in 50 ms; buttons press to 98%; tiles lift 2 px', 'press, motion-lift'], ['Menus and selectors', 'scale from 96% at the trigger; leave by fading', 'motion-pop'],
  ['Dialogs and pop-ups', 'rise 8 px and scale from 96%; the backdrop fades', 'dialog'], ['“Needs you” badge', 'pings once when the count rises, never when it falls', 'motion-ping'],
  ['Working and waiting marks', 'working pulses, waiting breathes, one shared rate', 'motion-pulse, motion-breathe'], ['Sidebar collapse', 'the column narrows; labels fade', 'width 260 ms'],
  ['Drag a project to reorder', 'the row follows the pointer; neighbours slide', 'slide 160 ms'], ['Focus ring, selection, drag, resize, pan', 'instant', 'none']]
const HAND = {
  Usage: [['Page', 'cards rise in reading order; charts draw; figures count up', 'motion-arrive-band, motion-draw-*'], ['Switch period', 'the chosen option changes colour and the row stays where it is; bars regrow; figures count to the new values; sparklines wipe', 'colour 160 ms, motion-draw-*'], ['Cost, Tokens or Runs', 'the chart redraws; axis labels swap at once', 'motion-draw-grow']],
  Inbox: [['Open a message', 'the message fades in with a 4 px rise; the list highlight is instant', 'motion-view'], ['Answer', 'the reply bar swaps to your answer; the next waiting message opens', 'motion-view'], ['New message', 'its row rises in with one ring; the badge pings', 'motion-enter, motion-ring, motion-ping'], ['Show menu', 'pops from its button', 'motion-pop']],
  Chat: [['Send', 'your message rises in; the middle becomes the conversation in place', 'motion-enter-lg, motion-view'], ['Tool calls and reply', 'each line rises in as it arrives; streamed text itself never animates', 'motion-enter at 80 ms'], ['Back to chats', 'the list fades in with the new chat at the top', 'motion-view, motion-enter'], ['Selectors', 'pop upward from the chat box', 'motion-pop']],
  Schedules: [['Draft schedule', 'the progress card rises in; its steps tick one by one', 'motion-enter-lg'], ['Draft ready', 'the draft card rises in', 'motion-enter-lg'], ['Create', 'the new row rises in; the notice comes and goes', 'motion-enter, motion-exit'], ['Add from library', 'the pop-up rises and scales in; the backdrop fades', 'dialog']],
  NewRun: [['Selectors', 'one menu at a time pops from its selector; the chevron turns', 'motion-pop'], ['Start run', 'the button presses, then the Live view fades in', 'press, motion-view']],
  Files: [['Pick a file', 'the viewer fades in with a 4 px rise; list selection is instant', 'motion-view'], ['Zoom, next slide, scroll', 'direct, no transition', 'none']],
  Knowledge: [['Pick an item', 'the details fade in', 'motion-view'], ['List or Graph', 'the new view fades in', 'motion-view'], ['Graph: select a node', 'its links recolour and the rest dims', 'opacity 160 ms'], ['Graph: hover a node', 'a summary card pops', 'motion-pop'], ['Item recorded', 'its row rises in', 'motion-enter']],
  Team: [['Role panel tabs', 'the tab body fades in', 'motion-view'], ['Pick a model tier', 'the outline fades from one card to the other', 'selection 100 ms'], ['Suggestions', 'the pop-up rises in; a suggestion opens by height; Apply turns its row green in place', 'dialog, motion-collapse'], ['Chart', 'a new role pops in; roles glide when the layout changes', 'motion-pop, glide 260 ms']],
  Live: [['Feed', 'each message, step and tool call rises in as it happens', 'motion-enter'], ['Agent starts', 'its card pops in and its line draws to it', 'motion-pop, motion-draw-line'], ['Working', 'the card pulses, its line carries a signal dot, the bar sheens', 'motion-pulse, signal, motion-sheen'], ['Needs you', 'the request rises in with one ring; the agent turns amber and breathes', 'motion-enter-xl, motion-ring, motion-breathe'], ['Zoom buttons', 'the chart eases to the new zoom; drag and wheel do not', 'transform 160 ms']],
  LiveVolume: [['New lead or report', 'pops in; its line draws; a batch never staggers past six', 'motion-pop, motion-draw-line'], ['Finished reports', 'go quiet at once; three or more fold into a count by height', 'motion-collapse'], ['Agents list', 'rows rise in as agents start; order changes are instant', 'motion-enter']]
}
const NAMES = { Main: 'Home', Usage: 'Usage', Project: 'Project home', Engagement: 'Engagement home', Trends: 'History · Trends', Inbox: 'Needs you', Chat: 'Chat, Tools helper, Skills helper', Schedules: 'Schedules', NewProject: 'New project', NewRun: 'New run', History: 'History · Runs', Files: 'Files', Knowledge: 'Knowledge', Todos: 'To-dos', Team: 'Team', Live: 'Live · Conversation', LiveVolume: 'Live · Many agents', RunAgents: 'Live · Agents', RunPlan: 'Live · Plan', RunUsage: 'Live · Usage', RunFiles: 'Live · Files', RunKnowledge: 'Live · Knowledge', RunLogs: 'Live · Logs',
  SetGeneral: 'Settings · General, Appearance', SetProviders: 'Settings · AI providers', SetTools: 'Settings · Tools and services', SetSkills: 'Settings · Skills', SetTemplates: 'Settings · Templates', SetAbout: 'Settings · About and updates', PsBasics: 'Project settings · Basics, Models, Runs', PsPermissions: 'Project settings · Permissions', PsLimits: 'Project settings · Spending limits', PsBranches: 'Project settings · Branches' }
const ORDER = Object.keys(NAMES)
const what = (k) => HAND[k] ?? MOTION[k]?.what ?? []
const mapCard = (title, rows) => `<section class="og-card og-mo-map"><div class="og-card-h"><h2>${title}</h2></div><div class="og-list">${rows.map(([a, b, c]) => `<div class="og-row"><div class="og-row-main"><span class="og-row-title">${a}</span><span class="og-row-meta">${b}</span></div><span class="og-line og-mo-how">${c.split(', ').map((x) => `<code>${x}</code>`).join('')}</span></div>`).join('')}</div></section>`
export const MOTION_MAP = `<div class="og-page" style="max-width: none">
${ctx(`<b>Motion, page by page.</b> What moves, when, and with which recipe. ${ORDER.length + 1} groups cover every page; pages that share a pattern are listed together.`)}
<div class="og-mo-cols">${mapCard('On every page', SHELL)}${ORDER.map((k) => mapCard(NAMES[k], what(k))).join('\n')}</div>
</div>`

export const MOTION_ROWS = [['On every page', SHELL], ...ORDER.map((k) => [NAMES[k], what(k)])]
