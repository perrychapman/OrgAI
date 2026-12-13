import { describe, expect, it, vi } from 'vitest'
import { STRAY_CLICK_MS, isStrayPrimaryClick, primaryButton } from './composerForm'

describe('isStrayPrimaryClick (review M1: a double click on a menu option never presses Send)', () => {
  it('drops the second click of a double click right after a menu closed', () => {
    expect(isStrayPrimaryClick(2, 30, 'send')).toBe(true)
    expect(isStrayPrimaryClick(3, STRAY_CLICK_MS - 1, 'send')).toBe(true)
  })
  it('keeps a single click, and a double click long after any menu closed', () => {
    expect(isStrayPrimaryClick(1, 10, 'send')).toBe(false)
    expect(isStrayPrimaryClick(2, STRAY_CLICK_MS, 'send')).toBe(false)
    expect(isStrayPrimaryClick(2, Infinity, 'send')).toBe(false)
  })
  it('a second click never presses Stop (it replaced Send under the pointer)', () => {
    expect(isStrayPrimaryClick(2, Infinity, 'stop')).toBe(true)
    expect(isStrayPrimaryClick(1, 0, 'stop')).toBe(false)
  })
})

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
