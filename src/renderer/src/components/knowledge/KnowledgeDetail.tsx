import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { EngagementNote, KnowledgeGraph, KnowledgeInferredLink, KnowledgeNode } from '@shared/types'
import { KNOWLEDGE_NAME_MAX_CHARS, KNOWLEDGE_SUMMARY_MAX_CHARS } from '@shared/types'
import { normalizeKnowledgeKey } from '@shared/knowledge'
import type { KnowledgeItem, RunFacts } from '../../lib/knowledge'
import { historyLines, itemKind, itemRetired, keyWords, kindLabel, splitHistoryLine } from '../../lib/knowledge'
import { provenanceFacts } from '../../lib/knowledgeBoard'
import { aliasesText, kindsInUse, parseAliases } from '../../lib/knowledgeList'
import { possibleRows } from '../../lib/knowledgePossible'
import { cleanIpcError } from '../../lib/ipcError'
import { formatFullDateTime } from '../../lib/dates'
import { Button } from '../ui/Button'
import { cardClass } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Input } from '../ui/Input'
import { InlineField } from './InlineField'
import { KindMark } from './KindMark'
import { KnowledgeFacts } from './KnowledgeFacts'
import { KnowledgeNotesLinks } from './KnowledgeNotesLinks'
import { KnowledgePossible } from './KnowledgePossible'
import { KnowledgeRelated } from './KnowledgeRelated'
import type { KnowledgeWrites } from './knowledgeWrites'

export const DETAIL_HEADING_ID = 'knowledge-detail-heading'

/** What the card shows: an item, the inline "Add an item" form, or nothing. */
export type DetailMode = { kind: 'item'; item: KnowledgeItem } | { kind: 'create' } | { kind: 'empty' }

/**
 * The details card (pages/Knowledge.md section 3, both views): a kit card whose head holds the kind mark, the kind and
 * "Edit" and "Retire" (or "Restore"); a body that scrolls by itself with the name (the focus target), the full text, the
 * provenance strip, Facts, "Linked to" (recorded and inferred), Notes and History, and "Delete…" at its foot. A note
 * shows its title, excerpt and size; its "Edit" opens the note dialog. Agent items are read-only until a field is
 * activated; "Recorded by" is never overwritten (main keeps `source`). Every write goes through `writes`.
 */
export function KnowledgeDetail({
  mode,
  graph,
  notes,
  runs,
  now,
  showRetired,
  writes,
  onSelect,
  onOpenRun,
  onEditNote,
  onRetire,
  onDelete,
  onCreated,
  onCancelCreate,
  onEscape,
  onError,
  announce,
  onShowInGraph,
  inferredLinks,
  inferredFailed,
  inferredPartialNote,
  onRetryInferred,
  onDismissLink
}: {
  mode: DetailMode
  graph: KnowledgeGraph
  notes: readonly EngagementNote[]
  runs: RunFacts
  /** The page's minute clock (the Added fact). */
  now: number
  showRetired: boolean
  writes: KnowledgeWrites
  /** Select (and show) another item: a relation's neighbour, a linked note. */
  onSelect: (id: string) => void
  onOpenRun: (runId: string) => void
  onEditNote: (noteId: string) => void
  onRetire: (item: KnowledgeItem, retired: boolean) => void
  onDelete: (item: KnowledgeItem) => void
  onCreated: (node: KnowledgeNode) => void
  onCancelCreate: () => void
  /** Esc on the heading: back to the row or node. */
  onEscape: () => void
  onError: (message: string) => void
  announce: (text: string) => void
  /** "Show in graph" for a node, from the List view only. */
  onShowInGraph?: (id: string) => void
  /** The inferred rows: the latest inferred links (null before the first answer), whether the read failed, Retry and Dismiss. */
  inferredLinks: readonly KnowledgeInferredLink[] | null
  inferredFailed: boolean
  inferredPartialNote: string | null
  onRetryInferred: () => void
  onDismissLink: (linkId: string) => Promise<void>
}): ReactElement {
  // The body swaps (motion-view: fade + 4px rise) when the user selects another item, never on first show or when the same item updates.
  const bodyKey = mode.kind === 'item' ? mode.item.id : mode.kind
  const lastBody = useRef(bodyKey)
  const swapFor = useRef<string | null>(null)
  if (lastBody.current !== bodyKey) {
    lastBody.current = bodyKey
    swapFor.current = bodyKey
  }
  const bodyClass = swapFor.current === bodyKey ? 'knowledge-detail-body motion-view' : 'knowledge-detail-body'
  // "Edit" on a node opens its name for editing (the other fields keep their own in-place edit).
  const [editTick, setEditTick] = useState(0)
  useEffect(() => setEditTick(0), [bodyKey])
  const onHeadingKey = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key === 'Escape' && e.target === e.currentTarget) {
      e.preventDefault()
      onEscape()
    }
  }
  const card = (head: ReactNode, body: ReactNode, bodyAttrs: { id?: string } = {}): ReactElement => (
    <section className={cardClass(undefined, 'knowledge-detail')} aria-label="Item details" data-testid="knowledge-detail">
      <div className="ui-card-h knowledge-detail-h">{head}</div>
      <div key={bodyKey} className={bodyClass} data-testid="knowledge-detail-body" data-id={bodyAttrs.id} id="knowledge-detail-body" tabIndex={-1}>
        {body}
      </div>
    </section>
  )

  if (mode.kind === 'empty') {
    return card(
      <span className="ui-label">Details</span>,
      <p className="knowledge-quiet" data-testid="knowledge-detail-empty">
        Select an item.
      </p>
    )
  }
  if (mode.kind === 'create') {
    return card(
      <span className="ui-label">New item</span>,
      <>
        <h2 id={DETAIL_HEADING_ID} className="knowledge-detail-name" data-testid="knowledge-detail-name" tabIndex={-1} onKeyDown={onHeadingKey}>
          New item
        </h2>
        <CreateForm graph={graph} writes={writes} onCreated={onCreated} onCancel={onCancelCreate} />
      </>,
      { id: 'new' }
    )
  }
  const item = mode.item
  const retired = itemRetired(item)
  const kind = itemKind(item)
  const head = (
    <>
      <KindMark kind={kind} />
      <span className="ui-label" data-testid="knowledge-detail-kind">
        {kindLabel(kind)}
      </span>
      {retired && (
        <Chip as="span" tone="neutral">
          Retired
        </Chip>
      )}
      <span className="knowledge-detail-act">
        {item.type === 'note' ? (
          <Button size="sm" testId="knowledge-note-edit" ariaLabel="Edit note" onClick={() => onEditNote(item.note.id)}>
            Edit
          </Button>
        ) : (
          <Button size="sm" testId="knowledge-edit" onClick={() => setEditTick((n) => n + 1)}>
            Edit
          </Button>
        )}
        {retired ? (
          <Button size="sm" variant="ghost" testId="knowledge-restore" onClick={() => onRetire(item, false)}>
            Restore
          </Button>
        ) : (
          <Button size="sm" variant="ghost" testId="knowledge-retire" onClick={() => onRetire(item, true)}>
            Retire
          </Button>
        )}
      </span>
    </>
  )
  const facts = (
    <dl className="ui-facts knowledge-prov" data-testid="knowledge-detail-prov">
      {provenanceFacts(item, runs, now, formatFullDateTime).map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd title={f.title}>{f.value}</dd>
        </div>
      ))}
    </dl>
  )
  const history = (
    <section className="ui-sect knowledge-sect" aria-labelledby="knowledge-history-h" data-testid="knowledge-history">
      <h3 id="knowledge-history-h" className="ui-sect-h">
        History
      </h3>
      <ul className="ui-list is-flush knowledge-links">
        {historyLines(item, runs).map((line, i) => {
          const split = splitHistoryLine(line, runs)
          return (
            <li key={i} className="ui-row">
              <p className="knowledge-history-line" data-testid="knowledge-history-line" title={formatFullDateTime(line.at) || undefined}>
                {split ? (
                  <>
                    {split.before}
                    <Button size="sm" variant="link" testId="knowledge-history-run" onClick={() => line.runId && onOpenRun(line.runId)}>
                      {split.link}
                    </Button>
                    {split.after}
                  </>
                ) : (
                  line.text
                )}
              </p>
            </li>
          )
        })}
      </ul>
    </section>
  )
  const foot = (
    <div className="knowledge-detail-foot">
      <Button size="sm" variant="danger" icon={Trash2} testId="knowledge-delete" onClick={() => onDelete(item)}>
        Delete…
      </Button>
    </div>
  )

  if (item.type === 'note') {
    const note = item.note
    return card(
      head,
      <>
        <div className="knowledge-detail-top">
          <h2 id={DETAIL_HEADING_ID} className="knowledge-detail-name" data-testid="knowledge-detail-name" tabIndex={-1} onKeyDown={onHeadingKey}>
            {note.title}
          </h2>
          {note.excerpt && <p className="knowledge-detail-text">{note.excerpt}</p>}
          <p className="knowledge-quiet">
            {note.chars.toLocaleString()} {note.chars === 1 ? 'character' : 'characters'}
          </p>
        </div>
        {facts}
        {history}
        {foot}
      </>,
      { id: item.id }
    )
  }

  const node = item.node
  const patch = async (fields: Partial<Parameters<KnowledgeWrites['saveNode']>[0]>): Promise<string | null> => {
    try {
      await writes.saveNode({ nodeId: node.id, kind: node.kind, name: node.name, ...fields })
      return null
    } catch (e) {
      return cleanIpcError(e)
    }
  }
  const saved = async (fields: Partial<Parameters<KnowledgeWrites['saveNode']>[0]>): Promise<string | null> => {
    const problem = await patch(fields)
    if (!problem) announce(`Saved ${node.name}.`)
    return problem
  }
  const kinds = kindsInUse(graph.nodes)
  const inferredRows = node.retired ? [] : possibleRows(inferredLinks ?? [], node.id, graph.nodes, graph.edges)
  return card(
    head,
    <>
      <div className="knowledge-detail-top">
        <h2 id={DETAIL_HEADING_ID} className="knowledge-detail-name" data-testid="knowledge-detail-name" tabIndex={-1} onKeyDown={onHeadingKey}>
          <InlineField
            label="Edit name"
            value={node.name}
            maxLength={KNOWLEDGE_NAME_MAX_CHARS}
            inputTestId="knowledge-name-input"
            restTestId="knowledge-name"
            startEditing={editTick}
            onSave={(v) => (v ? saved({ name: v }) : Promise.resolve('Give the item a name.'))}
          />
        </h2>
        <div className="knowledge-detail-text">
          <InlineField label="Edit summary" value={node.summary ?? ''} placeholder="Add a summary" multiline rows={3} maxLength={KNOWLEDGE_SUMMARY_MAX_CHARS} inputTestId="knowledge-summary-input" restTestId="knowledge-summary" className="knowledge-summary" onSave={(v) => saved({ summary: v })} />
        </div>
        <dl className="knowledge-detail-fields">
          <div>
            <dt>Kind</dt>
            <dd>
              <InlineField
                label="Edit kind"
                value={node.kind}
                display={kindLabel(node.kind)}
                options={kinds}
                inputTestId="knowledge-kind-input"
                restTestId="knowledge-kind"
                onSave={(v) => {
                  const key = normalizeKnowledgeKey(v)
                  if (!key) return Promise.resolve('Use letters, digits, spaces and hyphens, at most 40 characters.')
                  return key === node.kind ? Promise.resolve(null) : saved({ kind: key })
                }}
              />
            </dd>
          </div>
          <div>
            <dt>Aliases</dt>
            <dd>
              <InlineField label="Edit aliases" value={aliasesText(node.aliases)} placeholder="Add aliases, comma-separated" inputTestId="knowledge-aliases-input" restTestId="knowledge-aliases" onSave={(v) => saved({ aliases: parseAliases(v) })} />
            </dd>
          </div>
        </dl>
      </div>
      {facts}
      <KnowledgeFacts node={node} showRetired={showRetired} onSave={(f) => patch({ facts: f })} announce={announce} />
      <KnowledgeRelated
        node={node}
        graph={graph}
        showRetired={showRetired}
        writes={writes}
        inferredCount={inferredRows.length}
        inferred={
          !node.retired && (
            <KnowledgePossible node={node} graph={graph} rows={inferredRows} failed={inferredFailed} partialNote={inferredPartialNote} writes={writes} onSelect={onSelect} onRetry={onRetryInferred} onDismiss={onDismissLink} announce={announce} />
          )
        }
        onSelect={onSelect}
        onShowInGraph={onShowInGraph && (!node.retired || showRetired) ? () => onShowInGraph(node.id) : undefined}
        onError={onError}
        announce={announce}
      />
      <KnowledgeNotesLinks node={node} notes={notes} onOpenNote={onSelect} onSaveNoteIds={(noteIds) => patch({ noteIds })} announce={announce} />
      {history}
      {foot}
    </>,
    { id: item.id }
  )
}

/** The inline "Add an item" form: name and kind, saved through saveNode without a nodeId. */
function CreateForm({ graph, writes, onCreated, onCancel }: { graph: KnowledgeGraph; writes: KnowledgeWrites; onCreated: (node: KnowledgeNode) => void; onCancel: () => void }): ReactElement {
  const uid = useId()
  const [name, setName] = useState('')
  const [kind, setKind] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [kindError, setKindError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const kinds = kindsInUse(graph.nodes)
  useEffect(() => {
    document.getElementById(`${uid}-name`)?.focus()
  }, [uid])
  const save = async (): Promise<void> => {
    const n = name.replace(/\s+/g, ' ').trim()
    const key = normalizeKnowledgeKey(kind)
    if (!n) {
      setNameError('Give the item a name.')
      document.getElementById(`${uid}-name`)?.focus()
      return
    }
    if (!key) {
      setKindError('Use letters, digits, spaces and hyphens, at most 40 characters.')
      document.getElementById(`${uid}-kind`)?.focus()
      return
    }
    setSaving(true)
    try {
      onCreated(await writes.saveNode({ kind: key, name: n }))
    } catch (e) {
      setSaving(false)
      setNameError(cleanIpcError(e))
      document.getElementById(`${uid}-name`)?.focus()
    }
  }
  return (
    <form
      className="knowledge-form"
      data-testid="knowledge-create"
      aria-label="Add an item"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          onCancel()
        }
      }}
    >
      <div className="field knowledge-field">
        <label htmlFor={`${uid}-name`}>Name</label>
        <Input
          id={`${uid}-name`}
          value={name}
          maxLength={KNOWLEDGE_NAME_MAX_CHARS}
          invalid={!!nameError}
          aria-describedby={nameError ? `${uid}-name-err` : undefined}
          autoComplete="off"
          data-testid="knowledge-name-input"
          onChange={(v) => {
            setName(v)
            setNameError(null)
          }}
        />
        {nameError && (
          <span id={`${uid}-name-err`} className="field-msg error knowledge-field-error" role="alert" data-testid="knowledge-field-error">
            {nameError}
          </span>
        )}
      </div>
      <div className="field knowledge-field">
        <label htmlFor={`${uid}-kind`}>Kind</label>
        <Input
          id={`${uid}-kind`}
          value={kind}
          list={`${uid}-kinds`}
          invalid={!!kindError}
          aria-describedby={kindError ? `${uid}-kind-err` : undefined}
          placeholder="person, organisation, system…"
          autoComplete="off"
          spellCheck={false}
          data-testid="knowledge-kind-input"
          onChange={(v) => {
            setKind(v)
            setKindError(null)
          }}
        />
        <datalist id={`${uid}-kinds`}>
          {kinds.map((k) => (
            <option key={k} value={keyWords(k)} />
          ))}
        </datalist>
        {kindError && (
          <span id={`${uid}-kind-err`} className="field-msg error knowledge-field-error" role="alert" data-testid="knowledge-field-error">
            {kindError}
          </span>
        )}
      </div>
      <div className="ui-line">
        <Button type="submit" variant="primary" size="sm" loading={saving} testId="knowledge-create-save">
          Save
        </Button>
        <Button size="sm" testId="knowledge-create-cancel" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
