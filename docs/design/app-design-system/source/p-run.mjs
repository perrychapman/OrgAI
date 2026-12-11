// Inside a run: one board per dock tab. The canvas, run strip and composer are identical on all seven.
import { spacer, st, av, mono, btn, link, chip, tag, count, row, list, group, body, seg, tabsInset, meter, steps, spark, rank, cols, legend, ctx, runtabs } from './site.mjs'
import { dockComposer, resizer } from './p-dock.mjs'
import { drawer } from './p-panzoom.mjs'
import { tree } from './p-pages.mjs'

const TABS = ['Conversation', 'Agents', 'Plan', 'Usage', 'Files', 'Knowledge', 'Logs']
const HREF = ['Live', 'RunAgents', 'RunPlan', 'RunUsage', 'RunFiles', 'RunKnowledge', 'RunLogs']
const live = (i, inner) => `
${runtabs()}
${ctx(`${st('working', 'Running')} <b>R15</b> · step 2 of 4 · 6m · $0.84 of $5`, '', btn('Interrupt') + btn('End session', 'is-ghost'))}
<div class="og-live has-split">
<div class="og-canvas">
${drawer()}
${tree(i === 1 ? 'is-selected' : '')}
<div class="og-planstrip"><span class="og-strong">Step 2 of 4</span><span class="og-muted">Update the tests</span>${steps(1, 4)}${link('Plan', 'RunPlan')}</div>
</div>
${resizer}
<section class="og-card og-dock" style="width: 448px">
${tabsInset(TABS, i, HREF)}
<div class="og-dock-scroll">
${inner}
</div>
${dockComposer({ open: i === 2 ? 'model' : i === 1 ? 'perm' : '' })}
</section>
</div>`
const label = (t, r = '') => `<div class="og-line"><span class="og-label">${t}</span>${r ? spacer + r : ''}</div>`

const CONV = ''
const AGENTS = list(
  row('Orchestrator', 'Opus 5.5 · planning step 3', st('working', 'Running') + mono('3.2k'), { pre: av('OR', 8) }),
  row('Implementer', 'Sonnet 5.5 · updating the tests', st('working', 'Running') + mono('8.1k'), { pre: av('IM', 1), cls: 'is-selected' }),
  row('Reviewer', 'Sonnet 5.5 · not started', st('idle', 'Idle') + mono('0'), { pre: av('RE', 3) }),
  row('Tester', 'Haiku 5.5 · asked a question', st('needs', 'Needs you') + mono('1.1k'), { pre: av('TE', 6) })
) + body(
  label('Implementer', link('Open agent view', 'RunAgents')),
  '<p class="og-p">Brief from Orchestrator: update every test that calls /notes so it calls /memos, and add one for the old path returning 404.</p>',
  `<div class="og-line">${tag('Own worktree')}${tag('harbor-notes-api-r15')}${tag('4 files changed')}</div>`
)
const PLAN = body(`<div class="og-line"><span class="og-strong">Step 2 of 4</span><div style="flex: 1">${steps(1, 4)}</div>${mono('1 done')}</div>`) + list(
  row('Rename the route and its handler', 'Implementer · 2m', st('done', 'Finished')),
  row('Update the tests', 'Implementer · 4m so far', st('working', 'Running'), { cls: 'is-selected' }),
  row('Check the mobile client still builds', 'Tester · waits for step 2', st('idle', 'Idle')),
  row('Review and merge', 'Reviewer · waits for step 3', st('idle', 'Idle'))
)
const lane = (i, hue, name, bars) => `<span class="n">${av(i, hue)}<span>${name}</span></span><div class="og-lane">${bars}</div>`
const lb = (l, w, cls = '') => `<i class="${cls}" style="--l: ${l}%; --w: ${w}%"></i>`
const mstat = (l, v, note, line) => `<div class="og-tile" style="gap: 0"><span class="og-stat-label">${l}</span><span class="og-stat-value">${v}</span><span class="og-delta">${note}</span>${spark(line)}</div>`
const AGENT_SERIES = [['Implementer', 's1'], ['Orchestrator', 's2'], ['Tester', 's3'], ['Reviewer', 's4']]
const USAGE = body(
  `<div class="og-tile is-hero"><div class="og-line" style="align-items: flex-end"><div class="og-stat"><span class="og-stat-label">Estimated cost</span><span class="og-figure">$0.84</span></div>${spacer}<span class="og-mono og-muted">so far</span></div>${meter(17)}<div class="og-line"><span>17% of the $5.00 run limit</span>${spacer}<span class="og-muted">On pace for about $1.40</span></div></div>`,
  `<div class="og-auto" style="--min: 104px; gap: 8px">${mstat('Tokens', '12.4k', '8.1k by Implementer', [1, 2, 3, 5, 7, 9, 12])}${mstat('Time', '6m', '2m waiting on you', [1, 2, 3, 4, 4, 5, 6])}${mstat('Agents', '4', '2 working now', [1, 1, 2, 2, 3, 3, 2])}</div>`,
  `<div class="og-stack" style="gap: 8px">${label('Spend over time', seg(['Cost', 'Tokens']))}${legend(AGENT_SERIES)}${cols([[0, 3, 0, 0], [0, 4, 0, 0], [2, 2, 0, 0], [6, 1, 0, 0], [8, 1, 0, 0], [7, 2, 0, 0], [9, 1, 0, 0], [6, 2, 2, 0], [8, 1, 3, 0], [7, 2, 2, 0], [9, 3, 1, 0], [5, 2, 0, 0]], { max: 14, ticks: ['$0.12', '$0.06', '$0'], x: ['0m', '2m', '4m', 'Now'], h: 120, colors: ['s1', 's2', 's3', 's4'], label: 'Cost every 30 seconds, stacked by agent' })}</div>`,
  `<div class="og-stack" style="gap: 8px">${label('Where it went', '<span class="og-muted">by agent</span>')}${rank([['Implementer', '$0.52', 100, 's1'], ['Orchestrator', '$0.24', 46, 's2'], ['Tester', '$0.08', 15, 's3'], ['Reviewer', '$0.00', 0, 's4']])}</div>`,
  `<div class="og-stack" style="gap: 8px">${label('Who worked when')}<div class="og-lanes" role="img" aria-label="Timeline of this run so far. The lead planned, then waited while Implementer worked; Tester worked for a minute and is waiting on you.">
${lane('OR', 8, 'Lead', lb(0, 10, 'is-lead') + lb(10, 78, 'is-wait') + lb(88, 12, 'is-lead'))}
${lane('IM', 1, 'Implementer', lb(12, 88))}
${lane('TE', 6, 'Tester', lb(58, 20) + lb(78, 22, 'is-none'))}
${lane('RE', 3, 'Reviewer', '')}
<span></span><div class="og-lane-axis"><span>0</span><span>2m</span><span>4m</span><span>6m</span></div>
</div><div class="og-legend"><span style="--c: var(--accent-text)">Lead working</span><span>Agent working</span><span class="is-line">Lead waiting</span><span class="is-hatch">Waiting on you</span></div></div>`,
  `<div class="og-line og-muted"><span>1 agent has no known price, so cost is a lower bound.</span>${spacer}${link('All usage', 'Usage')}</div>`
)
const FILES = list(
  group('Changed in the repository', '4 files'),
  row('src/routes/memos.ts', 'Renamed from notes.ts · Implementer', mono('+6 −6')),
  row('tests/memos.test.ts', 'Changed · Implementer', mono('+14 −9')),
  row('src/app.ts', 'Changed · Implementer', mono('+2 −2')),
  group('Files for you', '1 file'),
  row('Rename plan', 'Markdown · v1 · Orchestrator', link('Open', 'Files'))
)
const KNOW = list(
  group('Recalled for this run', '2 items'),
  row('Routes use plural nouns', 'Decision · used by Orchestrator'),
  row('Tests sit beside the code they test', 'Note · used by Implementer'),
  group('Recorded by this run', '1 item'),
  row('memos replaces notes in the public API', 'Decision · Orchestrator · 2m ago', link('Open', 'Knowledge'))
)
const logRow = (t, lvl, text, cls = '') => `<div class="og-log ${cls}"><span>${t}</span><span>${lvl}</span><span>${text}</span></div>`
const LOGS = `<div class="og-card-b" style="padding-bottom: 8px"><div class="og-line">${chip('All', 'is-accent')}${chip('Warnings · 1')}${chip('Errors · 0')}${spacer}${btn('Copy', 'is-ghost is-sm')}</div></div><div>
${logRow('21:54:02', 'info', 'Run started on Claude · Opus 5.5')}
${logRow('21:54:09', 'info', 'Plan saved: 4 steps')}
${logRow('21:54:11', 'info', 'Implementer started in its own worktree')}
${logRow('21:56:40', 'info', 'Step 1 finished: 3 files changed')}
${logRow('21:58:17', 'warn', 'Tester asked a question; run continues', 'is-warn')}
${logRow('21:59:03', 'info', 'Permission asked: npm install express-rate-limit')}
</div>`

import { LIVE_BODY, LIVE_SCRIPT } from './p-live.mjs'
import * as V from './p-volume.mjs'
export const PAGES = (pg, harbor) => [CONV, AGENTS, PLAN, USAGE, FILES, KNOW, LOGS].map((inner, i) =>
  i === 0 ? pg('Live', 'Live · Conversation (plays)', 'run', 'harbor', harbor('Live'), LIVE_BODY, 900, { cls: 'is-full', script: LIVE_SCRIPT, session: 'r15' })
    : pg(HREF[i], `Live · ${TABS[i]}`, 'run', 'harbor', harbor('Live'), live(i, inner), 900, { cls: 'is-full', session: 'r15' })).concat([pg('LiveVolume', 'Live · Many agents (plays)', 'run', 'harbor', harbor('Live'), V.VOL_BODY, 900, { cls: 'is-full', script: V.VOL_SCRIPT, frames: V.VOL_FRAMES })])
