// Builds the three file sheet boards (RunFileArrives, RunFileTypes, RunFileActions) and local previews of them.
// Inputs it expects beside it: ./live/Live.dc.html, ./live/RunFiles.dc.html and ./live/orgai.css (the canvas's own copies, for the
// run frame around the sheet) and ./fsheet2.css (section 37 of ../orgai.css). It is kept here as the record of how the boards were made.
// node gen2.mjs   (run from this folder; reads ./live/*, writes ./project/* and ./preview/*)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import * as P from './p-filesheet.mjs'
const { I } = P

mkdirSync('project', { recursive: true }); mkdirSync('preview', { recursive: true })
const live = readFileSync('live/Live.dc.html', 'utf8').split('\n')
const runFiles = readFileSync('live/RunFiles.dc.html', 'utf8').split('\n')
const line = (arr, start) => { const l = arr.find((x) => x.startsWith(start)); if (!l) throw new Error('missing line: ' + start); return l }

const FONTS = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=JetBrains+Mono:wght@400;600&family=Space+Grotesk:wght@500;600&display=swap">'
const PLAIN = `class Component extends DCLogic {
renderVals() {
return { theme: this.props.theme ?? 'dark' };
}
}`
const doc = (title, inner, w, h, script = PLAIN) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="./orgai.css">
</head>
<body>
<x-dc>
<helmet>
${FONTS}
<style>
body{margin:0}
</style>
</helmet>
${inner}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"theme":{"editor":"enum","options":["dark","light"],"default":"dark"},"$preview":{"width":${w},"height":${h}}}'>
${script}
</script>
</body>
</html>
`

// ---------- 1. Live · A file arrives (plays) ----------
const iShell = live.findIndex((x) => x.startsWith('<div class="og" data-theme'))
const iTabs = live.findIndex((x) => x.startsWith('<nav class="og-runtabs"'))
const SHELL = live.slice(iShell, iTabs + 1).join('\n')
const tier1 = line(live, '<div class="og-tier"><div class="og-node {{or.cls}}">')
const NODE = tier1.slice('<div class="og-tier">'.length, tier1.length - '</div>'.length)
const node = (k) => NODE.replaceAll('{{or.', '{{' + k + '.')
const DRAWER = line(runFiles, '<div class="og-drawer">')
const MINIMAP = line(live, '<div class="og-minimap is-run"')
const PLAN = line(live, '<div class="og-planstrip">').replace('<i class="{{plan.c4}}"></i>', '')
const TABS = line(live, '<nav class="og-tabs is-inset">').replace('<a class="og-tab" href="RunFiles.dc.html">Files</a>', '<a class="og-tab" href="RunFiles.dc.html">Files<span class="og-count {{filesCls}}">{{filesN}}</span></a>')
if (!TABS.includes('filesN')) throw new Error('Files tab not found')
const FOOT = line(runFiles, '<div class="og-dock-foot">')
const cardInFeed = `<span class="og-item-sub"><span class="og-ficon">{{f.fk}}</span>{{f.sub}}</span>${P.fcard({ badge: '{{f.fk}}', title: '{{f.ft}}', meta: '{{f.fm}}', state: '{{f.fs}}', cls: '{{f.fcls}}', click: 'f.open' })}`
const ITEM = line(live, '<div class="og-item {{f.cls}}">').replace(/<pre class="og-code og-item-cmd">[\s\S]*?<\/div><\/div><span class="og-item-s">/, cardInFeed + '</div><span class="og-item-s">')
if (!ITEM.includes('og-fcard')) throw new Error('feed item not patched')

const heroSheet = P.sheet({
  cls: '{{sheetCls}}', label: 'File', badge: '{{sh.badge}}', title: '{{sh.title}}', meta: '{{sh.meta}}',
  ver: `<button class="og-fver" aria-haspopup="listbox" aria-label="Versions" title="Versions">{{sh.ver}}${I.caret}</button>`,
  pill: '<span class="og-fnew {{sh.pillCls}}" role="status">{{sh.pill}}</span>',
  tabs: `<nav class="og-ftabs {{tabsCls}}" aria-label="Files from this run"><button class="og-ftab {{tg}}" onClick="{{ pick.g }}"><span class="og-ficon">DOCX</span>Migration guide</button><button class="og-ftab {{tc}}" onClick="{{ pick.c }}"><span class="og-ficon">CSV</span>Load test report</button><button class="og-ftab {{tp}}" onClick="{{ pick.p }}"><span class="og-ficon">PDF</span>Release notes</button></nav>`,
  body: P.pane(P.WORD_V1, '{{pn.g1}}', 'page') + P.pane(P.WORD_V2, '{{pn.g2}}', 'page') + P.pane(P.GRID(), '{{pn.c}}', 'grid') + P.pane(P.PDF, '{{pn.p}}', 'pdf'),
  bars: P.bar('word', { cls: '{{br.g}}' }) + P.bar('csv', { cls: '{{br.c}}' }) + P.bar('pdf', { cls: '{{br.p}}', active: 'box' }),
  askBox: P.ask({ cls: '{{askCls}}', markCls: '{{markBtn}}', markClick: 'tgMark', ph: '{{askPh}}', typed: '{{askTyped}}', chip: '1 mark', chipCls: '{{chipCls}}', goClick: 'send' }),
  menu: P.moreMenu('{{moreCls}}'), on: { wide: 'tgWide', more: 'tgMore', close: 'close' }
})
const heroPeek = P.peek({ cls: '{{peekCls}}', card: P.fcard({ badge: 'PDF', title: 'Release notes', meta: 'PDF · 2 pages', click: 'peekOpen' }), closeClick: 'peekClose' })
const jumpBtn = (k, label) => `<button class="{{j.${k}}}" onClick="{{ jump.${k} }}">${label}</button>`
const HERO = `${SHELL}
<div class="og-ctx"><p class="og-sum"><span class="og-status {{sum.cls}}">{{sum.word}}</span> <b>R15</b> · {{sum.step}} · {{sum.time}} · {{sum.cost}} of $5</p><span class="og-spacer"></span><button class="og-btn">Interrupt</button><button class="og-btn is-ghost">End session</button></div>
<div class="og-line og-fdemo" role="group" aria-label="Demo controls"><span class="og-muted">Demo</span><div class="og-seg">${jumpBtn('a', 'A file arrives')}${jumpBtn('b', 'Mark up')}${jumpBtn('c', 'A second file')}${jumpBtn('d', 'Ask for a change')}${jumpBtn('e', 'New version')}${jumpBtn('f', 'Switch file')}${jumpBtn('g', 'Close')}${jumpBtn('h', 'Peek')}</div><span class="og-spacer"></span><span class="og-mono og-muted">{{clock}}</span><button class="og-btn is-sm" onClick="{{ toggle }}">{{playLabel}}</button><button class="og-btn is-ghost is-sm" onClick="{{ restart }}">Replay</button></div>
<div class="og-live has-split">
<div class="og-canvas is-pz has-fs {{canvasCls}}">
${DRAWER}
<div class="og-stage"><div class="og-pan"><div class="og-fit"><div class="og-tree">
<div class="og-tier">${node('or')}</div>
<div class="og-tier {{tierCls}}">${node('im')}${node('re')}${node('te')}</div>
</div></div></div></div>
${MINIMAP}
${PLAN}
${heroSheet}
${heroPeek}
</div>
<div class="og-resizer" role="separator" aria-orientation="vertical" aria-label="Resize the side panel" tabindex="0" title="Drag to resize. Double-click to reset."><i aria-hidden="true"></i></div>
<section class="og-card og-dock" style="width: 448px">
${TABS}
<div class="og-dock-scroll is-tail"><div class="og-feed" aria-live="polite">
<sc-for list="{{ feed }}" as="f" hint-placeholder-count="4">
${ITEM}
</sc-for>
</div></div>
${FOOT}
</section>
</div>
</div>
</main>
</div>`
const HERO_SCRIPT = readFileSync('p-filesheet-script.js', 'utf8')

// ---------- 2 and 3: the reference boards (one sheet per cell) ----------
const cell = (title, hint, inner, frameCls = '', cellCls = '') => `<div class="og-fcell ${cellCls}"><div class="og-fcell-cap"><b>${title}</b><span class="og-hint">${hint}</span></div><div class="og-fframe ${frameCls}">${inner}</div></div>`
const st = 'is-static is-open'
const tabsRow = (items) => `<nav class="og-ftabs is-on" aria-label="Files from this run">${items.map(([b, t, c = '']) => `<button class="og-ftab ${c}"><span class="og-ficon">${b}</span>${t}</button>`).join('')}</nav>`
const bare = (h, lead, text, body) => `<div class="og is-bare" data-theme="{{theme}}" style="min-height: ${h}px">
<div class="og-page" style="max-width: none">
<div class="og-ctx"><p class="og-sum"><b>${lead}</b> ${text}</p><span class="og-spacer"></span></div>
${body}
</div>
</div>`
const row = (t, m, how = '') => `<div class="og-row"><div class="og-row-main"><span class="og-row-title">${t}</span><span class="og-row-meta">${m}</span></div>${how ? `<span class="og-line og-mo-how">${how.split('|').map((c) => `<code>${c}</code>`).join('')}</span>` : ''}</div>`
const card = (title, rows, cls = '') => `<section class="og-card og-mo-map ${cls}"><div class="og-card-h"><h2>${title}</h2></div><div class="og-list">${rows.join('')}</div></section>`
const WORD = { badge: 'DOCX', title: 'Migration guide', meta: 'Word · Implementer' }
const wordSheet = (o = {}) => P.sheet({ cls: st, label: 'File: Migration guide', ...WORD, ver: P.verBtn('v2'), body: P.pane(P.WORD_V2, 'is-on', 'page'), bars: P.bar('word'), ...o })

const TYPES_H = 1970
const TYPES = bare(TYPES_H, 'A file from a run, by kind.', 'Each kind looks like the app it comes from, and has that app’s controls in one bar at the foot of the file. The header and the ask box never change.', `<div class="og-fgrid">
${cell('Word', 'Pages on a desk, in the file’s own black on white in both themes. Text reflows to the sheet. Bar: page, Outline, Find, zoom, Fit.', wordSheet())}
${cell('PDF', 'The pages as they print, scaled to the width. Bar: page back and forward, Pages, Find, zoom, Fit. New: the app has no PDF reader today.', P.sheet({ cls: st, label: 'File: Release notes', badge: 'PDF', title: 'Release notes', meta: 'PDF · Implementer', body: P.pane(P.PDF, 'is-on', 'pdf'), bars: P.bar('pdf') }))}
${cell('Excel', 'A grid. Column letters and row numbers stay put while it scrolls. Bar: the workbook’s sheets, Find, zoom.', P.sheet({ cls: st, label: 'File: Load test workbook', badge: 'XLSX', title: 'Load test workbook', meta: 'Excel · Tester', body: P.pane(P.GRID({ head: false, sel: 'B3' }), 'is-on', 'grid'), bars: P.bar('xlsx') }))}
${cell('PowerPoint', 'One slide in its own colours. Bar: slide back and forward, Grid for all slides, Notes, Fit.', P.sheet({ cls: st, label: 'File: Project deck', badge: 'PPTX', title: 'Project deck', meta: 'PowerPoint · Writer', ver: P.verBtn('v2'), body: P.pane(P.DECK, 'is-on', 'stage'), bars: P.bar('pptx') }))}
${cell('Markdown', 'A page of text at reading width, in the app’s own colours. Bar: Read or Source, Outline, Find.', P.sheet({ cls: st, label: 'File: Readme', badge: 'MD', title: 'Readme', meta: 'Markdown · Implementer', body: P.pane(P.DOC_MD), bars: P.bar('md') }))}
${cell('CSV', 'Opens the way Excel opens it: a grid, first row bold. Bar: rows and columns, Table or Raw, Find.', P.sheet({ cls: st, label: 'File: Load test report', badge: 'CSV', title: 'Load test report', meta: 'CSV · Tester', body: P.pane(P.GRID(), 'is-on', 'grid'), bars: P.bar('csv') }))}
${cell('Diagram', 'Mermaid and SVG. Drag to move. Bar: Diagram or Source, zoom, Fit.', P.sheet({ cls: st, label: 'File: Request flow', badge: 'DGM', title: 'Request flow', meta: 'Diagram · Architect', body: P.pane(P.FLOW, 'is-on', 'stage'), bars: P.bar('diagram') }))}
${cell('Image', 'On a checker, so see-through parts show. Bar: size, background, zoom, Fit.', P.sheet({ cls: st, label: 'File: Logo', badge: 'IMG', title: 'Logo', meta: 'Image · Designer', body: P.pane(P.IMAGE), bars: P.bar('image') }))}
${cell('JSON and code', 'A listing with line numbers. Bar: Tree or Raw for JSON, Expand all, Wrap, Copy.', P.sheet({ cls: st, label: 'File: Config', badge: 'JSON', title: 'Config', meta: 'JSON · Implementer', body: P.pane(P.JSONV), bars: P.bar('json') }))}
${cell('Anything else', 'A kind the app cannot show. The sheet does not open by itself for these: you get the peek. Opened by hand, it says where the file opens. No bar.', P.sheet({ cls: st, label: 'File: Client build', badge: 'ZIP', title: 'Client build', meta: 'Archive · Tester', body: P.pane(P.NONE('ZIP', 'Client build', 'Archives open in your file manager.')), askBox: P.ask({ noMark: true }) }))}
${cell('Word, Larger', 'Larger grows the same sheet over the whole stage. The page reaches its real width, 816 px for Letter, with its margins. The bar stays the same.', wordSheet({ cls: st + ' is-wide' }), '', 'is-wide')}
</div>`)

const noteCard = `<div class="og-fnote" style="right: 12px; top: 182px"><span class="og-strong">Box on slide 2</span><input class="og-input" aria-label="Note" placeholder="Add a note (optional)"><div class="og-line"><button class="og-btn is-primary is-sm">Keep mark</button><button class="og-btn is-ghost is-sm">Discard</button></div></div>`
const verPop = `<div class="og-pop" role="listbox" aria-label="Versions" style="width: 248px"><span class="og-pop-g">Versions</span><button class="og-opt is-on" role="option"><span class="og-opt-t"><b>v3</b><span>Implementer · 2 minutes ago</span></span><i aria-hidden="true">✓</i></button><button class="og-opt" role="option"><span class="og-opt-t"><b>v2</b><span>Implementer · 14 minutes ago</span></span><i aria-hidden="true">✓</i></button><button class="og-opt" role="option"><span class="og-opt-t"><b>v1</b><span>Implementer · 31 minutes ago</span></span><i aria-hidden="true">✓</i></button><span class="og-pop-f">An older version opens read only.</span></div>`
const stalePop = `<div class="og-pop" role="dialog" aria-label="Version 3 arrived" style="width: 264px; left: 70px"><span class="og-pop-g">Version 3 arrived</span><span style="padding: 2px 10px 8px; color: var(--text-secondary); white-space: normal">Your 2 marks are on version 2. They stay there.</span><span class="og-line" style="padding: 0 6px 6px"><button class="og-btn is-primary is-sm">Show version 3</button><button class="og-btn is-ghost is-sm">Stay on version 2</button></span></div>`
const wire = (cls, title, text) => `<div class="og-stack" style="display: flex; flex-direction: column; gap: 8px; min-width: 0"><div class="og-fwire ${cls}" role="img" aria-label="${title}"><i></i><i></i><b></b><u></u></div><span class="og-strong">${title}</span><span class="og-hint">${text}</span></div>`
const wordV1 = (o = {}) => P.sheet({ cls: st, ...WORD, body: P.pane(P.WORD_V1, 'is-on', 'page'), bars: P.bar('word'), ...o })
const cards = [['DOCX', 'Migration guide', 'Word · 3 pages · v2', 'Showing', 'is-open'], ['CSV', 'Load test report', 'CSV · 5 rows'], ['PPTX', 'Project deck', 'PowerPoint · 8 slides · v2'], ['PDF', 'Release notes', 'PDF · 2 pages'], ['ZIP', 'Client build', 'Archive · opens in your file manager']]

const ACTIONS_H = 2410
const ACTIONS = bare(ACTIONS_H, 'A file from a run: what you can do, and what it does.', 'Three buttons in the header, the kind’s own bar under the file, one ask box at the foot. Everything else sits behind More, the version button or the mark-up switch, and shows only when asked for.', `<div class="og-fgrid">
${cell('More', 'Everything the old pane kept in its header row and menu, in one menu. Nothing was removed.', wordSheet({ menu: P.moreMenu() }), 'is-short')}
${cell('Versions', 'The version button lists every version and who wrote it. Picking one swaps the file in place.', wordSheet({ ver: P.verBtn('v3'), verPop }), 'is-short')}
${cell('Mark up text and tables', 'The pen switch at the left of the ask box turns mark-up on. The tools take the left end of the bar. Select, and the mark is kept with a number.', wordV1({ cls: st + ' is-marking has-mark', askBox: P.ask({ markOn: true, ph: '', typed: 'Shorter summary, and say when the redirect ends.', chip: '1 mark', chipCls: 'is-on' }) }), 'is-short')}
${cell('Mark up pages, slides, diagrams and images', 'Drawing kinds, PDF pages among them, get the pen, a box and a circle as well. A new mark asks once for an optional note.', P.sheet({ cls: st + ' is-marking', badge: 'PPTX', title: 'Project deck', meta: 'PowerPoint · Writer', body: P.pane(P.DECK, 'is-on', 'stage') + `<div class="og-fbox" style="left: 44px; top: 122px; width: 318px; height: 46px"><span class="og-fpin" aria-label="Mark 1">1</span></div>` + noteCard, bars: P.bar('pptx', { active: 'box' }), askBox: P.ask({ markOn: true, ph: 'Say what to change', chip: '1 mark', chipCls: 'is-on' }) }), 'is-short')}
${cell('Sent', 'The ask box says it went, for five seconds. Your message and its marks appear in the conversation, where the team answers.', wordV1({ askBox: P.ask({ cls: 'is-sent' }) }), 'is-short')}
${cell('The team is waiting on you', 'A send is refused while a question is open. Nothing is lost, and one button takes you to the question.', wordV1({ cls: st + ' has-mark', askBox: P.ask({ cls: 'is-held', ph: '', typed: 'Shorter summary, and say when the redirect ends.', chip: '1 mark', chipCls: 'is-on', said: 'Answer the team’s question first. Your marks are kept.', saidIcon: I.alert, saidAction: '<button class="og-btn is-sm">Go to the question</button>' }) }), 'is-short')}
${cell('A new version while you have marks', 'With no marks the sheet follows the new version and says so. With marks it stays put and asks.', wordV1({ cls: st + ' has-mark', ver: P.verBtn('v2'), pill: '<button class="og-fnew is-on">v3 arrived</button>', verPop: stalePop, askBox: P.ask({ chip: '2 marks', chipCls: 'is-on' }) }), 'is-short')}
${cell('Several files', 'More than one file from the run adds a strip of tabs. A new one gets a dot and never takes the sheet away from what you are reading.', P.sheet({ cls: st, badge: 'CSV', title: 'Load test report', meta: 'CSV · Tester', tabs: tabsRow([['DOCX', 'Migration guide'], ['CSV', 'Load test report', 'is-active'], ['DGM', 'Request flow', 'is-new'], ['JSON', 'Config', 'is-new'], ['PDF', 'Release notes']]), body: P.pane(P.GRID(), 'is-on', 'grid'), bars: P.bar('csv') }), 'is-short')}
${cell('Loading', 'The header is there at once, from what the run reported. The bar and the file come in when the file is read.', P.sheet({ cls: st, badge: 'PPTX', title: 'Project deck', meta: 'PowerPoint · Writer', body: `<div class="og-fpane is-on"><div class="og-fskel" role="status" aria-label="Loading the file"><i></i><i></i><i style="width: 86%"></i><i style="width: 92%"></i><i style="width: 64%"></i></div></div>` }), 'is-short')}
${cell('File missing', 'The file was moved or deleted outside the app. The team can still be asked to make it again.', P.sheet({ cls: st, badge: 'DOCX', title: 'Migration guide', meta: 'Word · Implementer', body: P.pane(P.NONE('DOCX', 'This file is missing', 'It was moved or deleted outside OrgAI.', 'Remove from list')), askBox: P.ask({ noMark: true, ph: 'Ask the team to make it again' }) }), 'is-short')}
${cell('The card in the conversation', 'Every file gets one card where the agent made it. The card is the way back to the file. The one on show is tinted. The line above it says who made it.', `<div class="og-card" style="flex: 1; min-width: 0"><div class="og-feed" style="display: flex; flex-direction: column; gap: 8px">${cards.map(([badge, title, meta, state = 'Open', cls = '']) => P.fcard({ badge, title, meta, state, cls })).join('')}</div></div>`, 'is-short')}
${cell('The peek', 'The card alone, low on the canvas, when the sheet stays shut: you closed it, opening by itself is off, or the app cannot show the file. Files within 4 seconds share one. It leaves after 8 seconds unless the pointer or focus is on it.', `<div style="display: flex; flex-direction: column; align-items: flex-end; gap: 14px">${P.peek({ cls: 'is-static is-stack', card: P.fcard({ badge: '3', title: '3 new files', meta: 'Migration guide, Load test report, Request flow' }) }).replace('class="og-fpeek', 'style="width: 340px" class="og-fpeek')}${P.peek({ cls: 'is-static', card: P.fcard({ badge: 'PDF', title: 'Release notes', meta: 'PDF · 2 pages' }) }).replace('class="og-fpeek', 'style="width: 340px" class="og-fpeek')}</div>`, 'is-short is-canvas')}
</div>
<div class="og-mo-cols" style="columns: 3 480px">
${card('Where it sits', [`<div class="og-row" style="align-items: flex-start"><div class="og-frules" style="flex: 1">${wire('', 'Beside the conversation', 'Stage 560 px or wider: 45% of the stage, between 380 and 680 px. Drag its left edge to resize.')}${wire('is-full', 'Over the whole stage', 'Larger in the header, or a stage under 560 px. The conversation stays where it is.')}${wire('is-peek', 'Peek', 'The card only. Nothing is covered.')}</div></div>`,
    row('Never covered', 'the conversation, the message box, the plan strip, the canvas drawer, a question from the team'),
    row('The canvas makes room', 'the chart moves into the free strip and shrinks to fit; the minimap is put away, because the whole chart is in view; the drawer wraps into the strip. All of it returns on close. Only when the canvas is at Fit: a view you set yourself is left alone'),
    row('Focus', 'opening by itself never takes focus or scrolls the conversation. Opened from the keyboard, focus lands on the title. Turning mark-up on from the keyboard moves focus to the first tool. Esc leaves mark-up first, then closes and returns focus to the card')])}
${card('Motion', [
    row('The sheet arrives', 'slides 16 px in from the conversation side and fades in; the file inside fades in with a 4 px rise', 'slide 260 ms|ease-out'),
    row('The canvas makes room', 'the chart glides into the free strip and shrinks to fit, with the sheet: same time, same curve', 'transform 260 ms|ease-out'),
    row('The card in the conversation', 'arrives like every other line; turns tinted while its file is on show', 'og-in 160 ms|tint 100 ms'),
    row('Close', 'out the way it came, faster', 'slide 100 ms|ease-in'),
    row('Another file, another version', 'the file cross-fades with a 4 px rise; the header text and the bar swap at once', 'motion-view'),
    row('A new tab, the version pill, a mark number, the marks count', 'pop from 96%', 'motion-pop'),
    row('Mark-up tools', 'rise 4 px into the left end of the bar; the bar’s extras fold away at once', 'motion-rise 160 ms'),
    row('The peek', 'rises 8 px; leaves by fading', 'rise 260 ms|fade 100 ms'),
    row('Larger', 'the width snaps and the file fades in. Nothing tweens its size', 'motion-fade'),
    row('Pages, slides and zoom', 'no motion: the bar’s controls act at once', 'none'),
    row('Reduced motion', 'every move above is off: things appear in place. Loading shows a still placeholder', 'data-reduce-motion')])}
${card('Kept from today, and what changes', [
    row('Kept', 'opens by itself beside the conversation for a live file in the run you are looking at; one burst opens one file; never after you closed it, until you open one yourself; never from history; the setting "Open new files beside the chat"'),
    row('Kept', 'marks on text, cells and drawings; Ask the team sends them to this run; a refused send keeps everything; every action in the old menu; Word as a page, Excel and CSV as a grid'),
    row('Changed', 'the header row of 14 controls becomes 3 buttons; the stepper and the "more files arrived" banner become the tab strip; the status sentence is spoken, not shown'),
    row('Changed', 'the toolbar row under the header becomes one bar under the file, different for each kind; mark-up tools show in it only in mark-up, and only the ones that work on that kind; the marks list opens from the count in the ask box'),
    row('Changed', 'a Word page is white with dark ink in both themes, where today it is a dark page in the dark theme; marks on it are highlighter yellow'),
    row('Changed', 'the canvas makes room; Larger grows the sheet in place where it opened a dialog; the Files button in the canvas toolbar goes, because the card and the Files tab count do its job'),
    row('New', 'the file card in the conversation and the peek'),
    row('New, needs main-process work', 'a PDF reader (the app shows no PDF today); Word page size, margins, header and footer, and the file’s own fonts and colours. Until those land, a PDF gets the peek and a Word page uses Word’s default look')])}
</div>`)

// ---------- write ----------
const boards = [
  { file: 'RunFileArrives.dc.html', title: 'Live · A file arrives (plays)', html: HERO, w: 1440, h: 920, script: HERO_SCRIPT, frames: [5, 6, 9, 11, 12, 13, 15, 17, 22, 23, 27] },
  { file: 'RunFileTypes.dc.html', title: 'File sheet · Every kind of file', html: TYPES, w: 1920, h: TYPES_H },
  { file: 'RunFileActions.dc.html', title: 'File sheet · Actions, states and motion', html: ACTIONS, w: 1920, h: ACTIONS_H }
]
for (const b of boards) writeFileSync('project/' + b.file, doc(b.title, b.html, b.w, b.h, b.script))
writeFileSync('project/orgai.css', readFileSync('live/orgai.css', 'utf8').replace(/\s*$/, '\n') + readFileSync('fsheet2.css', 'utf8'))

// Local previews: a stand-in for the canvas runtime (holes, one sc-for, events, state) that patches the DOM in place,
// so transitions run as they would in the canvas. ?t=11 freezes the playing board at a second; ?theme=light switches theme.
const RUNTIME = readFileSync('p-filesheet-preview.js', 'utf8')
for (const b of boards) {
  const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">${FONTS}<link rel="stylesheet" href="../project/orgai.css"><style>body{margin:0}</style><div id="root"></div><script type="text/plain" id="tpl">${b.html.replaceAll('</script', '<\\/script')}</script><script>${RUNTIME}</script><script>(function(){${(b.script || PLAIN).replace('class Component extends DCLogic', 'window.Component = class extends DCLogic')}\nmount(window.Component)})()</script>`
  writeFileSync('preview/' + b.file.replace('.dc.html', '.html'), page)
}
writeFileSync('preview/_boards.json', JSON.stringify(boards.map((b) => ({ file: b.file, w: b.w, h: b.h, frames: b.frames ?? [] }))))
console.log(boards.map((b) => b.file + ' ' + (doc(b.title, b.html, b.w, b.h, b.script).length / 1024).toFixed(1) + ' KB').join('\n'))
