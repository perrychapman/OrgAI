// Everyday pages: Inbox, Chat, the two helpers, Schedules, History, Files, Knowledge, To-dos, Team, New run, New project.
import { FILES_BODY, FILES_SCRIPT } from './p-files.mjs'
import * as T from './p-team.mjs'
import * as N from './p-newrun.mjs'
import * as SC from './p-sched.mjs'
import * as IN from './p-inbox.mjs'
import * as CH from './p-chat.mjs'
import * as TA from './p-teamassist.mjs'
import * as KN from './p-know.mjs'
import { spacer, st, av, pav, mono, btn, link, chip, tag, count, row, list, group, body, card, empty, seg, search, select, input, composer, tabsInset, g, wrap, meter, steps, tileStat, marks, ctx } from './site.mjs'

const check = (on = false) => `<input type="checkbox" class="og-check" aria-label="Done"${on ? ' checked' : ''}>`
const kbd = '<span class="og-kbd">Ctrl Enter</span>'
export const segl = (xs, active) => `<div class="og-seg">${xs.map(([t, h], i) => `<a href="${h}.dc.html"${i === active ? ' class="is-active"' : ''}>${t}</a>`).join('')}</div>`
export const node = (i, hue, name, model, status, foot, cls = '') => `<div class="og-node ${cls}">${av(i, hue)}<span class="og-strong">${name}</span><span class="og-row-meta">${model}</span>${status}<div class="og-foot og-mono og-muted">${foot.map((x) => `<span>${x}</span>`).join('')}</div></div>`
export const tree = (sel = '') => `<div class="og-tree">
<div class="og-tier">${node('OR', 8, 'Orchestrator', 'Opus 5.5', st('working', 'Running'), ['3.2k tok', '6m'], 'is-working')}</div>
<div class="og-tier">${node('IM', 1, 'Implementer', 'Sonnet 5.5', st('working', 'Running'), ['8.1k tok', '4m'], 'is-working ' + sel)}${node('RE', 3, 'Reviewer', 'Sonnet 5.5', st('idle', 'Idle'), ['0 tok', '—'])}${node('TE', 6, 'Tester', 'Haiku 5.5', st('needs', 'Needs you'), ['1.1k tok', '2m'], 'is-needs')}</div>
</div>`
const two = (a, b) => `<div class="og-stack" style="gap: 16px">${a}${b}</div>`

const INBOX = `
${ctx('<b>3 waiting on you</b> · 2 finished since you last looked', seg(['All', 'Decisions', 'Finished']) + select('Project', 'All projects'), btn('Answer in order', 'is-primary'))}
${g(
  wrap('c4', two(
    card('Waiting on you', { n: count(3, 'is-needs'), cls: 'is-needs' }, list(
      row('Allow npm install?', 'Implementer · Harbor Notes API · 2m', '', { cls: 'is-selected', href: 'Inbox' }),
      row('Choose the default page size', 'Orchestrator · Harbor Notes API · 14m', '', { href: 'Inbox' }),
      row('Which subsidiaries are in scope?', 'Orchestrator · Acme Corp FY25 audit · 31m', '', { href: 'Inbox' })
    )),
    card('Finished since you last looked', { n: count(2), right: btn('Mark all read', 'is-ghost is-sm') }, list(
      row('Draft the partner draw', 'Birch Street Clinic tax review', st('done', 'Finished'), { href: 'History' }),
      row('Port the settings screen', 'Lantern Mobile App', st('failed', 'Failed'), { href: 'History' })
    ))
  )),
  card('Permission', { right: st('needs', 'Needs you'), span: 'c8' }, body(
    '<div><h3 class="og-h2">Allow npm install?</h3><p class="og-p">Implementer wants to run a command in Harbor Notes API.</p></div>',
    '<pre class="og-code">npm install express-rate-limit</pre>',
    `<div class="og-line">${btn('Allow once', 'is-primary')}${btn('Allow for session')}${btn('Always allow in this project')}${spacer}${btn('Deny', 'is-danger')}</div>`,
    `<div class="og-line og-muted" style="margin-top: auto"><span>Up next: Choose the default page size</span>${spacer}${link('Open in run', 'Live')}</div>`
  ))
)}`

const helperPage = (sum, action, ph, tries, cards) => `
${ctx(sum, '', action)}
${composer(ph, tries.map((t) => chip(t)).join('') + spacer + kbd + btn('Send', 'is-primary'), 3)}
${cards}`
const CHAT = helperPage('One assistant. No folder, no team.', btn('Work in a folder instead', '', 'NewProject'), 'Ask about OrgAI or describe the task', ['Opus 5.5 ▾', 'Asks before risky actions'],
  card('Recent chats', { n: count(3), right: link('History', 'History') }, list(
    row('Help me plan the quarter', 'Today · 6 messages', st('working', 'Running') + mono('$0.04'), { href: 'Live' }),
    row('Write my weekly notes', 'Today · waiting on you', st('needs', 'Needs you') + mono('$0.02'), { href: 'Live' }),
    row('Draft a release note for 0.1.9', 'Mon · 11 messages', st('done', 'Finished') + mono('$0.21'), { href: 'History' })
  )))
const TOOLS = helperPage('Connects tools and services your teams can use.', link('Tools and services', 'SetTools'), 'Which tool or service do you want to set up?', ['GitHub', 'Slack', 'A database'],
  card('Connected', { n: count(2), right: link('Manage', 'SetTools') }, list(
    row('GitHub', 'Issues and pull requests · all projects', st('done', 'Connected')),
    row('Filesystem', 'Read only · Birch Street Clinic tax review', st('done', 'Connected'))
  )) + card('Recent sessions', { n: count(2), right: link('History', 'History') }, list(
    row('Connect the GitHub tools', '2 Dec · 9 messages', mono('$0.09'), { href: 'History' }),
    row('Add a read-only Postgres connection', '28 Nov · stopped', mono('$0.03'), { href: 'History' })
  )))
const SKILLS = helperPage('Writes and improves skills your agents can use.', link('Skills', 'SetSkills'), 'What should your agents know how to do?', ['Write release notes', 'Review a pull request'],
  card('Your skills', { n: count(3), right: link('Manage', 'SetSkills') }, list(
    row('Release notes', 'Used by Orchestrator and Writer · edited 2 Dec', btn('Improve', 'is-sm')),
    row('Pull request review', 'Used by Reviewer · edited 28 Nov', btn('Improve', 'is-sm')),
    row('Audit working papers', 'Used by Analyst · edited 21 Nov', btn('Improve', 'is-sm'))
  )) + card('Recent sessions', { n: count(1), right: link('History', 'History') }, list(
    row('Tighten the release notes skill', '2 Dec · 7 messages', mono('$0.12'), { href: 'History' })
  )))

// Schedules: write one yourself or have the assistant draft it from a sentence. A schedule can use any connector or skill in the library.
const sparkle = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16v4M17 18h4"/></svg>'
const uses = (...xs) => `<span class="og-line" style="gap: 4px">${xs.map((x) => tag(x)).join('')}</span>`
const dl = (label, value) => `<div class="og-setting" style="min-height: 44px"><div style="flex: 0 0 110px"><span class="og-label">${label}</span></div><div style="flex: 1 1 260px" class="og-line">${value}</div></div>`
const lib = (name, meta, state) => row(name, meta, state)
const SCHEDULES = `
${ctx('<b>2 schedules</b> · about $9.40 a week · next run tomorrow 07:30', '', btn('Pause all') + btn('New schedule'))}
${g(
  wrap('c12', `<div class="og-composer"><textarea aria-label="Describe a schedule" rows="2" placeholder="Describe what should happen and when, for example “every weekday morning, summarise new pull requests”">Every Monday at 9, read Slack #support and the open GitHub issues and write me a summary</textarea><div class="og-line"><span class="og-hint">Nothing is scheduled until you create it.</span>${spacer}${btn('Write it myself')}<button class="og-btn is-primary">${sparkle}Draft schedule</button></div></div>`),
  card('Drafted for you', { right: mono('by the assistant · $0.01'), span: 'c8' }, `<div>
${dl('Name', `<input class="og-input" aria-label="Name" value="Monday support summary">`)}
${dl('When', `${chip('Mondays ▾')}${chip('09:00 ▾')}<span class="og-muted">first run Mon 15 Dec</span>`)}
${dl('Runs as', `<div style="flex: 0 1 260px">${select('Runs as', 'One assistant (Chat)', 'Team run in Harbor Notes API', 'Team run in Acme Corp FY25 audit')}</div>`)}
${dl('What it does', `<textarea class="og-input" aria-label="What it does" style="min-height: 60px">Read new messages in Slack #support and GitHub issues opened since the last run. Group them by theme and write a one-page summary with the three most urgent first.</textarea>`)}
${dl('Uses', `${tag('Slack')}${tag('GitHub')}${tag('Release notes · skill')}${btn('Add from library', 'is-sm')}`)}
${dl('Limits', `${chip('$1.00 a run ▾')}<span class="og-muted">likely $0.40 a run, about $0.40 a week</span>`)}
</div>` + body(
    `<div class="og-tile" style="border-color: var(--warning-border)"><div class="og-line"><span class="og-strong">Slack is not connected yet</span>${spacer}${btn('Connect Slack', 'is-sm', 'SetTools')}</div><span class="og-hint">The schedule can be created now; it will ask you again if Slack is still missing when it runs.</span></div>`,
    `<div class="og-line">${btn('Create schedule', 'is-primary')}${btn('Draft again')}${spacer}${btn('Discard', 'is-ghost')}</div>`
  )),
  card('Add from library', { right: link('Manage library', 'SetTools'), span: 'c4' }, `<div class="og-card-b" style="flex: none; padding-bottom: 4px"><div class="og-line">${search('Search connectors and skills')}</div></div>` + list(
    group('Connected services'),
    lib('GitHub', 'Issues and pull requests', tag('Added', 'is-accent')),
    lib('Filesystem', 'Read only', btn('Add', 'is-sm')),
    group('Not connected'),
    lib('Slack', 'Read and post messages', tag('Added', 'is-accent') + btn('Connect', 'is-sm', 'SetTools')),
    group('Your own tools'),
    lib('postgres-readonly', 'Local command · 4 tools', btn('Add', 'is-sm')),
    group('Skills'),
    lib('Release notes', 'Skill', tag('Added', 'is-accent')),
    lib('Pull request review', 'Skill', btn('Add', 'is-sm'))
  )),
  card('Schedules', { n: count(2), span: 'c8' }, `<div class="og-scroll"><table class="og-table" style="min-width: 640px">
<thead><tr><th scope="col" style="width: 30%">Schedule</th><th scope="col" style="width: 15%">When</th><th scope="col" style="width: 15%">Next run</th><th scope="col" style="width: 20%">Uses</th><th scope="col" style="width: 10%">Last runs</th><th scope="col" class="is-num" style="width: 10%">Weekly</th></tr></thead>
<tbody>
<tr class="is-selected"><th scope="row">Morning repository digest<div class="og-row-meta">Harbor Notes API · team run</div></th><td>Weekdays 07:30</td><td>Tomorrow 07:30</td><td>${uses('GitHub', 'Release notes')}</td><td>${marks('dddfd')}</td><td class="is-num">$2.10</td></tr>
<tr><th scope="row">Weekly audit status for Acme<div class="og-row-meta">Acme Corp FY25 audit · team run</div></th><td>Mondays 09:00</td><td>Mon 09:00</td><td>${uses('Filesystem', 'Audit working papers')}</td><td>${marks('dd')}</td><td class="is-num">$7.30</td></tr>
</tbody></table></div>`),
  card('Morning repository digest', { right: st('done', 'Finished'), span: 'c4' }, body(
    '<p class="og-p">Summarise yesterday’s commits and open pull requests, and flag anything that touches the store.</p>',
    `<div class="og-line"><span class="og-label">Uses</span>${tag('GitHub')}${tag('Release notes · skill')}${btn('Add from library', 'is-ghost is-sm')}</div>`,
    `<div class="og-auto" style="--min: 110px">${tileStat('Weekly cost', '$2.10')}${tileStat('Last 5 runs', '4 of 5', 'finished')}</div>`,
    `<div class="og-line">${btn('Run now', 'is-primary')}${btn('Edit')}${spacer}${btn('Delete', 'is-ghost is-danger')}</div>`
  ) + list(group('Last runs'), row('Wed 10 Dec 07:30', '1m 12s', st('done', 'Finished') + mono('$0.41'), { href: 'History' }), row('Tue 9 Dec 07:30', '58s', st('failed', 'Failed') + mono('$0.12'), { href: 'History' })))
)}`

const hrow = (t, m, k, w, agents, time, cost, cls = '') => row(t, m, `${marks(agents)}${st(k, w)}<span class="og-mono og-muted" style="flex: 0 0 44px; text-align: right">${time}</span><span class="og-mono" style="flex: 0 0 80px; text-align: right; white-space: nowrap">${cost}</span>`, { cls, href: 'History' })
const HISTORY = `
${ctx('<b>14 runs</b> · 1 running now', segl([['Runs', 'History'], ['Trends', 'Trends']], 0) + search('Search runs and what they changed') + chip('All · 14', 'is-accent') + chip('Failed · 1') + chip('Stopped · 3') + select('Period', 'All time'), btn('Export'))}
${g(
  card('Runs', { span: 'c8' }, list(
    group('Today', '2 runs · $0.84'),
    hrow('R15 · Rename the notes route to memos', '4 agents · step 2 of 4', 'working', 'Running', 'wwdw', '6m', '$0.84'),
    hrow('R14 · Set up a nightly check for new pull requests', '1 agent · ended when OrgAI closed', 'idle', 'Stopped', 's', '19s', 'Not priced', 'is-selected'),
    group('Yesterday', '1 run · $2.81'),
    hrow('R13 · Add cursor pagination to the notes list', '3 agents · merged 445e280', 'done', 'Finished', 'ddd', '18m', '$2.81'),
    group('Tuesday', '2 runs · $7.15'),
    hrow('R12 · Add input validation to POST /notes', '3 agents · merged a1de855', 'done', 'Finished', 'ddd', '14m', '$1.10'),
    hrow('R11 · Audit every route for missing auth', '4 agents · stopped at the spending limit', 'failed', 'Failed', 'ddfs', '22m', '$6.05')
  )),
  card('R14', { right: st('idle', 'Stopped'), span: 'c4' }, body(
    '<div><h3 class="og-h2">Set up a nightly check for new pull requests</h3><p class="og-p">Ended when OrgAI closed while it was waiting on you. Nothing was merged.</p></div>',
    `<div class="og-auto" style="--min: 84px">${tileStat('Agents', '1')}${tileStat('Time', '19s')}${tileStat('Cost', '—', 'Not priced')}</div>`,
    `<div class="og-line">${btn('Open the run', 'is-primary', 'Live')}${btn('Run it again', '', 'NewRun')}${btn('Continue', '', 'Live')}</div>`
  ) + list(group('What it left'), row('Proposed schedule', 'Waiting for your answer', link('Open', 'Live')), row('No files, no merge', '')))
)}`

const ftile = (kind, name, meta, cls = '') => `<a class="og-tile ${cls}" href="Files.dc.html"><div class="og-thumb">${kind}</div><span class="og-row-title">${name}</span><span class="og-row-meta">${meta}</span></a>`
const FILES = `
${ctx('<b>12 files</b> from 7 runs · 3 open notes', search('Title, file, kind or role') + select('Kind', 'All kinds', 'Diagram · 4', 'Deck · 1') + select('Run', 'All runs') + seg(['Grid', 'List']), btn('Select'))}
${g(
  card('Files', { right: select('Sort', 'Newest first', 'Name'), span: 'c8' }, body(`<div class="og-auto" style="--min: 170px">
${ftile('DIAGRAM', 'Broken diagram', 'Diagram · v1 · 1 open note', 'is-selected')}${ftile('DIAGRAM', 'Sequence', 'Diagram · v1 · 1 open note')}${ftile('DIAGRAM', 'Large system map', 'Diagram · v1 · 1 open note')}${ftile('SVG', 'Logo drawing', 'SVG · v1')}
${ftile('JSON', 'Config', 'JSON · v1')}${ftile('CSV', 'Report', 'CSV · v2')}${ftile('DECK', 'Project deck', 'Deck · v2')}${ftile('IMAGE', 'Logo', 'Image · v1')}
</div>`)),
  `<section class="og-card c4"><div class="og-card-h"><h2>Broken diagram</h2>${spacer}${mono('v1 · 1 of 12')}</div>${tabsInset(['Preview', 'Versions · 1', 'Notes · 1'], 0)}${body(
    '<pre class="og-code">flowchart TD\n  A[Start] --> B[\n  B --> C[End]</pre>',
    `<div class="og-tile" style="border-color: var(--warning-border)"><span class="og-strong">Syntax error on line 2</span><span class="og-hint">The diagram cannot be drawn until it is fixed.</span><div class="og-line">${btn('Ask the team to fix it', 'is-primary is-sm')}${btn('Go to line 2', 'is-sm')}</div></div>`,
    `<div class="og-line og-muted"><span>Orchestrator · R7 · 10 Dec</span>${spacer}${btn('Edit', 'is-sm')}${btn('Open', 'is-sm')}</div>`
  )}</section>`
)}`

const todo = (t, m, r, done = false) => row(t, m, r, { pre: check(done) })
const spark = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16v4M17 18h4"/></svg>'
// To-dos come from three places: you type one, the assistant drafts several from a goal, or the team suggests one from a run.
const TODOS = `
${ctx('<b>2 open</b> · 3 done this week · 2 suggested by the team', '', btn('Clear done', 'is-ghost'))}
${g(
  wrap('c8', `<div class="og-stack" style="gap: 16px">
<div class="og-composer"><textarea aria-label="To-do or goal" rows="2" placeholder="Add a to-do, or describe a goal and let the assistant break it down">Get the API ready for the 0.2.0 release</textarea><div class="og-line"><span class="og-hint">Nothing is added until you accept the draft.</span>${spacer}${btn('Add as one to-do')}<button class="og-btn is-primary">${spark}Break it down</button></div></div>
${card('Drafted for you', { n: count(3), right: mono('by the assistant · $0.01') }, list(
    row('Write the 0.2.0 release notes', 'From the merged runs since 0.1.9', btn('Edit', 'is-ghost is-sm'), { pre: check(true) }),
    row('Add a redirect from /notes for one release', 'The Reviewer asked for this in R15', btn('Edit', 'is-ghost is-sm'), { pre: check(true) }),
    row('Run the load test against the new rate limit', 'Last report is from before the limit', btn('Edit', 'is-ghost is-sm'), { pre: check(true) })
  ) + `<div class="og-card-f og-line">${btn('Add 3 to-dos', 'is-primary')}${btn('Draft again')}${btn('Discard', 'is-ghost')}</div>`)}
${card('Open', { n: count(2) }, list(
    row('Add a rate limit to POST /notes', 'You · conversation open', btn('Open conversation', 'is-sm', 'Live'), { pre: check() }),
    row('Decide the default page size', 'Orchestrator · from R16', btn('Start session', 'is-sm', 'NewRun'), { pre: check() })
  ))}
${card('Done', { n: count(3) }, list(
    row('Add cursor pagination to the notes list', 'You · finished yesterday', '', { pre: check(true) }),
    row('Add input validation to POST /notes', 'Drafted by the assistant · finished 2 days ago', '', { pre: check(true) }),
    row('Move the store to its own module', 'Implementer · finished 4 days ago', '', { pre: check(true) })
  ))}
</div>`),
  wrap('c4', `<div class="og-stack" style="gap: 16px">
${card('Suggested by the team', { n: count(2) }, list(
    row('Keep the old route test until 0.3.0', 'Reviewer · R15 · 2 min ago', btn('Add', 'is-sm') + btn('Dismiss', 'is-ghost is-sm')),
    row('Pin express-rate-limit to a minor version', 'Implementer · R15 · 5 min ago', btn('Add', 'is-sm') + btn('Dismiss', 'is-ghost is-sm'))
  ))}
${card('Ask in a conversation', {}, body('<p class="og-p">Say “add that to my to-dos” in Chat or in a run and it lands here, marked with who added it.</p>', `<div class="og-line">${btn('Open Chat', 'is-sm', 'Chat')}</div>`))}
</div>`)
)}`

const field = (id, label, control) => `<div class="og-field"><label class="og-label" for="${id}">${label}</label>${control}</div>`
const TEAM = `
${ctx('<b>4 roles</b> in 1 group · saves as you edit', '', btn('Undo', 'is-ghost') + btn('Import') + btn('Start from a template') + btn('Add role', 'is-primary'))}
<div class="og-live">
<div class="og-canvas"><div class="og-drawer">${seg(['Top to bottom', 'Left to right'])}${btn('Fit', 'is-ghost is-sm')}${btn('Theme', 'is-ghost is-sm')}</div>${tree('is-selected')}</div>
<section class="og-card og-dock">${tabsInset(['Role', 'Catalog'], 0)}<div class="og-dock-scroll">${body(
  field('tm-name', 'Name', '<input id="tm-name" class="og-input" value="Implementer">'),
  field('tm-model', 'Model', '<select id="tm-model" class="og-select"><option>Sonnet 5.5</option><option>Opus 5.5</option></select>'),
  field('tm-inst', 'Instructions', '<textarea id="tm-inst" class="og-input" style="min-height: 110px">Write the code for the step you are given. Keep changes small and run the tests before you report.</textarea>'),
  `<div class="og-field"><span class="og-label">Where it can work</span><div class="og-line">${chip('Project folder', 'is-accent')}${chip('Own worktree', 'is-accent')}${chip('Add folder')}</div></div>`,
  `<div class="og-field"><span class="og-label">Who it can delegate to</span><div class="og-line">${chip('Tester', 'is-accent')}${chip('Reviewer')}</div></div>`,
  `<div class="og-field"><span class="og-label">Tools and skills</span><div class="og-line">${chip('GitHub')}${chip('Pull request review')}${chip('Add')}</div></div>`,
  `<div class="og-line" style="margin-top: auto">${btn('Duplicate', 'is-sm')}${btn('Add a report', 'is-sm')}${spacer}${btn('Remove role', 'is-sm is-danger')}</div>`
)}</div></section>
</div>`

const setTile = (l, v, n = '') => `<button class="og-tile"><span class="og-stat-label">${l}</span><span class="og-strong">${v}</span>${n ? `<span class="og-hint">${n}</span>` : ''}</button>`
const NEWRUN = `
${ctx('Nothing is sent until you start.', '', btn('Cancel', 'is-ghost', 'Project'))}
${composer('What should the team do?', chip('Attach') + chip('Fix a failing test') + chip('Review my last change') + spacer + kbd, 4)}
${card('Run settings', { right: btn('Reset', 'is-ghost is-sm') }, body(`<div class="og-auto" style="--min: 130px">${setTile('Model', 'Opus 5.5', 'Lead agent')}${setTile('Effort', 'Balanced')}${setTile('Asking you', 'Before risky actions')}${setTile('Planning', 'Plan first')}${setTile('Goal', 'None')}${setTile('Spending limit', '$5.00', 'Pauses and asks')}</div>`))}
${card('Who will work on it', { right: mono('$0.60 to $1.40 · 8 to 15 min') }, body(`<div class="og-line">${av('OR', 8)}${av('IM', 1)}${av('RE', 3)}${av('TE', 6)}<span class="og-muted">Orchestrator, Implementer, Reviewer, Tester</span></div>`))}
<div class="og-line">${btn('Save as a schedule', 'is-ghost', 'Schedules')}${spacer}${btn('Start run', 'is-primary', 'Live')}</div>
${card('Or pick up from', { n: count(2) }, list(
  row('Audit every route for missing auth', 'Failed on Tuesday · continues where it stopped', btn('Try again', 'is-sm')),
  row('Add a rate limit to POST /notes', 'To-do', btn('Start session', 'is-sm'))
))}`

const NEWPROJECT = `<section class="og-card og-dialog" role="dialog" aria-label="New project">
<div class="og-card-h"><h2>New project</h2>${spacer}${btn('Close', 'is-ghost is-sm')}</div>
${body(
  seg(['New idea', 'Existing code', 'From GitHub']),
  `<div class="og-auto" style="--min: 200px"><button class="og-tile is-selected"><span class="og-strong">Code project</span><span class="og-hint">The team works in a repository and leaves commits.</span></button><button class="og-tile"><span class="og-strong">Engagement</span><span class="og-hint">The team works from documents and leaves files and notes.</span></button></div>`,
  field('np-what', 'What do you want to build?', '<textarea id="np-what" class="og-input" placeholder="A small API for shared notes"></textarea>'),
  field('np-folder', 'Folder', `<div class="og-line"><input id="np-folder" class="og-input" style="flex: 1 1 200px; width: auto" value="~/code/harbor-notes-api">${btn('Choose')}</div>`),
  `<div class="og-field"><span class="og-label">How should the team start?</span><div>${seg(['Recommend a team', 'Use a template', 'Skip AI setup'])}</div></div>`
)}
<div class="og-dialog-foot">${btn('Cancel', 'is-ghost')}${btn('Create project', 'is-primary', 'Project')}</div>
</section>`

const chatRight = (label, extra = '') => `<button class="og-btn is-ghost is-sm" onClick="{{ replay }}">Replay demo</button>${extra}<button class="og-btn is-sm" onClick="{{ home }}">${label}</button>`
const dProj = (label, dot = '', cls = '', extra = '') => `<a href="#" class="${cls}"><i class="og-grip" aria-hidden="true"></i><i class="og-dotm ${dot}"></i><span class="og-nl">${label}</span>${extra}</a>`
const dSub = (dot, label) => `<a class="og-sub" href="#"><i class="og-dotm ${dot}"></i><span class="og-nl">${label}</span></a>`
const SIDEBAR_DRAG = `<div class="og-page" style="max-width: 860px">
${ctx('<b>Sidebar: two groups, drag to reorder.</b> The loop shows Lantern being moved above Quarry.')}
<div class="og-dragwrap">
<div class="og-card og-dragdemo" role="group" aria-label="Sidebar projects">
<nav class="og-nav" aria-label="Code projects"><span class="og-nav-label">Code projects<span class="og-right">+</span></span>
${dProj('Harbor Notes API', 'is-working', '', '<span class="og-count is-needs og-right">2</span>')}${dSub('is-working', 'R15 · Rename the notes route')}${dSub('is-needs', 'R16 · Default page size')}
<i class="og-dropline" aria-hidden="true"></i>${dProj('Quarry Data Pipeline', '', 'd-shift')}${dProj('Lantern Mobile App', '', 'd-move')}</nav>
<nav class="og-nav" aria-label="Engagements"><span class="og-nav-label">Engagements<span class="og-right">+</span></span>
${dProj('Birch Street Clinic tax review', 'is-working')}${dSub('is-working', 'R4 · Draft the partner draw')}${dProj('Acme Corp FY25 audit', 'is-needs', '', '<span class="og-count is-needs og-right">1</span>')}</nav>
</div>
${card('How it behaves', {}, list(
    row('Two groups', 'Code projects and Engagements each have their own heading and their own + button.'),
    row('Grab anywhere on the row', 'A grip shows at the left edge on hover. The row lifts when you start to drag.'),
    row('A line shows where it lands', 'The other rows slide to make room. Letting go drops it there.'),
    row('Stays in its group', 'A code project cannot be dropped into Engagements, or the other way round.'),
    row('Sessions move with it', 'Open sessions stay nested under their project.'),
    row('Keyboard', 'Focus a project, then Alt + ↑ or Alt + ↓ moves it. Escape while dragging puts it back.'),
    row('Remembered', 'The order is saved per group and kept when the app restarts.')
  ))}
</div>
</div>`
export const PAGES = (pg, harbor, birch) => [
  pg('Inbox', 'Needs you', 'side', 'inbox', { title: 'Needs you' }, IN.INBOX_BODY, 900, { cls: 'is-full', script: IN.INBOX_SCRIPT, frames: [{ name: 'm1', state: {} }, { name: 'm2', state: { sel: 'm2', ans: { m6: 'Allowed for this session', m1: 'Allowed once' } } }, { name: 'm4', state: { sel: 'm4', read: { m4: true } } }, { name: 'toread', state: { sel: 'm5', flt: 'r' } }, { name: 'filter', state: { fopen: true } }] }),
  pg('Chat', 'Chat', 'side', 'chat', { title: 'Chat', right: chatRight('New chat', '<a class="og-btn is-ghost is-sm" href="Todos.dc.html">To-dos <span class="og-count">2</span></a>') }, CH.CHAT.body, 900, { cls: 'is-full is-chat', script: CH.CHAT.script, frames: CH.CHAT.frames }),
  pg('ToolsHelper', 'Tools helper', 'side', 'tools', { title: 'Tools helper', right: chatRight('New session') }, CH.TOOLS.body, 900, { cls: 'is-full is-chat', script: CH.TOOLS.script, frames: CH.TOOLS.frames }),
  pg('SkillsHelper', 'Skills helper', 'side', 'skills', { title: 'Skills helper', right: chatRight('New session') }, CH.SKILLS.body, 900, { cls: 'is-full is-chat', script: CH.SKILLS.script, frames: CH.SKILLS.frames }),
  pg('Schedules', 'Schedules', 'side', 'schedules', { title: 'Schedules' }, SC.SCHED_BODY, 900, { script: SC.SCHED_SCRIPT, frames: [{ name: 'idle', state: { phase: 'idle' } }, { name: 'drafting', state: { phase: 'drafting', step: 2 } }, { name: 'drafted', state: { phase: 'drafted' } }, { name: 'lib', state: { phase: 'drafted', lib: true } }, { name: 'created', state: { phase: 'created' } }] }),
  { file: 'NewProject.dc.html', title: 'New project dialog', group: 'side', bare: NEWPROJECT, h: 760, w: 760 },
  { file: 'SidebarDrag.dc.html', title: 'Sidebar · groups and drag to reorder', group: 'side', bare: SIDEBAR_DRAG, h: 640, w: 860 },
  pg('NewRun', 'New run', 'tabs', 'harbor', harbor('Live'), N.NEWRUN_BODY, 900, { cls: 'is-mid', script: N.NEWRUN_SCRIPT, frames: [{ name: 'model', state: {} }, { name: 'ask', state: { open: 'ask' } }, { name: 'limit', state: { open: 'limit', v: { model: 1 } } }] }),
  pg('History', 'History · Runs', 'tabs', 'harbor', harbor('History'), HISTORY, 900),
  pg('Files', 'Files', 'tabs', 'harbor', harbor('Files'), FILES_BODY, 900, { cls: 'is-full', script: FILES_SCRIPT, frames: ['m1', 'd1', 's1', 'c1', 'i1', 'j1'].map((sel) => ({ name: sel, state: { sel } })) }),
  pg('Knowledge', 'Knowledge · List', 'tabs', 'birch', birch('Knowledge'), KN.KNOW_BODY, 900, { cls: 'is-full', script: KN.knowScript('list'), frames: KN.KNOW_FRAMES('list') }),
  pg('KnowledgeGraph', 'Knowledge · Graph', 'tabs', 'birch', birch('Knowledge'), KN.KNOW_BODY, 900, { cls: 'is-full', script: KN.knowScript('graph'), frames: KN.KNOW_FRAMES('graph') }),
  pg('Todos', 'To-dos', 'tabs', 'harbor', harbor('To-dos'), TODOS, 900),
  pg('Team', 'Team', 'tabs', 'harbor', harbor('Team'), T.TEAM, 1000, { cls: 'is-full', script: TA.teamScript(false), frames: TA.FRAMES.slice(0, 1).concat(TA.ROLE_FRAMES) }),
  pg('TeamAssistant', 'Team · Assistant suggestions (pop-up)', 'tabs', 'harbor', harbor('Team'), T.TEAM, 1000, { cls: 'is-full', script: TA.teamScript(true), frames: TA.FRAMES.slice(1) }),
  { file: 'TeamRole.dc.html', title: 'Team · Role panel (all controls)', group: 'tabs', bare: T.TEAM_ROLE, h: 1400, w: 1440 },
  { file: 'TeamCatalog.dc.html', title: 'Team · Catalog panel (all controls)', group: 'tabs', bare: T.TEAM_CATALOG, h: 900, w: 1440 },
  { file: 'TeamMenus.dc.html', title: 'Team · menus and dialogs', group: 'tabs', bare: T.TEAM_MENUS, h: 1100, w: 1440 }
]
