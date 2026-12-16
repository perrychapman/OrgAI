// Team tab with every control the source has (views/TeamView.tsx, components/team/*, RoleInspector, RoleModelPicker,
// RoleNode, skills / mcp / connectors sections). One working board, plus three sheets: Role panel, Catalog panel, menus and dialogs.
import { TRAY, MODAL } from './p-teamassist.mjs'
import { rolePanel } from './p-role.mjs'
import { spacer, st, av, mono, btn, link, chip, tag, count, row, list, group, body, card, seg, search, select, input, sw, tabsInset, g, wrap, ctx } from './site.mjs'

const cond = (t) => `<span class="og-cond">${t}</span>`
const ck = (label, on = false, desc = '') => `<label class="og-ck"><input type="checkbox" class="og-check"${on ? ' checked' : ''}><span><span class="og-strong">${label}</span>${desc ? `<span class="og-hint">${desc}</span>` : ''}</span></label>`
const field = (label, control, hint = '') => `<div class="og-field"><span class="og-label">${label}</span>${control}${hint ? `<span class="og-hint">${hint}</span>` : ''}</div>`
const disc = (label, inner = '', open = true) => `<div class="og-disc${open ? ' is-open' : ''}"><button class="og-disc-h" aria-expanded="${open}">${label}</button>${open ? `<div class="og-disc-b">${inner}</div>` : ''}</div>`
const sect = (title, inner, right = '') => `<section class="og-sect"><div class="og-line"><h3 class="og-sect-h">${title}</h3>${right ? spacer + right : ''}</div>${inner}</section>`
const menu = (items, title = '') => `<div class="og-menu" role="menu">${title ? `<span class="og-menu-t">${title}</span>` : ''}${items.map((it) => (it === '-' ? '<hr>' : `<button class="og-menu-i${it.on ? ' is-on' : ''}${it.off ? ' is-off' : ''}${it.danger ? ' is-danger' : ''}" role="menuitem">${it.on !== undefined ? `<i>${it.on ? '●' : ''}</i>` : ''}<span>${it.t}</span>${it.side ? `<span class="og-menu-s">${it.side}</span>` : ''}</button>`)).join('')}</div>`
const m = (t, o = {}) => ({ t, ...o })
const tnode = (i, hue, name, slug, tier, chips, caps, warn = false, extra = '', cls = '') => `<div class="og-node is-team ${cls}"><i class="og-handle is-in" aria-hidden="true"></i>${av(i, hue)}<span class="og-strong">${name}</span><span class="og-row-meta og-mono">${slug}</span><div class="og-node-chips">${tag(tier)}${chips.map((c) => tag(c)).join('')}</div><div class="og-foot og-mono og-muted"><span>${caps}</span>${warn ? '<span class="og-warn" title="Can change files or run commands: Edit, Bash">▲</span>' : ''}</div><i class="og-handle is-out" aria-hidden="true"></i>${extra}</div>`
const nodeTools = `<div class="og-node-tools" role="toolbar" aria-label="Actions for Implementer">${btn('Add a report', 'is-ghost is-sm')}${btn('Duplicate', 'is-ghost is-sm')}${btn('Move', 'is-ghost is-sm')}${btn('Remove', 'is-ghost is-sm is-danger')}</div>`
const swatches = ['#93c5fd', '#67e8f9', '#5eead4', '#86efac', '#bef264', '#fdba74', '#f9a8d4', '#c4b5fd'].map((c, i) => `<button class="og-sw-box" aria-label="Color ${c}" style="width: 24px; height: 24px; background: ${c};${i === 0 ? ' box-shadow: 0 0 0 2px var(--surface-0), 0 0 0 4px var(--text-primary);' : ''}"></button>`).join('')

/* ---- Role panel sections, in source order ---- */
const R_HEAD = `<div class="og-line">${av('IM', 1)}<div class="og-row-main"><span class="og-row-title">Implementer</span><span class="og-row-meta">Reports to Orchestrator</span></div>${btn('Remove', 'is-sm is-danger')}</div>`
const R_DOES = sect('What this role does', '<textarea class="og-input" aria-label="What this role does" placeholder="Describe when a manager should delegate to this role.">Writes the code for one plan step and runs the tests.</textarea>')
const R_MODEL = sect('Model', `${seg(['Fast', 'Standard', 'Advanced', 'Most capable'], 1)}<p class="og-hint">Runs on Sonnet 5.5. OrgAI chooses how much effort per task.</p>${disc('Choose an exact model', `${field('Runs on', select('Runs on', 'Project default (Claude)', 'Claude (kept if the project switches)', 'OpenAI Codex'))}${field('Model', select('Model', 'Inherit from parent', 'Most capable (opus-5-5)', 'Advanced (opus-5-5)', 'Standard (sonnet-5-5)', 'Fast (haiku-5-5)', 'Exact model (set below)'))}${field('Exact model', select('Exact model', 'Not set (use the tier above)', 'claude-sonnet-5-5 (recommended)'))}${field('Effort', select('Effort', 'Default', 'low', 'medium', 'high', 'xhigh', 'max'))}${disc('Staffing details', `${field('How the model is chosen', select('How the model is chosen', 'Same as the project (chosen per task)', 'Chosen per task', 'Always this model'))}${field('Cheapest model it may use', select('Cheapest model it may use', 'Any model', 'Fast', 'Standard', 'Advanced'))}${field('Most effort it may use', select('Most effort it may use', 'Up to high (default)', 'low', 'medium', 'high', 'xhigh', 'max'))}`)}`)}`)
const R_MANY = sect('How many at once', `<div class="og-line">${btn('−', 'is-sm')}<span class="og-strong">Up to 2</span>${btn('+', 'is-sm')}<span class="og-hint">“No limit of its own” when unset</span></div>`)
const R_WHERE = sect('Where it can work', list(row('birch-street-clinic', '', tag('Can write')), row('birch-source-documents', '', tag('Read only'))) + '<p class="og-hint">Reference folders are read only.</p>', cond('Engagement only'))
const R_USE = sect('What it can use', `<div class="og-line">${tag('GitHub')}${tag('Pull request review')}${tag('Cannot edit files')}</div>
${group('Tools')}<div class="og-line"><span>Reads and changes files, runs commands</span>${spacer}${btn('Done', 'is-sm')}</div>
${ck('Read files', true)}${ck('Change files', true, 'Can change files')}${ck('Run commands', true, 'Can run commands')}${ck('Browse the web')}${ck('Plan and message', true)}${ck('Other tools')}
${disc('Choose individual tools', '', false)}
${group('Tools and services')}<div class="og-line"><span>1 connection, 1 needs sign in</span>${spacer}${btn('Add', 'is-sm')}</div>
${row('GitHub', 'Can read and change', tag('Needs sign in') + btn('Sign in', 'is-sm') + btn('×', 'is-ghost is-sm'))}
${row('Needs values', 'GITHUB_TOKEN', btn('Fill in', 'is-sm'))}
${group('Skills')}<div class="og-line"><span>1 skill</span>${spacer}${btn('Add', 'is-sm')}</div>
${row('Pull request review', '', tag('Your library') + btn('×', 'is-ghost is-sm'))}`)
const R_INSTR = sect('Instructions', `<textarea class="og-input og-mono" aria-label="Instructions" style="min-height: 96px">Write the code for the step you are given. Keep changes small and run the tests before you report.</textarea>${field('Responsibilities', '<textarea class="og-input" aria-label="Responsibilities" placeholder="One per line"></textarea>')}<div class="og-line og-muted"><span>Preview final prompt</span><span class="og-hint">Not available yet.</span></div>`, link('Open full editor', 'Team'))
const R_DELEG = sect('Who it can delegate to', `${ck('Can hand work to other roles', true, 'Off: it only does the work it is given.')}
${group('Direct reports')}${row('Tester', '', '<label class="og-ck"><input type="checkbox" class="og-check" checked><span>Can delegate to it</span></label><label class="og-ck"><input type="checkbox" class="og-check"><span>Always involve</span></label>')}
<div class="og-line"><span>Also delegates to its manager Orchestrator.</span>${spacer}${btn('Remove', 'is-ghost is-sm')}</div>
${disc('Roles on other branches (2)', '', false)}<p class="og-hint">Delegating across branches skips the roles in between.</p>`)
const R_WHO = sect('Who it is', `${field('Name', input('Name', 'Implementer'))}${field('Reports to', select('Reports to', 'Orchestrator', '  Reviewer', '  Researcher'))}${field('Color', `<div class="og-line" role="radiogroup" aria-label="Role color">${swatches}</div>`)}${disc('Details', field('ID used in team files', '<input class="og-input og-mono" aria-label="ID used in team files" value="implementer">', 'Follows the name unless you edit it.'))}`)
const R_RULES = sect('Team rules', `${ck('Orchestrator must always involve this role before finishing', false, 'Saved on Orchestrator.')}<div class="og-line">${ck('Records what it learns in Knowledge', true)}${cond('Engagement only')}</div>`)

const ROLE_PANEL_TOP = `${R_HEAD}${R_DOES}${R_MODEL.replace(/<div class="og-disc is-open">[\s\S]*$/, disc('Choose an exact model', '', false) + '</section>')}${R_MANY}`

/* ---- Team assistant: slim bar on the page, suggestions in a pop-up (p-teamassist.mjs) ---- */
export const TEAM = `
${ctx('<b>4 roles</b> in 1 group', '', btn('Add group') + btn('Import') + chip('Theme · Org chart ▾') + chip('Layout ▾') + `<button class="og-chip">Start from ▾<i class="og-dotm is-needs" style="margin: 0" aria-label="2 agent files found"></i></button>` + `<button class="og-chip" style="border-color: var(--warning-border); color: var(--warning-text)">Team files: not committed</button>` + btn('Add role', 'is-primary'))}
<div class="og-live">
<div class="og-teamcol">
<div class="og-canvas">
<div class="og-tree is-team">
<div class="og-tier">${tnode('OR', 8, 'Orchestrator', 'orchestrator', 'Advanced', ['Delegates to 3'], '6 tools · 1 connection', true)}</div>
<div class="og-tier">${tnode('RE', 3, 'Reviewer', 'reviewer', 'Standard', [], '3 tools · 1 skill')}${tnode('IM', 1, 'Implementer', 'implementer', 'Standard', ['up to 2'], '6 tools · 1 connection · 1 skill', true, nodeTools, 'is-selected')}${tnode('RS', 6, 'Researcher', 'researcher', 'Fast · OpenAI Codex', [], 'No tools')}</div>
</div>
<div class="og-minimap" aria-label="Org chart minimap"><i></i><i></i><i></i><i></i></div>
<div class="og-zoom" role="group" aria-label="Zoom">${btn('−', 'is-ghost is-sm')}<span class="og-mono">82%</span>${btn('+', 'is-ghost is-sm')}${btn('Fit', 'is-ghost is-sm')}${btn('Tidy', 'is-ghost is-sm')}</div>
</div>
${TRAY}
<div class="og-notice"><span>Click a role to edit. Drag its bottom handle to change who it reports to.</span>${btn('Got it', 'is-ghost is-sm')}${spacer}${btn('+2', 'is-ghost is-sm')}${btn('×', 'is-ghost is-sm')}</div>
</div>
<section class="og-card og-dock"><div class="og-card-h" style="min-height: 44px; padding-bottom: 8px; border-bottom: 1px solid var(--border-subtle)"><div class="og-seg" role="group" aria-label="Panel shows"><button class="is-active">Role</button><button>Catalog</button></div>${spacer}${btn('Hide panel', 'is-ghost is-sm')}</div>
${rolePanel()}</section>
</div>
${MODAL}`

/* ---- Sheet: the whole Role panel, nothing folded ---- */
export const TEAM_ROLE = `<div class="og-page">
${ctx('<b>Team · Role panel.</b> Its four tabs side by side. Every control of the old panel is still here; nothing was removed.')}
${g(...['role', 'model', 'access', 'team'].map((t) => wrap('c4', `<section class="og-card og-dock og-rsheet">${rolePanel(t)}</section>`)))}
</div>`

/* ---- Sheet: the whole Catalog panel ---- */
const skillRow = (name, prov, used, on = true) => `<div class="og-row">${sw(on, 'Enable ' + name)}<div class="og-row-main"><span class="og-row-title">${name}</span><span class="og-row-meta">Used by ${used}</span></div>${tag(prov)}${btn('Change roles', 'is-ghost is-sm')}${btn('Edit', 'is-sm')}${btn('⋯', 'is-ghost is-sm')}</div>`
export const TEAM_CATALOG = `<div class="og-page">
${ctx('<b>Team · Catalog panel.</b> What the whole team can use. Open a role to choose.')}
${g(
  card('Skills', { n: count(2), right: btn('Ask the Skills helper', 'is-sm', 'SkillsHelper') + chip('Add a skill ▾', 'is-accent'), span: 'c4' }, body('<p class="og-hint">Instructions agents load when a task matches. You choose which roles may load each.</p>') + list(
    skillRow('Pull request review', 'Your library', 'Reviewer'),
    skillRow('Release notes', 'This project', 'no role yet', false)
  ) + body(
    `<div class="og-line">${tag('No role can load this')}${btn('Choose roles', 'is-ghost is-sm')}</div>`,
    disc('Suggestions from past runs', `<p class="og-hint">Not run yet. Use Evaluate skills to check this project.</p>${row('Add a rollback step to Release notes', 'Suggested', btn('Show instructions', 'is-ghost is-sm') + btn('Apply', 'is-sm') + btn('Dismiss', 'is-ghost is-sm'))}`),
    `<div class="og-line">${btn('Evaluate skills', 'is-sm')}<span class="og-hint">Evaluate may use up to 20k tokens to suggest skills.</span></div>`
  )),
  card('Tools and services', { n: count(3), right: btn('Add a connection', 'is-sm'), span: 'c4' }, body('<p class="og-hint">Services your agents can reach, like Slack or Gmail, plus custom servers.</p>') + list(
    group('Connected services'),
    `<div class="og-row">${sw(true, 'Available to agents')}<div class="og-row-main"><span class="og-row-title">GitHub</span><span class="og-row-meta">Used by Implementer, Reviewer</span></div>${st('done', 'Connected')}${btn('Change roles', 'is-ghost is-sm')}${btn('⋯', 'is-ghost is-sm')}</div>`,
    `<div class="og-row"><div class="og-row-main"><span class="og-row-title">Slack</span><span class="og-row-meta">Not used in this project</span></div>${btn('Use in this project', 'is-sm')}</div>`,
    group('Custom servers you added'),
    `<div class="og-row">${sw(true, 'Enable postgres-readonly')}<div class="og-row-main"><span class="og-row-title">postgres-readonly</span><span class="og-row-meta">stdio · secrets set · Used by Researcher</span></div>${tag('Library')}${btn('Test', 'is-sm')}${btn('⋯', 'is-ghost is-sm')}</div>`,
    group('Only in this project'),
    `<div class="og-row">${sw(false, 'Enable local-docs')}<div class="og-row-main"><span class="og-row-title">local-docs</span><span class="og-row-meta">http · Needs values</span></div>${btn('Authorize', 'is-sm')}${btn('⋯', 'is-ghost is-sm')}</div>`
  ) + body(`<div class="og-line og-muted"><span>Sign-in and tokens are managed in App settings.</span>${spacer}${link('Open Connectors', 'SetTools')}</div>`)),
  wrap('c4', `<div class="og-stack" style="gap: 16px">${card('Plugins', { n: count(1), right: btn('Add plugin folder', 'is-sm') }, list(`<div class="og-row">${sw(true, 'Enable repo-tools')}<div class="og-row-main"><span class="og-row-title">repo-tools</span><span class="og-row-meta">~/code/plugins/repo-tools</span></div>${btn('Remove', 'is-ghost is-sm is-danger')}</div>`))}
${card('Row menus', {}, body(`<div class="og-auto" style="--min: 150px">${menu([m('Add from library'), m('New skill'), m('Import skills'), m('Manage library')], 'Add a skill')}${menu([m('Promote to library'), m('Duplicate'), m('Export…'), '-', m('Delete skill...', { danger: true })], 'Skill ⋯')}${menu([m('Open in Connectors'), m('Unlink...')], 'Service ⋯')}${menu([m('Edit'), m('Duplicate'), m('Add to library'), '-', m('Remove server...', { danger: true })], 'Server ⋯')}</div>`))}</div>`)
)}
</div>`

/* ---- Sheet: menus, popovers and dialogs opened from the Team tab ---- */
const dlg = (title, inner, foot) => `<section class="og-card" role="dialog" aria-label="${title}"><div class="og-card-h"><h2>${title}</h2></div><div class="og-card-b">${inner}</div><div class="og-dialog-foot">${foot}</div></section>`
export const TEAM_MENUS = `<div class="og-page">
${ctx('<b>Team · menus, popovers and dialogs.</b> Everything a Team control opens, with its exact items.')}
${g(
  card('Toolbar menus', { span: 'c8' }, body(`<div class="og-auto" style="--min: 200px">
${menu([m('Org chart', { on: true }), '-', m('Pocket Office and Factory floor show a running team.', { off: true })], 'Theme')}
${menu([m('Top to bottom', { on: true }), m('Left to right', { on: false }), '-', m('Arrange automatically')], 'Layout')}
${menu([m('Use a template...', { side: '2 saved' }), m('Import agent files...', { side: '2 found' }), m('Redesign with the Architect..'), '-', m('Save as template...')], 'Start from')}
${menu([m('Edit role'), m('Add a report'), m('Duplicate role'), '-', m('Remove role', { danger: true })], 'Role (right-click)')}
</div>`)),
  card('Team files', { right: tag('Code projects'), span: 'c4' }, body(
    '<p class="og-hint">OrgAI keeps this team as plain files in .orgai/ so it can be reviewed and shared.</p>',
    `<div class="og-line">${tag('Team files: off')}${tag('Team files: 2 to approve')}${tag('Team files: problem')}${tag('Team files: differ')}${tag('Team files: not committed')}${tag('Team files: saved')}</div>`,
    '<span class="og-strong">3 files are not in git yet.</span>',
    `<div class="og-line">${btn('Commit team files', 'is-primary is-sm')}${btn('Review changes', 'is-sm')}${btn('Turn team files on', 'is-sm')}</div>`
  )),
  wrap('c4', dlg('Add a role', `${field('Name', input('Name', 'New role 5'))}${field('Reports to', select('Reports to', 'Orchestrator', 'Implementer', 'Reviewer'), 'Orchestrator will be able to delegate to it.')}<p class="og-hint">“Add group” opens the same popover as “Add a group lead”.</p>`, btn('Cancel', 'is-ghost') + btn('Add role', 'is-primary'))),
  wrap('c4', dlg('Redesign with the Architect', `${field('What should change', '<textarea class="og-input" aria-label="What should change" placeholder="e.g. “Add a database specialist under the orchestrator.”"></textarea>')}`, btn('Cancel', 'is-ghost') + btn('Start the Architect', 'is-primary'))),
  wrap('c4', dlg('Add a skill to Implementer', `<p class="og-hint">Only this role gets what you add.</p>${seg(['This project', 'Your library', 'On this computer', 'Found in this repo', 'New skill'])}${row('Pull request review', 'Your library', btn('Add to Implementer', 'is-sm'))}`, btn('Close'))),
  card('Team files: changes to review', { right: tag('First time seen here'), span: 'c8' }, list(
    row('reviewer.md', 'Why it asks: the prompt changed', tag('Changed') + tag('Role') + btn('Show new prompt', 'is-ghost is-sm')),
    row('code-review skill', 'Why it asks: new skill text', tag('New') + tag('Skill') + btn('Show skill text', 'is-ghost is-sm'))
  ) + body(`<div class="og-line">${btn('Approve', 'is-primary is-sm')}${btn('Reject', 'is-sm')}${btn('Details', 'is-ghost is-sm')}${spacer}${btn('Ask the Team assistant', 'is-ghost is-sm')}</div>`, '<span class="og-hint">Scroll to the end of the changes to approve.</span>')),
  card('Notices and line states', { span: 'c4' }, list(
    row('Added Tester under Implementer.', '', btn('Undo', 'is-sm')),
    row('Removed Researcher.', 'You can undo until you change a role.', btn('Undo', 'is-sm')),
    row('Architect session is open. Waiting on you.', '', btn('Open session', 'is-sm')),
    row('Saved the template Small product team.', '', btn('Manage templates', 'is-sm')),
    row('Line: solid with an arrow', 'The manager can delegate to this role'),
    row('Line: dashed, no arrow, “Cannot delegate”', 'The manager has delegation off')
  )),
  card('Engagement only', { span: 'c12' }, body(`<div class="og-line">${tag('Saves as you edit')}${btn('Undo', 'is-sm')}<span class="og-muted">in the toolbar</span>${spacer}<span>Your first Architect interview was on 10 Dec.</span>${btn('Read the engagement plan', 'is-ghost is-sm')}${btn('Review with the Architect', 'is-ghost is-sm')}<span class="og-muted">above the chart</span></div>`))
)}
</div>`
