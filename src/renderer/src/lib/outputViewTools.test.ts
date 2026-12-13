import { describe, expect, it } from 'vitest'
import {
  buildJsonTree,
  csvCountLine,
  csvVisibleRows,
  factKey,
  filesSummary,
  findCountText,
  findMatches,
  imageSizeLine,
  jsonContainerIds,
  jsonDefaultOpen,
  jsonParentId,
  kindTag,
  lineCount,
  outlineFrom,
  OUTLINE_MAX,
  presentKey,
  previewFact,
  readBackdrop,
  readTextScale,
  rowFactLine,
  stepMatch,
  stepTextScale,
  textScaleText,
  visibleJsonNodes
} from './outputViewTools'

const H = 3_600_000

describe('list rows', () => {
  it('tags every kind with a short code', () => {
    expect(kindTag('markdown')).toBe('MD')
    expect(kindTag('mermaid')).toBe('DGM')
    expect(kindTag('pptx')).toBe('DECK')
    expect(kindTag('image')).toBe('IMG')
    expect(kindTag('json')).toBe('JSON')
    expect(kindTag('other')).toBe('FILE')
  })
  it('writes kind, version and one fact: notes first, then the preview fact, else the age', () => {
    const now = 10 * H
    const base = { kind: 'markdown' as const, version: 3, createdAt: now - 2 * H }
    expect(rowFactLine(base, undefined, now)).toBe('Markdown · v3 · 2 h ago')
    expect(rowFactLine(base, '14 lines', now)).toBe('Markdown · v3 · 14 lines')
    expect(rowFactLine({ ...base, openNoteCount: 1 }, '14 lines', now)).toBe('Markdown · v3 · 1 open note')
    expect(rowFactLine({ kind: 'pptx', createdAt: now }, '8 slides', now)).toMatch(/ · v1 · 8 slides$/)
  })
  it('keys a fact by version and time so a new version drops the old count', () => {
    expect(factKey({ id: 'a', version: 2, createdAt: 1 })).not.toBe(factKey({ id: 'a', version: 3, createdAt: 1 }))
    expect(factKey({ id: 'a', createdAt: 1, updatedAt: 5 })).toBe('a:1:5')
  })
  it('counts lines without the trailing newline', () => {
    expect(lineCount('')).toBe(0)
    expect(lineCount('a')).toBe(1)
    expect(lineCount('a\nb\n')).toBe(2)
    expect(lineCount('a\n\nb')).toBe(3)
  })
  it('reads a fact from a loaded preview and none from a cut one', () => {
    expect(previewFact({ kind: 'slides', size: { w: 1, h: 1 }, slides: [{}, {}] as never }, 'pptx')).toBe('2 slides')
    expect(previewFact({ kind: 'slides', size: { w: 1, h: 1 }, slides: [] as never, truncatedSlides: 3 }, 'pptx')).toBeNull()
    expect(previewFact({ kind: 'text', text: '{\n}\n' }, 'json')).toBe('2 lines')
    expect(previewFact({ kind: 'text', text: 'a,b\n1,2', truncated: true }, 'json')).toBeNull()
    expect(previewFact({ kind: 'text', text: 'a,b\n1,2' }, 'csv', 1)).toBe('1 row')
    expect(previewFact({ kind: 'text', text: 'a,b\n1,2' }, 'csv')).toBeNull()
    expect(previewFact({ kind: 'image', dataUrl: 'data:' }, 'image')).toBeNull()
  })
})

describe('context sentence', () => {
  it('counts files, runs and open notes over the filtered rows', () => {
    const rows = [
      { runId: 'r1', openNoteCount: 2 },
      { runId: 'r1' },
      { runId: 'r2', openNoteCount: 1 }
    ]
    expect(filesSummary(rows, 3)).toEqual({ lead: '3 files', rest: ' from 2 runs · 3 open notes' })
    expect(filesSummary(rows.slice(1, 2), 3)).toEqual({ lead: '1 of 3 files', rest: ' from 1 run' })
    expect(filesSummary([], 0)).toEqual({ lead: '0 files', rest: '' })
  })
})

describe('reading tools', () => {
  it('steps the text size and holds at the ends', () => {
    expect(readTextScale(null)).toBe(1)
    expect(readTextScale('7')).toBe(1)
    expect(readTextScale('1.08')).toBe(1.08)
    expect(stepTextScale(1, 1)).toBe(1.08)
    expect(stepTextScale(1.4, 1)).toBe(1.4)
    expect(stepTextScale(0.85, -1)).toBe(0.85)
    expect(textScaleText(1.08)).toBe('Text size 108%')
  })
  it('builds the outline from headings, dropping empty ones and capping', () => {
    expect(outlineFrom([{ level: 1, text: ' Intro ' }, { level: 2, text: '' }, { level: 9, text: 'Deep\n  part' }])).toEqual([
      { level: 1, text: 'Intro', index: 0 },
      { level: 6, text: 'Deep part', index: 2 }
    ])
    expect(outlineFrom(Array.from({ length: 300 }, () => ({ level: 2, text: 'x' }))).length).toBe(OUTLINE_MAX)
  })
  it('finds plain text, case-insensitive, with no pattern syntax', () => {
    expect(findMatches('Abc abc ABC', 'abc')).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
      { start: 8, end: 11 }
    ])
    expect(findMatches('a.b axb', '.')).toEqual([{ start: 1, end: 2 }])
    expect(findMatches('aaa', '  ')).toEqual([])
    expect(findMatches('aaaa', 'a', 2)).toHaveLength(2)
    expect(findCountText(0, 3, 'a')).toBe('1 of 3')
    expect(findCountText(0, 0, 'a')).toBe('No matches')
    expect(findCountText(0, 0, '')).toBe('')
    expect(stepMatch(2, 3, 1)).toBe(0)
    expect(stepMatch(0, 3, -1)).toBe(2)
  })
})

describe('CSV', () => {
  const rows = [
    ['Endpoint', 'Requests'],
    ['GET /memos', '12400'],
    ['POST /memos', '3100'],
    ['GET /notes', '1']
  ]
  it('filters rows and always keeps the header', () => {
    expect(csvVisibleRows(rows, '')).toEqual([0, 1, 2, 3])
    expect(csvVisibleRows(rows, 'memos')).toEqual([0, 1, 2])
    expect(csvVisibleRows(rows, 'zzz')).toEqual([0])
  })
  it('counts data rows and columns', () => {
    expect(csvCountLine(rows, 4)).toBe('3 rows · 2 columns')
    expect(csvCountLine(rows, 3)).toBe('2 of 3 rows · 2 columns')
    expect(csvCountLine(rows, 4, true)).toBe('3 rows+ · 2 columns')
    expect(csvCountLine([], 0)).toBe('0 rows · 0 columns')
  })
})

describe('JSON tree', () => {
  it('builds a tree with position ids, never the keys', () => {
    const r = buildJsonTree('{"a":1,"b":[true,null,"x"],"<img>":{}}')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.root.text).toBe('3 keys')
    expect(r.root.children?.map((c) => [c.id, c.key, c.kind, c.text])).toEqual([
      ['$.0', 'a', 'number', '1'],
      ['$.1', 'b', 'array', '3 items'],
      ['$.2', '<img>', 'object', '0 keys']
    ])
    expect(r.root.children?.[1].children?.map((c) => c.text)).toEqual(['true', 'null', '"x"'])
    expect(jsonContainerIds(r.root)).toEqual(['$', '$.1', '$.2'])
    expect([...jsonDefaultOpen(r.root)]).toEqual(['$', '$.1', '$.2'])
    expect(visibleJsonNodes(r.root, new Set(['$'])).map((n) => n.id)).toEqual(['$', '$.0', '$.1', '$.2'])
    expect(visibleJsonNodes(r.root, new Set()).map((n) => n.id)).toEqual(['$'])
    expect(jsonParentId('$.1.2')).toBe('$.1')
    expect(jsonParentId('$')).toBeNull()
  })
  it('gives a reason for bad, cut or huge text', () => {
    expect(buildJsonTree('{').ok).toBe(false)
    expect(buildJsonTree('{}', true).ok).toBe(false)
    expect(buildJsonTree(JSON.stringify(Array.from({ length: 6000 }, (_, i) => i))).ok).toBe(false)
    expect(buildJsonTree('"just text"').ok).toBe(true)
  })
})

describe('image and deck', () => {
  it('reads the backdrop and writes the size line', () => {
    expect(readBackdrop(null)).toBe('checker')
    expect(readBackdrop('light')).toBe('light')
    expect(readBackdrop('url(x)')).toBe('checker')
    expect(imageSizeLine({ w: 512, h: 512 }, 18 * 1024)).toBe('512 × 512 · 18 KB')
    expect(imageSizeLine(null, 18 * 1024)).toBe('18 KB')
    expect(imageSizeLine({ w: 2, h: 3.4 }, undefined)).toBe('2 × 3')
  })
  it('moves through a deck with the Present keys', () => {
    expect(presentKey('ArrowRight', 0, 3)).toBe(1)
    expect(presentKey(' ', 2, 3)).toBe(2)
    expect(presentKey('PageUp', 0, 3)).toBe(0)
    expect(presentKey('End', 0, 3)).toBe(2)
    expect(presentKey('Home', 2, 3)).toBe(0)
    expect(presentKey('x', 0, 3)).toBeNull()
    expect(presentKey('ArrowRight', 0, 0)).toBeNull()
  })
})
