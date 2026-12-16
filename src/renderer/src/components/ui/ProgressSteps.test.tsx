// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProgressSteps, currentStepText, type ProgressStep } from './ProgressSteps'

const steps: ProgressStep[] = [
  { label: 'Plan', state: 'done' },
  { label: 'Edit', state: 'now' },
  { label: 'Skip me', state: 'off' },
  { label: 'Test', state: 'todo' }
]

describe('ProgressSteps', () => {
  it('marks the current step and pulses only its mark', () => {
    const html = renderToStaticMarkup(<ProgressSteps steps={steps} />)
    expect(html.match(/aria-current="step"/g)).toHaveLength(1)
    expect(html.match(/motion-pulse/g)).toHaveLength(1)
    expect(html).toContain('<ol class="ui-psteps"')
    expect(html).toContain('ui-pstep is-done')
    expect(html).toContain('ui-pstep is-off')
  })
  it('speaks done and skipped steps as hidden text and announces the current step politely', () => {
    const html = renderToStaticMarkup(<ProgressSteps steps={steps} />)
    expect(html).toContain('<span class="sr-only">, done</span>')
    expect(html).toContain('<span class="sr-only">, skipped</span>')
    expect(html).toContain('role="status" aria-live="polite"')
    expect(html).toContain('Step 2 of 4: Edit')
    expect(currentStepText(steps.map((s) => ({ ...s, state: 'todo' as const })))).toBe('')
  })
  it('column and a custom status line', () => {
    const html = renderToStaticMarkup(<ProgressSteps steps={steps} column statusLabel="Editing now" />)
    expect(html).toContain('ui-psteps is-col')
    expect(html).toContain('Editing now')
    expect(html).not.toContain('Step 2 of 4')
  })
})
