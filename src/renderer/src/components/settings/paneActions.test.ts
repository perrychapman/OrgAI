// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestPaneAction } from './paneActions'

describe('requestPaneAction', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('does nothing without a window', () => {
    expect(() => requestPaneAction('skill-new')).not.toThrow()
  })
  it('dispatches one event carrying the action', () => {
    const target = new EventTarget()
    vi.stubGlobal('window', target)
    const seen: string[] = []
    target.addEventListener('orgai:settings-pane-action', (e) => seen.push((e as CustomEvent<string>).detail))
    requestPaneAction('service-add')
    requestPaneAction('skill-add-folder')
    expect(seen).toEqual(['service-add', 'skill-add-folder'])
  })
})
