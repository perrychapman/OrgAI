// Dashboard pages: Home, Usage, Project home, Engagement home, History › Trends, and the system sheet.
import { spacer, st, av, pav, mono, btn, link, chip, tag, count, row, list, group, body, card, empty, seg, search, select, composer, g, wrap, meter, steps, spark, stat, tileStat, cols, mini, heat, rank, legend, marks, ctx } from './site.mjs'

const check = '<input type="checkbox" class="og-check" aria-label="Done">'
const taskBox = (ph, target, scope) => composer(ph, chip(target + ' ▾') + chip(scope) + chip('Asks before risky actions') + spacer + '<span class="og-kbd">Ctrl Enter</span>' + btn('Review and start', 'is-primary', 'NewRun'))
// On a project page the project is known, so the ask box starts a live run at once with the project's defaults (shown as chips).
const startBox = (ph, ...defaults) => composer(ph, defaults.map((d) => tag(d)).join('') + spacer + '<span class="og-kbd">Ctrl Enter</span>' + btn('Configure run', '', 'NewRun') + btn('Start run', 'is-primary', 'Live'))
const needsCard = (rows, n, span = 'c6') => card('Needs you', { n: count(n, 'is-needs'), right: link('Open all', 'Inbox'), cls: 'is-needs', span }, list(...rows))
const runRow = (t, m, done, total, time) => row(t, m, `<div style="flex: 0 0 88px">${steps(done, total)}</div>${mono(time)}`, { href: 'Live' })
const projTile = (i, hue, name, meta, status, runs, vals, href = 'Project') => `<a class="og-tile" href="${href}.dc.html"><div class="og-line">${pav(i, hue)}<div class="og-row-main"><span class="og-row-title">${name}</span><span class="og-row-meta">${meta}</span></div></div><div class="og-line">${status}${spacer}${mono(runs)}</div>${mini(vals)}</a>`
const ramp = `<span class="og-heat" style="display: inline-grid; grid-template-columns: repeat(4, 12px)" aria-hidden="true"><i style="--v: 8"></i><i style="--v: 35"></i><i style="--v: 65"></i><i style="--v: 100"></i></span>`

export const HOME = `
${ctx('<b>Good evening, Sam.</b> 3 agents are working in 2 runs. 3 decisions need you.', '', btn('New chat', '', 'Chat') + btn('New project', '', 'NewProject') + btn('Customise', 'is-ghost'))}
${g(
  wrap('c12', taskBox('What should your team work on?', 'Harbor Notes API', 'Whole team · 4 roles')),
  needsCard([
    row('Allow npm install?', 'Implementer · Harbor Notes API · 2m', btn('Deny', 'is-sm') + btn('Allow once', 'is-primary is-sm')),
    row('Choose the default page size', 'Orchestrator · Harbor Notes API · 14m', btn('Answer', 'is-sm', 'Inbox')),
    row('Which subsidiaries are in scope?', 'Orchestrator · Acme Corp FY25 audit · 31m', btn('Answer', 'is-sm', 'Inbox'))
  ], 3),
  card('Working now', { n: count(2), span: 'c6' }, list(
    runRow('Rename the notes route to memos', 'Harbor Notes API · Implementer is updating the tests', 1, 4, '6m'),
    runRow('Draft the partner draw schedule', 'Birch Street Clinic tax review · Analyst is reading 14 files', 2, 5, '21m')
  )),
  stat('Spend this week', '$48.20', { delta: '$6.10 vs the week before', dir: 'up', line: [4, 5, 5, 9, 6, 7, 12] }),
  stat('Runs', '21', { delta: '6 vs the week before', dir: 'up', line: [2, 3, 2, 4, 2, 3, 5] }),
  stat('Agent time', '6h 12m', { delta: '40m vs the week before', dir: 'down', line: [60, 70, 40, 66, 38, 44, 54] }),
  stat('Decisions', '11', { delta: '2 vs the week before', dir: 'up', line: [1, 1, 2, 1, 2, 1, 3] }),
  card('When your team worked', { right: mono('36 runs · 14 days'), span: 'c6' }, body(heat(), `<div class="og-line og-mono og-muted"><span>27 Nov</span>${spacer}<span>Fewer</span>${ramp}<span>More</span>${spacer}<b class="og-strong">Today</b></div>`)),
  card('Commits this week', { right: mono('17 across 3 projects'), span: 'c6' }, body(cols([2, 0, 1, 3, 4, 2, 5], { max: 8, ticks: ['8', '6', '4', '2', '0'], x: ['Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Today'], h: 108, label: 'Commits per day this week, 5 today' }))),
  card('Pick up', { n: count(12), span: 'c4' }, list(
    row('Write my weekly notes', 'Chat · was waiting on you', btn('Continue', 'is-sm')),
    row('Add a tester to the team', 'Lantern Mobile App · stopped', btn('Continue', 'is-sm')),
    row('Replace the hard-coded API URL', 'Lantern Mobile App · stopped', btn('Continue', 'is-sm'))
  ) + `<div class="og-card-f">${link('Show 9 more', 'History')}</div>`),
  card('To-dos', { n: count(11), span: 'c4' }, list(
    row('Reply to the vendor about the renewal', 'Chat', btn('Start', 'is-sm'), { pre: check }),
    row('Collect the equipment invoices', 'Birch Street Clinic tax review', btn('Start', 'is-sm'), { pre: check }),
    row('Confirm the two subsidiaries in scope', 'Acme Corp FY25 audit', btn('Start', 'is-sm'), { pre: check })
  ) + `<div class="og-card-f">${link('Show 8 more', 'Todos')}</div>`),
  card('Up next', { n: count(2), right: btn('Pause all', 'is-ghost is-sm'), span: 'c4' }, list(
    row('Morning repository digest', 'Harbor Notes API', mono('Tomorrow 07:30'), { href: 'Schedules' }),
    row('Weekly audit status for Acme', 'Acme Corp FY25 audit', mono('Mon 09:00'), { href: 'Schedules' })
  )),
  card('Projects', { n: count(5), right: btn('New project', 'is-sm', 'NewProject'), span: 'c12' }, body(`<div class="og-auto" style="--min: 210px">
${projTile('HN', 5, 'Harbor Notes API', 'Code · 4 roles', st('working', 'Running'), '11 runs', [3, 4, 4, 5, 4, 2, 6])}
${projTile('BS', 6, 'Birch Street Clinic tax review', 'Engagement · 5 roles', st('working', 'Running'), '4 runs', [0, 0, 1, 0, 0, 1, 2], 'Engagement')}
${projTile('AC', 7, 'Acme Corp FY25 audit', 'Engagement · 5 roles', st('needs', 'Needs you'), '6 runs', [0, 1, 0, 2, 0, 1, 2], 'Engagement')}
${projTile('LM', 1, 'Lantern Mobile App', 'Code · 4 roles', st('idle', 'Idle'), '8 runs', [1, 0, 2, 1, 3, 1, 0])}
${projTile('QD', 8, 'Quarry Data Pipeline', 'Code · 4 roles', st('idle', 'Idle'), '2 runs', [0, 1, 0, 0, 0, 0, 0])}
</div>`))
)}`

const f = 0.42
const days = Array.from({ length: 30 }, (_, i) => { const b = i < 6 ? 0.4 : i % 7 > 4 ? 1 : 3 + ((i * 7) % 5); return [b * 1.2, b * 0.9 * (0.4 + (i % 3) / 3), b * 0.8 * (0.3 + (i % 4) / 4), b * 0.4 * ((i % 5) / 4), b * 0.2].map((v) => +(v * f).toFixed(2)) })
const SERIES = [['Harbor Notes API', 's1'], ['Acme Corp FY25 audit', 's2'], ['Lantern Mobile App', 's3'], ['Birch Street Clinic', 's4'], ['Quarry Data Pipeline', 's5']]
export const USAGE = `
${ctx('11 Nov to 10 Dec · <b>96 runs</b> · costs are estimates', seg(['7 days', '30 days', 'This month', 'Last month'], 1) + select('Projects', 'All projects') + select('Kinds', 'All kinds'), btn('Export'))}
${g(
  card('Estimated cost', { right: mono('last 30 days'), cls: 'is-hero', span: 'c8' }, body(`<div class="og-line" style="align-items: flex-end; gap: 8px 32px"><div class="og-stat"><span class="og-figure">$182.40</span><span class="og-delta is-up">$21.10 vs the 30 days before</span></div><div class="og-stack" style="flex: 1 1 280px; gap: 6px">${meter(61)}<div class="og-line"><span>61% of your $300 monthly limit</span>${spacer}<span class="og-muted">On pace for $271</span></div></div></div>`)),
  card('Plan limits', { right: link('AI providers', 'SetProviders'), span: 'c4' }, body(rank([['Claude · 5-hour window', '42%', 42], ['Claude · weekly', '61%', 61]]))),
  stat('Tokens', '14.2M', { delta: '1.8M vs before', dir: 'up', line: [3, 4, 4, 6, 5, 7, 9] }),
  stat('Runs', '96', { delta: '12 vs before', dir: 'up', line: [10, 12, 9, 14, 13, 15, 23] }),
  stat('Agent time', '31h', { delta: '2h vs before', dir: 'down', line: [6, 5, 4, 5, 3, 4, 4] }),
  stat('Cost per run', '$1.90', { delta: '$0.08 vs before', dir: 'up', line: [1.6, 1.8, 1.7, 1.9, 1.8, 2, 1.9] }),
  card('Spend over time', { right: seg(['Cost', 'Tokens', 'Runs']) + btn('Table', 'is-ghost is-sm'), span: 'c8' }, body(legend(SERIES), cols(days, { max: 12, ticks: ['$12', '$9', '$6', '$3', '$0'], x: ['11 Nov', '18 Nov', '25 Nov', '2 Dec', 'Today'], colors: ['s1', 's2', 's3', 's4', 's5'], h: 220, label: 'Estimated cost per day for 30 days, stacked by project. Busiest day 9 December.' }))),
  card('Where it went', { right: select('Group by', 'By project', 'By model', 'By role', 'By connection'), span: 'c4' }, body(rank([['Harbor Notes API', '$65.70', 100, 's1'], ['Acme Corp FY25 audit', '$43.80', 67, 's2'], ['Lantern Mobile App', '$41.90', 64, 's3'], ['Birch Street Clinic', '$21.90', 33, 's4'], ['Quarry Data Pipeline', '$9.10', 14, 's5']]))),
  card('Efficiency', { span: 'c12' }, body(`<div class="og-auto" style="--min: 200px">${tileStat('Median run', '$0.63', 'Dearest run $14.20')}${tileStat('Overlap', '1.0×', 'Reports mostly work one after another')}${tileStat('Time to first report', '2s', 'The lead hands work on quickly')}${tileStat('No result', '10%', '15 agents returned nothing')}</div>`)),
  card('Runs worth a look', { right: select('Sort by', 'Cost with no result', 'Most spend', 'Longest'), span: 'c8' }, `<div class="og-scroll"><table class="og-table">
<thead><tr><th scope="col" style="width: 38%">Run</th><th scope="col" style="width: 24%">Project</th><th scope="col" style="width: 18%">Why</th><th scope="col" class="is-num" style="width: 10%">Time</th><th scope="col" class="is-num" style="width: 10%">Cost</th></tr></thead>
<tbody>
<tr><th scope="row">Summarise vendor contracts</th><td>Acme Corp FY25 audit</td><td>Most spend</td><td class="is-num">48m</td><td class="is-num">$14.20</td></tr>
<tr><th scope="row">Port the settings screen</th><td>Lantern Mobile App</td><td>Failed twice</td><td class="is-num">22m</td><td class="is-num">$6.05</td></tr>
<tr><th scope="row">Draft the partner draw</th><td>Birch Street Clinic</td><td>No result</td><td class="is-num">4m</td><td class="is-num">$0.57</td></tr>
<tr><th scope="row">Rename the notes route</th><td>Harbor Notes API</td><td>Not priced</td><td class="is-num">6m</td><td class="is-num">$0.84+</td></tr>
</tbody></table></div>`),
  card('Cost by tier', { span: 'c4' }, body(rank([['Deep', '$125.90 · 69%', 69], ['Everyday', '$56.50 · 31%', 31]]), `<div class="og-line og-muted"><span>Lead alone: 13 runs, median $0.14</span></div><div class="og-line og-muted"><span>With reports: 21 runs, median $1.02</span></div>`)),
  card('All runs', { n: count(96), right: btn('Show', 'is-sm', 'History'), span: 'c12' })
)}`

export const PROJECT = `
${ctx('<b>main</b> · last commit 3 min ago · nothing unmerged · 2 files not committed', '', btn('Open folder'))}
${g(
  wrap('c12', startBox('What should the team build or fix?', 'Whole team · 4 roles', 'Opus 5.5 lead', 'Asks before risky actions', '$5.00 a run')),
  needsCard([
    row('Allow npm install?', 'Implementer · R15 · 2m', btn('Deny', 'is-sm') + btn('Allow once', 'is-primary is-sm')),
    row('Choose the default page size', 'Orchestrator · R16 · 14m', btn('Answer', 'is-sm', 'Inbox'))
  ], 2),
  card('Running now', { n: count(1), right: link('Open Live', 'Live'), span: 'c6' }, list(
    runRow('Rename the notes route to memos', 'R15 · Implementer is updating the tests', 1, 4, '6m')
  ) + empty('One run at a time keeps the tests honest. Start another from New run.')),
  stat('Spend this month', '$61.30', { delta: '41% of the $150 limit', extra: `<div style="margin-top: 10px">${meter(41)}</div>` }),
  stat('Runs this month', '11', { delta: '4 vs last month', dir: 'up', line: [1, 0, 2, 1, 3, 1, 3] }),
  stat('Open to-dos', '2', { delta: '3 done this week', extra: `<div style="margin-top: 10px">${meter(60)}</div>` }),
  stat('Health', 'Passing', { delta: 'Tests ran 12 min ago', extra: `<div style="margin-top: 10px">${marks('dddfddddds')}</div>` }),
  card('Merged lately', { right: link('All runs', 'History'), span: 'c8' }, list(
    row('Add cursor pagination to the notes list', '445e280 · yesterday', mono('+112 −31'), { href: 'History' }),
    row('Add input validation to POST /notes', 'a1de855 · 2 days ago', mono('+48 −6'), { href: 'History' }),
    row('Move the store to its own module', '076733d · 4 days ago', mono('+86 −74'), { href: 'History' }),
    row('Initial notes API', '6feadd9 · 12 days ago', mono('+53 −0'), { href: 'History' })
  )),
  card('Team', { n: count(4), right: link('Edit', 'Team'), span: 'c4' }, list(
    row('Orchestrator', 'Opus 5.5', '', { pre: av('OR', 8) }), row('Implementer', 'Sonnet 5.5', '', { pre: av('IM', 1) }), row('Reviewer', 'Sonnet 5.5', '', { pre: av('RE', 3) }), row('Tester', 'Haiku 5.5', '', { pre: av('TE', 6) })
  )),
  card('To-dos', { n: count(2), right: link('All to-dos', 'Todos'), span: 'c6' }, list(
    row('Add a rate limit to POST /notes', 'Added by you', btn('Start', 'is-sm', 'NewRun'), { pre: check }),
    row('Decide the default page size', 'Added by Orchestrator', btn('Start', 'is-sm', 'NewRun'), { pre: check })
  )),
  card('Scheduled', { n: count(1), right: link('Schedules', 'Schedules'), span: 'c6' }, list(
    row('Morning repository digest', 'Weekdays 07:30 · next tomorrow', marks('dddfd'), { href: 'Schedules' })
  ))
)}`

export const ENGAGEMENT = `
${ctx('For <b>Birch Street Clinic</b> · started 10 Dec · last activity 1 min ago', '', btn('Edit description'))}
${g(
  wrap('c12', startBox('What do you need?', 'Whole team · 5 roles', 'Opus 5.5 lead', 'Asks before risky actions', 'No run limit')),
  card('What this engagement is for', { span: 'c8' }, body('<p class="og-p">File on time, claim the equipment correctly, and agree a draw schedule the partners can plan around.</p>', `<div class="og-line">${tag('birch-street-clinic · team writes here')}${tag('birch-source-documents · read only')}${tag('No connections yet')}</div>`)),
  needsCard([row('Draft the partner draw schedule memo?', 'Analyst wants to write a file · 4m', btn('Deny', 'is-sm') + btn('Allow once', 'is-primary is-sm'))], 1, 'c4'),
  stat('Spent so far', '$21.90', { delta: 'No limit set' }),
  stat('Runs', '4', { delta: '2 finished, 2 stopped', extra: `<div style="margin-top: 10px">${marks('dssd')}</div>` }),
  stat('What the team knows', '11', { delta: '11 added this week', dir: 'up', line: [0, 0, 1, 1, 3, 6, 11] }),
  stat('Files', '3', { delta: '1 open note' }),
  card('Recent work', { right: link('All runs', 'History'), span: 'c8' }, list(
    row('Draft the partner draw', '2 agents · 1 min ago', st('done', 'Finished') + mono('$0.57'), { href: 'History' }),
    row('Compare the prior-year return', '1 agent · 11 days ago', st('idle', 'Stopped') + mono('$0.21'), { href: 'History' }),
    row('Fix the typo in the cover letter', '1 agent · 11 days ago', st('idle', 'Stopped') + mono('$0.02'), { href: 'History' }),
    row('Record who signs for the clinic', '2 agents · 12 days ago', st('done', 'Finished') + mono('$0.14'), { href: 'History' })
  )),
  card('What the team knows', { right: link('Open Knowledge', 'Knowledge'), span: 'c4' }, list(
    row('Equipment depreciation method differs from last year', 'Risk · 1 min ago', '', { href: 'Knowledge' }),
    row('Move to quarterly draws', 'Decision · 1 min ago', '', { href: 'Knowledge' }),
    row('Dr Mara Quinn', 'Person · 1 min ago', '', { href: 'Knowledge' })
  )),
  card('Team', { n: count(5), right: link('Open', 'Team'), span: 'c6' }, list(row('Orchestrator', 'Opus 5.5 · asks before risky actions', '', { pre: av('OR', 8) }), row('Analyst', 'Sonnet 5.5', '', { pre: av('AN', 2) }), row('Writer', 'Sonnet 5.5', '', { pre: av('WR', 7) }))),
  card('Latest files', { right: link('All files', 'Files'), span: 'c6' }, list(row('Partner draw schedule', 'Word · v2 · 1 open note', mono('1m'), { href: 'Files' }), row('Prior-year comparison', 'Excel · v1', mono('11d'), { href: 'Files' }), row('Open questions for the client', 'Markdown · v1', mono('12d'), { href: 'Files' })))
)}`

const tok = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1.8, 4.4, 0, 0, 0, 0, 0, 0.4, 5, 5.4, 1.5, 0, 7.8, 6.8]
export const TRENDS = `
${ctx('<b>14 runs</b> in the last 30 days · every kind of run', seg(['Runs', 'Trends'], 1) + seg(['7 days', '30 days', '90 days', 'Month'], 1), link('All projects', 'Usage') + btn('Export'))}
${g(
  stat('Runs', '14', { delta: '4 vs the 30 days before', dir: 'up', line: [0, 0, 2, 0, 3, 4, 5] }),
  stat('Tokens', '56k', { delta: '12k vs before', dir: 'up', line: [0, 0, 6, 0, 10, 18, 22] }),
  stat('Estimated cost', '$61.30', { delta: '1 run not priced', line: [0, 0, 5, 0, 12, 20, 24] }),
  stat('Run time', '1h 56m', { delta: '1h waiting on you' }),
  card('Per day', { right: seg(['Tokens', 'Cost']) + btn('Table', 'is-ghost is-sm'), span: 'c12' }, body(cols(tok, { max: 8, ticks: ['8k', '6k', '4k', '2k', '0'], x: ['11 Nov', '18 Nov', '25 Nov', '2 Dec', 'Today'], h: 200, part: [28], label: 'Tokens per day for 30 days. Busiest day 9 December, 7.8 thousand.' }), `<div class="og-legend"><span>Tokens</span><span style="--c: repeating-linear-gradient(135deg, var(--accent) 0 2px, var(--accent-soft) 2px 4px)">Some runs not priced</span></div>`)),
  card('By role', { span: 'c6' }, `<div class="og-scroll"><table class="og-table" style="min-width: 420px">
<thead><tr><th scope="col" style="width: 34%">Role</th><th scope="col" class="is-num" style="width: 16%">Tokens</th><th scope="col" class="is-num" style="width: 16%">Cost</th><th scope="col" class="is-num" style="width: 12%">Runs</th><th scope="col" style="width: 22%">Share</th></tr></thead>
<tbody>
<tr><th scope="row">Orchestrator</th><td class="is-num">35k</td><td class="is-num">$38.60</td><td class="is-num">14</td><td>${meter(63)}</td></tr>
<tr><th scope="row">Implementer</th><td class="is-num">21k</td><td class="is-num">$22.70+</td><td class="is-num">7</td><td>${meter(37)}</td></tr>
</tbody></table></div>`),
  card('By kind', { span: 'c6' }, `<div class="og-scroll"><table class="og-table" style="min-width: 420px">
<thead><tr><th scope="col" style="width: 34%">Kind</th><th scope="col" class="is-num" style="width: 16%">Tokens</th><th scope="col" class="is-num" style="width: 16%">Cost</th><th scope="col" class="is-num" style="width: 12%">Runs</th><th scope="col" style="width: 22%">Share</th></tr></thead>
<tbody>
<tr><th scope="row">Work</th><td class="is-num">52k</td><td class="is-num">$58.10</td><td class="is-num">12</td><td>${meter(93)}</td></tr>
<tr><th scope="row">Setup</th><td class="is-num">4k</td><td class="is-num">$3.20</td><td class="is-num">2</td><td>${meter(7)}</td></tr>
</tbody></table></div>`)
)}`

/* ---------- System sheet: the whole grammar on one board ---------- */
const spec = (t) => `<span class="og-mono og-muted">${t}</span>`
export const SYSTEM = `<div class="og-page">
${ctx('<b>OrgAI unified kit.</b> Your colours, one grammar: one page frame, one card, three figure sizes, six chart forms.')}
${g(
  card('1 · Page frame', { span: 'c12' }, body(`<div class="og-auto" style="--min: 240px">
<div class="og-tile"><span class="og-strong">Top bar</span><span class="og-hint">Where you are: page title, or project name with its tabs. Nothing else.</span></div>
<div class="og-tile"><span class="og-strong">Context row</span><span class="og-hint">One sentence of status on the left, filters next, at most one primary button on the right.</span></div>
<div class="og-tile"><span class="og-strong">12-column grid</span><span class="og-hint">16 px gutter. Rows are 12, 8 + 4, 6 + 6, 4 + 4 + 4 or four 3s. Nothing floats outside it.</span></div>
<div class="og-tile"><span class="og-strong">Dashboard order</span><span class="og-hint">Ask box, Needs you and Running, four stats, charts, then lists. Same on every dashboard.</span></div>
</div>`)),
  card('2 · Figures', { right: spec('Inter 600 · never mono, serif or display'), span: 'c6' }, body(
    `<div class="og-line"><span class="og-figure">$182.40</span>${spacer}${spec('hero 40/48 · one per page')}</div>`,
    `<div class="og-line"><span class="og-stat-value">14.2M</span>${spacer}${spec('stat 24/32')}</div>`,
    `<div class="og-line"><span class="og-strong">$0.84</span><span class="og-mono">$0.84 · 12.4k · 6m</span>${spacer}${spec('inline 13 · mono 12 in rows')}</div>`,
    `<div class="og-line"><span class="og-delta is-up">$6.10 vs the week before</span><span class="og-delta is-down">40m vs the week before</span>${spacer}${spec('change: arrow and plain text')}</div>`)),
  card('3 · Status', { right: spec('shape, colour and a fixed word'), span: 'c6' }, body(
    `<div class="og-line">${st('working', 'Running')}${st('needs', 'Needs you')}${st('idle', 'Idle')}${st('idle', 'Paused')}${st('done', 'Finished')}${st('idle', 'Stopped')}${st('failed', 'Failed')}</div>`,
    `<div class="og-line">${btn('Primary', 'is-primary')}${btn('Secondary')}${btn('Ghost', 'is-ghost')}${btn('Small', 'is-sm')}${seg(['Day', 'Week'])}${chip('Chip')}${count(12)}${count(3, 'is-needs')}</div>`,
    `<div class="og-line">${av('OR', 8)}${av('IM', 1)}${pav('HN', 5)}${spec('agent mark (tinted) · project mark (solid)')}</div>`)),
  stat('Stat tile', '21', { delta: '6 vs the week before', dir: 'up', line: [2, 3, 2, 4, 2, 3, 5], extra: spec('label · value · change · sparkline') }),
  stat('Stat with meter', '$61.30', { delta: '41% of the $150 limit', extra: `<div style="margin-top: 10px">${meter(41)}</div>` + spec('meter 8 px · accent') }),
  stat('Near the limit', '$128', { delta: '85% of the $150 limit', extra: `<div style="margin-top: 10px">${meter(85, 'is-warn')}</div>` + spec('warning from 80%') }),
  stat('Outcome strip', 'Passing', { delta: 'Last 10 runs', extra: `<div style="margin-top: 10px">${marks('dddfddddsw')}</div>` + spec('8 px marks · shape and colour') }),
  card('Columns over time', { right: spec('one series: accent · today lighter'), span: 'c6' }, body(cols([2, 3, 1, 4, 5, 3, 6, 2, 4, 5, 7, 3], { max: 8, ticks: ['8', '6', '4', '2', '0'], x: ['1 Dec', '4 Dec', '8 Dec', 'Today'], h: 132, part: [9], label: 'Specimen' }), spec('bars ≤ 24 px · 4 px top radius · 2 px gap · solid hairline grid · mono 11 ticks · hatch = partly priced'))),
  card('Stacked columns', { right: spec('series 1 to 5 in fixed order'), span: 'c6' }, body(legend(SERIES.slice(0, 4)), cols(days.slice(18), { max: 12, ticks: ['$12', '$9', '$6', '$3', '$0'], x: ['29 Nov', '4 Dec', 'Today'], colors: ['s1', 's2', 's3', 's4', 's5'], h: 108, label: 'Specimen' }), spec('colour follows the project, never its rank · legend under the title'))),
  card('Ranked bars', { right: spec('replaces donut, ribbon, share bar'), span: 'c4' }, body(rank([['Harbor Notes API', '$65.70', 100], ['Acme Corp FY25 audit', '$43.80', 67], ['Lantern Mobile App', '$41.90', 64]]))),
  card('Activity grid', { right: spec('one accent ramp'), span: 'c4' }, body(heat())),
  card('Tooltip and steps', { right: spec('one tooltip for every chart'), span: 'c4' }, body(`<div class="og-tip"><span class="og-strong">Tue 9 Dec</span><span class="og-legend"><span style="--c: var(--chart-s1)">Harbor Notes API</span></span><span class="og-mono">$4.10 · 8 runs</span></div>`, `<div class="og-line"><span>Step 2 of 4</span><div style="flex: 1">${steps(1, 4)}</div></div>`, spec('plan progress uses the same 8 px meter, in steps')))
)}
</div>`
