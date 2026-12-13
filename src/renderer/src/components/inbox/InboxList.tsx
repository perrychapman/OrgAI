import type { MouseEvent as ReactMouseEvent, ReactElement } from 'react'
import { useRef } from 'react'
import { Avatar, avatarInitials } from '../ui/Avatar'
import { oneLine } from '../../lib/decisionTitle'
import { showHidden } from '../../lib/hiddenChars'
import { previewText, relativeAgo, rowName, rowPressAllowed, senderOf, type InboxItem } from '../../lib/inbox'
import { useArrival } from '../../lib/useArrival'

/** Row state classes (Inbox.md section 3): waiting, unread, answered, failed. Colour is never the only signal: the tag says it too. */
function rowClass(item: InboxItem, selected: boolean, arrived: boolean, read: boolean): string {
  return [
    'inbox-msg',
    selected ? 'is-selected' : '',
    item.group === 'waiting' ? 'is-answer' : '',
    item.group === 'finished' && !read ? 'is-unread' : '',
    item.group === 'answered' ? 'is-done' : '',
    item.kind === 'failed' ? 'is-stopped' : '',
    arrived ? 'motion-enter motion-ring' : ''
  ]
    .filter(Boolean)
    .join(' ')
}

function tagText(item: InboxItem): string {
  if (item.group === 'answered') return `✓ ${item.answer?.text ?? 'Answered'}`
  return item.kindLabel
}

function Row({
  item,
  preview,
  hue,
  selected,
  arrived,
  read,
  now,
  onPress
}: {
  item: InboxItem
  preview: string
  hue?: string
  selected: boolean
  arrived: boolean
  read: boolean
  now: number
  onPress: (id: string, e: ReactMouseEvent<HTMLButtonElement>) => void
}): ReactElement {
  const when = item.group === 'answered' ? relativeAgo(item.answer?.at ?? item.at, now) : relativeAgo(item.at, now)
  const name =
    item.group === 'answered'
      ? `Answered: ${item.title}, ${item.who}, ${item.projectName}. ${item.answer?.text ?? ''}${item.answer?.by ? `. ${item.answer.by}` : ''}`
      : `${rowName(item, when)}${item.group === 'finished' && !read ? ', unread' : ''}`
  return (
    <button
      type="button"
      className={rowClass(item, selected, arrived, read)}
      data-testid="inbox-row"
      data-id={item.id}
      data-kind={item.kind}
      data-group={item.group}
      aria-current={selected ? 'true' : undefined}
      tabIndex={selected ? 0 : -1}
      aria-label={name}
      onClick={(e) => onPress(item.id, e)}
    >
      <span className={item.group === 'waiting' ? 'inbox-msg-mark motion-breathe' : 'inbox-msg-mark'} aria-hidden="true" />
      <Avatar initials={avatarInitials(senderOf(item)) || '·'} hue={hue} done={item.group === 'answered'} />
      <span className="inbox-msg-b" aria-hidden="true">
        <span className="inbox-msg-top">
          <b>{oneLine(showHidden(senderOf(item)), 80)}</b>
          <span>{oneLine(showHidden(item.projectName), 80)}</span>
          <time>{when}</time>
        </span>
        <span className="inbox-msg-sub">{oneLine(showHidden(item.title), 200)}</span>
        <span className="inbox-msg-pre">
          <span>{oneLine(showHidden(preview), 200)}</span>
          <span className="inbox-msg-tag">{oneLine(showHidden(tagText(item)), 80)}</span>
        </span>
      </span>
    </button>
  )
}

/**
 * The message list (Inbox.md section 3): one button per item, one Tab stop (the selected row; arrows, J and K move it, the
 * view handles the keys). Rows only select, never answer. A press that lands while the list has just changed order is
 * ignored (`rowPressAllowed`): the row under the pointer may not be the one the user aimed at.
 */
export default function InboxList({
  items,
  previews,
  hues,
  readIds,
  selectedId,
  now,
  scope,
  movedAt,
  onSelect
}: {
  items: readonly InboxItem[]
  previews: ReadonlyMap<string, string>
  hues: ReadonlyMap<string, string>
  /** Finished runs opened on this page: read, still listed. */
  readIds: ReadonlySet<string>
  selectedId: string | null
  now: number
  /** The filter and search key: switching never animates the restored list. */
  scope: string
  /** When the shown order last changed (epoch ms), for the press guard. */
  movedAt: number
  onSelect: (id: string) => void
}): ReactElement {
  const isNew = useArrival(
    items.filter((i) => i.group === 'waiting').map((i) => i.id),
    scope,
    { maxPerBatch: 3 }
  )
  const downAt = useRef<number | null>(null)
  const onPointerDown = (): void => {
    downAt.current = Date.now()
  }
  const onPress = (id: string, e: ReactMouseEvent<HTMLButtonElement>): void => {
    // A keyboard "click" (detail 0) is never held back; only a pointer press on a list that just moved.
    if (e.detail > 0 && !rowPressAllowed(downAt.current, movedAt)) return
    onSelect(id)
  }
  return (
    <div className="inbox-msgs" role="list" data-testid="inbox-list" onPointerDownCapture={onPointerDown}>
      {items.map((it) => (
        <div role="listitem" key={it.id} className="inbox-msg-li">
          <Row item={it} preview={previews.get(it.id) ?? previewText(it)} hue={hues.get(it.id)} selected={it.id === selectedId} arrived={isNew(it.id)} read={readIds.has(it.id)} now={now} onPress={onPress} />
        </div>
      ))}
    </div>
  )
}
