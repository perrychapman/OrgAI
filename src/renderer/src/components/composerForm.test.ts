import { describe, expect, it, vi } from 'vitest'
import { primaryButton } from './composerForm'

describe('primaryButton', () => {
  it('sends by default and follows canSend', () => {
    expect(primaryButton({ primaryLabel: 'Send', primaryVariant: 'primary', canSend: false })).toEqual({ label: 'Send', action: 'send', disabled: true, variant: 'primary' })
    expect(primaryButton({ primaryLabel: 'Start', primaryVariant: 'secondary', canSend: true })).toEqual({ label: 'Start', action: 'send', disabled: false, variant: 'secondary' })
  })
  it('becomes Stop, always enabled, when a stop is given', () => {
    const onStop = vi.fn()
    expect(primaryButton({ primaryLabel: 'Send', primaryVariant: 'primary', canSend: false, stop: { onStop } })).toEqual({ label: 'Stop', action: 'stop', disabled: false, variant: 'secondary' })
  })
  it('uses the stop label when it has text', () => {
    const stop = { onStop: () => {}, label: 'Stop reply' }
    expect(primaryButton({ primaryLabel: 'Send', primaryVariant: 'primary', canSend: true, stop }).label).toBe('Stop reply')
    expect(primaryButton({ primaryLabel: 'Send', primaryVariant: 'primary', canSend: true, stop: { onStop: () => {}, label: '  ' } }).label).toBe('Stop')
  })
})
