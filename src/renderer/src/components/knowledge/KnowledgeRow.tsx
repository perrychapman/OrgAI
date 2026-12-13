import type { ReactElement } from 'react'
import type { KnowledgeItem } from '../../lib/knowledge'
import { itemCreatedAt, itemKind, itemName, itemOrigin, itemRetired } from '../../lib/knowledge'
import { ageText, rowMeta } from '../../lib/knowledgeBoard'
import { formatFullDateTime } from '../../lib/dates'
import { rowClass } from '../ui/Row'
import { KindMark } from './KindMark'

/**
 * One row of the Knowledge list (pages/Knowledge.md part A): the kit row (`rowClass`) as a listbox option, so the list
 * stays one Tab stop. Kind mark, the name (one line), "Kind · recorded by · N links", the age at the right. No buttons:
 * actions live in the details card and the row's More actions menu (Shift+F10 or the context menu). Names are text.
 */
export function KnowledgeRow({
  item,
  links,
  inferred = 0,
  now,
  selected,
  domId,
  arrive,
  onOpen
}: {
  /** The row was appended while the user is looking (motion-enter). */
  arrive?: boolean
  item: KnowledgeItem
  /** Inferred links of the item (found by matching names; 0 = none). */
  inferred?: number
  /** Recorded live links of the item (0 = none said). */
  links: number
  /** The page's clock for the age (a minute tick). */
  now: number
  selected: boolean
  domId: string
  onOpen: (id: string) => void
}): ReactElement {
  const name = itemName(item)
  const kind = itemKind(item)
  const retired = itemRetired(item)
  const age = ageText(itemCreatedAt(item), now)
  return (
    <li
      id={domId}
      role="option"
      className={rowClass({ selected, className: `knowledge-row${arrive ? ' motion-enter' : ''}` })}
      data-testid="knowledge-row"
      data-id={item.id}
      data-kind={kind}
      data-origin={itemOrigin(item)}
      data-retired={retired ? 'true' : 'false'}
      aria-selected={selected}
      tabIndex={-1}
      onClick={() => onOpen(item.id)}
    >
      <span className="ui-row-lead">
        <KindMark kind={kind} />
      </span>
      <span className="ui-row-main">
        <span className="ui-row-title" data-testid="knowledge-row-name" title={name}>
          {name}
        </span>
        <span className="ui-row-meta" data-testid="knowledge-row-prov" title={rowMeta(item, links, inferred)}>
          {rowMeta(item, links, inferred)}
        </span>
      </span>
      {age && (
        <span className="ui-row-end knowledge-row-age" title={formatFullDateTime(itemCreatedAt(item)) || undefined}>
          {age}
        </span>
      )}
    </li>
  )
}
