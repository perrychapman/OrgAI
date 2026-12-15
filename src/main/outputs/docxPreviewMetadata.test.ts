import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { para, R, run, SECT, W, wordDocx } from './docxTestKit'
import { previewDocxBuffer, previewFile } from './preview'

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
  expect(result.blocks[3]).toEqual({ type: 'pageBreak' })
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
