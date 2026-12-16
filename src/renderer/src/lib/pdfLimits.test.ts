import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { limitPdfium, rasterSize, validPdfPage } from './pdfLimits'

describe('PDF preview budgets', () => {
  it('enforces a 128 MiB ceiling in the shipped decoder itself', () => {
    const path = createRequire(import.meta.url).resolve('@hyzyla/pdfium/pdfium.wasm')
    const wasm = new WebAssembly.Module(new Uint8Array(limitPdfium(readFileSync(path))))
    const imports: WebAssembly.Imports = {}
    for (const { module, name } of WebAssembly.Module.imports(wasm)) {
      imports[module] ??= {}
      imports[module][name] = () => 0
    }
    const memory = new WebAssembly.Instance(wasm, imports).exports.memory as WebAssembly.Memory
    expect(() => memory.grow(2049 - memory.buffer.byteLength / 65536)).toThrow(RangeError)
  })

  it('validates worker results before allocating a canvas', () => {
    const frame = { count: 2, width: 2, height: 1, pixels: new Uint8ClampedArray(8), text: 'Page' }
    expect(validPdfPage(frame, 2)).toBe(true)
    expect(validPdfPage({ ...frame, text: null }, 2)).toBe(true)
    for (const patch of [{ count: 1 }, { count: NaN }, { width: 2049 }, { height: 0.5 },
      { pixels: new Uint8Array(8) }, { pixels: new Uint8ClampedArray(4) }, { text: 'a'.repeat(100001) }]) {
      expect(validPdfPage({ ...frame, ...patch }, 2)).toBe(false)
    }
  })

  it('rejects missing or changed memory declarations', () => {
    expect(() => limitPdfium(new Uint8Array(8))).toThrow()
    expect(() => limitPdfium(new Uint8Array([...new Uint8Array(8), 5, 3, 1, 0, 2]))).toThrow()
  })

  it('bounds both orientations and refuses invalid page sizes', () => {
    expect(rasterSize(2000, 4000)).toEqual({ width: 1024, height: 2048 })
    expect(rasterSize(4000, 2000)).toEqual({ width: 2048, height: 1024 })
    for (const n of [0, -1, NaN, Infinity, 1e9]) expect(() => rasterSize(n, 600)).toThrow()
  })
})
