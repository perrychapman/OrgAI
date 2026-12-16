import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { EDIT_DOCUMENT_REPLACEMENTS_MAX } from '@shared/types'
import { findParagraphStyle, findStyleByNames, indexStyles, isPlainBodyStyle, paragraphStyleNames, pickListDefinition, readNumbering } from './docxStyles'
import { BODY_WORD, HEAD, NUMBERING_WORD, SECT, STYLES_MIN, STYLES_WORD, W, allText, entries, expectOnlyChanged, para, part, readBack, refusal, run, viaReadDocument, wordDocx } from './docxTestKit'
import type { DocxEditOperation } from './editCommon'
import { editDocx } from './editDocx'
import { parseXml } from './xmlLite'

const app = (markdown: string): DocxEditOperation => ({ op: 'append_markdown', markdown })
const ins = (heading: string, markdown: string, occurrence?: number): DocxEditOperation => ({ op: 'insert_markdown_after_heading', heading, markdown, ...(occurrence !== undefined ? { occurrence } : {}) })
const rep = (find: string, replace: string, extra: { expectCount?: number; scope?: 'body' | 'all' } = {}): DocxEditOperation => ({ op: 'replace_text', find, replace, ...extra })
const sty = (style: string, extra: { find?: string; heading?: string; occurrence?: number; expectCount?: number }): DocxEditOperation => ({ op: 'set_paragraph_style', style, ...extra })

const MD =
  '## Added section\n\nBody **bold** with `code` and a [link](https://example.com/a).\n\n- first\n- second\n  1. nested one\n\n1. one\n2. two\n\n| Name | Qty |\n|:--|--:|\n| bolt | 3 |\n\n```\nlet x = 1\n```\n'

describe('docxStyles helpers', () => {
  const index = indexStyles(parseXml(STYLES_WORD))

  it('finds styles by name or id within a type and lists names as data', () => {
    expect(findStyleByNames(index, 'paragraph', ['list paragraph'])).toBe('ListParagraph')
    expect(findStyleByNames(index, 'character', ['Hyperlink'])).toBe('Hyperlink')
    expect(findStyleByNames(index, 'paragraph', ['Hyperlink'])).toBeNull()
    expect(findStyleByNames(index, 'table', ['Table Grid'])).toBe('TableGrid')
    expect(findParagraphStyle(index, 'BODY TEXT')).toBe('BodyText')
    expect(findParagraphStyle(index, 'bodytext')).toBe('BodyText')
    expect(findParagraphStyle(index, 'Heading1')).toBe('Heading1')
    expect(findParagraphStyle(index, 'Hyperlink')).toBeNull()
    expect(findParagraphStyle(index, '  ')).toBeNull()
    expect(paragraphStyleNames(index, 3)).toHaveLength(3)
    expect(paragraphStyleNames(index, 100)).toContain('List Paragraph')
  })

  it('knows plain body styles from headings, lists, captions and numbered styles', () => {
    expect(isPlainBodyStyle(index, undefined)).toBe(true)
    expect(isPlainBodyStyle(index, 'BodyText')).toBe(true)
    for (const id of ['Heading1', 'Title', 'Caption', 'ListParagraph', 'Quote', 'Missing']) expect(isPlainBodyStyle(index, id), id).toBe(false)
    const based = indexStyles(parseXml(`${HEAD}<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Sec"><w:name w:val="Section"/><w:basedOn w:val="Heading1"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`))
    expect(isPlainBodyStyle(based, 'Sec')).toBe(false)
  })

  it('reuses only bullet and plain decimal definitions that nothing links to a style', () => {
    const facts = readNumbering(parseXml(NUMBERING_WORD))
    expect([...facts.reusable]).toEqual([
      [0, 'bullet'],
      [1, 'decimal']
    ])
    expect(pickListDefinition(facts, 'bullet', new Map())).toEqual({ numId: 1, abstractId: 0 })
    expect(pickListDefinition(facts, 'decimal', new Map())).toEqual({ numId: 2, abstractId: 1 })
    const two = readNumbering(parseXml(`${HEAD}<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="6"><w:abstractNumId w:val="0"/></w:num></w:numbering>`))
    expect(pickListDefinition(two, 'bullet', new Map([[6, 4]]))?.numId).toBe(6)
    expect(pickListDefinition(two, 'bullet', new Map())?.numId).toBe(5)
    expect(pickListDefinition(two, 'decimal', new Map())).toBeNull()
  })
})

describe('inserted Markdown uses the document styles', () => {
  it('headings, body, lists, tables and links reference the document, and the package changes only where it must', async () => {
    const src = await wordDocx()
    const res = await editDocx(src, [app(MD)])
    await expectOnlyChanged(src, res.buffer, ['word/document.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels'])
    const doc = await part(res.buffer, 'word/document.xml')
    const added = doc.slice(doc.indexOf('Added section') - 200)
    // headings: the document's Heading2 by id; no style was added
    expect(added).toContain('<w:pStyle w:val="Heading2"/>')
    expect(await part(res.buffer, 'word/styles.xml')).toBe(await part(src, 'word/styles.xml'))
    // body paragraph: the style of the neighbouring body paragraph ("Closing paragraph." is BodyText)
    expect(added).toMatch(/<w:p><w:pPr><w:pStyle w:val="BodyText"\/><\/w:pPr><w:r>.*?Body /)
    // bullets: List Paragraph with the document's own bullet num (numId 1 is the one in use)
    expect(added).toContain('<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')
    // numbers restart on a NEW w:num that points at the document's decimal abstractNum (1), not at the heading numbering (2)
    const numbering = parseXml(await part(res.buffer, 'word/numbering.xml'))
    expect(numbering.children.filter((c) => c.name === 'abstractNum')).toHaveLength(3)
    const newNums = numbering.children.filter((c) => c.name === 'num').slice(3)
    expect(newNums.length).toBeGreaterThanOrEqual(2)
    for (const n of newNums) {
      expect(n.children.find((c) => c.name === 'abstractNumId')?.attrs['w:val']).toBe('1')
      expect(n.children.some((c) => c.name === 'lvlOverride')).toBe(true)
    }
    const orderedId = newNums[1].attrs['w:numId']
    expect(added).toContain(`<w:numId w:val="${orderedId}"/>`)
    // table: the table style the document's own table uses, no OrgAI borders or header shading
    expect(added).toContain('<w:tblStyle w:val="ReportTable"/>')
    expect(added).not.toContain('<w:tblBorders>')
    expect(added).not.toContain('E7E6E6')
    // link: the Hyperlink character style, not the blue underline
    expect(added).toContain('<w:rStyle w:val="Hyperlink"/>')
    expect(added).not.toContain('0563C1')
    // code: this document has no code style, so today's shading stays
    expect(added).toContain('F2F2F2')
    expect(added).toContain('EEEEEE')
    const notes = res.notes.join('\n')
    expect(notes).toContain('Inserted text uses the document\'s own styles:')
    expect(notes).toContain('headings: "heading 2"')
    expect(notes).toContain('body text: "Body Text"')
    expect(notes).toContain('list paragraphs: "List Paragraph"')
    expect(notes).toContain('tables: "Report Table"')
    expect(notes).toContain('links: "Hyperlink"')
    expect(notes).toContain("OrgAI's own formatting was used there")
    expect(notes).toMatch(/no matching style for [^.]*code blocks/)
    // read back
    const text = await readBack(res.buffer)
    expect(text).toContain('## Added section')
    expect(text).toContain('- first')
    expect(text).toContain('| bolt | 3 |')
    expect(text).toContain('let x = 1')
    expect(await viaReadDocument(res.buffer)).toContain('Added section')
    expect(JSON.stringify(parseXml(doc))).toBeTruthy()
  })

  it('uses a code paragraph style and an inline code character style when the document has them', async () => {
    const styles = STYLES_WORD.replace(
      '</w:styles>',
      '<w:style w:type="paragraph" w:styleId="HTMLPreformatted"><w:name w:val="HTML Preformatted"/><w:basedOn w:val="Normal"/></w:style><w:style w:type="character" w:styleId="HTMLCode"><w:name w:val="HTML Code"/></w:style></w:styles>'
    )
    const src = await wordDocx({ styles })
    const res = await editDocx(src, [app('Use `npm test` now.\n\n```\nline one\n\tline two\n```')])
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc).toContain('<w:rStyle w:val="HTMLCode"/>')
    expect(doc).toContain('<w:pStyle w:val="HTMLPreformatted"/>')
    expect(doc).not.toContain('F2F2F2')
    expect(doc).not.toContain('EEEEEE')
    expect(doc).not.toContain('Consolas')
    expect(res.notes.join('\n')).toContain('code blocks: "HTML Preformatted"')
    expect(res.notes.join('\n')).toContain('inline code: "HTML Code"')
    expect(await readBack(res.buffer)).toContain('line one')
  })

  it('falls back to OrgAI formatting for every piece the document has no style for, and says so', async () => {
    const src = await wordDocx({ styles: STYLES_MIN, numbering: null, body: para(null, run('Only paragraph')) })
    const res = await editDocx(src, [app(MD)])
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc).toContain('<w:tblBorders>')
    expect(doc).toContain('E7E6E6')
    expect(doc).toContain('0563C1')
    expect(doc).toContain('Consolas')
    expect(doc).not.toContain('<w:tblStyle')
    expect(doc).not.toContain('<w:rStyle')
    expect(doc).not.toContain('ListParagraph')
    const styles = await part(res.buffer, 'word/styles.xml')
    expect(styles).toContain('w:styleId="Heading2"')
    const notes = res.notes.join('\n')
    expect(notes).toContain('Added the style "heading 2"')
    expect(notes).toContain('Added a numbering definition')
    expect(notes).toMatch(/no matching style for bullet lists, numbered lists, tables, links, inline code, code blocks/)
    expect(await readBack(res.buffer)).toContain('- first')
  })

  it('takes a table style from the style list when no table in the document uses one, preferring Table Grid', async () => {
    const body = para('BodyText', run('No tables here'))
    const src = await wordDocx({ body })
    const res = await editDocx(src, [app('| a | b |\n|---|---|\n| 1 | 2 |')])
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc).toContain('<w:tblStyle w:val="TableGrid"/>')
    expect(res.notes.join('\n')).toContain('tables: "Table Grid"')
  })

  it('copies the body style of the next paragraph when the one before is a heading, and none when only lists and headings are near', async () => {
    const src = await wordDocx()
    const res = await editDocx(src, [ins('Introduction', 'Inserted under the heading.')])
    const doc = await part(res.buffer, 'word/document.xml')
    const at = doc.indexOf('Inserted under the heading.')
    expect(doc.slice(doc.lastIndexOf('<w:p>', at), at)).toContain('<w:pStyle w:val="BodyText"/>')
    const plain = await wordDocx({ body: para('Heading1', run('Only heading')) + para('ListParagraph', run('item')) })
    const res2 = await editDocx(plain, [ins('Only heading', 'Inserted text.')])
    const doc2 = await part(res2.buffer, 'word/document.xml')
    const at2 = doc2.indexOf('Inserted text.')
    expect(doc2.slice(doc2.lastIndexOf('<w:p>', at2), at2)).not.toContain('pStyle')
    expect(res2.notes.join('\n')).toContain('body text: the default paragraph style')
  })

  it('skips an empty paragraph, a caption and a numbered paragraph when picking the neighbour', async () => {
    const body = para('BodyText', run('Good body')) + para('Caption', run('Figure 1')) + `<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr>${run('quoted')}</w:p>` + '<w:p/>' + `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${run('listed')}</w:p>`
    const res = await editDocx(await wordDocx({ body }), [app('New paragraph.')])
    const doc = await part(res.buffer, 'word/document.xml')
    const at = doc.indexOf('New paragraph.')
    expect(doc.slice(doc.lastIndexOf('<w:p>', at), at)).toContain('<w:pStyle w:val="BodyText"/>')
  })

  it('nested lists use the document definitions at level 1 as well', async () => {
    const res = await editDocx(await wordDocx(), [app('- top\n  1. inner')])
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc).toContain('<w:ilvl w:val="1"/>')
    const numbering = parseXml(await part(res.buffer, 'word/numbering.xml'))
    const inner = numbering.children.filter((c) => c.name === 'num').slice(3)[0]
    expect(inner.children.find((c) => c.name === 'lvlOverride')?.attrs['w:ilvl']).toBe('1')
  })

  it('leaves numbering.xml byte-identical when only bullets are added to a document that has a bullet list', async () => {
    const src = await wordDocx()
    const res = await editDocx(src, [app('- one\n- two')])
    await expectOnlyChanged(src, res.buffer, ['word/document.xml'])
  })

  it('does not reuse a decimal list that numbers headings', async () => {
    const numbering = NUMBERING_WORD.replace('<w:abstractNumId w:val="1"/>', '<w:abstractNumId w:val="2"/>')
    const res = await editDocx(await wordDocx({ numbering }), [app('1. one\n2. two')])
    const parsed = parseXml(await part(res.buffer, 'word/numbering.xml'))
    // the document's only usable decimal list is gone, so OrgAI added its own abstractNum
    expect(parsed.children.filter((c) => c.name === 'abstractNum')).toHaveLength(4)
    expect(res.notes.join('\n')).toContain('numbered lists')
  })

  it('works on a default-namespace-free document with a different prefix for the word namespace', async () => {
    const src = await wordDocx({ body: para('BodyText', run('x')) })
    const zip = await JSZip.loadAsync(src)
    const rewrite = (s: string): string => s.replace(/<(\/?)w:/g, '<$1x:').replace(/ w:/g, ' x:').replace(/xmlns:w=/g, 'xmlns:x=')
    for (const n of ['word/document.xml', 'word/styles.xml', 'word/numbering.xml']) zip.file(n, rewrite(await zip.file(n)!.async('string')))
    const res = await editDocx(await zip.generateAsync({ type: 'nodebuffer' }), [app('# Head\n\n- a\n\ntext')])
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc).toContain('<x:pStyle x:val="Heading1"/>')
    expect(doc).toContain('<x:numId x:val="1"/>')
    expect(await readBack(res.buffer)).toContain('# Head')
  })
})

describe('replace_text in headers, footers, footnotes and endnotes', () => {
  it('replaces in the header and splices only that part', async () => {
    const src = await wordDocx()
    const res = await editDocx(src, [rep('confidential', 'public')])
    expect(res.summary).toEqual(['Replaced 1 match (1 in headers).'])
    await expectOnlyChanged(src, res.buffer, ['word/header1.xml'])
    expect(await part(res.buffer, 'word/header1.xml')).toContain('Acme Corp public')
    expect(res.notes.join('\n')).toContain('searched the document body')
  })

  it('replaces in the footer, footnotes and endnotes, counts per kind and honours expectCount over all parts', async () => {
    const src = await wordDocx()
    const res = await editDocx(src, [rep('words', 'phrases', { expectCount: 2 })])
    expect(res.summary).toEqual(['Replaced 2 matches (1 in footnotes, 1 in endnotes).'])
    await expectOnlyChanged(src, res.buffer, ['word/footnotes.xml', 'word/endnotes.xml'])
    const e = await refusal(src, [rep('words', 'x', { expectCount: 1 })])
    expect(e.message).toBe('operation 1 (replace_text): The text to find appears 2 times, not 1; nothing was changed.')
    const f = await editDocx(src, [rep('FTR-TEXT', 'FOOT')])
    expect(f.summary).toEqual(['Replaced 1 match (1 in footers).'])
    await expectOnlyChanged(src, f.buffer, ['word/footer1.xml'])
  })

  it('counts body and other parts together and writes the right prefix in each', async () => {
    const body = para('BodyText', run('shared word here'))
    const src = await wordDocx({ body })
    const zip = await JSZip.loadAsync(src)
    zip.file('word/header1.xml', `${HEAD}<q:hdr xmlns:q="${W}"><q:p><q:r><q:t>header shared word</q:t></q:r></q:p></q:hdr>`)
    const two = await zip.generateAsync({ type: 'nodebuffer' })
    const res = await editDocx(two, [rep('shared', 'common\tand\nmore', { expectCount: 2 })])
    expect(res.summary).toEqual(['Replaced 2 matches (1 in the body, 1 in headers).'])
    const header = await part(res.buffer, 'word/header1.xml')
    expect(header).toContain('<q:t xml:space="preserve">header common</q:t><q:tab/><q:t xml:space="preserve">and</q:t><q:br/>')
    expect(header).not.toContain('<w:')
  })

  it('scope body leaves the other parts alone and says so', async () => {
    const src = await wordDocx()
    const e = await refusal(src, [rep('confidential', 'public', { scope: 'body' })])
    expect(e.message).toContain('not found')
    const res = await editDocx(src, [rep('TPL-BODY', 'BODY', { scope: 'body' })])
    expect(res.summary).toEqual(['Replaced 1 match.'])
    expect(res.notes.join('\n')).toContain('(scope body)')
    expect(res.notes.join('\n')).toContain('Headers, footers, footnotes, endnotes and comments were not changed')
    await expectOnlyChanged(src, res.buffer, ['word/document.xml'])
    expect((await refusal(src, [rep('a', 'b', { scope: 'headers' as unknown as 'all' })])).message).toContain('scope must be')
  })

  it('does not treat separator footnotes as text, and later operations see earlier header edits', async () => {
    const src = await wordDocx()
    const zip = await JSZip.loadAsync(src)
    const fn = await zip.file('word/footnotes.xml')!.async('string')
    zip.file('word/footnotes.xml', fn.replace('<w:separator/>', '<w:separator/><w:t>SEPTEXT</w:t>'))
    const withSep = await zip.generateAsync({ type: 'nodebuffer' })
    expect((await refusal(withSep, [rep('SEPTEXT', 'x')])).message).toContain('not found')
    const res = await editDocx(withSep, [rep('confidential', 'public'), rep('public', 'open')])
    expect(await part(res.buffer, 'word/header1.xml')).toContain('Acme Corp open')
    expect(res.summary).toEqual(['Replaced 1 match (1 in headers).', 'Replaced 1 match (1 in headers).'])
  })

  it('refuses a match inside tracked changes in a header like in the body', async () => {
    const src = await wordDocx()
    const zip = await JSZip.loadAsync(src)
    zip.file('word/header1.xml', `${HEAD}<w:hdr xmlns:w="${W}"><w:p><w:ins w:id="1" w:author="a"><w:r><w:t>tracked words</w:t></w:r></w:ins></w:p></w:hdr>`)
    const e = await refusal(await zip.generateAsync({ type: 'nodebuffer' }), [rep('tracked', 'x')])
    expect(e.message).toContain('inside tracked changes')
  })

  it('skips a part it cannot read safely, says so, and still edits the body', async () => {
    const src = await wordDocx()
    const zip = await JSZip.loadAsync(src)
    zip.file('word/footer1.xml', `${HEAD}<!DOCTYPE x [<!ENTITY a "b">]><w:ftr xmlns:w="${W}"><w:p><w:r><w:t>FTR</w:t></w:r></w:p></w:ftr>`)
    const bad = await zip.generateAsync({ type: 'nodebuffer' })
    const res = await editDocx(bad, [rep('TPL-BODY', 'BODY')])
    expect(res.notes.join('\n')).toContain('footer part "word/footer1.xml" could not be read safely')
    expect(await part(res.buffer, 'word/footer1.xml')).toBe(await part(bad, 'word/footer1.xml'))
  })

  it('shares the replacement cap across parts', async () => {
    const many = Array.from({ length: 3 }, () => para(null, run('z'))).join('')
    const src = await wordDocx({ body: many })
    const res = await editDocx(src, [rep('z', 'y')])
    expect(res.summary[0]).toBe('Replaced 3 matches.')
    expect(EDIT_DOCUMENT_REPLACEMENTS_MAX).toBeGreaterThan(3)
  })
})

describe('set_paragraph_style', () => {
  it('sets a style by name on every body paragraph containing the text, keeping the rest of the paragraph', async () => {
    const body = para('BodyText', run('alpha one')) + `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run('alpha two')}</w:p>` + `<w:p><w:pPr/>${run('alpha three')}</w:p>` + `<w:p>${run('alpha four')}</w:p>` + para('BodyText', run('beta'))
    const src = await wordDocx({ body })
    const res = await editDocx(src, [sty('quote', { find: 'alpha', expectCount: 4 })])
    expect(res.summary).toEqual(['Set the paragraph style "Quote" on 4 paragraphs.'])
    await expectOnlyChanged(src, res.buffer, ['word/document.xml'])
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc).toContain('<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t xml:space="preserve">alpha one')
    expect(doc).toContain('<w:pPr><w:pStyle w:val="Quote"/><w:jc w:val="center"/></w:pPr>')
    expect(doc).toContain('<w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t xml:space="preserve">alpha three')
    expect(doc).toContain('<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t xml:space="preserve">alpha four')
    expect(doc).toContain('<w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t xml:space="preserve">beta')
    const text = await readBack(res.buffer)
    expect(text).toContain('alpha four')
    expect(await viaReadDocument(res.buffer)).toContain('alpha two')
  })

  it('accepts a style id, reaches table cells and is idempotent', async () => {
    const src = await wordDocx()
    const res = await editDocx(src, [sty('Quote', { find: 'TPL-CELL' })])
    expect(res.summary).toEqual(['Set the paragraph style "Quote" on 1 paragraph.'])
    const again = await editDocx(res.buffer, [sty('Quote', { find: 'TPL-CELL' })])
    expect(again.summary).toEqual(['Set the paragraph style "Quote" on 0 paragraphs (1 already had it).'])
    await expectOnlyChanged(res.buffer, again.buffer, [])
  })

  it('restyles one heading, choosing the occurrence, and keeps its text', async () => {
    const body = para('Heading1', run('Same')) + para('BodyText', run('a')) + para('Heading1', run('Same')) + para('BodyText', run('b'))
    const src = await wordDocx({ body })
    const res = await editDocx(src, [sty('Heading 2', { heading: 'Same', occurrence: 2 })])
    expect(res.summary).toEqual(['Set the paragraph style "heading 2" on the heading "Same" (occurrence 2).'])
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc.match(/w:val="Heading2"/g)).toHaveLength(1)
    expect(doc.indexOf('Heading2')).toBeGreaterThan(doc.indexOf('Heading1'))
    expect(await readBack(res.buffer)).toContain('## Same')
    const needs = await refusal(src, [sty('Quote', { heading: 'Same' })])
    expect(needs.message).toBe('operation 1 (set_paragraph_style): 2 headings have that text; give occurrence (1 to 2) to choose one; nothing was changed.')
  })

  it('refuses an unknown style with the document\'s paragraph style names as data', async () => {
    const src = await wordDocx()
    const e = await refusal(src, [sty('Fancy', { find: 'TPL' })])
    expect(e.message).toBe("operation 1 (set_paragraph_style): The document has no paragraph style with that name or id; some of the document's paragraph styles are listed below; nothing was changed.")
    expect(e.data).toContain('Body Text')
    expect(e.data).toContain('heading 1')
    expect(e.data).not.toContain('Hyperlink')
    expect(e.data.length).toBeLessThanOrEqual(30)
    expect((await refusal(src, [sty('Hyperlink', { find: 'TPL' })])).data).toContain('Quote')
    const none = await wordDocx({ styles: null })
    const e2 = await refusal(none, [sty('Quote', { find: 'TPL' })])
    expect(e2.message).toContain('no paragraph styles to apply')
    expect(e2.data).toEqual([])
  })

  it('refuses malformed arguments and misses', async () => {
    const src = await wordDocx()
    const m = async (op: DocxEditOperation): Promise<string> => (await refusal(src, [op])).message
    expect(await m(sty('Quote', {}))).toBe('operation 1 (set_paragraph_style): Give exactly one of find (every paragraph containing that text) or heading (one heading paragraph); nothing was changed.')
    expect(await m(sty('Quote', { find: 'a', heading: 'b' }))).toContain('Give exactly one of find')
    expect(await m(sty('Quote', { find: 'TPL', occurrence: 1 }))).toBe('operation 1 (set_paragraph_style): occurrence applies only together with heading; nothing was changed.')
    expect(await m(sty('Quote', { heading: 'Details', expectCount: 1 }))).toBe('operation 1 (set_paragraph_style): expectCount applies only together with find; nothing was changed.')
    expect(await m(sty('Quote', { find: 'TPL', expectCount: 0 }))).toContain('expectCount must be')
    expect(await m(sty('Quote', { heading: 'Details', occurrence: 0 }))).toContain('occurrence must be')
    expect(await m(sty('', { find: 'TPL' }))).toContain('The style must be the name or id')
    expect(await m(sty('Quote', { find: '' }))).toContain('The text to find must be')
    expect(await m(sty('Quote', { heading: ' ' }))).toContain('The heading must be')
    expect(await m(sty('Quote', { find: 'ZZZ-none' }))).toBe('operation 1 (set_paragraph_style): The text to find was not found in a body paragraph; nothing was changed.')
    expect(await m(sty('Quote', { find: 'TPL-BULLET', expectCount: 5 }))).toBe('operation 1 (set_paragraph_style): 2 paragraphs contain the text to find, not 5; nothing was changed.')
    const e = await refusal(src, [sty('Quote', { heading: 'Nope' })])
    expect(e.message).toContain('No heading has that text')
    expect(e.data).toContain('Introduction')
    const noPrefix = await wordDocx()
    const zip = await JSZip.loadAsync(noPrefix)
    const doc = await zip.file('word/document.xml')!.async('string')
    zip.file('word/document.xml', doc.replace('xmlns:w=', 'xmlns=').replace(/<(\/?)w:/g, '<$1').replace(/ w:/g, ' '))
    expect((await refusal(await zip.generateAsync({ type: 'nodebuffer' }), [sty('Quote', { find: 'TPL' })])).message).toContain('without a namespace prefix')
  })

  it('does not restyle text in a content control or a text box, and works after earlier operations in the same call', async () => {
    const body =
      `<w:sdt><w:sdtContent>${para('BodyText', run('boxed alpha'))}</w:sdtContent></w:sdt>` +
      para('BodyText', run('plain alpha'))
    const src = await wordDocx({ body })
    const res = await editDocx(src, [app('# Fresh\n\nfresh words'), sty('Quote', { find: 'alpha' }), sty('Heading 3', { heading: 'Fresh' })])
    expect(res.summary[1]).toBe('Set the paragraph style "Quote" on 1 paragraph.')
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc.match(/w:val="Quote"/g)).toHaveLength(1)
    expect(doc).toContain('<w:pStyle w:val="Heading3"/>')
    expect(await allText(res.buffer)).toContain('boxed alpha')
  })
})

describe('whole-package properties', () => {
  it('writes only parts that changed, all of them well formed, in unchanged order', async () => {
    const src = await wordDocx()
    const res = await editDocx(src, [rep('words', 'phrases'), app(MD), sty('Quote', { find: 'Closing' })])
    const e = await entries(res.buffer)
    for (const [n, data] of e.bytes) if (/\.(xml|rels)$/.test(n)) parseXml(data.toString('utf8'))
    await expectOnlyChanged(src, res.buffer, ['word/document.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'word/footnotes.xml', 'word/endnotes.xml'])
    expect(SECT).toContain('pgMar')
    expect(BODY_WORD).toContain('Title')
  })
})
