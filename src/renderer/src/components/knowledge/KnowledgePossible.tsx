import type { ReactElement } from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KnowledgeGraph, KnowledgeNode } from '@shared/types'
import { keyWords } from '../../lib/knowledge'
import { linkName } from '../../lib/knowledgeBoard'
import { relationsInUse } from '../../lib/knowledgeList'
import { cleanIpcError } from '../../lib/ipcError'
import { POSSIBLE_LOAD_FAILED, POSSIBLE_QUIET, POSSIBLE_VISIBLE, POSSIBLE_WORD_PLACEHOLDER, confirmWord, dismissLabel, initialWord, linkedStatus, moreLabel, rowAfterRemoval, whyText } from '../../lib/knowledgePossible'
import type { PossibleRow } from '../../lib/knowledgePossible'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Disclosure } from '../ui/Disclosure'
import { Input } from '../ui/Input'
import { KindMark } from './KindMark'
import type { KnowledgeWrites } from './knowledgeWrites'

const ADD_RELATION = '[data-testid=knowledge-relation-add]'

/**
 * The inferred rows of "Linked to" (pages/Knowledge.md section 3; docs/design/knowledge-graph-2.md section 2.2): links
 * OrgAI derived from the text, on a live item. Each row is a kit row with the chip "Inferred" (never "Recorded"), the
 * other item as a button that opens it and the why as its meta line; "Review this link" (the kit Disclosure) opens the
 * editable relation word, Confirm (an ordinary user relation) and Dismiss. Suggestions are never facts; all text is rendered as text.
 */
export function KnowledgePossible({
  node,
  graph,
  rows,
  failed,
  partialNote,
  writes,
  onSelect,
  onRetry,
  onDismiss,
  announce
}: {
  node: KnowledgeNode
  graph: KnowledgeGraph
  /** `possibleRows` for this item (computed by the card, which also counts them in the head). */
  rows: readonly PossibleRow[]
  failed: boolean
  /** The matcher stopped at its budget: the honest line, else null. */
  partialNote: string | null
  writes: KnowledgeWrites
  onSelect: (id: string) => void
  onRetry: () => void
  onDismiss: (linkId: string) => Promise<void>
  announce: (text: string) => void
}): ReactElement | null {
  const uid = useId()
  const sectionRef = useRef<HTMLDivElement>(null)
  /** A row by its link id, compared as data (no selector is built from an id). */
  const rowEl = (id: string | null | undefined): HTMLElement | undefined =>
    id ? Array.from(sectionRef.current?.querySelectorAll<HTMLElement>('[data-testid=knowledge-possible-row]') ?? []).find((el) => el.dataset.link === id) : undefined
  const [expanded, setExpanded] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [words, setWords] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const relations = useMemo(() => relationsInUse(graph.edges), [graph.edges])
  const shown = expanded ? rows : rows.slice(0, POSSIBLE_VISIBLE)

  // The page's one status region says it (knowledge-graph-2.md section 1.8); the inline error stays described on its field.
  useEffect(() => {
    if (failed) announce(POSSIBLE_LOAD_FAILED)
  }, [failed, announce])

  // Another item: a fresh list.
  useEffect(() => {
    setExpanded(false)
    setOpen(new Set())
    setWords({})
    setErrors({})
    setBusy(null)
    tracked.current = null
  }, [node.id])

  // Focus rule: the row that had focus left the list (confirmed, dismissed, or a push removed it) and focus fell to the
  // page: the next row's Review (or Confirm when it is open), else "Add a relation".
  const tracked = useRef<{ id: string; order: string[] } | null>(null)
  const orderRef = useRef<string[]>([])
  orderRef.current = rows.map((r) => r.link.id)
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    const t = tracked.current
    if (!t || rows.some((r) => r.link.id === t.id)) return
    tracked.current = null
    const a = document.activeElement
    // Focus elsewhere on the page stays there, also when the section itself just went away (its last row was removed).
    if (a && a !== document.body && !sectionRef.current?.contains(a)) return
    const next = rowAfterRemoval(t.order, rows.map((r) => r.link.id), t.id)
    requestAnimationFrame(() => {
      const target = next ? (openRef.current.has(next) ? 'knowledge-possible-confirm' : 'knowledge-possible-review') : null
      const el = (target ? rowEl(next)?.querySelector<HTMLElement>(`[data-testid=${target}]`) : null) ?? document.querySelector<HTMLElement>(ADD_RELATION)
      el?.focus()
    })
  }, [rows])

  if (rows.length === 0) return failed ? <FailedLoad onRetry={onRetry} /> : null

  const wordOf = (r: PossibleRow): string => words[r.link.id] ?? initialWord(r.link)
  const wordField = (id: string): HTMLElement | null | undefined => rowEl(id)?.querySelector<HTMLElement>('[data-testid=knowledge-possible-word]')
  const toggle = (id: string): void => {
    setOpen((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const confirm = async (r: PossibleRow): Promise<void> => {
    const id = r.link.id
    const word = wordOf(r)
    const checked = confirmWord(word)
    if ('error' in checked) {
      setErrors((e) => ({ ...e, [id]: checked.error }))
      wordField(id)?.focus()
      return
    }
    setBusy(id)
    try {
      await writes.saveEdge({ from: r.link.from, to: r.link.to, relation: checked.key })
      announce(linkedStatus(r.from.name, keyWords(checked.key), r.to.name))
    } catch (e) {
      setErrors((m) => ({ ...m, [id]: cleanIpcError(e) }))
      requestAnimationFrame(() => wordField(id)?.focus())
    } finally {
      setBusy(null)
    }
  }
  const dismiss = async (r: PossibleRow): Promise<void> => {
    setBusy(r.link.id)
    try {
      await onDismiss(r.link.id)
      announce('Dismissed.')
    } catch (e) {
      setErrors((m) => ({ ...m, [r.link.id]: cleanIpcError(e) }))
    } finally {
      setBusy(null)
    }
  }
  const hidden = rows.length - shown.length

  return (
    <div ref={sectionRef} className="knowledge-possible" role="group" aria-label="Inferred links" data-testid="knowledge-possible">
      {failed && (
        <p className="knowledge-quiet" data-testid="knowledge-possible-error-load">
          {POSSIBLE_LOAD_FAILED}{' '}
          <Button size="sm" variant="link" testId="knowledge-possible-retry" onClick={onRetry}>
            Retry
          </Button>
        </p>
      )}
      <p className="knowledge-quiet">{POSSIBLE_QUIET}</p>
      {partialNote && (
        <p className="knowledge-quiet" data-testid="knowledge-possible-partial">
          {partialNote}
        </p>
      )}
      <ul className="ui-list is-flush knowledge-links">
        {shown.map((r) => {
          const id = r.link.id
          const err = errors[id]
          const why = whyText(r.why, r.other.name)
          const isOpen = open.has(id)
          const word = wordOf(r)
          return (
            <li
              key={id}
              className="ui-row knowledge-possible-row"
              data-testid="knowledge-possible-row"
              data-link={id}
              data-basis={r.link.basis}
              onFocus={() => (tracked.current = { id, order: orderRef.current })}
              onBlur={(e) => {
                // Moving to another control ends the focus rule for this row; a blur with no target (a button going busy, a row going away) keeps it.
                if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) tracked.current = null
              }}
            >
              <span className="ui-row-lead">
                <KindMark kind={r.other.kind} />
              </span>
              <span className="ui-row-main">
                <button type="button" className="ui-row-title knowledge-row-link" data-testid="knowledge-possible-other" data-target={r.other.id} title={r.other.name} aria-label={linkName(r.other.name, why, 'Inferred')} onClick={() => onSelect(r.other.id)}>
                  {r.other.name}
                </button>
                <span className="ui-row-meta" data-testid="knowledge-possible-why" title={why}>
                  {why}
                </span>
              </span>
              <span className="ui-row-end">
                <Chip as="span" tone="neutral" data-testid="knowledge-link-how">
                  Inferred
                </Chip>
              </span>
              <div className="knowledge-possible-review">
                <Disclosure label={`Review the link with ${r.other.name}`} open={isOpen} onToggle={() => toggle(id)} headTestId="knowledge-possible-review">
                <form
                  className="knowledge-possible-form"
                  aria-label={`Inferred link with ${r.other.name}`}
                  onSubmit={(e) => {
                    e.preventDefault()
                    void confirm(r)
                  }}
                >
                  <div className="knowledge-possible-statement">
                    <span className="knowledge-possible-name">{r.from.name}</span>
                    <label htmlFor={`${uid}-w-${id}`} className="sr-only">
                      Relation
                    </label>
                    <Input
                      id={`${uid}-w-${id}`}
                      value={word}
                      list={relations.length ? `${uid}-rels` : undefined}
                      invalid={!!err}
                      aria-describedby={err ? `${uid}-e-${id}` : undefined}
                      placeholder={POSSIBLE_WORD_PLACEHOLDER}
                      autoComplete="off"
                      spellCheck={false}
                      data-testid="knowledge-possible-word"
                      onChange={(v) => {
                        setWords((w) => ({ ...w, [id]: v }))
                        if (err) setErrors((m) => ({ ...m, [id]: '' }))
                      }}
                    />
                    <span className="knowledge-possible-name">{r.to.name}</span>
                  </div>
                  {err && (
                    <span id={`${uid}-e-${id}`} className="field-msg error knowledge-field-error" data-testid="knowledge-possible-error">
                      {err}
                    </span>
                  )}
                  <div className="ui-line">
                    <Button type="submit" size="sm" loading={busy === id} testId="knowledge-possible-confirm">
                      Confirm
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy === id} ariaLabel={dismissLabel(r.other.name)} testId="knowledge-possible-dismiss" onClick={() => void dismiss(r)}>
                      Dismiss
                    </Button>
                  </div>
                </form>
                </Disclosure>
              </div>
            </li>
          )
        })}
      </ul>
      {relations.length > 0 && (
        <datalist id={`${uid}-rels`}>
          {relations.map((rel) => (
            <option key={rel} value={keyWords(rel)} />
          ))}
        </datalist>
      )}
      {hidden > 0 && (
        <div className="ui-line">
          <Button
            size="sm"
            variant="ghost"
            testId="knowledge-possible-more"
            onClick={() => {
              const first = rows[POSSIBLE_VISIBLE]?.link.id
              setExpanded(true)
              requestAnimationFrame(() => requestAnimationFrame(() => rowEl(first)?.querySelector<HTMLElement>('[data-testid=knowledge-possible-review]')?.focus()))
            }}
          >
            {moreLabel(hidden)}
          </Button>
        </div>
      )}
    </div>
  )
}

function FailedLoad({ onRetry }: { onRetry: () => void }): ReactElement {
  return (
    <div className="knowledge-possible" role="group" aria-label="Inferred links" data-testid="knowledge-possible">
      <p className="knowledge-quiet" data-testid="knowledge-possible-error-load">
        {POSSIBLE_LOAD_FAILED}{' '}
        <Button size="sm" variant="link" testId="knowledge-possible-retry" onClick={onRetry}>
          Retry
        </Button>
      </p>
    </div>
  )
}
