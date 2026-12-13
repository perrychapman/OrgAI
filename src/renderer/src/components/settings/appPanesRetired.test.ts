// @vitest-environment node
// P13 (App settings) retired classes (CSS-MIGRATION.md 2.4): none of them may come back in a stylesheet, a component
// or an e2e script. The shared styles/retired.test.ts does not exist yet; fold this list into it when it does.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const RETIRED = [
  'appearance-layout',
  'appearance-main',
  'appearance-modes',
  'appearance-mode',
  'appearance-preview-panel',
  'appearance-preview-row',
  'accent-swatch',
  'accent-swatches-custom',
  'about-list',
  'about-ask',
  'connectors-body',
  'connectors-back',
  'connector-filterbar',
  'connector-chips',
  'connector-chip',
  'connector-tile-main',
  'connector-meta',
  'connector-account',
  'connector-name-row',
  'presets-body',
  'preset-empty',
  'preset-list',
  'preset-item-main',
  'preset-item-desc',
  'preset-item-meta',
  'skill-lib-main',
  'skill-used-by',
  'template-detail-panel',
  'kit-saved',
  'updates-card',
  'canvas-customise-toggle',
  'mcp-chip',
  'svc-pick'
]

const ROOT = resolve(__dirname, '../../../../..')
function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files(p, out)
    else if (/\.(css|tsx|ts|mjs)$/.test(name) && !p.endsWith('appPanesRetired.test.ts')) out.push(p)
  }
  return out
}

describe('P13 retired classes', () => {
  const all = [...files(join(ROOT, 'src/renderer/src')), ...files(join(ROOT, 'e2e'))].map((p) => ({ p, text: readFileSync(p, 'utf8') }))
  it.each(RETIRED)('%s is not defined or used', (name) => {
    const re = new RegExp(`(^|[^a-z0-9-])${name}(?![a-z0-9-])`)
    const hits = all.filter((f) => re.test(f.text)).map((f) => f.p)
    expect(hits).toEqual([])
  })
})
