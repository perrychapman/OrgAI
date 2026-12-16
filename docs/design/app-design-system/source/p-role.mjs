// Team role panel, reorganised. One header (who it is), four tabs by intent (Role, Model, Access, Teamwork), and
// one control type per kind of choice: switch for on/off, segmented for 2 to 5 exclusive options, cards for the
// model tier, stepper for a small number, selector for a long list. Every control of the old panel is still here.
import { spacer, av, btn, link, tag, seg, select, sw } from './site.mjs'

const TABS = [['role', 'About'], ['model', 'Model'], ['access', 'Access'], ['team', 'Teamwork']]
const group = (title, inner, right = '') => `<section class="og-rgroup"><div class="og-line"><h3 class="og-sect-h">${title}</h3>${right ? spacer + right : ''}</div>${inner}</section>`
const trow = (label, hint, control, extra = '') => `<div class="og-trow"><div class="og-row-main"><span class="og-row-title">${label}${extra}</span>${hint ? `<span class="og-row-meta">${hint}</span>` : ''}</div>${control}</div>`
const risk = '<span class="og-chip is-warnchip">Changes things</span>'
const eng = '<span class="og-cond">Engagement only</span>'
const swatches = ['#93c5fd', '#67e8f9', '#5eead4', '#86efac', '#bef264', '#fdba74', '#f9a8d4', '#c4b5fd'].map((c, i) => `<button class="og-swatch${i === 0 ? ' is-on' : ''}" aria-label="Colour ${i + 1}" style="background: ${c}"></button>`).join('')
const cost = (n) => `<span class="og-costmarks" aria-label="Relative cost ${n} of 4">${[1, 2, 3, 4].map((i) => `<i${i <= n ? ' class="is-on"' : ''}></i>`).join('')}</span>`
const TIERS = [['Fast', 'Haiku 5.5', 'Quick, simple steps', 1], ['Standard', 'Sonnet 5.5', 'Most everyday work', 2], ['Advanced', 'Opus 5.5', 'Hard or risky work', 3], ['Most capable', 'Opus 5.5 · max effort', 'When nothing else will do', 4]]
const tierCard = (t, i, live) => `<button class="og-tier-card ${live ? `{{tc.t${i}}}` : i === 1 ? 'is-on' : ''}" role="radio"${live ? ` onClick="{{ setTier.t${i} }}"` : ''}><span class="og-line" style="flex-wrap: nowrap"><b>${t[0]}</b>${spacer}${cost(t[3])}</span><span class="og-mono">${t[1]}</span><span class="og-row-meta">${t[2]}</span></button>`
const stepper = (v) => `<span class="og-stepper" role="group" aria-label="How many at once"><button aria-label="Fewer">−</button><b>${v}</b><button aria-label="More">+</button></span>`
const sel = (label, value) => `<button class="og-sel" aria-label="${label}"><b>${value}</b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>`
const segS = (xs, on) => `<div class="og-seg is-sm">${xs.map((x, i) => `<button${i === on ? ' class="is-active"' : ''}>${x}</button>`).join('')}</div>`

const P_ROLE = `
${group('What it does', '<textarea class="og-input" rows="2" aria-label="What this role does">Writes the code for one plan step and runs the tests.</textarea><span class="og-hint">Managers read this to decide when to hand it work.</span>')}
${group('Instructions', '<textarea class="og-input og-mono" rows="5" aria-label="Instructions">Write the code for the step you are given. Keep changes small and run the tests before you report.</textarea>', link('Open full editor', 'Team'))}
${group('Responsibilities', `<div class="og-list is-flush"><div class="og-row"><div class="og-row-main"><span>Write the code for one plan step</span></div>${btn('×', 'is-ghost is-sm')}</div><div class="og-row"><div class="og-row-main"><span>Run the tests before reporting</span></div>${btn('×', 'is-ghost is-sm')}</div><div class="og-row"><input class="og-input" aria-label="Add a responsibility" placeholder="Add a responsibility" style="flex: 1; width: auto">${btn('Add', 'is-sm')}</div></div>`)}
${group('Colour', `<div class="og-line" role="radiogroup" aria-label="Role colour">${swatches}</div>`)}
<details class="og-det"><summary>Advanced</summary><div class="og-field"><span class="og-label">ID used in team files</span><input class="og-input og-mono" aria-label="ID used in team files" value="implementer"><span class="og-hint">Follows the name unless you edit it.</span></div><div class="og-line og-muted" style="margin-top: 8px"><span>Preview final prompt</span><span class="og-hint">Not available yet.</span></div></details>`

const P_MODEL = (live) => `
${group('How strong a model', `<div class="og-tiers" role="radiogroup" aria-label="Model tier">${TIERS.map((t, i) => tierCard(t, i, live)).join('')}</div><span class="og-hint">${live ? '{{tierNote}}' : 'Runs on Sonnet 5.5. OrgAI chooses how much effort per task.'}</span>`)}
<div>
${trow('Exact model', 'Leave on Automatic to follow the tier.', sel('Exact model', 'Automatic'))}
${trow('Runs on', 'The connection this role uses.', sel('Runs on', 'Project default (Claude)'))}
${trow('Effort', 'How hard it thinks. Auto lets OrgAI choose per task.', segS(['Auto', 'Low', 'Med', 'High', 'Max'], 0))}
${trow('How many at once', 'Copies of this role that may work at the same time.', stepper('2'))}
</div>
<details class="og-det"><summary>Staffing limits</summary><div>
${trow('How the model is chosen', '', sel('How the model is chosen', 'Same as the project'))}
${trow('Cheapest model it may use', '', sel('Cheapest model it may use', 'Any model'))}
${trow('Most effort it may use', '', sel('Most effort it may use', 'Up to high'))}
</div></details>`

const P_ACCESS = `
<div class="og-tile og-rsum"><span class="og-status is-needs">Can change files and run commands</span><span class="og-hint">6 tools · 1 service · 1 skill</span></div>
${group('What it may do', `<div>
${trow('Read files', '', sw(true, 'Read files'))}
${trow('Change files', '', sw(true, 'Change files'), risk)}
${trow('Run commands', '', sw(true, 'Run commands'), risk)}
${trow('Browse the web', '', sw(false, 'Browse the web'))}
${trow('Plan and message', '', sw(true, 'Plan and message'))}
</div>`, btn('Choose individual tools', 'is-ghost is-sm'))}
${group('Tools and services', `<div class="og-list is-flush"><div class="og-row"><div class="og-row-main"><span class="og-row-title">GitHub</span><span class="og-row-meta" style="color: var(--warning-text)">Not signed in</span></div>${segS(['Read', 'Read and change'], 1)}${btn('Sign in', 'is-sm')}${btn('×', 'is-ghost is-sm')}</div></div>`, btn('Add from library', 'is-sm'))}
${group('Skills', `<div class="og-list is-flush"><div class="og-row"><div class="og-row-main"><span class="og-row-title">Pull request review</span><span class="og-row-meta">Your library</span></div>${btn('×', 'is-ghost is-sm')}</div></div>`, btn('Add from library', 'is-sm'))}
${group('Folders', `<div class="og-list is-flush"><div class="og-row"><div class="og-row-main"><span class="og-row-title og-mono">birch-street-clinic</span></div>${segS(['Read only', 'Can write'], 1)}</div><div class="og-row"><div class="og-row-main"><span class="og-row-title og-mono">birch-source-documents</span><span class="og-row-meta">Reference folder</span></div>${segS(['Read only', 'Can write'], 0)}</div></div>`, eng)}`

const P_TEAM = `
<div>
${trow('Can hand work to other roles', 'Off: it only does the work it is given.', sw(true, 'Can hand work to other roles'))}
${trow('Can hand work back to its manager', 'Orchestrator', sw(true, 'Can hand work back to its manager'))}
</div>
${group('Its reports', `<div class="og-list is-flush"><div class="og-row">${av('TE', 6)}<div class="og-row-main"><span class="og-row-title">Tester</span></div>${segS(['Off', 'Can use', 'Always'], 1)}</div></div><span class="og-hint">Always: Implementer must involve it before finishing.</span>`)}
<details class="og-det"><summary>Roles on other branches (2)</summary><div class="og-list is-flush"><div class="og-row">${av('RE', 3)}<div class="og-row-main"><span class="og-row-title">Reviewer</span></div>${segS(['Off', 'Can use', 'Always'], 0)}</div><div class="og-row">${av('RS', 6)}<div class="og-row-main"><span class="og-row-title">Researcher</span></div>${segS(['Off', 'Can use', 'Always'], 0)}</div></div><span class="og-hint">Handing work across branches skips the roles in between.</span></details>
${group('Team rules', `<div>
${trow('Orchestrator must involve this role before finishing', 'Saved on Orchestrator.', sw(false, 'Orchestrator must involve this role'))}
${trow('Records what it learns in Knowledge', '', sw(true, 'Records what it learns'), ' ' + eng)}
</div>`)}`

const PANES = { role: () => P_ROLE, model: (live) => P_MODEL(live), access: () => P_ACCESS, team: () => P_TEAM }
// tab: one of the four ids for a fixed drawing, or null for the live panel whose tabs switch.
export const rolePanel = (tab = null) => {
  const live = tab === null
  return `<div class="og-rhead"><button class="og-avatar is-lg h1" aria-label="Change colour">IM</button><div class="og-row-main"><input class="og-title-in is-sm" aria-label="Name" value="Implementer"><span class="og-row-meta">Reports to <button class="og-inl is-quiet">Orchestrator ▾</button></span></div><button class="og-btn is-ghost is-sm" aria-label="More: duplicate, move, remove" title="Duplicate, move, remove">⋯</button></div>
<nav class="og-tabs is-inset is-fill" aria-label="Role settings">${TABS.map(([k, l]) => `<button class="og-tab ${live ? `{{rtc.${k}}}` : k === tab ? 'is-active' : ''}"${live ? ` onClick="{{ setRt.${k} }}"` : ''}>${l}</button>`).join('')}</nav>
<div class="og-dock-scroll">${TABS.map(([k]) => (live || k === tab ? `<div class="og-rpane ${live ? `{{rp.${k}}}` : ''}">${PANES[k](live)}</div>` : '')).join('')}</div>
<div class="og-rfoot"><span class="og-status is-done">Saved</span><span class="og-muted">Changes save as you edit</span>${spacer}${btn('Undo', 'is-ghost is-sm')}</div>`
}
export const ROLE_VALS = `
    var rt = s.rt || 'role', tier = s.tier == null ? 1 : s.tier, rtc = {}, rp = {}, setRt = {}, tc = {}, setTier = {};
    ['role', 'model', 'access', 'team'].forEach(function (k) { rtc[k] = rt === k ? 'is-active' : ''; rp[k] = rt === k ? '' : 'og-hide'; setRt[k] = function () { self.setState({ rt: k }); }; });
    var TN = ['Haiku 5.5', 'Sonnet 5.5', 'Opus 5.5', 'Opus 5.5 at max effort'];
    [0, 1, 2, 3].forEach(function (i) { tc['t' + i] = tier === i ? 'is-on' : ''; setTier['t' + i] = function () { self.setState({ tier: i }); }; });
    var tierNote = 'Runs on ' + TN[tier] + '. OrgAI chooses how much effort per task.';
`
export const ROLE_RETURN = 'rtc: rtc, rp: rp, setRt: setRt, tc: tc, setTier: setTier, tierNote: tierNote,'
