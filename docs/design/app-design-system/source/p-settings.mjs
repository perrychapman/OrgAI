// Settings: seven app panes and four project panes. Every pane is the same: nav column, one-line description, cards of rows.
import { spacer, st, av, mono, btn, link, chip, tag, count, row, list, body, card, seg, search, select, input, sw, setting, settings, g, wrap, meter, marks, ctx } from './site.mjs'

const APP = [['General', 'SetGeneral'], ['Appearance', 'SetAppearance'], ['AI providers', 'SetProviders'], ['Tools and services', 'SetTools'], ['Skills', 'SetSkills'], ['Templates', 'SetTemplates'], ['About and updates', 'SetAbout']]
const PROJ = [['Basics', 'PsBasics'], ['Permissions', 'PsPermissions'], ['Spending limits', 'PsLimits'], ['Branches', 'PsBranches']]
const navList = (items, active) => items.map(([t, h]) => `<a href="${h}.dc.html"${t === active ? ' class="is-active"' : ''}>${t}</a>`).join('')
const pane = (active, sum, cards, project = false, action = '') => `
${ctx(sum, search('Search settings'), action)}
${g(
  wrap('c3', `<nav class="og-card og-setnav og-nav" aria-label="Settings">${project ? `<span class="og-nav-label">Harbor Notes API</span>${navList(PROJ, active)}<span class="og-nav-label">App</span>` : ''}${navList(APP, project ? '' : active)}</nav>`),
  wrap('c9', `<div class="og-stack" style="gap: 16px">${cards.join('\n')}</div>`)
)}`
const tile = (name, status, meta, action, pre = '') => `<div class="og-tile"><div class="og-line">${pre}<span class="og-strong">${name}</span>${spacer}${status}</div><span class="og-hint">${meta}</span><div class="og-line">${action}</div></div>`
const gallery = (title, tiles, right = '', n = '') => card(title, { right, n }, body(`<div class="og-auto" style="--min: 220px">${tiles.join('')}</div>`))

const GENERAL = pane('General', 'How OrgAI behaves on this computer.', [
  settings('About you', [setting('Your name', 'Greets you on Home. Stays on this computer.', input('Your name', 'Sam'))]),
  settings('Notifications', [
    setting('An agent needs approval', '', sw(true, 'An agent needs approval')),
    setting('A team asks me something', '', sw(true, 'A team asks me something')),
    setting('The team replies and waits for me', '', sw(true, 'The team replies and waits for me')),
    setting('A usage limit pauses a run', '', sw(true, 'A usage limit pauses a run')),
    setting('A run finishes or fails', '', sw(true, 'A run finishes or fails')),
    setting('A schedule finds something', '', sw(true, 'A schedule finds something')),
    setting('Play a sound', '', sw(false, 'Play a sound'))
  ], sw(true, 'Show notifications')),
  settings('New projects start with', [
    setting('AI provider', '', select('AI provider', 'Claude', 'OpenAI Codex')),
    setting('How much the team asks', '', select('Permission mode', 'Ask before risky actions', 'Ask before every change'))
  ]),
  settings('Advanced', [setting('Assistant models', 'Chat and the two helpers.', btn('Choose', 'is-sm')), setting('Data folder', '~/AppData/Roaming/orgai', btn('Open', 'is-sm'))])
])

const swatch = (c, on = false) => `<button class="og-sw-box" aria-label="Accent ${c}" style="width: 32px; height: 32px; background: ${c};${on ? ' box-shadow: 0 0 0 2px var(--surface-0), 0 0 0 4px var(--text-primary);' : ''}"></button>`
const APPEARANCE = pane('Appearance', 'Colour, text and how the canvas is drawn.', [
  settings('Colour', [
    setting('Colour mode', '', seg(['System', 'Dark', 'Light'], 1)),
    setting('Accent colour', '', `<div class="og-line" style="flex: none">${swatch('#6a59f0', true)}${swatch('#0d6cbc')}${swatch('#12a06f')}${swatch('#c2410c')}${swatch('#be185d')}${btn('Custom', 'is-sm')}</div>`),
    setting('Motion', '', seg(['System', 'On', 'Reduced']))
  ]),
  settings('Panels and text', [
    setting('See-through panels', '', sw(true, 'See-through panels')),
    setting('Text size', '', seg(['Small', 'Default', 'Large'], 1)),
    setting('Spacing', '', seg(['Compact', 'Default', 'Roomy'], 1)),
    setting('Activity dots in the sidebar', '', sw(true, 'Activity dots in the sidebar')),
    setting('Open new files beside the chat', '', sw(false, 'Open new files beside the chat'))
  ]),
  settings('Canvas', [
    setting('Agents as', '', seg(['Org chart', 'Office', 'Factory'])),
    setting('Background', '', select('Background', 'Dots', 'Grid', 'Blueprint', 'Paper', 'None')),
    setting('Layout', '', seg(['Top to bottom', 'Left to right'])),
    setting('Accent tint', '', sw(true, 'Accent tint')),
    setting('Minimap', '', sw(false, 'Minimap'))
  ])
])

// Each provider tile opens its own pop-up (p-providers.mjs); the handlers are filled by the board's script.
const pset = (k) => `<button class="og-btn is-sm" onClick="{{ openP.${k} }}">Settings</button>`
const pav = (i, h) => `<span class="og-avatar h${h}">${i}</span>`
const PROVIDERS = pane('AI providers', 'Where your agents’ models come from.', [
  gallery('Your providers', [
    tile('Claude', st('done', 'Connected'), 'Max plan · 61% of the weekly limit', pset('claude'), pav('CL', 8)),
    tile('OpenAI Codex', st('done', 'Connected'), 'API key · $12.40 today', pset('openai'), pav('OA', 5)),
    tile('LiteLLM proxy', st('idle', 'Not connected'), 'Bedrock, Vertex and others', btn('Connect', 'is-sm') + pset('litellm'), pav('LP', 3))
  ], btn('Add a proxy', 'is-sm')),
  settings('Costs', [
    setting('Model prices', 'Used for every estimate in Usage.', btn('Edit prices', 'is-sm')),
    setting('Ask before using a more capable model', '', sw(true, 'Ask before using a more capable model'))
  ])
], false, btn('Add a provider', 'is-primary'))

const TOOLS = pane('Tools and services', 'What your agents can reach outside the project folder.', [
  gallery('Services', [
    tile('GitHub', st('done', 'Connected'), 'Issues and pull requests · all projects', btn('Manage', 'is-sm')),
    tile('Slack', st('idle', 'Not connected'), 'Read and post messages', btn('Connect', 'is-sm')),
    tile('Google Drive', st('idle', 'Not connected'), 'Read documents', btn('Connect', 'is-sm')),
    tile('Linear', st('idle', 'Not connected'), 'Issues and projects', btn('Connect', 'is-sm'))
  ], link('Ask the Tools helper', 'ToolsHelper')),
  card('Your presets', { n: count(2), right: btn('New preset', 'is-sm') }, list(
    row('Code review set', 'GitHub, Pull request review · used by 3 projects', btn('Edit', 'is-sm')),
    row('Audit reading set', 'Filesystem (read only) · used by 2 projects', btn('Edit', 'is-sm'))
  )),
  card('Your own tools', { n: count(1), right: btn('Add a server', 'is-sm') }, list(
    row('postgres-readonly', 'Local command · 4 tools', st('done', 'Connected') + btn('Edit', 'is-sm'))
  ))
], false, btn('Add a service', 'is-primary'))

const SKILLS = pane('Skills', 'Written instructions an agent loads when a task calls for them.', [
  card('Your skills', { n: count(3), right: link('Ask the Skills helper', 'SkillsHelper') }, list(
    row('Release notes', 'Used by Orchestrator and Writer · edited 2 Dec', btn('Edit', 'is-sm')),
    row('Pull request review', 'Used by Reviewer · edited 28 Nov', btn('Edit', 'is-sm')),
    row('Audit working papers', 'Used by Analyst · edited 21 Nov', btn('Edit', 'is-sm'))
  ))
], false, btn('Import') + btn('New skill', 'is-primary'))

const TEMPLATES = pane('Templates', 'Teams you can start a project from.', [
  gallery('Team templates', [
    tile('Small product team', tag('4 roles'), 'Orchestrator, Implementer, Reviewer, Tester', btn('Use', 'is-sm') + btn('Edit', 'is-sm')),
    tile('Audit team', tag('5 roles'), 'Orchestrator, Analyst, Writer and two specialists', btn('Use', 'is-sm') + btn('Edit', 'is-sm'))
  ], btn('Save current team', 'is-sm'), count(2)),
  settings('Practice kit', [
    setting('Export your kit', 'Templates, skills and presets in one file.', btn('Export', 'is-sm')),
    setting('Import a kit', 'Imported text is shown before anything is added.', btn('Import', 'is-sm'))
  ])
])

const ABOUT = pane('About and updates', 'Version, help and reporting a problem.', [
  settings('Updates', [
    setting('OrgAI 0.1.9', 'Up to date. Checked 2 hours ago.', btn('Check now', 'is-sm')),
    setting('Download updates in the background', 'Installs when you quit.', sw(true, 'Download updates in the background'))
  ]),
  settings('Help', [
    setting('Ask OrgAI about itself', '', btn('Open Chat', 'is-sm', 'Chat')),
    setting('Keyboard shortcuts', '', btn('Show', 'is-sm')),
    setting('Report a problem', 'Opens a draft with your version and system.', btn('Report', 'is-sm'))
  ]),
  settings('About OrgAI', [setting('Licence', 'MIT', btn('View', 'is-sm')), setting('Terminal command', 'Install the orgai command with npm.', btn('Copy command', 'is-sm'))])
])

/* ---- Project settings: project settings only, every one the source has, in six panes ---- */
const PNAV = [['Basics', 'PsBasics'], ['Models', 'PsModels'], ['Permissions', 'PsPermissions'], ['Spending limits', 'PsLimits'], ['Runs', 'PsRuns'], ['Branches', 'PsBranches']]
const ppane = (active, sum, cards) => `
${ctx(sum, search('Search project settings'), '')}
${g(
  wrap('c3', `<nav class="og-card og-setnav og-nav" aria-label="Project settings"><span class="og-nav-label">Harbor Notes API</span>${navList(PNAV, active)}</nav>`),
  wrap('c9', `<div class="og-stack" style="gap: 16px">${cards.join('\n')}</div>`)
)}`
const cond = (t) => `<span class="og-cond">${t}</span>`
const eng = cond('Engagement only'), fresh = cond('No control today')
const txt = (t) => `<span class="og-muted" style="flex: 0 1 auto">${t}</span>`
const folderAdd = `<div class="og-setting"><div style="flex: 1 1 240px">${input('Folder path', '', 'An absolute folder path')}</div><div class="og-line" style="flex: none">${btn('Browse', 'is-sm')}${btn('Add folder', 'is-sm')}</div></div>`

const PS_BASICS = ppane('Basics', 'What this project is and where it lives.', [
  settings('Basics', [
    setting('Kind', '', txt('Code project')),
    setting('Name', '', input('Name', 'Harbor Notes API')),
    setting('Who or what it is for ' + eng, '', input('Who or what it is for', '', 'Birch Street Clinic')),
    setting('Working directory', '~/code/harbor-notes-api', btn('Change folder', 'is-sm')),
    setting('Project brief', 'Added to every role’s prompt.', '<textarea class="og-input" aria-label="Project brief">A small REST API for shared notes. Keep handlers thin and test every route.</textarea>')
  ]),
  settings('Engagement plan ' + eng, [
    setting('Plan', 'Agents read it at the start of every run. Last revised 10 Dec.', `<div class="og-line" style="flex: none">${btn('Edit', 'is-sm')}${btn('Review in the setup interview', 'is-sm')}</div>`),
    setting('No plan yet', 'Shown instead when there is none.', `<div class="og-line" style="flex: none">${btn('Start the setup interview', 'is-sm')}${btn('Write it yourself', 'is-sm')}</div>`)
  ]),
  settings('Context notes ' + eng, [
    setting('Add known items to what agents receive', 'Adds a short note when a message names an item you added.', sw(true, 'Add known items to what agents receive')),
    setting('11 items in Knowledge', 'No passwords or keys.', btn('Open Knowledge', 'is-sm', 'Knowledge'))
  ])
])

const conn = (name, kind, status, models, on = false) => `<label class="og-row${on ? ' is-selected' : ''}"><input type="radio" name="conn" class="og-check"${on ? ' checked' : ''} aria-label="${name}"><div class="og-row-main"><span class="og-row-title">${name}</span><span class="og-row-meta">${kind} · ${models}</span></div>${status}</label>`
const PS_MODELS = ppane('Models', 'Which provider and models this project’s roles run on.', [
  card('Default connection for roles', { right: link('AI providers', 'SetProviders') }, list(
    conn('Claude', 'Subscription', st('done', 'Connected'), '4 models', true),
    conn('OpenAI Codex', 'API key', st('done', 'Connected'), '6 models'),
    conn('LiteLLM proxy', 'Proxy', st('idle', 'Not connected'), 'connect it in AI providers')
  ) + body(`<div class="og-line"><span class="og-hint">A role can use another connection. Changing this remaps every role’s model; you review the changes first.</span>${spacer}${btn('Cancel', 'is-ghost is-sm')}${btn('Review changes', 'is-primary is-sm')}</div>`)),
  card('Role models', { n: count(4), right: link('Edit on Team', 'Team') }, list(
    row('Orchestrator', 'Claude · Advanced', mono('opus-5-5'), { pre: av('OR', 8) }), row('Implementer', 'Claude · Standard', mono('sonnet-5-5'), { pre: av('IM', 1) }),
    row('Reviewer', 'Claude · Standard', mono('sonnet-5-5'), { pre: av('RE', 3) }), row('Researcher', 'OpenAI Codex · Fast (pinned)', mono('gpt-mini'), { pre: av('RS', 6) })
  )),
  settings('Run staffing', [
    setting('Staffing', 'Automatic picks the model and effort for each step.', seg(['Automatic', 'Always as configured'])),
    setting('Goal', '', seg(['Balanced', 'Speed', 'Cost'])),
    setting('Review', '', seg(['By risk', 'Always', 'Never'])),
    setting('Ask before using a more capable model', 'When a retry would use a stronger model than the role’s.', sw(false, 'Ask before using a more capable model'))
  ]),
  settings('Testing ' + cond('Development builds'), [setting('Run on the mock adapter', 'Scripted runs, no tokens.', sw(false, 'Run on the mock adapter'))])
])

const mode = (t, d, tags = '', on = false) => `<button class="og-tile${on ? ' is-selected' : ''}"><div class="og-line"><span class="og-strong">${t}</span>${spacer}${tags}</div><span class="og-hint">${d}</span></button>`
const PS_PERMS = ppane('Permissions', 'When the team asks, and what it may touch.', [
  card('How much the team asks you', { right: mono('applies to new runs') }, body(
    `<div class="og-auto" style="--min: 230px">${mode('Ask before risky actions', 'Every edit and command asks. Most prompts.')}${mode('Edit freely, ask for commands', 'Edits inside the project and its allowed folders go through; commands still ask.')}${mode('Go ahead within the rules', 'A safety check approves routine calls and asks when unsure. Fewest prompts.', tag('Recommended') + tag('Current', 'is-accent'), true)}</div>`,
    `<div class="og-disc is-open"><button class="og-disc-h" aria-expanded="true">More options: never ask, plan only, skip all checks</button><div class="og-auto" style="--min: 230px">${mode('Never ask', 'Never shows a card: anything a rule does not cover is refused.')}${mode('Plan only', 'Agents only read and plan; nothing is changed.')}${mode('Skip all checks', 'Nothing asks, nothing is checked.', '<span class="og-chip" style="border-color: var(--danger); color: var(--danger-text)">Throwaway folders only</span>')}</div></div>`
  )),
  card('In this mode', {}, list(row('Edit files in the project', '', txt('Goes ahead')), row('Run a command', '', txt('Asks unless a rule covers it')), row('Edit files outside the allowed folders', '', txt('Asks')))),
  settings('This folder’s own agent settings', [setting('Not reviewed yet', 'Agents ignore them until you review and allow them.', btn('Review', 'is-sm'))]),
  `<div class="og-auto" style="--min: 320px; gap: 16px">
${card('Reference folders (read only)', { n: count(1) }, list(row('~/code/harbor-docs', 'Commands that name it ask first', btn('Allow changes', 'is-sm') + btn('×', 'is-ghost is-sm'))) + folderAdd)}
${card('Allowed folders (read and change)', { n: count(1) }, list(row('~/code/harbor-fixtures', 'Can change', btn('Make read only', 'is-sm') + btn('×', 'is-ghost is-sm'))) + folderAdd)}
</div>`,
  card('Saved permission rules', { n: count(3), right: btn('Reload saved rules', 'is-ghost is-sm') }, list(
    row('<span class="og-mono">Bash(npm test:*)</span>', 'Allow', btn('Remove', 'is-ghost is-sm')),
    row('<span class="og-mono">Bash(git push:*)</span>', 'Always ask', btn('Remove', 'is-ghost is-sm')),
    row('<span class="og-mono">Read(.env*)</span>', 'Never', btn('Remove', 'is-ghost is-sm'))
  ) + `<div class="og-setting"><div style="flex: 1 1 240px"><input class="og-input og-mono" aria-label="New permission rule" placeholder="Bash(npm test:*)"></div><div class="og-line" style="flex: none">${btn('Examples', 'is-ghost is-sm')}${btn('Add rule', 'is-sm')}</div></div>` + body('<span class="og-hint">Saved in .claude/settings.local.json in the project folder.</span>'))
])

const usd = (l, v, h = '') => setting(l, h, input(l, v, 'No limit'))
const PS_LIMITS = ppane('Spending limits', 'A run pauses and asks you when it reaches a limit.', [
  card('Spent in December', { right: btn('See where it went', 'is-sm', 'Usage') }, body(`<div class="og-line" style="align-items: flex-end; gap: 8px 32px"><div class="og-stat"><span class="og-stat-value">$61.30</span><span class="og-delta">11 runs · 1 not priced</span></div><div class="og-stack" style="flex: 1 1 260px; gap: 6px">${meter(41)}<span>41% of the $150 monthly limit</span></div></div>`)),
  settings('Limits', [
    usd('Estimated-cost cap per run', '$5.00', 'Blank or 0: no cap. An unknown price also stops the run.'),
    usd('One day', '$25.00', 'Spent so far: $4.20.'),
    usd('One month', '$150.00', 'Spent so far: $61.30.'),
    setting('When a limit is reached', 'A paused run waits until the period resets or you raise the limit.', seg(['Pause and ask me', 'Stop the run']))
  ], mono('estimated prices')),
  settings('Plan guard ' + cond('Subscription plans'), [
    setting('Plan guard', 'Uses the everyday tier past 80% of the weekly window.', select('Plan guard', 'Automatic', 'On', 'Off')),
    setting('Stop at a share of the five-hour window (%)', 'Stops a run above this share.', input('Stop at a share of the five-hour window', '', 'Off')),
    setting('Schedules near a plan limit ' + fresh, 'The project stores this choice; options to be confirmed.', select('Schedules near a plan limit', 'Run as usual'))
  ]),
  `<div class="og-line og-muted"><span>“Warn me at” applies to every project, so it lives in app settings.</span>${link('App settings', 'SetGeneral')}</div>`
])

const PS_RUNS = ppane('Runs', 'How big a run can get and how it keeps going.', [
  settings('How big a run can get', [
    setting('Max subagent depth', '1: reports cannot create subagents.', select('Max subagent depth', 'Automatic (2 from the chart)', '1', '2', '3', '4', '5')),
    setting('Max concurrent subagents', 'Reports that may run at once.', select('Max concurrent subagents', 'Automatic (8)', '1', '2', '4', '8', '12', '16', '24', '32')),
    setting('Limit how many agents one run starts', 'Continuing an ended run starts a new count.', sw(true, 'Limit how many agents one run starts')),
    setting('Most agents in one run', 'From 1 to 500.', input('Most agents in one run', '20'))
  ]),
  settings('Keeping a run going', [
    setting('Keep going until the plan is complete', 'Re-prompts when plan steps remain.', sw(true, 'Keep going until the plan is complete')),
    setting('Max automatic continues per run', 'Stops nudging a run after this many.', input('Max automatic continues per run', '40')),
    setting('Let runs message each other', 'Orchestrators can exchange short notes.', sw(true, 'Let runs message each other'))
  ]),
  settings('Team assistant', [
    setting('Team assistant', 'Also asks the model; sends the names of found tools and skills.', select('Team assistant', 'AI suggestions', 'Free checks', 'Off')),
    setting('Check after every ' + fresh, 'Stored as 3 runs.', input('Check after every', '3 runs')),
    setting('Token budget for a check ' + fresh, 'Stored as 20,000.', input('Token budget for a check', '20,000')),
    setting('Evaluate skills from past runs ' + fresh, 'Stored with its own token budget.', sw(true, 'Evaluate skills from past runs'))
  ]),
  settings('Housekeeping', [setting('Runs to keep', 'Older finished runs are deleted.', input('Runs to keep', '100'))])
])

const PS_BRANCHES = ppane('Branches', 'How changes reach your code.', [
  settings('Where work happens', [
    setting('Isolate writers in worktrees', 'Automatic: git repository found.', sw(true, 'Isolate writers in worktrees')),
    setting('Review each report’s changes before merge', 'You merge, hold or discard each diff.', sw(false, 'Review each report’s changes before merge'))
  ]),
  settings('Before anything reaches main', [
    setting('Main branch', 'Finished work is merged here.', select('Main branch', 'Automatic (main)', 'main', 'dev')),
    setting('Tests must pass', 'A failure stops the merge.', sw(true, 'Tests must pass')),
    setting('Test command', 'Runs in the finished copy. Merges are refused while this is empty.', '<input class="og-input og-mono" aria-label="Test command" value="npm test" placeholder="npm test">'),
    setting('Keep branches of failed runs for', 'Then removed when OrgAI starts with no run working.', select('Keep branches of failed runs for', '7 days', 'Keep them', '1 day', '14 days', '30 days', '90 days')),
    setting('Branch name pattern ' + fresh, 'The project stores a pattern; nothing edits it yet.', '<input class="og-input og-mono" aria-label="Branch name pattern" placeholder="orgai/{run}-{slug}">'),
    setting('Finished copies on this computer', 'Copies agents leave behind. Merged work is safe.', txt('3 copies · 48 MB'))
  ]),
  card('Report branches waiting', { n: count(2), right: btn('Refresh', 'is-ghost is-sm') }, list(
    row('orgai/r11-audit-routes', 'Failed on Tuesday · 4 commits', btn('View diff', 'is-ghost is-sm') + btn('Merge into main checkout', 'is-sm') + btn('Discard', 'is-ghost is-sm') + btn('Delete branch…', 'is-ghost is-sm is-danger')),
    row('orgai/r14-nightly-check', 'Stopped today · no commits', btn('View diff', 'is-ghost is-sm') + btn('Discard', 'is-ghost is-sm') + btn('Delete branch…', 'is-ghost is-sm is-danger'))
  )),
  settings('Org chart and setup', [setting('Last reviewed 2 Dec', 'The Architect proposes changes for you to approve.', btn('Review the org chart and setup', 'is-sm', 'Team'))]),
  settings('Danger zone', [
    setting('Remove OrgAI files from repository', 'Deletes the files OrgAI created here. Your own files stay.', btn('Remove', 'is-sm is-danger')),
    setting('Forget this engagement… ' + eng, 'Also offers “Clear everything…” for its knowledge.', btn('Forget', 'is-sm is-danger'))
  ])
])

export const PAGES = (pg, harbor) => [
  ...[['SetGeneral', 'General', GENERAL, 1100], ['SetAppearance', 'Appearance', APPEARANCE, 1100], ['SetProviders', 'AI providers', PROVIDERS, 900], ['SetProvidersClaude', 'AI providers · Claude pop-up', PROVIDERS, 900], ['SetProvidersOpenAI', 'AI providers · OpenAI Codex pop-up', PROVIDERS, 900], ['SetProvidersProxy', 'AI providers · Proxy pop-up (plays)', PROVIDERS, 900], ['SetTools', 'Tools and services', TOOLS, 900], ['SetSkills', 'Skills', SKILLS, 900], ['SetTemplates', 'Templates', TEMPLATES, 900], ['SetAbout', 'About and updates', ABOUT, 900]].map(([f, t, b, h]) => pg(f, `Settings · ${t}`, 'set', 'settings', { title: 'Settings' }, b, h)),
  ...[['PsBasics', 'Basics', PS_BASICS], ['PsModels', 'Models', PS_MODELS], ['PsPermissions', 'Permissions', PS_PERMS], ['PsLimits', 'Spending limits', PS_LIMITS], ['PsRuns', 'Runs', PS_RUNS], ['PsBranches', 'Branches', PS_BRANCHES]].map(([f, t, b]) => pg(f, `Project settings · ${t}`, 'pset', 'harbor', harbor('Settings'), b, 1000))
]
