import type { ReactElement } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Archive, ArchiveRestore, Plus, Trash2 } from 'lucide-react'
import type { KnowledgeFact, KnowledgeFactInput, KnowledgeNode } from '@shared/types'
import { KNOWLEDGE_FACT_MAX_CHARS, KNOWLEDGE_NODE_FACTS_MAX } from '@shared/types'
import { factsInOrder } from '../../lib/knowledge'
import { withFactRetired, withFactText, withNewFact, withoutFact } from '../../lib/knowledgeList'
import { focusLaterUnlessMoved } from '../../lib/laterFocus'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { ContextMenu, MenuButton, useContextMenu, type ContextMenuControl, type MenuEntry } from '../ui/ContextMenu'
import { Input } from '../ui/Input'

/**
 * The Facts section of the details card (pages/Knowledge.md section 3, "Not designed: keep"): one always-editable
 * `Input` per fact (save on blur and Enter, Esc restores), a per-row More actions menu (the shared ContextMenu: Retire /
 * Restore, Remove), and "Add a fact" in the section head (an empty new input is dropped on blur). Every save sends the
 * full fact list with ids.
 */
export function KnowledgeFacts({
  node,
  showRetired,
  onSave,
  announce
}: {
  node: KnowledgeNode
  showRetired: boolean
  /** Saves the full fact list; resolves to the refusal message or null. */
  onSave: (facts: KnowledgeFactInput[]) => Promise<string | null>
  announce: (text: string) => void
}): ReactElement {
  const uid = useId()
  const facts = factsInOrder(node.facts, showRetired)
  const [adding, setAdding] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const full = node.facts.length >= KNOWLEDGE_NODE_FACTS_MAX
  /** Focus "Add a fact" (after a save, Esc or a removal that unmounted the focused row). */
  const focusAdd = (): void => {
    focusLaterUnlessMoved(() => sectionRef.current?.querySelector<HTMLElement>('[data-testid=knowledge-fact-add]'))
  }
  // One shared row menu for the section; its target is the fact id.
  const menu = useContextMenu<string>()
  const [menuError, setMenuError] = useState<string | null>(null)
  const act = async (facts: KnowledgeFactInput[], done: string, removed = false): Promise<void> => {
    const problem = await onSave(facts)
    if (problem) setMenuError(problem)
    else {
      setMenuError(null)
      announce(done)
      if (removed) focusAdd()
    }
  }
  const menuItems = (id: string): MenuEntry[] => {
    const fact = node.facts.find((f) => f.id === id)
    if (!fact) return []
    return [
      { id: 'retire', label: fact.retired ? 'Restore' : 'Retire', icon: fact.retired ? ArchiveRestore : Archive, testId: 'knowledge-fact-retire', onSelect: () => void act(withFactRetired(node.facts, fact.id, !fact.retired), fact.retired ? 'Restored the fact.' : 'Retired the fact.') },
      { id: 'remove', label: 'Remove', icon: Trash2, destructive: true, testId: 'knowledge-fact-remove', onSelect: () => void act(withoutFact(node.facts, fact.id), 'Removed the fact.', true) }
    ]
  }
  const live = node.facts.filter((f) => !f.retired).length
  return (
    <section ref={sectionRef} className="ui-sect knowledge-sect" aria-labelledby={`${uid}-h`} data-testid="knowledge-facts">
      <div className="ui-line">
        <h3 id={`${uid}-h`} className="ui-sect-h">
          Facts
        </h3>
        <span className="ui-count">{live}</span>
        <span className="knowledge-sect-act">
          <Button size="sm" variant="ghost" icon={Plus} testId="knowledge-fact-add" disabled={full || adding} onClick={() => setAdding(true)}>
            Add a fact
          </Button>
        </span>
      </div>
      {full && <p className="knowledge-quiet">{KNOWLEDGE_NODE_FACTS_MAX} facts is the most an item can keep.</p>}
      {facts.length === 0 && !adding && <p className="knowledge-quiet">No facts yet.</p>}
      {menuError && (
        <p className="field-msg error knowledge-field-error" role="alert" data-testid="knowledge-field-error">
          {menuError}
        </p>
      )}
      <ul className="knowledge-fact-list">
        {facts.map((f, i) => (
          <FactRow key={f.id} fact={f} index={i + 1} node={node} onSave={onSave} announce={announce} menu={menu} />
        ))}
        {adding && (
          <li className="knowledge-fact" data-testid="knowledge-fact" data-id="new">
            <NewFact
              onDone={(saved, refocus) => {
                setAdding(false)
                if (saved) announce(`Saved ${node.name}.`)
                // An empty blur drops the row and lets focus travel on; Esc and a save return to "Add a fact".
                if (refocus) focusAdd()
              }}
              onSave={(text) => onSave(withNewFact(node.facts, text))}
            />
          </li>
        )}
      </ul>
      <ContextMenu
        control={menu}
        label={(id) => {
          const at = facts.findIndex((f) => f.id === id)
          return at >= 0 ? `Actions for fact ${at + 1}` : 'Actions for the fact'
        }}
        items={menuItems}
        testId="knowledge-fact-menu"
      />
    </section>
  )
}

function FactRow({
  fact,
  index,
  node,
  onSave,
  announce,
  menu
}: {
  fact: KnowledgeFact
  index: number
  node: KnowledgeNode
  onSave: (facts: KnowledgeFactInput[]) => Promise<string | null>
  announce: (text: string) => void
  /** The section's shared row menu. */
  menu: ContextMenuControl<string>
}): ReactElement {
  const uid = useId()
  const [draft, setDraft] = useState(fact.text)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  useEffect(() => {
    setDraft(fact.text)
  }, [fact.text])
  const commit = async (fromKey: boolean): Promise<void> => {
    const next = draft.replace(/\s+$/, '')
    if (busy.current) return
    if (next === fact.text) {
      setError(null)
      return
    }
    if (!next.trim()) {
      setError('A fact needs some text. Remove it from More actions instead.')
      return
    }
    busy.current = true
    try {
      const problem = await onSave(withFactText(node.facts, fact.id, next))
      if (problem) {
        setError(problem)
        if (fromKey) document.getElementById(`${uid}-in`)?.focus()
      } else {
        setError(null)
        announce(`Saved ${node.name}.`)
      }
    } finally {
      busy.current = false
    }
  }
  return (
    <li className="knowledge-fact" data-testid="knowledge-fact" data-id={fact.id} data-retired={fact.retired ? 'true' : 'false'}>
      <div className="knowledge-fact-main">
        <label htmlFor={`${uid}-in`} className="sr-only">
          Fact {index}
        </label>
        <Input
          id={`${uid}-in`}
          value={draft}
          maxLength={KNOWLEDGE_FACT_MAX_CHARS}
          invalid={!!error}
          aria-describedby={error ? `${uid}-err` : undefined}
          autoComplete="off"
          title={draft.length > 36 ? draft : undefined}
          data-testid="knowledge-fact-input"
          onChange={(v) => {
            setDraft(v)
            setError(null)
          }}
          onBlur={() => void commit(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void commit(true)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setDraft(fact.text)
              setError(null)
            }
          }}
        />
        {fact.retired && (
          <Chip as="span" tone="neutral">
            Retired
          </Chip>
        )}
        <MenuButton control={menu} target={fact.id} label={`More actions for fact ${index}`} testId="knowledge-fact-more" fallbackFocus={() => document.querySelector<HTMLElement>('[data-testid=knowledge-fact-add]')} />
      </div>
      {error && (
        <span id={`${uid}-err`} className="field-msg error knowledge-field-error" role="alert" data-testid="knowledge-field-error">
          {error}
        </span>
      )}
    </li>
  )
}

/** The empty new-fact input: saved on blur and Enter when it has text, dropped silently when empty, Esc drops it. */
function NewFact({ onSave, onDone }: { onSave: (text: string) => Promise<string | null>; onDone: (saved: boolean, refocus: boolean) => void }): ReactElement {
  const uid = useId()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  useEffect(() => {
    document.getElementById(`${uid}-in`)?.focus()
  }, [uid])
  const commit = async (fromKey: boolean): Promise<void> => {
    if (busy.current) return
    const text = draft.replace(/\s+$/, '')
    if (!text.trim()) {
      onDone(false, fromKey)
      return
    }
    busy.current = true
    try {
      const problem = await onSave(text)
      if (problem) {
        setError(problem)
        if (fromKey) document.getElementById(`${uid}-in`)?.focus()
      } else onDone(true, true)
    } finally {
      busy.current = false
    }
  }
  return (
    <div className="knowledge-fact-main">
      <label htmlFor={`${uid}-in`} className="sr-only">
        New fact
      </label>
      <Input
        id={`${uid}-in`}
        value={draft}
        maxLength={KNOWLEDGE_FACT_MAX_CHARS}
        invalid={!!error}
        aria-describedby={error ? `${uid}-err` : undefined}
        placeholder="A fact about this item"
        autoComplete="off"
        data-testid="knowledge-fact-input"
        onChange={(v) => {
          setDraft(v)
          setError(null)
        }}
        onBlur={() => void commit(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void commit(true)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onDone(false, true)
          }
        }}
      />
      {error && (
        <span id={`${uid}-err`} className="field-msg error knowledge-field-error" role="alert" data-testid="knowledge-field-error">
          {error}
        </span>
      )}
    </div>
  )
}
