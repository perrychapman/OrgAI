import type { ReactElement } from 'react'
import { useCallback, useState } from 'react'
import type { ConnectionId } from '@shared/types'
import { Button } from '../ui/Button'
import { Selector } from '../ui/Selector'
import { connectionLabel } from '../../lib/connectionLabel'
import { modelKey } from '../../lib/liveModelSwitch'
import { MODEL_HELP_ASK, MODEL_HELP_TEAM, RESET_TO_DEFAULT_LABEL, type RunModel } from '../../lib/runSettings'
import { useTriggerAttrs } from './triggerAttrs'
import { ModelPickerList, focusSearchWhenOpen, useModelCatalog } from './ModelPickerList'
import '../../styles/model-picker.css'

/**
 * The New run page's model selector. It only picks the root agent's model for this draft; nothing is interrupted or handed
 * off (that is the live switch). `picked` is the user's choice, `defaultModel` what the run would use anyway. Choosing a model
 * applies it and closes the menu; the trigger says "Changed" while a model is picked.
 */
export function StartModelControl({
  picked,
  defaultModel,
  ask,
  mockProject,
  connection,
  onChange
}: {
  picked: RunModel | null
  defaultModel: RunModel | null
  ask: boolean
  /** A mock project runs every model on the mock adapter. */
  mockProject: boolean
  connection?: ConnectionId
  onChange: (next: RunModel | null) => void
}): ReactElement {
  const attrs = useTriggerAttrs({ 'data-default': picked ? 'false' : 'true' })
  const [open, setOpen] = useState(false)
  const allModels = useModelCatalog(open)
  const catalog = connection ? {
    ...allModels,
    connections: allModels.connections.filter((item) => item.connection.id === connection),
    models: allModels.models.filter((model) => model.connection === connection)
  } : allModels
  const [query, setQuery] = useState('')
  const shown = picked ?? defaultModel
  const shownText = shown ? `${shown.label} · ${connectionLabel(shown.connection)}` : 'Project default'
  const focusSearch = useCallback((node: HTMLInputElement | null) => (node ? focusSearchWhenOpen(node) : undefined), [])

  return (
    <span ref={attrs} className="run-setting run-setting--model">
      <Selector
        label="Model"
        value=""
        valueLabel={shownText}
        groups={[]}
        onChange={() => undefined}
        testId="run-model-change"
        menuTestId="run-model-picker"
        valueTestId="run-model-current"
        note={picked ? 'Changed' : undefined}
        title={shown ? `${shown.model} via ${connectionLabel(shown.connection)}. ${ask ? MODEL_HELP_ASK : MODEL_HELP_TEAM}` : MODEL_HELP_TEAM}
        panelClassName="model-pop"
        onOpenChange={(value) => {
          setOpen(value)
          if (value) setQuery('')
        }}
      >
        {({ close }) => (
          <>
            <ModelPickerList
              testIdPrefix="run-model"
              catalog={catalog}
              query={query}
              onQuery={setQuery}
              choice={shown ? modelKey(shown.connection, shown.model) : ''}
              // A click (or Enter / Space) applies and closes; the arrow keys only move focus. Nothing is interrupted here: it is a draft.
              onChoose={(model) => {
                const same = !!defaultModel && model.id === defaultModel.model && model.connection === defaultModel.connection
                onChange(same ? null : { model: model.id, connection: model.connection, adapter: mockProject ? 'mock' : model.adapter, label: model.label || model.id })
                close()
              }}
              current={defaultModel ? { model: defaultModel.model, connection: defaultModel.connection } : null}
              currentWord="Default"
              currentText={defaultModel ? `${defaultModel.label} · ${connectionLabel(defaultModel.connection)}` : 'set by the project'}
              searchRef={focusSearch}
              onEscape={close}
            />
            <div className="ui-pop-foot model-pop-foot">
              <p data-testid="run-model-help">{ask ? MODEL_HELP_ASK : MODEL_HELP_TEAM}</p>
              {picked && (
                <Button
                  variant="link"
                  size="sm"
                  testId="run-model-default"
                  onClick={() => {
                    onChange(null)
                    close()
                  }}
                >
                  {RESET_TO_DEFAULT_LABEL}
                </Button>
              )}
            </div>
          </>
        )}
      </Selector>
    </span>
  )
}
