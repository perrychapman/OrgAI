// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * The run view of the app redesign (P12, docs/design/app-design-system/pages/Live.md) replaced CanvasFrame and SidePanel
 * (grid-slot frame, collapsible side column) with the live view's own stage and LiveDock, and the C1 sweep deleted what
 * was left (docs/design/app-design-system/impl/C1.md "Part two"). This guard fails when one of their files or class
 * names comes back anywhere in the renderer's source or styles (CSS-MIGRATION section 2.4).
 */
const SRC = resolve(__dirname, '../..')

const RETIRED_FILES = [
  'components/layout/CanvasFrame.tsx',
  'components/layout/SidePanel.tsx',
  'lib/runMetaFold.ts',
  'lib/runMetaFold.test.ts',
  'components/schedules/RunBars.tsx',
  'lib/engagementTiles.ts',
  'lib/useTweenedNumber.ts',
  'styles/canvas-drawer.css',
  'styles/run-header.css',
  'styles/usage-tab.css'
]
/** Class names and component names that must not reappear (whole words; `side-panel-resize` and `--side-panel-w` are other names). */
const RETIRED_NAMES = [
  'CanvasFrame',
  'SidePanel',
  'FrameToolbar',
  'FrameStage',
  'FrameTray',
  'FrameFooter',
  'canvas-frame',
  'frame-grid',
  'frame-tray',
  'frame-stage',
  'frame-toolbar',
  'frame-footer',
  'side-panel',
  'side-panel-bar',
  'side-panel-body',
  'side-rail',
  'side-header',
  'state-dot',
  'runbars'
]

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) sourceFiles(p, out)
    else if (/\.(ts|tsx|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

describe('run view: retired names stay gone', () => {
  it('the replaced files are deleted', () => {
    for (const f of RETIRED_FILES) expect(existsSync(join(SRC, f)), f).toBe(false)
  })
  it('no retired class or component name is used in the renderer', () => {
    const hits: string[] = []
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, 'utf8')
      for (const name of RETIRED_NAMES) {
        if (new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`, 'm').test(text)) hits.push(`${file.slice(SRC.length + 1)}: ${name}`)
      }
    }
    expect(hits).toEqual([])
  })
})
