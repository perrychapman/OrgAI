import { createHash } from 'node:crypto'
import { isSafeId, projectKindOf } from '@shared/defaults'
import {
  ENGAGEMENT_DOCUMENT_MAX_CHARS, ENGAGEMENT_NOTES_MAX, ENGAGEMENT_NOTE_MAX_CHARS,
  ENGAGEMENT_NOTE_TITLE_MAX_CHARS, KNOWLEDGE_ALIASES_MAX, KNOWLEDGE_EDGE_NOTE_MAX_CHARS,
  KNOWLEDGE_EDGES_MAX, KNOWLEDGE_FACT_MAX_CHARS, KNOWLEDGE_KEY_RE, KNOWLEDGE_NAME_MAX_CHARS,
  KNOWLEDGE_NODES_MAX, KNOWLEDGE_NODE_FACTS_MAX, KNOWLEDGE_NODE_NOTES_MAX, KNOWLEDGE_SUMMARY_MAX_CHARS,
  isVirtualProjectId, type KnowledgeNode
} from '@shared/types'
import { hiddenCharIn } from '../capabilities/sanitize'
import { isTrustRestrictedRun } from '../quick/scratch'
import type { RuntimeContext } from '../runtime/types'
import type { MapSource, MapSources } from './contracts'

const CHARTER = 'engagement.md'
const MAX_ENTITY_EDGES = 64
type Author = 'agent' | 'user'

interface Entry {
  info: MapSource
  text: string
  revision: string
}

interface Relation {
  id: string
  target: string
  text: string
  by: Author
}

function makeEntry(info: MapSource, text: string, version: unknown = null): Entry {
  const revision = createHash('sha256').update(JSON.stringify([info, text, version])).digest('hex')
  return { info, text, revision }
}

function safeText(value: unknown, max: number, multiline = false): value is string {
  return typeof value === 'string' && value.length <= max && value.trim().length > 0 && !hiddenCharIn(value, { multiline })
}

function prefixedId(id: unknown, prefix: string): id is string {
  return isSafeId(id) && id.startsWith(prefix)
}

function author(by: unknown): by is Author {
  return by === 'agent' || by === 'user'
}

function provenance(creator: Author, authors: Iterable<Author>): MapSource['by'] {
  for (const by of authors) if (by !== creator) return 'mixed'
  return creator
}

/** Each lookup or revalidation opens its own view of only the current engagement's stored sources. */
export function openEngagementSources(
  ctx: RuntimeContext,
  current: () => boolean,
  readCharter: () => string | undefined
): MapSources | undefined {
  const projectId = ctx.project.id
  const active = (): boolean => {
    try {
      return current() && ctx.run.kind === 'work' && ctx.run.projectId === projectId && ctx.project.id === projectId &&
        isSafeId(projectId) && !isVirtualProjectId(projectId) && !isTrustRestrictedRun(ctx.run) &&
        projectKindOf(ctx.project) === 'engagement' && ctx.project.folderConfigTrust?.state !== 'untrusted'
    } catch {
      return false
    }
  }

  if (!active()) return
  let partial = false
  const entries = new Map<string, Entry | undefined>()
  const noteIds = new Set<string>()
  const nodes = new Map<string, KnowledgeNode>()
  const relations = new Map<string, Relation[]>()
  const notes = ctx.engagementNotes

  try {
    const charter = readCharter()
    if (charter) {
      if (safeText(charter, ENGAGEMENT_DOCUMENT_MAX_CHARS, true)) {
        entries.set(CHARTER, makeEntry({ title: 'Engagement charter', kind: 'brief' }, charter))
      } else partial = true
    }

    if (!active()) return
    const listed = notes?.list() ?? []
    partial ||= listed.length > ENGAGEMENT_NOTES_MAX
    for (const note of listed.slice(0, ENGAGEMENT_NOTES_MAX)) {
      if (!note?.retired && prefixedId(note?.id, 'note_')) noteIds.add(note.id)
    }

    if (!active()) return
    const graph = ctx.knowledge?.graph()
    if (graph) {
      if (graph.version !== 1 || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return
      partial ||= graph.nodes.length > KNOWLEDGE_NODES_MAX || graph.edges.length > KNOWLEDGE_EDGES_MAX
      for (const node of graph.nodes.slice(0, KNOWLEDGE_NODES_MAX)) {
        if (node?.retired || !prefixedId(node?.id, 'kn_') || nodes.has(node.id) || !author(node.source?.by) ||
          !safeText(node.name, KNOWLEDGE_NAME_MAX_CHARS) || !KNOWLEDGE_KEY_RE.test(node.kind) ||
          !Array.isArray(node.facts)) continue
        partial ||= node.facts.length > KNOWLEDGE_NODE_FACTS_MAX || (node.aliases?.length ?? 0) > KNOWLEDGE_ALIASES_MAX ||
          (node.noteIds?.length ?? 0) > KNOWLEDGE_NODE_NOTES_MAX
        nodes.set(node.id, node)
      }

      const addRelation = (id: string, relation: Relation): void => {
        const adjacent = relations.get(id)
        if (!adjacent) relations.set(id, [relation])
        else if (adjacent.length < MAX_ENTITY_EDGES) adjacent.push(relation)
        else partial = true
      }
      for (const edge of graph.edges.slice(0, KNOWLEDGE_EDGES_MAX)) {
        if (edge?.retired || !prefixedId(edge?.id, 'ke_') || !author(edge.source?.by) ||
          !KNOWLEDGE_KEY_RE.test(edge.relation) || edge.from === edge.to) continue
        const from = nodes.get(edge.from)
        const to = nodes.get(edge.to)
        if (!from || !to) continue
        if (edge.note && !safeText(edge.note, KNOWLEDGE_EDGE_NOTE_MAX_CHARS, true)) {
          partial = true
          continue
        }
        const by = edge.source.by
        const description = `${from.name} — ${edge.relation} → ${to.name}${edge.note ? ` — ${edge.note}` : ''}`
        addRelation(from.id, { id: edge.id, target: to.id, by, text: `Outgoing (${by}): ${description}` })
        addRelation(to.id, { id: edge.id, target: from.id, by, text: `Incoming (${by}): ${description}` })
      }
    }
  } catch {
    return
  }

  function noteEntry(noteId: string): Entry | undefined {
    if (!noteIds.has(noteId)) return
    const id = `note:${noteId}`
    if (entries.has(id)) return entries.get(id)
    let entry: Entry | undefined
    try {
      const note = notes?.read(noteId)
      if (note?.id === noteId && !note.retired && safeText(note.title, ENGAGEMENT_NOTE_TITLE_MAX_CHARS) &&
        safeText(note.text, ENGAGEMENT_NOTE_MAX_CHARS, true) && author(note.source ?? 'user') && author(note.updatedBy ?? 'user')) {
        const creator = note.source ?? 'user'
        const by = provenance(creator, [note.updatedBy ?? creator])
        entry = makeEntry({ title: note.title, kind: 'note', by }, note.text, [note.createdAt, note.updatedAt, creator, note.updatedBy])
      } else if (!note?.retired) partial = true
    } catch {
      partial = true
    }
    entries.set(id, entry)
    return entry
  }

  function entityEntry(node: KnowledgeNode): Entry {
    const lines = [node.name, `Kind: ${node.kind}`]
    const authors = new Set<Author>()
    const links = new Set<string>()
    const version: (string | number | undefined)[] = [node.updatedAt, node.source.by, node.updatedBy?.by]
    if (author(node.updatedBy?.by)) authors.add(node.updatedBy.by)
    const aliases = node.aliases?.slice(0, KNOWLEDGE_ALIASES_MAX).filter((alias) => safeText(alias, KNOWLEDGE_NAME_MAX_CHARS))
    if (aliases?.length) lines.push(`Aliases: ${aliases.join(', ')}`)
    if (safeText(node.summary, KNOWLEDGE_SUMMARY_MAX_CHARS, true)) lines.push(node.summary)
    for (const fact of node.facts.slice(0, KNOWLEDGE_NODE_FACTS_MAX)) {
      if (fact?.retired || !prefixedId(fact?.id, 'kf_') || !author(fact.source?.by) ||
        !safeText(fact.text, KNOWLEDGE_FACT_MAX_CHARS, true)) continue
      authors.add(fact.source.by)
      lines.push(`Fact (${fact.source.by}): ${fact.text}`)
      version.push(fact.id)
    }
    for (const noteId of node.noteIds?.slice(0, KNOWLEDGE_NODE_NOTES_MAX) ?? []) {
      if (links.has(`note:${noteId}`)) continue
      const note = noteEntry(noteId)
      if (!note) continue
      links.add(`note:${noteId}`)
      lines.push(`Linked note: ${note.info.title}`)
    }
    for (const relation of relations.get(node.id) ?? []) {
      authors.add(relation.by)
      links.add(`entity:${relation.target}`)
      lines.push(relation.text)
      version.push(relation.id)
    }
    const by = provenance(node.source.by, authors)
    return makeEntry({ title: node.name, kind: 'entity', by, links: [...links] }, lines.join('\n'), version)
  }

  function get(id: string): Entry | undefined {
    if (!active()) return
    let entry = entries.get(id)
    try {
      if (!entries.has(id) && id.startsWith('note:')) entry = noteEntry(id.slice(5))
      if (!entries.has(id) && id.startsWith('entity:')) {
        const node = nodes.get(id.slice(7))
        if (node) {
          entry = entityEntry(node)
          entries.set(id, entry)
        }
      }
    } catch {
      return
    }
    return active() ? entry : undefined
  }

  if (!active()) return
  return {
    async list() {
      if (!active()) return { files: [], partial: true }
      const files = entries.has(CHARTER) ? [CHARTER] : []
      for (const noteId of noteIds) if (get(`note:${noteId}`)) files.push(`note:${noteId}`)
      for (const nodeId of nodes.keys()) files.push(`entity:${nodeId}`)
      return active() ? { files: files.sort(), partial } : { files: [], partial: true }
    },
    async stamp(id) {
      return get(id)?.revision
    },
    async read(id) {
      const entry = get(id)
      return entry && { text: entry.text, revision: entry.revision }
    },
    info(id) {
      const info = get(id)?.info
      return info && { ...info, ...(info.links ? { links: [...info.links] } : {}) }
    }
  }
}
