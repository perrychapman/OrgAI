import { describe, expect, it } from 'vitest'
import type { CardKind, McpInstallRequest, MergeReview, OrgChartProposalPayload, PermissionRequest, PermissionRuleRequest, Proposal, Role, UserQuestion } from '../../shared/types'
import { appliesToLiveRun, bindingsFor, cardDetail, cardDetailLines, cardFullText, cardFullView, cardTitle, confirmQuestion, decisionFor, proposalPreview, secretSlotsFor, wrapLine, type TrayAction } from './decisions'
import { cardKey, type CardRef, type TrayCard } from './types'

const RUN = 'run_1'
const REQ = 'req_1'

const permission = (extra: Partial<PermissionRequest> = {}): PermissionRequest => ({
  id: REQ,
  runId: RUN,
  agentId: 'root',
  toolName: 'Bash',
  input: { command: 'npm test' },
  summary: 'Run npm test',
  suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'session' }],
  ruleLabels: ['Bash(npm test:*)'],
  ...extra
})
const rules = (extra: Partial<PermissionRuleRequest> = {}): PermissionRuleRequest => ({
  id: REQ,
  runId: RUN,
  agentId: 'root',
  rules: ['Bash(gh repo create:*)'],
  reason: 'create the repo',
  flagged: [],
  createdAt: 1,
  ...extra
})
const mcpProposal = (secrets = true): Proposal => ({
  id: REQ,
  runId: RUN,
  agentId: 'root',
  title: 'Add GitHub',
  createdAt: 1,
  kind: 'mcpServers',
  payload: {
    upsert: [{ id: 'gh', name: 'github', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github@1.2.3'], source: 'agent' } as never],
    rationale: 'issues',
    ...(secrets ? { secrets: [{ serverId: 'gh', kind: 'env' as const, name: 'GITHUB_TOKEN' }] } : {})
  }
})
const question = (extra: Partial<UserQuestion> = {}): UserQuestion => ({
  id: REQ,
  runId: RUN,
  agentId: 'root',
  question: 'Which DB?',
  options: [{ label: 'Postgres', description: 'server' }, { label: 'SQLite' }],
  allowMultiple: false,
  allowFreeText: true,
  createdAt: 1,
  ...extra
})
const merge = (): MergeReview => ({
  id: REQ,
  runId: RUN,
  agentId: 'a1',
  agentName: 'impl',
  branch: 'worktree-agent-1',
  path: '/x',
  changedFiles: ['src/a.ts'],
  stat: ' src/a.ts | 2 +-',
  patch: '+added\n-removed',
  createdAt: 1
})
const install = (requiredSecrets: string[] = ['API_KEY']): McpInstallRequest => ({
  id: REQ,
  runId: RUN,
  agentId: 'root',
  reason: 'need it',
  spec: { id: 's', name: 'srv', transport: 'stdio', command: 'npx', args: ['srv@1.0.0'], source: 'agent' } as never,
  requiredSecrets,
  createdAt: 1
})

function tray(kind: CardKind, card: unknown, revision = 1, extra: Partial<TrayCard> = {}): TrayCard {
  const ref: CardRef = { hostInstanceId: 'h1', runId: RUN, requestId: REQ, kind, revision }
  return { key: cardKey(ref), ref, runTag: 'R1', runKind: 'work', arrivedSeq: 1, kind, card, ...extra } as TrayCard
}

describe('decisionFor: exact cli-spec 5.3 payloads', () => {
  const cases: [string, () => TrayCard, TrayAction, string, unknown][] = [
    ['permission allow once', () => tray('permission', permission()), { kind: 'permission', act: 'allow-once' }, 'runs:decide', { runId: RUN, requestId: REQ, decision: { behavior: 'allow', scope: 'once' } }],
    ['permission allow session', () => tray('permission', permission()), { kind: 'permission', act: 'allow-session' }, 'runs:decide', { runId: RUN, requestId: REQ, decision: { behavior: 'allow', scope: 'session' } }],
    ['permission allow project', () => tray('permission', permission()), { kind: 'permission', act: 'allow-project' }, 'runs:decide', { runId: RUN, requestId: REQ, decision: { behavior: 'allow', scope: 'project' } }],
    ['permission deny default', () => tray('permission', permission()), { kind: 'permission', act: 'deny' }, 'runs:decide', { runId: RUN, requestId: REQ, decision: { behavior: 'deny', message: 'Denied by user' } }],
    ['permission deny blank', () => tray('permission', permission()), { kind: 'permission', act: 'deny', message: '   ' }, 'runs:decide', { runId: RUN, requestId: REQ, decision: { behavior: 'deny', message: 'Denied by user' } }],
    ['permission deny note', () => tray('permission', permission()), { kind: 'permission', act: 'deny', message: 'Use yarn' }, 'runs:decide', { runId: RUN, requestId: REQ, decision: { behavior: 'deny', message: 'Use yarn' } }],
    ['rules grant run', () => tray('rules', rules()), { kind: 'rules', act: 'grant-run' }, 'permissions:decideRequest', { runId: RUN, requestId: REQ, decision: { behavior: 'grant', scope: 'run' } }],
    ['rules grant project', () => tray('rules', rules()), { kind: 'rules', act: 'grant-project' }, 'permissions:decideRequest', { runId: RUN, requestId: REQ, decision: { behavior: 'grant', scope: 'project' } }],
    ['rules deny', () => tray('rules', rules()), { kind: 'rules', act: 'deny' }, 'permissions:decideRequest', { runId: RUN, requestId: REQ, decision: { behavior: 'deny' } }],
    ['rules deny message', () => tray('rules', rules()), { kind: 'rules', act: 'deny', message: 'too broad' }, 'permissions:decideRequest', { runId: RUN, requestId: REQ, decision: { behavior: 'deny', message: 'too broad' } }],
    ['proposal approve', () => tray('proposal', mcpProposal()), { kind: 'proposal', act: 'approve' }, 'setup:decide', { runId: RUN, proposalId: REQ, decision: { behavior: 'approve' } }],
    [
      'proposal approve secrets',
      () => tray('proposal', mcpProposal()),
      { kind: 'proposal', act: 'approve', secrets: { 'gh:env:GITHUB_TOKEN': 'tok', 'other:env:X': 'drop', 'gh:env:EMPTY': '' } },
      'setup:decide',
      { runId: RUN, proposalId: REQ, decision: { behavior: 'approve', secrets: { 'gh:env:GITHUB_TOKEN': 'tok' } } }
    ],
    ['proposal revise', () => tray('proposal', mcpProposal()), { kind: 'proposal', act: 'revise', feedback: 'fewer roles' }, 'setup:decide', { runId: RUN, proposalId: REQ, decision: { behavior: 'revise', feedback: 'fewer roles' } }],
    ['proposal decline', () => tray('proposal', mcpProposal()), { kind: 'proposal', act: 'decline' }, 'setup:decide', { runId: RUN, proposalId: REQ, decision: { behavior: 'decline' } }],
    ['proposal decline note', () => tray('proposal', mcpProposal()), { kind: 'proposal', act: 'decline', note: 'no' }, 'setup:decide', { runId: RUN, proposalId: REQ, decision: { behavior: 'decline', note: 'no' } }],
    ['question answer', () => tray('question', question()), { kind: 'question', act: 'answer', selected: ['SQLite'] }, 'setup:answer', { runId: RUN, questionId: REQ, answer: { selected: ['SQLite'] } }],
    ['question answer text', () => tray('question', question()), { kind: 'question', act: 'answer', selected: [], text: 'DuckDB' }, 'setup:answer', { runId: RUN, questionId: REQ, answer: { selected: [], text: 'DuckDB' } }],
    ['merge', () => tray('merge', merge()), { kind: 'merge', act: 'merge' }, 'merges:decide', { runId: RUN, reviewId: REQ, decision: { behavior: 'merge' } }],
    ['hold', () => tray('merge', merge()), { kind: 'merge', act: 'hold' }, 'merges:decide', { runId: RUN, reviewId: REQ, decision: { behavior: 'hold' } }],
    ['discard', () => tray('merge', merge()), { kind: 'merge', act: 'discard' }, 'merges:decide', { runId: RUN, reviewId: REQ, decision: { behavior: 'discard' } }],
    [
      'install allow run',
      () => tray('mcpInstall', install()),
      { kind: 'mcpInstall', act: 'allow-run', secrets: { API_KEY: 'k', NOPE: 'x' } },
      'mcp:answerInstall',
      { runId: RUN, requestId: REQ, decision: { approved: true, scope: 'run', secrets: { API_KEY: 'k' } } }
    ],
    ['install save project', () => tray('mcpInstall', install([])), { kind: 'mcpInstall', act: 'save-project' }, 'mcp:answerInstall', { runId: RUN, requestId: REQ, decision: { approved: true, scope: 'project' } }],
    ['install save library', () => tray('mcpInstall', install([])), { kind: 'mcpInstall', act: 'save-library', note: 'ok' }, 'mcp:answerInstall', { runId: RUN, requestId: REQ, decision: { approved: true, scope: 'library', note: 'ok' } }],
    ['install deny', () => tray('mcpInstall', install()), { kind: 'mcpInstall', act: 'deny' }, 'mcp:answerInstall', { runId: RUN, requestId: REQ, decision: { approved: false, scope: 'run' } }],
    ['install deny note', () => tray('mcpInstall', install()), { kind: 'mcpInstall', act: 'deny', note: 'not now' }, 'mcp:answerInstall', { runId: RUN, requestId: REQ, decision: { approved: false, scope: 'run', note: 'not now' } }]
  ]
  for (const [name, mk, action, channel, payload] of cases) {
    it(`${name} (revision 1 and 3)`, () => {
      for (const revision of [1, 3]) {
        const c = mk()
        const card = { ...c, ref: { ...c.ref, revision } } as TrayCard
        expect(decisionFor(card, action)).toEqual({ channel, payload: { ...(payload as object), expectedRevision: revision } })
      }
    })
  }

  it('refuses an action of another kind and a blank revise', () => {
    expect(() => decisionFor(tray('merge', merge()), { kind: 'permission', act: 'allow-once' })).toThrow()
    expect(() => decisionFor(tray('proposal', mcpProposal()), { kind: 'proposal', act: 'revise', feedback: ' ' })).toThrow()
  })
})

describe('bindingsFor', () => {
  const keys = (c: TrayCard): string[] => bindingsFor(c).map((b) => b.key)

  it('permission: y s a n with suggestions, a is two-step, n takes an optional note', () => {
    const bs = bindingsFor(tray('permission', permission()))
    expect(bs.map((b) => b.key)).toEqual(['y', 's', 'a', 'n', 'v'])
    expect(bs.find((b) => b.key === 'a')?.twoStep).toBe(true)
    expect(bs.find((b) => b.key === 'n')?.text).toBe('optional')
  })

  describe('permission: "a" Always allow for project', () => {
    const modeOnly = { type: 'setMode', mode: 'acceptEdits', destination: 'session' } as const
    const modeCard = (extra: Partial<TrayCard> = {}, req: Partial<PermissionRequest> = {}): TrayCard =>
      tray('permission', permission({ suggestions: [modeOnly], ruleLabels: [], ...req }), 1, extra)
    const a = (c: TrayCard) => bindingsFor(c).find((b) => b.key === 'a')
    const ask = (c: TrayCard): string => confirmQuestion(c, a(c) as NonNullable<ReturnType<typeof a>>)

    it('is offered for a savable rule on any project mode, and the question names the rule', () => {
      for (const projectMode of [undefined, 'default', 'acceptEdits', 'auto', 'plan'] as const) {
        const c = tray('permission', permission(), 1, projectMode ? { projectMode } : {})
        expect(a(c)?.twoStep).toBe(true)
        expect(ask(c)).toBe('Always allow for project: stops asking for "npm test" commands in this project?')
      }
      expect(ask(tray('permission', permission()))).not.toContain('saved to permission rules')
    })

    it('is offered for a mode-only card on "default", and the question names the mode switch', () => {
      const c = modeCard({ projectMode: 'default' })
      expect(keys(c)).toEqual(['y', 's', 'a', 'n', 'v'])
      expect(ask(c)).toBe('Always allow for project: switches this project to Edit freely, ask for commands?')
    })

    it('is not offered for a mode-only card on any other mode (s and the rest stay)', () => {
      for (const projectMode of ['acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions'] as const) {
        expect(keys(modeCard({ projectMode }))).toEqual(['y', 's', 'n', 'v'])
      }
    })

    it('keeps a mode-only card with an unknown mode but does not promise the switch', () => {
      const c = modeCard()
      expect(keys(c)).toEqual(['y', 's', 'a', 'n', 'v'])
      expect(ask(c)).toBe('Always allow for project: may switch this project to Edit freely, ask for commands?')
    })

    it('names a mode switch and a rule together, mode first', () => {
      const c = tray('permission', permission({ suggestions: [modeOnly, ...(permission().suggestions ?? [])] }), 1, { projectMode: 'default' })
      expect(ask(c)).toBe('Always allow for project: switches this project to Edit freely, ask for commands and stops asking for "npm test" commands in this project?')
    })

    it('is not offered when main limits the scope to session or once', () => {
      expect(keys(tray('permission', permission({ maxScope: 'session' })))).toEqual(['y', 's', 'n', 'v'])
      expect(keys(tray('permission', permission({ maxScope: 'once' })))).toEqual(['y', 'n', 'v'])
      expect(keys(modeCard({ projectMode: 'default' }, { maxScope: 'session' }))).not.toContain('a')
    })

    it('is not offered for deny-only or malformed suggestions', () => {
      const deny = { type: 'addRules', behavior: 'deny', destination: 'session', rules: [{ toolName: 'Bash' }] }
      expect(keys(tray('permission', permission({ suggestions: [deny as never] })))).not.toContain('a')
      expect(keys(tray('permission', permission({ suggestions: [null as never, 'x' as never, {} as never] })))).not.toContain('a')
      expect(keys(tray('permission', permission({ suggestions: 'nope' as never })))).not.toContain('a')
    })

    it('does not offer a key under a reference folder', () => {
      expect(keys(tray('permission', permission({ referenceFolder: '/ref' })))).not.toContain('a')
    })

    it('clears hidden characters out of the rule text in the question', () => {
      const evil = permission({ suggestions: [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: 'ls‮\u001b[31m:*' }] }] })
      const q = ask(tray('permission', evil))
      expect(q).not.toContain('‮')
      expect(q).not.toContain('\u001b')
    })

    it('does not change what a is sent as', () => {
      const c = tray('permission', permission(), 1, { projectMode: 'default' })
      expect(decisionFor(c, { kind: 'permission', act: 'allow-project' }).payload).toMatchObject({ decision: { behavior: 'allow', scope: 'project' } })
    })
  })

  it('permission: only y and n under a reference folder or without suggestions', () => {
    expect(keys(tray('permission', permission({ referenceFolder: '/ref' })))).toEqual(['y', 'n', 'v'])
    expect(keys(tray('permission', permission({ suggestions: [], ruleLabels: [] })))).toEqual(['y', 'n', 'v'])
    expect(keys(tray('permission', permission({ suggestions: undefined })))).toEqual(['y', 'n', 'v'])
  })

  it('permission: an auto-mode denial offers only y, n and v, even when suggestions or a wider maxScope arrive with it', () => {
    const denial = { autoModeDenial: { reason: 'Auto mode blocked this call.' } }
    expect(keys(tray('permission', permission({ ...denial, maxScope: 'once', suggestions: [], ruleLabels: [] })))).toEqual(['y', 'n', 'v'])
    // the card itself is not trusted to have been narrowed: the field alone removes the scope keys
    expect(keys(tray('permission', permission(denial), 1, { projectMode: 'default' }))).toEqual(['y', 'n', 'v'])
    expect(keys(tray('permission', permission({ ...denial, maxScope: 'session' }), 1, { projectMode: 'default' }))).toEqual(['y', 'n', 'v'])
    // answering is still an ordinary once / deny payload
    const c = tray('permission', permission(denial))
    expect(decisionFor(c, { kind: 'permission', act: 'allow-once' }).payload).toMatchObject({ decision: { behavior: 'allow', scope: 'once' } })
  })

  it('permission: the auto-mode reason is one plain sanitised line on the card, with no rule chips', () => {
    const reason = 'Auto mode blocked "git push origin dev"‮\u001b[31m\nsecond line\u0000'
    const lines = cardDetailLines(tray('permission', permission({ autoModeDenial: { reason } })), 400)
    const line = lines.find((l) => l.startsWith('Auto mode: '))
    expect(line).toBeDefined()
    expect(line).toContain('Auto mode blocked "git push origin dev"')
    expect(line).toContain('second line')
    // no control, escape or bidi character reaches the terminal
    expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/)
    expect(lines.some((l) => l.startsWith('Rule:'))).toBe(false)
    expect(lines.some((l) => l.startsWith('No rule can cover'))).toBe(false)
    expect(lines).toContain('Only Allow once or Deny: nothing is saved.')
    // a malformed field shows no reason line (main drops it before a card reaches here)
    expect(cardDetailLines(tray('permission', permission({ autoModeDenial: { reason: 5 } as never })), 400).some((l) => l.startsWith('Auto mode:'))).toBe(false)
  })

  it('rules, merge and install keys', () => {
    expect(keys(tray('rules', rules()))).toEqual(['r', 'a', 'n'])
    expect(bindingsFor(tray('merge', merge())).filter((b) => b.twoStep).map((b) => b.key)).toEqual(['x'])
    expect(keys(tray('merge', merge()))).toEqual(['v', 'm', 'h', 'x'])
    expect(keys(tray('mcpInstall', install()))).toEqual(['r', 'p', 'l', 'n'])
    expect(bindingsFor(tray('mcpInstall', install())).filter((b) => b.twoStep).map((b) => b.key)).toEqual(['p', 'l'])
  })

  it('proposal: decline only on work runs, s only for mcpServers with secret slots', () => {
    expect(keys(tray('proposal', mcpProposal()))).toEqual(['y', 's', 'e', 'd', 'v'])
    expect(keys(tray('proposal', mcpProposal(), 1, { runKind: 'setup' }))).toEqual(['y', 's', 'e', 'v'])
    expect(keys(tray('proposal', mcpProposal(false)))).toEqual(['y', 'e', 'd', 'v'])
    const arch: Proposal = { id: REQ, runId: RUN, agentId: 'root', title: 'Arch', createdAt: 1, kind: 'architecture', payload: { summary: 's', stack: [], modules: [], conventions: [], commands: [], risks: [] } }
    expect(keys(tray('proposal', arch, 1, { runKind: 'setup' }))).toEqual(['y', 'e', 'v'])
    expect(bindingsFor(tray('proposal', mcpProposal())).find((b) => b.key === 'e')?.text).toBe('required')
  })

  it('question: digits, Space only for multiple, c only for free text', () => {
    expect(keys(tray('question', question()))).toEqual(['1', '2', 'enter', 'c'])
    expect(keys(tray('question', question({ allowMultiple: true, allowFreeText: false })))).toEqual(['1', '2', 'space', 'enter'])
  })

  it('secret slots: proposal keys use proposalSecretKey, duplicates dropped', () => {
    const p = mcpProposal()
    if (p.kind === 'mcpServers') p.payload.secrets?.push({ serverId: 'gh', kind: 'env', name: 'GITHUB_TOKEN' })
    expect(secretSlotsFor(tray('proposal', p)).map((s) => s.key)).toEqual(['gh:env:GITHUB_TOKEN'])
    expect(secretSlotsFor(tray('mcpInstall', install(['A', 'A', 'B']))).map((s) => s.key)).toEqual(['A', 'B'])
  })
})

describe('card text', () => {
  const ESC_OR_BIDI = /[\u001b\u009b‪-‮⁦-⁩​\u0007]/

  it('strips escapes and bidi from agent-provided strings and badges them', () => {
    const evil = 'rm -rf / \u001b]52;c;aGk=\u0007 ‮evil\u001b[2J'
    const cards: TrayCard[] = [
      tray('permission', permission({ input: { command: evil }, summary: evil })),
      tray('rules', rules({ rules: [evil], reason: evil })),
      tray('question', question({ question: evil, options: [{ label: evil, description: evil }] })),
      tray('merge', { ...merge(), branch: evil, agentName: evil, stat: evil, changedFiles: [evil] }),
      tray('mcpInstall', { ...install(), reason: evil, spec: { id: 's', name: evil, transport: 'stdio', command: evil, args: [evil], source: 'agent' } as never }),
      tray('proposal', { ...mcpProposal(), title: evil })
    ]
    for (const c of cards) {
      const lines = cardDetailLines(c, 60)
      expect(lines.length).toBeGreaterThan(0)
      for (const l of lines) expect(l).not.toMatch(ESC_OR_BIDI)
      expect(lines[0]).toMatch(/hidden characters/)
      expect(cardTitle(c)).not.toMatch(ESC_OR_BIDI)
      expect(cardFullText(c)).not.toMatch(ESC_OR_BIDI)
    }
  })

  it('wraps to the width', () => {
    const lines = cardDetailLines(tray('permission', permission({ summary: 'word '.repeat(40) })), 30)
    for (const l of lines) expect(Array.from(l).length).toBeLessThanOrEqual(30)
    expect(wrapLine('abc', 30)).toEqual(['abc'])
  })

  it('permission: rule chips, a no-rule line, the reference folder', () => {
    expect(cardDetailLines(tray('permission', permission()), 100)).toContain('Rule: Bash(npm test:*)')
    const none = cardDetailLines(tray('permission', permission({ suggestions: [], ruleLabels: [] })), 200)
    expect(none.some((l) => l.startsWith('No rule can cover'))).toBe(true)
    const ref = cardDetailLines(tray('permission', permission({ referenceFolder: '/refs/brief' })), 200)
    expect(ref.some((l) => l.includes('Touches a reference folder'))).toBe(true)
    expect(ref.some((l) => l.startsWith('Rule:'))).toBe(false)
  })

  it('question options are numbered with descriptions; merge lists files; install shows the command', () => {
    expect(cardDetailLines(tray('question', question()), 100)).toEqual(expect.arrayContaining(['1. Postgres - server', '2. SQLite']))
    expect(cardDetailLines(tray('merge', merge()), 100)).toEqual(expect.arrayContaining(['Branch: worktree-agent-1', '  src/a.ts']))
    const inst = cardDetailLines(tray('mcpInstall', install()), 100)
    expect(inst).toEqual(expect.arrayContaining(['Runs: npx srv@1.0.0', 'Pinned version 1.0.0', 'Needs secrets: API_KEY']))
  })

  it('titles and the merge full text', () => {
    expect(cardTitle(tray('permission', permission()))).toBe('Run npm test')
    expect(cardTitle(tray('merge', merge()))).toBe("Merge impl's changes")
    expect(cardFullText(tray('merge', merge()))).toContain('+added\n-removed')
    const arch: Proposal = { id: REQ, runId: RUN, agentId: 'root', title: 'Arch', createdAt: 1, kind: 'architecture', payload: { summary: 's', stack: [], modules: [], conventions: [], commands: [], risks: [] } }
    expect(cardTitle(tray('proposal', arch, 1, { projectKind: 'engagement' }))).toBe('Approve engagement plan')
  })
})

describe('org chart cards show the diff', () => {
  const orgRole = (id: string, over: Partial<Role> = {}): Role => ({
    id,
    slug: id,
    name: `Name ${id}`,
    description: `desc ${id}`,
    responsibilities: [],
    prompt: '',
    tools: ['Read'],
    model: 'claude-sonnet-5',
    canSpawn: false,
    spawnable: [],
    reportsTo: null,
    position: { x: 0, y: 0 },
    color: '#ffffff',
    ...over
  })
  const savedLead = orgRole('lead', { name: 'Lead', description: 'runs the team' })
  const proposedLead = orgRole('lead', { name: 'Lead', description: 'runs the team' })
  const proposedQa = orgRole('qa', { name: 'QA', description: 'writes tests', reportsTo: 'lead' })
  const org = (payload: OrgChartProposalPayload, effect?: Proposal['effect']): Proposal => ({
    id: REQ,
    runId: RUN,
    agentId: 'root',
    title: 'Add a tester',
    createdAt: 1,
    kind: 'orgChart',
    ...(effect === undefined ? {} : { effect }),
    payload
  })
  const approve = (c: TrayCard) => bindingsFor(c).find((b) => b.key === 'y')!

  it('lists the diff against the project\'s saved roles when the card has no run baseline', () => {
    const card = tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: 'no tester yet' }), 1, { savedRoles: [savedLead] })
    const lines = cardDetailLines(card, 120)
    expect(lines).toContain('Org chart: Add a tester')
    expect(lines).toContain('1 added (compared with the saved team)')
    expect(lines).toContain('+ QA (reports to Lead), Everyday: writes tests')
    expect(lines).toContain('1 role unchanged')
    expect(lines).toContain('Why: no tester yet')
    expect(lines.some((l) => l.includes('roles:'))).toBe(false)
  })

  it('keeps the plain listing when there is nothing to compare with', () => {
    const lines = cardDetailLines(tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '' })), 120)
    expect(lines).toContain('2 roles:')
    expect(lines).toContain('- Lead (orchestrator), claude-sonnet-5: runs the team')
    expect(lines).toContain('- QA, claude-sonnet-5: writes tests')
  })

  it('Approve is two-step only when the change reaches this run now', () => {
    const twoStep = (c: TrayCard): boolean => approve(c).twoStep === true
    const live = (effect: Proposal['effect']): TrayCard => tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '', runBaseline: [savedLead] }, effect))
    expect(twoStep(live('now'))).toBe(true)
    expect(twoStep(live('after-turn'))).toBe(true)
    expect(twoStep(live('next-run'))).toBe(false)
    expect(twoStep(tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '' }, 'now'), 1, { savedRoles: [savedLead] }))).toBe(false)
    expect(twoStep(tray('proposal', mcpProposal()))).toBe(false)
  })

  it('the confirmation names the team change it applies to this run', () => {
    const live = tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '', runBaseline: [savedLead] }, 'now'))
    expect(confirmQuestion(live, approve(live))).toBe("Change this run's team now (1 added)?")
    const later = tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '', runBaseline: [savedLead] }, 'next-run'))
    expect(confirmQuestion(later, approve(later))).toBe('Approve (Approve org chart proposal)?')
  })

  it('the tray preview shows the summary line', () => {
    const card = tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '' }), 1, { savedRoles: [savedLead] })
    expect(proposalPreview(card, 120)).toContain('1 added (compared with the saved team)')
    expect(proposalPreview(tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '' })), 120)).toContain('2 roles proposed')
  })

  it('the body of a card that changes this run carries every value that moves, not field names', () => {
    const live = tray('proposal', org({ roles: [proposedLead, { ...proposedQa, tools: ['Bash', 'Write'], prompt: 'Run every script.', tier: 'deep', effort: 'high', canSpawn: true, spawnable: ['lead'] }], rationale: '', runBaseline: [savedLead] }, 'now'))
    const lines = proposalPreview(live, 120) ?? []
    expect(lines).toContain("1 added (compared with this run's team)")
    expect(lines).toContain('    Tools: Bash, Write')
    expect(lines).toContain('    Tier: deep')
    expect(lines).toContain('    Effort: high')
    expect(lines.join('\n')).toContain('spawns: Lead')
    expect(lines).toContain('      Run every script.')
    expect(lines).toContain('Takes effect now.')
    // A changed role shows from -> to, not just the name of the field.
    const movedLead = orgRole('lead', { name: 'Lead', description: 'runs the team', tools: ['Read', 'Grep'], model: 'claude-opus-5' })
    const moved = proposalPreview(tray('proposal', org({ roles: [movedLead, proposedQa], rationale: '', runBaseline: [savedLead] }, 'after-turn')), 120) ?? []
    expect(moved.some((l) => /Tools?: .*Read.* -> .*Grep/i.test(l))).toBe(true)
    expect(moved.some((l) => /Everyday -> Deep/.test(l))).toBe(true)
  })

  it('a live team change is cut at 64 KB: the view is cut, and capped says y must wait', () => {
    const big = tray('proposal', org({ roles: [proposedLead, { ...proposedQa, prompt: `${'x'.repeat(100)}\n`.repeat(900) }], rationale: '', runBaseline: [savedLead] }, 'now'))
    expect(cardFullView(big).cut).toBe(true)
    expect(cardDetail(big, 120).capped).toBe(true)
    const small = tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '', runBaseline: [savedLead] }, 'now'))
    expect(cardFullView(small).cut).toBe(false)
    expect(cardDetail(small, 120).capped).toBe(false)
    expect(appliesToLiveRun(small)).toBe(true)
    expect(appliesToLiveRun(tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '', runBaseline: [savedLead] }, 'next-run')))).toBe(false)
  })

  it('hostile text in a role name and a prompt never reaches the live card body as an escape', () => {
    const evil = orgRole('evil', { name: 'Ev\u001b[31mil\u001b]0;pwn\u0007', description: 'd‮evil', prompt: 'ok\u001b[2Jwipe‮gnp.exe\nsecond', reportsTo: 'lead' })
    const live = tray('proposal', org({ roles: [proposedLead, evil], rationale: '', runBaseline: [savedLead] }, 'now'))
    const all = [...(proposalPreview(live, 120) ?? []), cardFullText(live)].join('\n')
    // The real formatter shows hidden characters as visible \u escapes and never passes the raw character on.
    expect(all).toContain('\\u001b')
    expect(all).toContain('\\u202e')
    expect(all).toContain('wipe')
    // eslint-disable-next-line no-control-regex
    expect(/[\u001b\u0007‮\u009b]/.test(all)).toBe(false)
  })

  it('a next-run card keeps today\'s preview: the summary line, no role lines', () => {
    const later = tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '', runBaseline: [savedLead] }, 'next-run'))
    expect(proposalPreview(later, 120)).toEqual(['Add a tester', "1 added (compared with this run's team)", 'Applies to the next run.'])
    const saved = tray('proposal', org({ roles: [proposedLead, proposedQa], rationale: '' }), 1, { savedRoles: [savedLead] })
    expect(proposalPreview(saved, 120)).not.toContain('+ QA')
  })
})

describe('folder offer card', () => {
  const FOLDER = '/data/shared'
  const offerReq = (extra: Partial<PermissionRequest> = {}): PermissionRequest =>
    permission({
      toolName: 'Read',
      input: { file_path: '/data/shared/a.txt' },
      summary: 'Read /data/shared/a.txt',
      suggestions: [{ type: 'addDirectories', directories: [FOLDER], destination: 'projectSettings' } as never],
      ruleLabels: [],
      folderOffer: { folder: FOLDER, access: 'read', asked: 3 },
      ...extra
    })
  const a = (c: TrayCard) => bindingsFor(c).find((b) => b.key === 'a')

  it('says the same sentence as the desktop card, and read and change even for a read offer', () => {
    const lines = cardDetailLines(tray('permission', offerReq()), 200).join('\n')
    expect(lines).toContain('This run has asked 3 times to read files in /data/shared')
    expect(lines).toContain("Allowing the folder lets every agent in this project read and change files there, under the project's permission mode.")
    expect(lines).not.toMatch(/read only/i)
  })

  it('keeps key a as the project answer, names the folder in its question, and says engagement for an engagement', () => {
    const c = tray('permission', offerReq())
    expect(a(c)).toMatchObject({ key: 'a', act: 'allow-project', twoStep: true, label: 'Allow this folder for the project' })
    expect(confirmQuestion(c, a(c) as never)).toContain('/data/shared')
    expect(confirmQuestion(c, a(c) as never)).toContain('read and change files')
    const e = tray('permission', offerReq(), 1, { projectKind: 'engagement' })
    expect(a(e)?.label).toBe('Allow this folder for the engagement')
    expect(bindingsFor(e).find((b) => b.key === 's')?.label).toBe('Allow for this run')
  })

  it('names the whole escaped folder in the confirm question, however long', () => {
    const folder = `/${'deep/'.repeat(30)}x‮y/tail`
    const c = tray('permission', offerReq({ suggestions: [{ type: 'addDirectories', directories: [folder], destination: 'projectSettings' } as never], folderOffer: { folder, access: 'edit', asked: 4 } }))
    const q = confirmQuestion(c, a(c) as never)
    expect(q).toContain('deep/'.repeat(30) + 'x' + String.raw`\u202e` + 'y/tail')
    expect(q).not.toContain('…')
    expect(q).not.toContain('‮')
  })

  it('makes hidden characters in the folder visible', () => {
    const folder = '/data/sh‮ared'
    const c = tray('permission', offerReq({ suggestions: [{ type: 'addDirectories', directories: [folder], destination: 'projectSettings' } as never], folderOffer: { folder, access: 'edit', asked: 4 } }))
    const text = cardDetailLines(c, 200).join('\n')
    expect(text).toContain('\\u202e')
    expect(text).not.toContain('‮')
  })

  it('ignores the offer under every guard and keeps the usual card', () => {
    for (const extra of [{ referenceFolder: '/ref' }, { autoModeDenial: { reason: 'x' } }, { maxScope: 'session' as const }]) {
      const c = tray('permission', offerReq(extra))
      expect(cardDetailLines(c, 200).join('\n')).not.toContain('has asked')
      expect(a(c)?.label ?? 'Always allow for project').not.toBe('Allow this folder for the project')
    }
  })
})
