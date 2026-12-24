import type { ReactElement } from 'react'
import { Input } from '../ui/Input'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { databricksRouteSuggestion, defaultModelsUrl, defaultOpenAIUrl, otherModelsHost, urlProblem } from '../../lib/proxyForm'
import type { ProxyFormErrors, ProxyFormValues } from '../../lib/proxyForm'

type Fields = Pick<ProxyFormValues, 'name' | 'anthropicBaseUrl' | 'openaiBaseUrl' | 'modelsUrl'>

export const proxyKeyHint = 'Encrypted on this computer and kept hidden. OrgAI sends it with Claude and Codex requests and to the models endpoint.'

/** The four proxy fields shared by the Add proxy dialog and the proxy pop-up's Address group. `prefix` makes the DOM ids unique per use. */
export function ProxyFields({
  prefix,
  values,
  errors,
  onChange,
  testIds = true,
  autofocusName
}: {
  prefix: string
  values: Fields
  errors: ProxyFormErrors
  onChange: (patch: Partial<Fields>) => void
  testIds?: boolean
  autofocusName?: boolean
}): ReactElement {
  const openaiDefault = defaultOpenAIUrl(values.anthropicBaseUrl)
  const modelsDefault = defaultModelsUrl(values.anthropicBaseUrl, values.openaiBaseUrl)
  const suggested = databricksRouteSuggestion(values)
  const otherHost = otherModelsHost(values.anthropicBaseUrl, values.openaiBaseUrl, values.modelsUrl)
  const openaiOnly = !values.anthropicBaseUrl.trim() && values.openaiBaseUrl.trim() &&
    !urlProblem(values.openaiBaseUrl, 'OpenAI URL', false)
  const tid = (n: string): string | undefined => (testIds ? n : undefined)
  const field = (key: keyof Fields, label: string, opts: { mono?: boolean; placeholder?: string; hint?: string; testId: string }): ReactElement => {
    const err = errors[key]
    const id = `${prefix}-${key}`
    const describedBy = [err ? `${id}-error` : '', opts.hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <Input id={id} data-autofocus={autofocusName && key === 'name' ? '' : undefined} data-testid={tid(opts.testId)} mono={opts.mono} placeholder={opts.placeholder} value={values[key]} invalid={!!err} aria-describedby={describedBy} autoComplete="off" spellCheck={false} onChange={(v) => onChange({ [key]: v })} />
        {err && (
          <span className="field-error" id={`${id}-error`}>
            {err}
          </span>
        )}
        {opts.hint && (
          <span className="hint" id={`${id}-hint`}>
            {opts.hint}
          </span>
        )}
      </div>
    )
  }
  return (
    <div className="pp-fields">
      {field('name', 'Name', { placeholder: 'Work gateway', testId: 'proxy-name' })}
      {field('anthropicBaseUrl', 'Proxy base URL', {
        mono: true,
        placeholder: 'https://proxy.example.com',
        hint: suggested ? 'Claude would send messages to the MLflow route.' : openaiOnly
          ? `Claude requests and optional reporting use the OpenAI base as entered: ${values.openaiBaseUrl.trim()}`
          : 'Base for Claude requests and optional reporting. If blank, OrgAI uses the OpenAI base as entered.',
        testId: 'proxy-anthropic-url'
      })}
      {field('openaiBaseUrl', 'OpenAI base URL (optional)', {
        mono: true,
        placeholder: openaiDefault || 'https://proxy.example.com/v1',
        hint: 'Codex requires the Responses API (/responses) at this base.' + (values.openaiBaseUrl.trim()
          ? ''
          : openaiDefault ? ` Default: ${openaiDefault}` : ' Default: the proxy base with /v1.'),
        testId: 'proxy-openai-url'
      })}
      {suggested && (
        <div className="pp-field-wide">
          <Banner tone="warning" live="polite" title="Claude needs a separate Databricks route" testId={tid('proxy-route-warning')}
            actions={<Button type="button" size="sm" testId={tid('proxy-set-claude-route')} onClick={() => {
              onChange(suggested)
              document.getElementById(`${prefix}-anthropicBaseUrl`)?.focus()
            }}>Set Claude route</Button>}>
            Use <code>/ai-gateway/anthropic</code> on this workspace for Claude. Codex and model discovery keep their current addresses.
          </Banner>
        </div>
      )}
      <div className="pp-field-wide">
        {field('modelsUrl', 'Models endpoint (optional)', {
          mono: true,
          placeholder: modelsDefault || 'https://proxy.example.com/v1/models',
          hint: 'OrgAI uses this endpoint for model discovery.' + (values.modelsUrl.trim()
            ? ''
            : modelsDefault ? ` Default: ${modelsDefault}` : ' Default: the OpenAI base plus /models.'),
          testId: 'proxy-models-url'
        })}
        {otherHost && (
          <p className="field-msg warn" data-testid="proxy-models-host-note">
            The key will be sent to {otherHost}, a different host from the proxy URL. Only use a host you trust.
          </p>
        )}
      </div>
    </div>
  )
}
