import type { ReactElement, ReactNode } from 'react'

/**
 * Checkbox on a native <input type="checkbox"> (Space toggles, form semantics, visible :focus-visible ring). The 16 px box
 * and its tick are drawn in CSS beside the hidden input (.og-check2); `description` is the hint line under the label (.og-ck).
 * Use for choices; use Switch for settings that take effect immediately.
 */
export function Checkbox({
  checked,
  onChange,
  label,
  description,
  disabled,
  title,
  testId
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: ReactNode
  /** Secondary line under the label (12/18 tertiary). */
  description?: ReactNode
  disabled?: boolean
  title?: string
  testId?: string
}): ReactElement {
  return (
    <label className={`checkbox${disabled ? ' is-disabled' : ''}`} title={title}>
      <input type="checkbox" checked={checked} disabled={disabled} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
      <span className="checkbox-box" aria-hidden="true" />
      <span className="checkbox-text">
        <span className="checkbox-label">{label}</span>
        {description && <span className="checkbox-desc">{description}</span>}
      </span>
    </label>
  )
}
