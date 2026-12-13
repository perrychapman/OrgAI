import type { ReactElement } from 'react'
import { Gauge } from 'lucide-react'
import type { Effort, ProviderId } from '@shared/types'
import { useTriggerAttrs } from './triggerAttrs'
import { Selector } from '../ui/Selector'
import { useSettingsBar } from '../ui/SettingsBar'
import { StaticSetting } from './StaticSetting'
import { EFFORT_DEFAULT_VALUE, effortGroups } from './selectorOptions'
import { EFFORT_HELP, EFFORT_LABEL, EFFORT_UNSET_LABEL, effortFallbackNote, fitEffort } from '../../lib/runSettings'
import '../../styles/run-selectors.css'

/** A run whose effort cannot change (a headless run keeps the one it started with): the level as static text. */
export function EffortReadOnly({ effort }: { effort: Effort | undefined }): ReactElement {
  const text = effort ? EFFORT_LABEL[effort] : EFFORT_UNSET_LABEL
  return <StaticSetting label="Effort" value={text} title={`Effort: ${text}. It cannot change in this run.`} testId="run-effort-readonly" note="The effort cannot change in this run." icon={Gauge} />
}

/**
 * The New run page's effort selector: "Model default" (when the project's root role sets none) and the levels the model's
 * adapter takes, least to most, in a listbox menu. Choosing applies at once and closes; the arrow keys move, Enter or Space
 * chooses. The live run changes its effort in LiveEffortControl.
 *
 * `picked` is the user's choice (null = the default). `adapter` is the adapter of the model that will run: when the
 * model changes and the effort no longer fits it, the fitted level is shown with a visible and spoken note, and
 * startChoicesToSend sends the fitted level, never the unfit one.
 */
export function EffortControl(
  props:
    | { readOnly: true; effort: Effort | undefined }
    | { readOnly?: false; picked: Effort | null; defaultEffort: Effort | undefined; adapter: ProviderId | null | undefined; onChange: (next: Effort | null) => void }
): ReactElement {
  if (props.readOnly) return <EffortReadOnly effort={props.effort} />
  return <EffortEditable picked={props.picked} defaultEffort={props.defaultEffort} adapter={props.adapter} onChange={props.onChange} />
}

function EffortEditable({
  picked,
  defaultEffort,
  adapter,
  onChange
}: {
  picked: Effort | null
  defaultEffort: Effort | undefined
  adapter: ProviderId | null | undefined
  onChange: (next: Effort | null) => void
}): ReactElement {
  const { dock } = useSettingsBar()
  const attrs = useTriggerAttrs({ 'data-default': picked === null ? 'true' : 'false' })
  const fit = fitEffort(picked ?? defaultEffort, adapter)
  const note = fit.fellBack ? effortFallbackNote(fit.fellBack, fit.effort) : ''
  const text = fit.effort ? EFFORT_LABEL[fit.effort] : EFFORT_UNSET_LABEL
  const changed = picked !== null
  // "Model default" only where no level is the default: a project whose root role sets an effort cannot ask for "none".
  const groups = effortGroups({ adapter, defaultEffort, offerUnset: defaultEffort === undefined })
  return (
    <>
      <span ref={attrs} className="run-setting run-setting--effort">
        <Selector
          label="Effort"
          icon={Gauge}
          compact={dock}
          value={fit.effort ?? EFFORT_DEFAULT_VALUE}
          valueLabel={text}
          valueTestId="run-effort-current"
          note={changed && !dock ? 'Changed' : undefined}
          title={`${EFFORT_HELP}${changed ? '' : ' This is the default.'}`}
          testId="run-effort-change"
          menuTestId="run-effort-picker"
          groups={groups}
          footer={
            <>
              {EFFORT_HELP}
              {note && ` ${note}`}
            </>
          }
          onChange={(value) => {
            if (value === EFFORT_DEFAULT_VALUE) return onChange(null)
            const level = value as Effort
            onChange(level === defaultEffort && !fit.fellBack ? null : level)
          }}
        />
      </span>
      {note && (
        <p className="run-settings-note run-settings-note--warn" data-testid="run-effort-fallback">
          {note}
        </p>
      )}
      <span className="sr-only" role="status">
        {note}
      </span>
    </>
  )
}
