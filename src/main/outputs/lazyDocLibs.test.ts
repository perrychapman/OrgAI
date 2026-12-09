import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// docs/design/perf-benchmark-main.md, finding 2: writers.ts is imported statically by outputsIpc.ts and thumb.ts (for
// svgProblem), so a static import of a document library there loads exceljs / docx / jszip / mammoth at app startup
// (about 1,300 extra file reads and 0.5 to 1 s of main-process CPU on Windows, measured). They load on first use instead.
// One import statement: no quote before its `from` (the code style has no semicolons, so a statement cannot be cut at one).
const HEAVY = /^import\s+(?!type\b)[^']*\bfrom\s+'(exceljs|docx|jszip|mammoth[^']*|\.\/(markdownDoc|formats|preview|pptxPreview|pptxWrite|diff|readText|thumb))'/m

describe('document libraries stay off the startup path', () => {
  it('writers.ts imports no document library or heavy outputs module statically', () => {
    const src = readFileSync(join(__dirname, 'writers.ts'), 'utf8')
    expect(src.match(HEAVY)?.[0] ?? null).toBeNull()
  })

  it('outputsIpc.ts imports only writers.ts from the outputs renderers', () => {
    const src = readFileSync(join(__dirname, '..', 'outputsIpc.ts'), 'utf8')
    expect(src).not.toMatch(/^import\s+(?!type\b)[^']*from\s+'\.\/outputs\/(preview|formats|thumb|diff|readText|markdownDoc|pptx\w*)'/m)
  })
})
