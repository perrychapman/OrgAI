// The Files page's JSON Tree view (pages/Files.md section 3 "JSON and code"): a WAI-ARIA tree with one Tab stop. Up / Down
// move, Right opens a closed member or goes to its first child, Left closes an open one or goes to its parent, Home / End,
// Enter and Space open or close. Keys and values are the file's own text written as JSON writes them, through showHidden, as
// React text only. Indentation comes from the depth (a number), never from the file.
import type { KeyboardEvent, ReactElement } from 'react'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Icon } from '../ui/Icon'
import { showHidden } from '../../lib/hiddenChars'
import { jsonParentId, visibleJsonNodes, type JsonNode } from '../../lib/outputViewTools'

const OPENER: Record<'object' | 'array', string> = { object: '{', array: '[' }
const CLOSER: Record<'object' | 'array', string> = { object: '}', array: ']' }

function keyText(n: JsonNode): string {
  if (n.key === null) return ''
  return typeof n.key === 'number' ? `${n.key}` : JSON.stringify(n.key)
}

export default function JsonTree({ root, open, onOpenChange, title }: { root: JsonNode; open: ReadonlySet<string>; onOpenChange: (next: ReadonlySet<string>) => void; title: string }): ReactElement {
  const uid = useId()
  const rows = useMemo(() => visibleJsonNodes(root, open), [root, open])
  const [current, setCurrent] = useState(root.id)
  const listRef = useRef<HTMLUListElement>(null)
  const pending = useRef(false)
  const at = Math.max(0, rows.findIndex((n) => n.id === current))
  const cur = rows[at]
  const domId = (id: string): string => `${uid}-${id}`

  // Focus follows the roving item after a key moved it.
  useLayoutEffect(() => {
    if (!pending.current) return
    pending.current = false
    document.getElementById(domId(cur.id))?.focus({ preventScroll: false })
  })

  const move = (id: string): void => {
    pending.current = true
    setCurrent(id)
  }
  const toggle = (n: JsonNode, to?: boolean): void => {
    if (!n.children) return
    const next = new Set(open)
    const want = to ?? !open.has(n.id)
    if (want) next.add(n.id)
    else next.delete(n.id)
    onOpenChange(next)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || !cur) return
    const isOpen = !!cur.children && open.has(cur.id)
    switch (e.key) {
      case 'ArrowDown':
        if (at < rows.length - 1) move(rows[at + 1].id)
        break
      case 'ArrowUp':
        if (at > 0) move(rows[at - 1].id)
        break
      case 'Home':
        move(rows[0].id)
        break
      case 'End':
        move(rows[rows.length - 1].id)
        break
      case 'ArrowRight':
        if (cur.children && !isOpen) toggle(cur, true)
        else if (isOpen && cur.children?.length) move(cur.children[0].id)
        break
      case 'ArrowLeft': {
        if (isOpen) toggle(cur, false)
        else {
          const parent = jsonParentId(cur.id)
          if (parent) move(parent)
        }
        break
      }
      case 'Enter':
      case ' ':
        toggle(cur)
        break
      default:
        return
    }
    e.preventDefault()
  }

  return (
    <ul ref={listRef} className="output-scroll output-json-tree" role="tree" aria-label={`${title} tree`} data-testid="output-json-tree" onKeyDown={onKeyDown}>
      {rows.map((n) => {
        const container = n.kind === 'object' || n.kind === 'array'
        const isOpen = container && open.has(n.id)
        const k = keyText(n)
        return (
          <li
            key={n.id}
            id={domId(n.id)}
            role="treeitem"
            className="output-json-row"
            data-kind={n.kind}
            aria-level={n.depth + 1}
            aria-expanded={container ? isOpen : undefined}
            tabIndex={n.id === cur?.id ? 0 : -1}
            style={{ ['--depth' as string]: String(n.depth) }}
            onClick={() => {
              setCurrent(n.id)
              if (container) toggle(n)
            }}
            data-testid="output-json-row"
          >
            <span className="output-json-twisty" aria-hidden="true">
              {container && <Icon icon={isOpen ? ChevronDown : ChevronRight} size="xs" />}
            </span>
            {k && (
              <>
                <span className="output-json-key">{showHidden(k)}</span>
                <span className="output-json-punct">: </span>
              </>
            )}
            {container ? (
              <>
                <span className="output-json-punct">{OPENER[n.kind as 'object' | 'array']}</span>
                {!isOpen && <span className="output-json-punct">…{CLOSER[n.kind as 'object' | 'array']}</span>}
                <span className="output-json-sum"> {n.text}</span>
              </>
            ) : (
              <span className="output-json-value">{showHidden(n.text)}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
