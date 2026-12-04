import { describe, expect, it } from 'vitest'
import { fitOptions, insetPadding, legacyFitPadding } from './canvasFit'

describe('legacyFitPadding', () => {
  it('turns a React Flow 12 padding into the per-side percentage v13 expects', () => {
    expect(legacyFitPadding(0.1)).toBe('4.55%')
    expect(legacyFitPadding(0.25)).toBe('10%')
    expect(legacyFitPadding(0.3)).toBe('11.54%')
    expect(legacyFitPadding(1)).toBe('25%')
  })
})

describe('fitOptions', () => {
  it('top-down and left-right keep the plain fit', () => {
    expect(fitOptions({ stageHeight: 600, radial: false, nodeStyle: 'card', duration: 0 })).toEqual({ padding: '10%', maxZoom: 1, duration: 0 })
  })
  it('a short stage keeps zoom at 0.8 or more', () => {
    expect(fitOptions({ stageHeight: 280, radial: false, nodeStyle: 'card', duration: 150 }).minZoom).toBe(0.8)
  })
  it('radial cards never fit below the zoom that keeps names about 9 px', () => {
    const o = fitOptions({ stageHeight: 500, radial: true, nodeStyle: 'card', duration: 0 })
    expect(o.padding).toBe('5.36%')
    expect(o.minZoom).toBe(0.7)
    expect(13 * (o.minZoom ?? 0)).toBeGreaterThanOrEqual(9)
    expect(fitOptions({ stageHeight: 500, radial: true, duration: 0 }).minZoom).toBe(0.7)
  })
  it('radial name tags, stations and hexes fit as they are', () => {
    expect(fitOptions({ stageHeight: 500, radial: true, nodeStyle: 'compact', duration: 0 }).minZoom).toBeUndefined()
    expect(fitOptions({ stageHeight: 500, radial: true, nodeStyle: 'hex', duration: 0 }).minZoom).toBeUndefined()
  })
  it('a short radial card stage takes the larger floor', () => {
    expect(fitOptions({ stageHeight: 250, radial: true, nodeStyle: 'card', duration: 0 }).minZoom).toBe(0.8)
  })
})

describe('insetPadding: the canvas drawer floats over the chart top-left', () => {
  it('keeps the plain percentage when it already clears the drawer', () => {
    expect(insetPadding('10%', 1000, 44)).toBe('10%')
    expect(insetPadding('10%', 300, 0)).toBe('10%')
    expect(insetPadding('10%', 300, undefined)).toBe('10%')
  })
  it('raises only the top side to the drawer in a short stage', () => {
    expect(insetPadding('10%', 300, 43.2)).toEqual({ top: '44px', right: '10%', bottom: '10%', left: '10%' })
  })
  it('fitOptions passes the inset through', () => {
    expect(fitOptions({ stageHeight: 400, radial: true, duration: 0, topInset: 48 }).padding).toEqual({ top: '48px', right: '5.36%', bottom: '5.36%', left: '5.36%' })
    expect(fitOptions({ stageHeight: 900, radial: false, duration: 0, topInset: 48 }).padding).toBe('10%')
  })
})
