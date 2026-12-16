import { describe, expect, it } from 'vitest'
import type { ConnectorInfo, McpLibraryInfo, SkillLibraryInfo } from '@shared/types'
import { SCHEDULE_USES_MAX } from '@shared/types'
import { filterLibrary, groupCounts, hasUse, inTargetProject, libraryItems, toggleUse, useLabels } from './scheduleLibrary'

const mcp = (id: string, over: Partial<McpLibraryInfo['entry']> = {}, info: Partial<McpLibraryInfo> = {}): McpLibraryInfo =>
  ({
    entry: { id, name: id, transport: 'stdio', command: 'x', source: 'manual', addedAt: '', ...over },
    envSet: [],
    headersSet: [],
    missingSecrets: [],
    auth: { state: 'notRequired' },
    usedBy: [],
    ...info
  }) as McpLibraryInfo
const skill = (id: string, name: string, usedBy: SkillLibraryInfo['usedBy'] = []): SkillLibraryInfo =>
  ({ entry: { id, name, description: `${name} <b>does</b> things`, source: 'local', digest: '', files: [], addedAt: '', updatedAt: '' }, usedBy }) as SkillLibraryInfo
const connector = (entryId: string, name: string, state: ConnectorInfo['state']): ConnectorInfo =>
  ({ connector: { id: name.toLowerCase(), name, description: `${name} things` }, library: mcp(entryId, { connectorId: name.toLowerCase() }), state }) as unknown as ConnectorInfo

const items = libraryItems({
  mcp: [mcp('m-slack', { connectorId: 'slack' }), mcp('m-gh', { connectorId: 'github' }), mcp('m-pg', { description: 'Read only' }, { missingSecrets: ['PGPASS'], usedBy: [{ projectId: 'p1', projectName: 'A' }] })],
  skills: [skill('s-rel', 'Release notes', [{ projectId: 'p1', projectName: 'A', skillId: 'k', roleNames: ['Lead'] }]), skill('s-ungranted', 'Audit', [{ projectId: 'p1', projectName: 'A', skillId: 'k2', roleNames: [] }])],
  connectors: [connector('m-slack', 'Slack', 'needsSetup'), connector('m-gh', 'GitHub', 'connected')]
})

describe('library model', () => {
  it('groups services, own tools and skills, with the connector names', () => {
    expect(items.map((i) => `${i.group}:${i.name}`)).toEqual(['services:GitHub', 'services:Slack', 'tools:m-pg', 'skills:Audit', 'skills:Release notes'])
    expect(groupCounts(items)).toEqual({ all: 5, services: 2, tools: 1, skills: 2 })
    expect(items.find((i) => i.name === 'Slack')?.connected).toBe(false)
    expect(items.find((i) => i.name === 'GitHub')?.connected).toBe(true)
    expect(items.find((i) => i.group === 'tools')?.connected).toBe(false)
    expect(items.find((i) => i.group === 'tools')?.meta).toBe('Local command · Read only')
  })
  it('keeps imported text as text', () => {
    expect(items.find((i) => i.name === 'Audit')?.meta).toBe('Audit <b>does</b> things')
  })
  it('filters by group, search and connected only (skills stay)', () => {
    expect(filterLibrary(items, { group: 'skills', query: '', connectedOnly: false })).toHaveLength(2)
    expect(filterLibrary(items, { group: 'all', query: 'git', connectedOnly: false }).map((i) => i.name)).toEqual(['GitHub'])
    expect(filterLibrary(items, { group: 'all', query: '', connectedOnly: true }).map((i) => i.name)).toEqual(['GitHub', 'Audit', 'Release notes'])
  })
  it('knows which project gives an item to a role', () => {
    const rel = items.find((i) => i.name === 'Release notes')!
    const audit = items.find((i) => i.name === 'Audit')!
    expect(inTargetProject(rel, { kind: 'team', projectId: 'p1' })).toBe(true)
    expect(inTargetProject(audit, { kind: 'team', projectId: 'p1' })).toBe(false)
    expect(inTargetProject(rel, { kind: 'ask' })).toBeNull()
  })
})

describe('uses', () => {
  it('toggles and caps at the contract limit', () => {
    const u = { kind: 'skill' as const, libraryId: 's-rel' }
    expect(hasUse(toggleUse([], u), u)).toBe(true)
    expect(toggleUse(toggleUse([], u), u)).toEqual([])
    const full = Array.from({ length: SCHEDULE_USES_MAX }, (_, i) => ({ kind: 'mcp' as const, libraryId: `m${i}` }))
    expect(toggleUse(full, u)).toHaveLength(SCHEDULE_USES_MAX)
  })
  it('labels chips, and says when an item left the library', () => {
    const l = useLabels(
      [
        { kind: 'mcp', libraryId: 'm-slack' },
        { kind: 'skill', libraryId: 'gone' }
      ],
      items
    )
    expect(l[0]).toMatchObject({ name: 'Slack', kind: 'service', notConnected: true, missing: false })
    expect(l[1]).toMatchObject({ name: 'Not in your library', missing: true })
    expect(useLabels([{ kind: 'skill', libraryId: 'x' }], null)[0]).toMatchObject({ name: 'A skill', missing: false })
  })
})
