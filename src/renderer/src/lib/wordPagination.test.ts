import { describe, expect, it } from 'vitest'
import type { DocumentBlock } from '@shared/types'
import { blockText } from './outputNotes'
import { fragmentBlock, paginateWord, readablePaperColor } from './wordPagination'

const paragraph = (text: string): DocumentBlock => ({ type: 'paragraph', runs: [{ text }] })

describe('Word pagination', () => {
  it('keeps readable file ink and falls back to paper ink for low contrast', () => {
    expect(readablePaperColor('#ffffff')).toBeUndefined()
    expect(readablePaperColor('#aaaaaa')).toBeUndefined()
    expect(readablePaperColor('#1d3954')).toBe('#1d3954')
    expect(readablePaperColor('url(https://example.test/color)')).toBeUndefined()
  })
  it('projects a break inside an original paragraph without shifting stored note anchors', () => {
    const blocks = [paragraph('BeforeAfter'), paragraph('Next paragraph')]
    const pages = paginateWord(blocks, undefined, [{ block: 0, offset: 6 }], new Map(), new Map())
    expect(pages.map((p) => p.fragments.map((f) => [f.block, f.start, blockText(fragmentBlock(blocks[f.block], f))]))).toEqual([
      [[0, 0, 'Before']],
      [[0, 6, 'After'], [1, 0, 'Next paragraph']]
    ])
    expect(blockText(blocks[0]).slice(6, 11)).toBe('After')
  })

  it('breaks at measured overflow and restarts with the next section capacity', () => {
    const blocks = ['First', 'Second', 'Third', 'Fourth'].map(paragraph)
    const heights = new Map([['0:0', 60], ['1:0', 60], ['2:0', 50], ['3:0', 50]])
    const capacities = new Map([[-1, 100], [2, 125]])
    const pages = paginateWord(blocks, [{ startBlock: 2, header: 'Landscape' }], undefined, heights, capacities)
    expect(pages.map((page) => page.fragments.map((fragment) => fragment.block))).toEqual([[0], [1], [2, 3]])
    expect(pages[2].section?.header).toBe('Landscape')
  })

  it('keeps a list whole when a break falls inside its flattened text', () => {
    const list: DocumentBlock = { type: 'list', ordered: false, items: [[{ text: 'First' }], [{ text: 'Second' }]] }
    const pages = paginateWord([list], undefined, [{ block: 0, offset: 3 }, { block: 0, offset: 7 }], new Map(), new Map())
    expect(pages.map((page) => page.fragments.map((fragment) => fragment.block))).toEqual([[0]])
  })
})
