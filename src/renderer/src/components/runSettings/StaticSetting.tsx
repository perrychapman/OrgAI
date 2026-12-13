import type { ReactElement } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Icon } from '../ui/Icon'
import { useSettingsBar } from '../ui/SettingsBar'
import '../../styles/run-selectors.css'

/**
 * A run setting that shows its value but cannot be changed in this run (a headless run's effort, a live run's goal): a static
 * chip with the selector's look. A span, so no menu and no Tab stop. The sr-only sentence says that it cannot change, which a
 * screen reader would otherwise not hear from a bare value; the label is spoken before the value in the dock, where it is not drawn.
 */
export function StaticSetting({
  label,
  value,
  title,
  testId,
  note,
  icon
}: {
  label: string
  value: string
  title: string
  testId: string
  /** The sr-only sentence after the value ("The effort cannot change in this run."). */
  note: string
  icon: LucideIcon
}): ReactElement {
  const { dock } = useSettingsBar()
  return (
    <span className={dock ? 'ui-sel compact run-sel-static' : 'ui-sel run-sel-static'} data-testid={testId} title={title}>
      {dock && (
        <span className="ui-sel-icon">
          <Icon icon={icon} size="sm" />
        </span>
      )}
      {dock ? <span className="sr-only">{label}: </span> : <span className="ui-sel-label">{label}</span>}
      <span className="ui-sel-value">{value}</span>
      <span className="sr-only">. {note}</span>
    </span>
  )
}
