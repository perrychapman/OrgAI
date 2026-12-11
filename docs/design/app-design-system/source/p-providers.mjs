// AI providers: each provider tile opens its own pop-up with every setting the app has for it
// (components/connections/ConnectionCard.tsx, ProxyCard.tsx, ProxyFields.tsx, TierEditor.tsx, ModelList.tsx).
// One layout for all three: how it connects on the left, which models it gives on the right.
import { spacer, btn, tag, search } from './site.mjs'

const chev = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'
const grp = (title, inner, right = '') => `<section class="og-rgroup"><div class="og-line"><h3 class="og-sect-h">${title}</h3>${right ? spacer + right : ''}</div>${inner}</section>`
const trow = (label, hint, control) => `<div class="og-trow"><div class="og-row-main"><span class="og-row-title">${label}</span>${hint ? `<span class="og-row-meta">${hint}</span>` : ''}</div>${control}</div>`
const field = (label, control, hint = '') => `<label class="og-field"><span class="og-label">${label}</span>${control}${hint ? `<span class="og-hint">${hint}</span>` : ''}</label>`
const TIER = [['Most capable', 'Orchestrators and hard problems'], ['Advanced', 'Senior roles'], ['Standard', 'Most roles'], ['Fast', 'Lookups and simple edits']]
// A tier the app picked shows "Auto" in its selector; a tier you picked shows only the model.
const tiers = (models, manual = -1) => grp('Model for each tier', `<div>${TIER.map(([t, h], i) => trow(t, h, `<button class="og-sel" aria-label="${t} model">${i === manual ? '' : 'Auto'}<b>${models[i]}</b>${chev}</button>`)).join('')}</div><span class="og-hint">Auto moves to a newer model when one appears. Pick a model to keep it fixed.</span>`)
const models = (list, total, when, filter = '') => grp(`Models <span class="og-count">${total}</span>`, `<div class="og-line og-pp-find">${search('Search models')}${filter}</div><div class="og-list is-flush">${list.map(([id, fam, rec]) => `<div class="og-row"><div class="og-row-main"><span class="og-row-title og-mono">${id}</span></div>${rec ? tag('Recommended', 'is-accent') : ''}<span class="og-hint">${fam}</span></div>`).join('')}${total > list.length ? `<div class="og-row"><span class="og-hint">and ${total - list.length} more</span></div>` : ''}</div>`, `<span class="og-hint">Updated ${when}</span>${btn('Refresh', 'is-ghost is-sm')}`)
const dflt = (on, name) => grp('New projects', on
  ? `<div class="og-line"><span class="og-chip is-accent">Default for new projects and assistants</span>${spacer}${btn('Back to automatic', 'is-sm')}</div>`
  : `<div class="og-line"><span class="og-hint">New projects and assistants use Claude.</span>${spacer}${btn('Use ' + name + ' instead', 'is-sm')}</div>`)
const segBtn = (cls, on, label) => `<button class="{{${cls}}}" onClick="{{ ${on} }}">${label}</button>`
const head = (i, hue, name, sub, k) => `<div class="og-card-h og-pp-h"><span class="og-avatar is-lg ${hue}">${i}</span><div class="og-row-main"><span class="og-row-title">${name}</span><span class="og-row-meta">${sub}</span></div><span class="og-status {{${k}.cls}}">{{${k}.word}}</span><button class="og-btn is-ghost is-sm og-pp-x" aria-label="Close" onClick="{{ closeP }}">×</button></div>`
const pop = (id, label, inner) => `<div class="og-overlay {{pc.${id}}}"><section class="og-card og-modal is-wide og-pp" role="dialog" aria-label="${label}">${inner}</section></div>`
const foot = (left, right) => `<div class="og-dialog-foot"><span class="og-line og-pp-left">${left}</span>${right}</div>`
const done = '<button class="og-btn is-primary" onClick="{{ closeP }}">Done</button>'
const sum = (title, meta, actions) => `<div class="og-tile og-rsum"><span class="og-row-main"><span class="og-row-title">${title}</span><span class="og-row-meta">${meta}</span></span>${actions}</div>`
const envVar = (v) => field('Environment variable', `<input class="og-input og-mono" aria-label="Environment variable" value="${v}">`, 'OrgAI never stores the key. It reads it from this variable when a run starts.')
const applies = '<span class="og-hint">Changes apply to runs that start after this.</span>'

const CLAUDE = pop('claude', 'Claude settings', `
${head('CL', 'h8', 'Claude', 'Anthropic', 'cs')}
<div class="og-pp-b">
<div class="og-pp-col">
${grp('Sign-in', `<div class="og-seg" role="group" aria-label="Sign-in">${segBtn('ac.c_login', 'setAu.c_login', 'Claude Code login')}${segBtn('ac.c_key', 'setAu.c_key', 'API key')}</div>
<div class="og-stack {{ap.c_login}}">${sum('Signed in · Max plan', 'Uses the Claude Code sign-in on this computer.', btn('Sign out of OrgAI', 'is-sm'))}<span class="og-hint">Signing out here does not change your Claude Code login.</span></div>
<div class="og-stack {{ap.c_key}}">${envVar('ANTHROPIC_API_KEY')}<div class="og-line">${btn('Connect', 'is-primary is-sm')}<span class="og-hint">Signs OrgAI out of the Claude login. You are asked first.</span></div></div>`)}
${grp('Plan limits', `<div class="og-rank"><div><b>5-hour window</b><span class="og-mono">42%</span><div class="og-meter"><span style="--v: 42%"></span></div></div><div><b>This week</b><span class="og-mono">61%</span><div class="og-meter"><span style="--v: 61%"></span></div></div></div>`, '<a class="og-link" href="Usage.dc.html">Usage</a>')}
${dflt(true, 'Claude')}
</div>
<div class="og-pp-col">
${tiers(['claude-opus-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])}
${models([['claude-opus-5-5', 'Claude', true], ['claude-sonnet-5-5', 'Claude', false], ['claude-haiku-5-5', 'Claude', false]], 3, '2 hours ago')}
</div>
</div>
${foot(applies, done)}`)

const OPENAI = pop('openai', 'OpenAI Codex settings', `
${head('OA', 'h5', 'OpenAI Codex', 'OpenAI', 'os')}
<div class="og-pp-b">
<div class="og-pp-col">
${grp('Sign-in', `<div class="og-seg" role="group" aria-label="Sign-in">${segBtn('ac.o_chat', 'setAu.o_chat', 'ChatGPT sign-in')}${segBtn('ac.o_key', 'setAu.o_key', 'API key')}</div>
<div class="og-stack {{ap.o_key}}">${envVar('OPENAI_API_KEY')}${sum('Connected with a key', '$12.40 spent today', btn('Sign out of OrgAI', 'is-sm'))}<span class="og-hint">Signing out does not change the environment variable.</span></div>
<div class="og-stack {{ap.o_chat}}"><span class="og-hint">Uses your ChatGPT plan. No API key needed.</span>
${trow('Sign in with', '', `<div class="og-seg is-sm">${segBtn('mc.browser', 'setMe.browser', 'Browser')}${segBtn('mc.device', 'setMe.device', 'Device code')}</div>`)}
<div class="og-line {{mp.browser}}">${btn('Sign in with ChatGPT', 'is-primary is-sm')}<span class="og-hint">Opens your browser. Finish signing in there.</span></div>
<div class="og-tile og-pp-code {{mp.device}}"><div class="og-line"><span class="og-hint">Go to</span><span class="og-mono">auth.openai.com/codex/device</span>${spacer}${btn('Copy', 'is-ghost is-sm')}${btn('Open', 'is-ghost is-sm')}</div><div class="og-line"><span class="og-hint">Enter</span><span class="og-usercode">KQ7M-2XPD</span>${spacer}${btn('Copy code', 'is-ghost is-sm')}</div><div class="og-line"><span class="og-status is-working">Waiting for the code</span>${spacer}${btn('Cancel', 'is-sm')}</div></div></div>`)}
${dflt(false, 'OpenAI Codex')}
</div>
<div class="og-pp-col">
${tiers(['codex-large', 'codex-large', 'codex-standard', 'codex-mini'], 2)}
${models([['codex-large', 'OpenAI', true], ['codex-standard', 'OpenAI', false], ['codex-mini', 'OpenAI', false]], 6, 'yesterday')}
</div>
</div>
${foot(applies, done)}`)

const step = (k, text) => `<div class="og-pstep {{${k}}}"><i aria-hidden="true"></i><span>${text}</span></div>`
const PROXY = pop('litellm', 'LiteLLM proxy settings', `
${head('LP', 'h3', 'LiteLLM proxy', 'A gateway you run', 'ts')}
<div class="og-pp-b">
<div class="og-pp-col">
${grp('Address', `${field('Name', '<input class="og-input" aria-label="Name" value="LiteLLM proxy">')}
${field('Proxy base URL', '<input class="og-input og-mono" aria-label="Proxy base URL" value="https://llm.internal.example.com">', 'Claude requests go here.')}
${field('OpenAI base URL (optional)', '<input class="og-input og-mono" aria-label="OpenAI base URL" placeholder="https://llm.internal.example.com/v1">', 'Left empty, it is the proxy base URL plus /v1.')}
${field('Models endpoint (optional)', '<input class="og-input og-mono" aria-label="Models endpoint" placeholder="https://llm.internal.example.com/v1/models">', 'Left empty, it is the OpenAI URL plus /models.')}`)}
${grp('Key', `${sum('API key saved', 'Encrypted on this computer. Never shown again.', btn('Replace', 'is-sm') + btn('Delete key', 'is-ghost is-sm'))}
${trow('Use LiteLLM reporting', 'Reads prices and spend from the proxy. The key needs access to its reports.', '<button class="og-switch" role="switch" aria-checked="{{rep}}" aria-label="Use LiteLLM reporting" onClick="{{ togRep }}"></button>')}`)}
${grp('Last test', `<div class="og-psteps is-col {{tw}}">${step('tp.s0', 'Reaching the proxy')}${step('tp.s1', 'Checking the key')}${step('tp.s2', 'Listing models')}</div>
<div class="og-psteps is-col {{tr}}">${step('tk.ok', 'Reached llm.internal.example.com')}${step('tk.ok', 'Key accepted')}${step('tk.ok', '14 models found')}${step('tk.rep', '{{repLine}}')}</div>
<span class="og-hint {{ti}}">Not tested yet. Test and connect to use this proxy.</span>`, '<span class="og-hint">{{twhen}}</span>')}
</div>
<div class="og-pp-col">
<div class="og-tile og-pp-empty {{te}}"><span class="og-row-title">No models yet</span><span class="og-hint">Models and their tiers appear here when the test passes.</span></div>
<div class="og-stack {{tm}}" style="gap: 20px">
${tiers(['bedrock/claude-opus-5-5', 'bedrock/claude-opus-5-5', 'bedrock/claude-sonnet-5-5', 'bedrock/claude-haiku-5-5'])}
${models([['bedrock/claude-opus-5-5', 'Claude', true], ['bedrock/claude-sonnet-5-5', 'Claude', false], ['azure/codex-standard', 'OpenAI', false]], 14, 'just now', '<div class="og-seg is-sm"><button class="is-active">All 14</button><button>Claude 6</button><button>OpenAI 5</button><button>Other 3</button></div>')}
</div>
${grp('Used by', `<div class="og-line"><span class="og-chip">Quarry Data Pipeline</span><span class="og-hint">Move it to another provider before you remove this proxy.</span></div>`)}
</div>
</div>
${foot(`<button class="og-btn is-ghost is-danger" disabled>Remove proxy</button>`, `<button class="og-btn" onClick="{{ closeP }}">Close</button><button class="og-btn is-primary" onClick="{{ runTest }}">{{testLabel}}</button>`)}`)

export const PROVIDER_MODALS = CLAUDE + OPENAI + PROXY

// Script pieces that p-motion.mjs adds to the page's motion loop. `open` is the pop-up a board starts with.
// The proxy board plays its test on a loop until something in the pop-up is clicked.
export const providerExtra = (open) => ({
  mount: open === 'litellm' ? ", pt: 'testing', ps: 0" : '',
  tick: `var op = s.open === undefined ? '${open}' : s.open; if (op) { var pt0 = s.pt || 'idle', ps0 = (s.ps || 0) + 1, auto = ${open === 'litellm'} && !s.manual;
      if (pt0 === 'testing') self.setState(ps0 > 5 ? { pt: 'ok', ps: 0 } : { ps: ps0 });
      else if (auto) self.setState(pt0 === 'ok' && ps0 > 10 ? { pt: 'idle', ps: 0 } : pt0 === 'idle' && ps0 > 3 ? { pt: 'testing', ps: 0 } : { ps: ps0 });
      return; }`,
  vals: `
    var open = s.open === undefined ? '${open}' : s.open, au = s.au || {}, me = s.me || 'browser', pt = s.pt || 'idle', ps = s.ps || 0, rep = !!s.rep;
    var cAu = au.c || 'login', oAu = au.o || 'key', hide = function (show) { return show ? '' : 'og-hide'; }, on = function (v) { return v ? 'is-active' : ''; };
    var setAu = function (k, v) { return function () { var n = { c: cAu, o: oAu }; n[k] = v; self.setState({ au: n }); }; };
    var openP = function (k) { return function () { self.setState(k === 'litellm' ? { open: k, manual: true, pt: s.pt === 'ok' || t >= 13 ? 'ok' : 'idle', ps: 0 } : { open: k }); }; };
    var own = !!s.manual || ${open === 'litellm'};
    if (own && pt === 'ok') { m.ps = 'is-done'; m.pb = 'og-hide'; x.pw = 'Connected'; x.ph = '14 models found'; }
    else if (own && pt === 'testing') { m.ps = 'is-working'; x.pw = 'Connecting'; x.ph = 'Checking the proxy and its models'; x.pl = 'Cancel'; }
    else if (own) { m.ps = 'is-idle'; m.pb = ''; m.pt = ''; x.pw = 'Not connected'; x.ph = 'Bedrock, Vertex and others'; x.pl = 'Connect'; }
    var pv = {
      pc: { claude: open === 'claude' ? 'is-open' : '', openai: open === 'openai' ? 'is-open' : '', litellm: open === 'litellm' ? 'is-open' : '' },
      openP: { claude: openP('claude'), openai: openP('openai'), litellm: openP('litellm') },
      closeP: function () { self.setState({ open: '' }); },
      ac: { c_login: on(cAu === 'login'), c_key: on(cAu === 'key'), o_chat: on(oAu === 'chat'), o_key: on(oAu === 'key') },
      ap: { c_login: hide(cAu === 'login'), c_key: hide(cAu === 'key'), o_chat: hide(oAu === 'chat'), o_key: hide(oAu === 'key') },
      setAu: { c_login: setAu('c', 'login'), c_key: setAu('c', 'key'), o_chat: setAu('o', 'chat'), o_key: setAu('o', 'key') },
      mc: { browser: on(me === 'browser'), device: on(me === 'device') }, mp: { browser: hide(me === 'browser'), device: hide(me === 'device') },
      setMe: { browser: function () { self.setState({ me: 'browser' }); }, device: function () { self.setState({ me: 'device' }); } },
      cs: cAu === 'login' ? { cls: 'is-done', word: 'Connected' } : { cls: 'is-idle', word: 'Not connected' },
      os: oAu === 'key' ? { cls: 'is-done', word: 'Connected' } : me === 'device' ? { cls: 'is-working', word: 'Signing in' } : { cls: 'is-idle', word: 'Not signed in' },
      ts: { cls: pt === 'ok' ? 'is-done' : pt === 'testing' ? 'is-working' : 'is-idle', word: pt === 'ok' ? 'Connected' : pt === 'testing' ? 'Testing' : 'Not connected' },
      tw: hide(pt === 'testing'), tr: hide(pt === 'ok') + (pt === 'ok' ? ' motion-fade' : ''), ti: hide(pt === 'idle'), te: hide(pt !== 'ok'), tm: hide(pt === 'ok') + (pt === 'ok' ? ' motion-enter' : ''),
      tp: { s0: ps >= 2 ? 'is-done' : 'is-now', s1: ps >= 4 ? 'is-done' : ps >= 2 ? 'is-now' : '', s2: ps >= 4 ? 'is-now' : '' },
      tk: { ok: 'is-done', rep: rep ? 'is-done' : 'is-off' },
      rep: rep ? 'true' : 'false', togRep: function () { self.setState({ rep: !rep, manual: true }); }, repLine: rep ? 'Reports prices and spend' : 'Prices and spend are not read',
      twhen: pt === 'ok' ? 'Just now' : pt === 'testing' ? '' : 'Never', testLabel: pt === 'testing' ? 'Testing…' : pt === 'ok' ? 'Test again' : 'Test and connect',
      runTest: function () { self.setState({ pt: 'testing', ps: 0, manual: true }); }
    };`,
  ret: ['pc', 'openP', 'closeP', 'ac', 'ap', 'setAu', 'mc', 'mp', 'setMe', 'cs', 'os', 'ts', 'tw', 'tr', 'ti', 'te', 'tm', 'tp', 'tk', 'rep', 'togRep', 'repLine', 'twhen', 'testLabel', 'runTest'].map((k) => `${k}: pv.${k}`).join(', ') + ','
})
