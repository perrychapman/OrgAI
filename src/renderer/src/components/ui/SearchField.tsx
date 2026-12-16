import type { KeyboardEvent, ReactElement } from 'react'
import { Search } from 'lucide-react'
import { Icon } from './Icon'
import { Input } from './Input'

/**
 * Search box (.og-search): `input type="search"` with a leading lucide Search icon, 28 px, 12 px type. It grows from 0 to
 * 260 px (`flex: 0 1 260px`) in a toolbar. `label` is the accessible name (the icon is decorative); the placeholder is a hint,
 * never the name.
 */
export function SearchField({
  value,
  onChange,
  label,
  placeholder,
  testId,
  id,
  autoFocus,
  onKeyDown,
  describedBy
}: {
  value: string
  /** Receives the new text, not the event. */
  onChange: (value: string) => void
  /** Accessible name. */
  label: string
  placeholder?: string
  testId?: string
  id?: string
  autoFocus?: boolean
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
  describedBy?: string
}): ReactElement {
  return (
    <div className="ui-search">
      <Icon icon={Search} size="sm" />
      <Input
        type="search"
        id={id}
        value={value}
        onChange={onChange}
        aria-label={label}
        aria-describedby={describedBy}
        placeholder={placeholder ?? label}
        data-testid={testId}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        onKeyDown={onKeyDown}
      />
    </div>
  )
}
