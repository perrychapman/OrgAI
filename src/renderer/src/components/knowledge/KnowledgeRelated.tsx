import type { ReactElement, ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Archive, ArchiveRestore, Network, Plus, Trash2 } from 'lucide-react'
import type { KnowledgeGraph, KnowledgeNode } from '@shared/types'
import { normalizeKnowledgeKey } from '@shared/knowledge'
import { keyWords, relatedRows } from '../../lib/knowledge'
import { linkMeta, linkName } from '../../lib/knowledgeBoard'
import { relationCandidates, relationsInUse } from '../../lib/knowledgeList'
import { focusLaterUnlessMoved } from '../../lib/laterFocus'
import { cleanIpcError } from '../../lib/ipcError'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { useConfirm } from '../ui/ConfirmDialog'
import { ContextMenu, MenuButton, useContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { Input } from '../ui/Input'
import { SegmentedControl } from '../ui/SegmentedControl'
import { KindMark } from './KindMark'
import type { KnowledgeWrites } from './knowledgeWrites'

type Direction = 'out' | 'in'

/**
 * "Linked to" in the details card (pages/Knowledge.md section 3): one kit row per recorded relation from `relatedRows`
 * (kind mark, the other item as a button that opens it, "relation · Kind" read from this item's side, the chip
 * "Recorded", and a More actions menu with Retire / Restore and Remove after a confirm), then the inferred rows
 * (`inferred`, KnowledgePossible: always the chip "Inferred", never "Recorded"). The head holds the count, "Show in graph"
 * and "Add a relation" (the inline form: item search with a listbox, relation text with suggestions, direction).
 */
export function KnowledgeRelated({
  node,
  graph,
  showRetired,
  writes,
  inferred,
  inferredCount,
  onSelect,
  onShowInGraph,
  onError,
  announce
}: {
  node: KnowledgeNode
  graph: KnowledgeGraph
  showRetired: boolean
  writes: KnowledgeWrites
  /** The inferred rows (KnowledgePossible), drawn under the recorded ones. */
  inferred?: ReactNode
  /** How many inferred rows there are, for the head's count. */
  inferredCount: number
  onSelect: (id: string) => void
  /** Switch to the graph with this item selected; absent in the Graph view (it is already there). */
  onShowInGraph?: () => void
  onError: (message: string) => void
  announce: (text: string) => void
}): ReactElement {
  const uid = useId()
  const { confirm, dialog } = useConfirm()
  const rows = relatedRows(graph, node.id, showRetired)
  const [adding, setAdding] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const focusAdd = (): void => {
    focusLaterUnlessMoved(() => sectionRef.current?.querySelector<HTMLElement>('[data-testid=knowledge-relation-add]'))
  }
  const run = async (fn: () => Promise<unknown>, done: string): Promise<void> => {
    try {
      await fn()
      announce(done)
    } catch (e) {
      onError(cleanIpcError(e))
    }
  }
  const menu = useContextMenu<string>()
  const menuItems = (edgeId: string): MenuEntry[] => {
    const r = rows.find((x) => x.edge.id === edgeId)
    if (!r) return []
    return [
      {
        id: 'retire',
        label: r.edge.retired ? 'Restore' : 'Retire',
        icon: r.edge.retired ? ArchiveRestore : Archive,
        testId: 'knowledge-relation-retire',
        onSelect: () => {
          const retired = !r.edge.retired
          void run(() => writes.saveEdge({ edgeId: r.edge.id, from: r.edge.from, to: r.edge.to, relation: r.edge.relation, retired }), retired ? 'Retired the relation.' : 'Restored the relation.')
        }
      },
      {
        id: 'remove',
        label: 'Remove',
        icon: Trash2,
        destructive: true,
        testId: 'knowledge-relation-remove',
        onSelect: () => {
          void (async () => {
            if (!(await confirm({ title: 'Remove this relation?', body: 'Agents and you can no longer see it.', confirmLabel: 'Remove', danger: true }))) return
            await run(() => writes.removeEdge(r.edge.id), 'Removed the relation.')
            focusAdd()
          })()
        }
      }
    ]
  }
  const count = rows.filter((r) => !r.edge.retired).length + inferredCount
  return (
    <section ref={sectionRef} className="ui-sect knowledge-sect" aria-labelledby={`${uid}-h`} data-testid="knowledge-related">
      <div className="ui-line">
        <h3 id={`${uid}-h`} className="ui-sect-h">
          Linked to
        </h3>
        <span className="ui-count" data-testid="knowledge-related-count">
          {count}
        </span>
        <span className="knowledge-sect-act">
          {onShowInGraph && (
            <Button size="sm" variant="ghost" icon={Network} testId="knowledge-show-in-graph" onClick={onShowInGraph}>
              Show in graph
            </Button>
          )}
          {!adding && (
            <Button size="sm" variant="ghost" icon={Plus} testId="knowledge-relation-add" onClick={() => setAdding(true)}>
              Add a relation
            </Button>
          )}
        </span>
      </div>
      {count === 0 && !adding && <p className="knowledge-quiet">No links yet.</p>}
      {rows.length > 0 && (
        <ul className="ui-list is-flush knowledge-links" aria-label="Recorded links">
          {rows.map((r) => {
            const other = r.other
            const meta = `${linkMeta(r)}${r.edge.note ? ` · ${r.edge.note}` : ''}`
            const name = other?.name ?? '(removed)'
            return (
              <li key={r.edge.id} className="ui-row knowledge-relation" data-testid="knowledge-relation" data-id={r.edge.id} data-retired={r.edge.retired ? 'true' : 'false'}>
                <span className="ui-row-lead">
                  <KindMark kind={other?.kind ?? 'item'} />
                </span>
                <span className="ui-row-main">
                  {other ? (
                    <button type="button" className="ui-row-title knowledge-row-link" data-testid="knowledge-relation-link" data-target={other.id} title={name} aria-label={linkName(name, r.edge.retired ? `${meta}, retired` : meta, 'Recorded')} onClick={() => onSelect(other.id)}>
                      {name}
                    </button>
                  ) : (
                    <span className="ui-row-title">{name}</span>
                  )}
                  <span className="ui-row-meta knowledge-relation-text" title={meta}>
                    {meta}
                  </span>
                </span>
                <span className="ui-row-end">
                  {r.edge.retired && (
                    <Chip as="span" tone="neutral">
                      Retired
                    </Chip>
                  )}
                  <Chip as="span" tone="neutral" data-testid="knowledge-link-how">
                    Recorded
                  </Chip>
                  <MenuButton control={menu} target={r.edge.id} label={`More actions for ${r.text}`} testId="knowledge-relation-more" fallbackFocus={() => sectionRef.current?.querySelector<HTMLElement>('[data-testid=knowledge-relation-add]') ?? null} />
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {inferred}
      {adding && (
        <AddRelationForm
          node={node}
          graph={graph}
          writes={writes}
          onDone={(saved) => {
            setAdding(false)
            if (saved) announce(`Saved ${node.name}.`)
            focusAdd()
          }}
        />
      )}
      <ContextMenu
        control={menu}
        label={(edgeId) => {
          const r = rows.find((x) => x.edge.id === edgeId)
          return r ? `Actions for ${r.text}` : 'Actions for the relation'
        }}
        items={menuItems}
        testId="knowledge-relation-menu"
      />
      {dialog}
    </section>
  )
}

function AddRelationForm({ node, graph, writes, onDone }: { node: KnowledgeNode; graph: KnowledgeGraph; writes: KnowledgeWrites; onDone: (saved: boolean) => void }): ReactElement {
  const uid = useId()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<KnowledgeNode | null>(null)
  const [active, setActive] = useState(0)
  const [relation, setRelation] = useState('')
  const [direction, setDirection] = useState<Direction>('out')
  const [itemError, setItemError] = useState<string | null>(null)
  const [relationError, setRelationError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const candidates = picked ? [] : relationCandidates(graph.nodes, query, node.id)
  const relations = relationsInUse(graph.edges)
  useEffect(() => {
    document.getElementById(`${uid}-item`)?.focus()
  }, [uid])
  useEffect(() => {
    setActive(0)
  }, [query])
  const pick = (n: KnowledgeNode): void => {
    setPicked(n)
    setQuery(n.name)
    setItemError(null)
    document.getElementById(`${uid}-rel`)?.focus()
  }
  const save = async (): Promise<void> => {
    let bad = false
    if (!picked) {
      setItemError('Pick an item from the list.')
      bad = true
    }
    const key = normalizeKnowledgeKey(relation)
    if (!key) {
      setRelationError('Use letters, digits, spaces and hyphens, at most 40 characters.')
      bad = true
    }
    if (bad || !picked || !key) {
      document.getElementById(!picked ? `${uid}-item` : `${uid}-rel`)?.focus()
      return
    }
    setSaving(true)
    try {
      await writes.saveEdge(direction === 'out' ? { from: node.id, to: picked.id, relation: key } : { from: picked.id, to: node.id, relation: key })
      onDone(true)
    } catch (e) {
      setSaving(false)
      setRelationError(cleanIpcError(e))
      document.getElementById(`${uid}-rel`)?.focus()
    }
  }
  const listId = `${uid}-list`
  const optId = (n: KnowledgeNode): string => `${uid}-opt-${n.id}`
  return (
    <form
      className="knowledge-form"
      data-testid="knowledge-relation-form"
      aria-label="Add a relation"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onDone(false)
        }
      }}
    >
      <div className="field knowledge-field">
        <label htmlFor={`${uid}-item`}>Item</label>
        <Input
          id={`${uid}-item`}
          value={query}
          role="combobox"
          aria-expanded={candidates.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={candidates[active] ? optId(candidates[active]) : undefined}
          invalid={!!itemError}
          aria-describedby={itemError ? `${uid}-item-err` : undefined}
          placeholder="Name or alias"
          autoComplete="off"
          spellCheck={false}
          data-testid="knowledge-relation-search"
          onChange={(v) => {
            setQuery(v)
            setPicked(null)
            setItemError(null)
          }}
          onKeyDown={(e) => {
            if (candidates.length === 0) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((a) => (a + 1) % candidates.length)
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((a) => (a - 1 + candidates.length) % candidates.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              const n = candidates[active]
              if (n) pick(n)
            }
          }}
        />
        {candidates.length > 0 && (
          <ul id={listId} role="listbox" aria-label="Matching items" className="knowledge-picker" data-testid="knowledge-relation-options">
            {candidates.map((n, i) => (
              <li
                key={n.id}
                id={optId(n)}
                role="option"
                aria-selected={i === active}
                className="knowledge-picker-opt"
                data-testid="knowledge-relation-option"
                data-id={n.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(n)}
              >
                <span className="knowledge-picker-name">{n.name}</span>
                <span className="knowledge-picker-kind">{keyWords(n.kind)}</span>
              </li>
            ))}
          </ul>
        )}
        {itemError && (
          <span id={`${uid}-item-err`} className="field-msg error knowledge-field-error" role="alert" data-testid="knowledge-field-error">
            {itemError}
          </span>
        )}
      </div>
      <div className="field knowledge-field">
        <label htmlFor={`${uid}-rel`}>Relation</label>
        <Input
          id={`${uid}-rel`}
          value={relation}
          list={relations.length ? `${uid}-rels` : undefined}
          invalid={!!relationError}
          aria-describedby={relationError ? `${uid}-rel-err` : undefined}
          placeholder="works at"
          autoComplete="off"
          spellCheck={false}
          data-testid="knowledge-relation-text"
          onChange={(v) => {
            setRelation(v)
            setRelationError(null)
          }}
        />
        {relations.length > 0 && (
          <datalist id={`${uid}-rels`}>
            {relations.map((r) => (
              <option key={r} value={keyWords(r)} />
            ))}
          </datalist>
        )}
        {relationError && (
          <span id={`${uid}-rel-err`} className="field-msg error knowledge-field-error" role="alert" data-testid="knowledge-field-error">
            {relationError}
          </span>
        )}
      </div>
      <div className="field knowledge-field" data-testid="knowledge-relation-direction">
        <span className="field-label">Direction</span>
        <SegmentedControl<Direction>
          label="Direction"
          value={direction}
          options={[
            { value: 'out', label: 'This item → other' },
            { value: 'in', label: 'Other → this item' }
          ]}
          onChange={setDirection}
        />
      </div>
      <div className="ui-line">
        <Button type="submit" variant="primary" size="sm" loading={saving} testId="knowledge-relation-save">
          Save
        </Button>
        <Button size="sm" testId="knowledge-relation-cancel" onClick={() => onDone(false)}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
