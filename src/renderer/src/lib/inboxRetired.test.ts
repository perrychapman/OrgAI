import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * P3 (impl/P3.md): the old Inbox layout's classes and the old decision-card one-offs are gone for good (CSS-MIGRATION
 * 2.4, the lasting proof). Test ids that kept their name (`inbox-row`, `inbox-detail`, `inbox-empty`, `inbox-keys`,
 * `perm-rule-chip`...) are attributes, not classes, and are not checked here.
 *
 * `styles/shell.css` still names `.inbox-header` in its interim-history rules: Shell's file, listed as a request in
 * impl/P3.md, so it is skipped until Shell removes those rules.
 */
const RETIRED = [
  'inbox-header',
  'inbox-header-gap',
  'inbox-title',
  'inbox-chips',
  'inbox-body',
  'inbox-list-wrap',
  'inbox-section',
  'inbox-section-head',
  'inbox-section-title',
  'inbox-section-empty',
  'inbox-rows',
  'inbox-row-text',
  'inbox-row-title',
  'inbox-row-sub',
  'inbox-row-meta',
  'inbox-row-when',
  'inbox-row-kind',
  'inbox-dot',
  'inbox-detail-motion',
  'inbox-detail-body',
  'inbox-detail-head',
  'inbox-detail-where',
  'inbox-detail-project',
  'inbox-panel',
  'inbox-panel-meta',
  'inbox-panel-note',
  'inbox-panel-title',
  'inbox-panel-actions',
  'inbox-panel-waiting',
  'inbox-panel-when',
  'inbox-facts',
  'inbox-fact-dot',
  'inbox-upnext',
  'inbox-upnext-label',
  'inbox-upnext-text',
  'decision-rule-chips',
  'proposal-chip',
  'perm-rule-chips'
]

const ROOT = join(__dirname, '..')
const SKIP = new Set(['styles/shell.css'])

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files(p, out)
    else if (/\.(css|tsx)$/.test(name)) out.push(p)
  }
  return out
}

describe('retired Inbox and decision-card classes (P3)', () => {
  it('no stylesheet or component defines or uses them', () => {
    const hits: string[] = []
    for (const f of files(ROOT)) {
      const rel = relative(ROOT, f).replace(/\\/g, '/')
      if (SKIP.has(rel)) continue
      const text = readFileSync(f, 'utf8')
      for (const name of RETIRED) {
        // A class: a CSS selector, or a word inside a className string. A data-testid of the same name is not a class.
        const css = new RegExp(`\\.${name}(?![\\w-])`)
        const cls = new RegExp(`className=[^>]*?["'\`{ ]${name}(?![\\w-])`)
        if ((f.endsWith('.css') && css.test(text)) || (f.endsWith('.tsx') && cls.test(text))) hits.push(`${rel}: ${name}`)
      }
    }
    expect(hits).toEqual([])
  })
})
