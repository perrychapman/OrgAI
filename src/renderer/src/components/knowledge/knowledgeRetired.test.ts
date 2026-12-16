// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * The Knowledge page of the app redesign (P9, docs/design/app-design-system/pages/Knowledge.md) deleted the old toolbar,
 * filter column and band, kind groups, KnowledgeChip, the Legend popover, the side panel and knowledge.css. This guard
 * fails when one of their names comes back in the page's files or its e2e scripts (CSS-MIGRATION section 2.4).
 */
const ROOT = resolve(__dirname, '../../../../..')
const SRC = resolve(__dirname, '../..')

const RETIRED_FILES = ['components/knowledge/KnowledgeFilters.tsx', 'components/knowledge/KnowledgeChip.tsx', 'components/knowledge/NeuralLegend.tsx', 'components/knowledge/menuKeys.ts', 'styles/knowledge.css']
/** Class names and test ids that must not reappear (as whole words). */
const RETIRED_NAMES = [
  'knowledge-toolbar',
  'knowledge-group',
  'knowledge-group-title',
  'knowledge-group-n',
  'knowledge-chip',
  'knowledge-filters-title',
  'knowledge-section',
  'knowledge-section-title',
  'knowledge-menu',
  'knowledge-menuitem',
  'knowledge-neural-legend',
  'knowledge-neural-legend-kind',
  'neural-legend',
  'neural-controls',
  'KnowledgeChip',
  'KnowledgeFilters',
  'NeuralLegend'
]

function pageFiles(): string[] {
  const out = [join(SRC, 'views/KnowledgeView.tsx')]
  const dir = join(SRC, 'components/knowledge')
  for (const f of readdirSync(dir)) if (/\.(tsx|ts)$/.test(f) && !f.endsWith('.test.ts')) out.push(join(dir, f))
  for (const f of readdirSync(join(SRC, 'styles'))) if (/^knowledge.*\.css$/.test(f) && f !== 'knowledge-run.css') out.push(join(SRC, 'styles', f))
  // Every e2e script that drives this page.
  for (const f of readdirSync(join(ROOT, 'e2e'))) if (f.endsWith('.mjs') && /knowledge-(view|row|add-note|count)/.test(readFileSync(join(ROOT, 'e2e', f), 'utf8'))) out.push(join(ROOT, 'e2e', f))
  return out
}

describe('Knowledge page: retired names stay gone', () => {
  it('the replaced files are deleted', () => {
    for (const f of RETIRED_FILES) expect(existsSync(join(SRC, f)), f).toBe(false)
  })
  it('no retired class, test id or component name is used', () => {
    const hits: string[] = []
    for (const file of pageFiles()) {
      const text = readFileSync(file, 'utf8')
      for (const name of RETIRED_NAMES) {
        if (new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`, 'm').test(text)) hits.push(`${file}: ${name}`)
      }
    }
    expect(hits).toEqual([])
  })
  it('the page does not use the run view frame (CanvasFrame, SidePanel) or link-btn', () => {
    // RunKnowledge.tsx is the run view's tab (P12) and keeps its own markup.
    const files = pageFiles().filter((f) => !f.endsWith('.mjs') && !f.endsWith('RunKnowledge.tsx'))
    const hits = files.filter((f) => /\b(CanvasFrame|SidePanel|link-btn)\b/.test(readFileSync(f, 'utf8')))
    expect(hits).toEqual([])
  })
})
