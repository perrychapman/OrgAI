import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import mammoth from 'mammoth'
import { expect, it, onTestFinished } from 'vitest'
import { blockText } from './diff'
import { para, R, run, SECT, W, wordDocx } from './docxTestKit'
import { htmlToBlocks } from './htmlBlocks'
import { previewDocxBuffer, previewFile } from './preview'

const pageBreak = '<w:br w:type="page"/>'

it('exposes Word section dimensions, margins, plain running text and file-supplied run styles', async () => {
  const first = SECT
  const second = '<w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="1440" w:right="720" w:bottom="1440" w:left="720"/></w:sectPr>'
  const buf = await wordDocx({
    body: para('Heading1', run('Introduction')) +
      `<w:p><w:pPr>${first}</w:pPr>${run('Last on first section')}</w:p>` +
      para(null, run('Normal '), run('accent', '<w:b/><w:color w:val="CC22AA"/><w:sz w:val="31"/><w:rFonts w:ascii="Aptos Display"/>')) +
      para(null, '<w:r><w:br w:type="page"/></w:r>') +
      para(null, run('After explicit break')),
    sect: second
  })
  const result = await previewDocxBuffer(buf)
  expect(result.kind).toBe('document')
  if (result.kind !== 'document') return
  expect(result.sections).toEqual([
    { startBlock: 0, page: { widthPt: 595.3, heightPt: 841.9, orientation: 'portrait', marginsPt: { top: 70.85, right: 56.7, bottom: 56.7, left: 56.7, header: 35.4, footer: 35.4 } }, header: 'HDR-TEXT Acme Corp confidential', footer: 'FTR-TEXT page ' },
    { startBlock: 2, page: { widthPt: 792, heightPt: 612, orientation: 'landscape', marginsPt: { top: 72, right: 36, bottom: 72, left: 36 } }, header: 'HDR-TEXT Acme Corp confidential', footer: 'FTR-TEXT page ' }
  ])
  expect(result.blocks[0]).toEqual({ type: 'heading', level: 1, runs: [{ text: 'Introduction', color: '#1f3864', font: 'Georgia', sizePt: 18 }] })
  expect(result.blocks[2]).toEqual({ type: 'paragraph', runs: [{ text: 'Normal ', font: 'Calibri', sizePt: 11 }, { text: 'accent', bold: true, color: '#cc22aa', font: 'Aptos Display', sizePt: 15.5 }] })
  expect(result.blocks[3]).toMatchObject({ type: 'paragraph', runs: [{ text: 'After explicit break' }] })
  expect(result.pageBreaks).toEqual([{ block: 3, offset: 0 }])
})

it('keeps pre-A14 block anchors through inline, adjacent, standalone and trailing page breaks', async () => {
  const list = (inner: string) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${inner}</w:p>`
  const standalone = para(null, `<w:r>${pageBreak}</w:r>`)
  const body = standalone +
    para('Heading1', run('Start')) +
    para(null,
      run('😀 Before ', '<w:color w:val="112233"/>'),
      `<w:r><w:rPr><w:b/><w:sz w:val="30"/></w:rPr><w:t>bold</w:t>${pageBreak.repeat(2)}<w:t>after</w:t></w:r>`,
      run(' tail', '<w:color w:val="445566"/>')) +
    standalone.repeat(2) +
    list(run('First')) + list(`<w:r><w:t>Second </w:t>${pageBreak}<w:t>item</w:t></w:r>`) +
    `<w:tbl><w:tr><w:tc>${para(null, run('Cell one'))}</w:tc><w:tc>${para(null, `<w:r><w:t>Cell </w:t>${pageBreak}<w:t>two</w:t></w:r>`)}</w:tc></w:tr></w:tbl>` +
    para(null, run('Final quote')) + standalone
  const bytes = await wordDocx({ body })
  const oldHtml = await mammoth.convertToHtml({ buffer: bytes }, { externalFileAccess: false, includeEmbeddedStyleMap: false } as Parameters<typeof mammoth.convertToHtml>[1])
  const baseline = htmlToBlocks(oldHtml.value).blocks
  const result = await previewDocxBuffer(bytes)
  const unbroken = await previewDocxBuffer(await wordDocx({ body: body.replaceAll(pageBreak, '') }))
  expect(result.kind).toBe('document')
  expect(unbroken.kind).toBe('document')
  if (result.kind !== 'document' || unbroken.kind !== 'document') return
  expect(result.blocks).toEqual(unbroken.blocks)
  expect(result.blocks.map((block) => [block.type, blockText(block)])).toEqual(baseline.map((block) => [block.type, blockText(block)]))
  expect(result.blocks[1]).toEqual({ type: 'paragraph', runs: [
    { text: '😀 Before ', color: '#112233', font: 'Calibri', sizePt: 11 },
    { text: 'boldafter', bold: true, font: 'Calibri', sizePt: 15 },
    { text: ' tail', color: '#445566', font: 'Calibri', sizePt: 11 }
  ] })
  for (const { index, start, end, quote } of [
    { index: 1, start: 14, end: 19, quote: 'after' },
    { index: 2, start: 13, end: 17, quote: 'item' },
    { index: 3, start: 14, end: 17, quote: 'two' },
    { index: 4, start: 6, end: 11, quote: 'quote' }
  ]) {
    expect(blockText(baseline[index]).slice(start, end)).toBe(quote)
    expect(blockText(result.blocks[index]).slice(start, end)).toBe(quote)
  }
  expect(result.pageBreaks).toEqual([
    { block: 0, offset: 0 },
    { block: 1, offset: 14 }, { block: 1, offset: 14 },
    { block: 2, offset: 0 }, { block: 2, offset: 0 },
    { block: 2, offset: 13 },
    { block: 3, offset: 14 },
    { block: 5, offset: 0 }
  ])
})

it('caps a run of adjacent page breaks independently of the existing content budget', async () => {
  const body = para(null, `<w:r><w:t>Before</w:t>${pageBreak.repeat(600)}<w:t>After</w:t></w:r>`)
  const result = await previewDocxBuffer(await wordDocx({ body }))
  expect(result.kind).toBe('document')
  if (result.kind !== 'document') return
  expect(result.blocks.map(blockText)).toEqual(['BeforeAfter'])
  expect(result.pageBreaks).toEqual(Array.from({ length: 499 }, () => ({ block: 0, offset: 6 })))
  expect(result.truncated).toBeUndefined()
})

it.each([false, true])('omits positions when a different rendered paragraph could claim the same text (alternate content: %s)', async (alternate) => {
  const first = para(null, `<w:r><w:t>Before</w:t><w:noBreakHyphen/>${pageBreak}<w:t>After</w:t></w:r>`)
  const duplicate = para(null, run('BeforeAfter'))
  const fallback = alternate
    ? `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Fallback>${duplicate}</mc:Fallback></mc:AlternateContent>`
    : duplicate
  const result = await previewDocxBuffer(await wordDocx({ body: first + fallback }))
  expect(result.kind).toBe('document')
  if (result.kind !== 'document') return
  expect(result.blocks.map(blockText)).toEqual(['Before‑After', 'BeforeAfter'])
  expect(result.pageBreaks).toBeUndefined()
})

it('ignores external, parent-relative and hostile header parts and unsafe style values', async () => {
  const section = '<w:sectPr><w:headerReference w:type="default" r:id="external"/><w:footerReference w:type="default" r:id="traversal"/><w:pgSz w:w="999999" w:h="-500"/><w:pgMar w:top="999999"/></w:sectPr>'
  const body = para(null, run('Safe text', '<w:color w:val="url(https://evil.example)"/><w:rFonts w:ascii="evil, serif"/><w:sz w:val="999"/>'))
  const result = await previewDocxBuffer(await wordDocx({
    styles: null, body, sect: section,
    extraRels: `<Relationship Id="external" Type="${R}/header" Target="https://evil.example/header.xml" TargetMode="External"/><Relationship Id="traversal" Type="${R}/footer" Target="../escape.xml"/>`,
    extra: { 'escape.xml': `<w:ftr xmlns:w="${W}">${para(null, run('OUTSIDE'))}</w:ftr>` }
  }))
  expect(result).toMatchObject({
    kind: 'document',
    blocks: [{ type: 'paragraph', runs: [{ text: 'Safe text' }] }],
    sections: [{ startBlock: 0, page: { widthPt: 612, heightPt: 792, marginsPt: { top: 72 } } }]
  })
  expect(JSON.stringify(result)).not.toMatch(/OUTSIDE|evil|Calibri|sizePt|color/)

  const malformed = await previewDocxBuffer(await wordDocx({
    body,
    extra: { 'word/header1.xml': `<!DOCTYPE w:hdr [<!ENTITY secret SYSTEM "file:///secret">]><w:hdr xmlns:w="${W}">&secret;</w:hdr>` }
  }))
  expect(malformed).toMatchObject({ kind: 'document', sections: [{ footer: 'FTR-TEXT page ' }] })
  expect(malformed.kind === 'document' && malformed.sections?.[0].header).toBeUndefined()
})

it.each(['word/./header1.xml', 'word//header1.xml', 'word/other/../header1.xml'])('refuses a JSZip alias for a budgeted part (%s)', async (name) => {
  const result = await previewDocxBuffer(await wordDocx({
    extra: { [name]: `<w:hdr xmlns:w="${W}">${para(null, run('alias'))}</w:hdr>` }
  }))
  expect(result).toMatchObject({ kind: 'none', reason: expect.stringContaining('could read differently') })
})

it('preserves the original hyperlink if repeating it in styled fragments exceeds the overlay budget', async () => {
  const url = `https://example.invalid/${'x'.repeat(3500)}`
  const formatted = Array.from({ length: 400 }, (_, i) => run('x', i % 2 ? '<w:color w:val="AA9900"/>' : '<w:color w:val="0011CC"/>')).join('')
  const result = await previewDocxBuffer(await wordDocx({
    body: para(null, `<w:hyperlink r:id="long">${formatted}</w:hyperlink>`),
    extraRels: `<Relationship Id="long" Type="${R}/hyperlink" Target="${url}" TargetMode="External"/>`
  }))
  expect(result).toMatchObject({ kind: 'document', blocks: [{ type: 'paragraph', runs: [{ text: 'x'.repeat(400), href: url }] }] })
  expect(JSON.stringify(result).length).toBeLessThan(5_000)
})

it('refuses a base viewer response whose existing link attributes exceed the host budget', async () => {
  const url = `https://example.invalid/${'x'.repeat(3950)}`
  const cell = run('linked', '<w:b/>') + run('plain')
  const body = para(null, `<w:hyperlink r:id="long">${cell.repeat(2200)}</w:hyperlink>`)
  const bytes = await wordDocx({
    body,
    extraRels: `<Relationship Id="long" Type="${R}/hyperlink" Target="${url}" TargetMode="External"/>`
  })
  const dir = mkdtempSync(join(tmpdir(), 'orgai-word-wire-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'wire.docx')
  writeFileSync(file, bytes)
  expect(await previewFile(file, 'docx', { viewer: true })).toMatchObject({ kind: 'none', reason: expect.stringContaining('too large to preview') })
  expect((await previewFile(file, 'docx')).kind).toBe('document')
})
