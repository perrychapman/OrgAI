import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { EDIT_DOCUMENT_CELLS_MAX, OUTPUT_XLSX_CELL_MAX_CHARS, type DocumentEditCell } from '@shared/types'
import { EditRefusal, type XlsxEditOperation } from './editCommon'
import { colLetters, editXlsx, sheetNameProblem } from './editXlsx'
import { loadXlsxWorkbook } from './preview'
import { documentText, type DocumentText } from './readDocument'
import { DOCUMENT_HEAD_BYTES, documentReadPlan } from './sniff'
import { SHEET_DATA, SHEET_SUMMARY, WORKBOOK, changedParts, makeBook, miniBook, partsOf, textOf } from './xlsxTestBook'

type Op = XlsxEditOperation
const cells = (sheet: string, start: string, values: DocumentEditCell[][]): Op => ({ op: 'set_cells', sheet, start, values })
const one = (op: Op): Op[] => [op]

async function open(buf: Buffer): Promise<ExcelJS.Workbook> {
  const r = await loadXlsxWorkbook(buf)
  if ('problem' in r) throw new Error(r.problem)
  return r.wb
}

async function refusal(buf: Buffer, ops: Op[]): Promise<EditRefusal> {
  try {
    await editXlsx(buf, ops)
  } catch (e) {
    if (e instanceof EditRefusal) return e
    throw e
  }
  throw new Error('expected a refusal')
}

/** A cell element of a sheet's XML, whole. */
function cellXml(xml: string, ref: string): string {
  const m = new RegExp(`<c r="${ref}"(?:[^>]*/>|[^>]*>.*?</c>)`).exec(xml)
  return m ? m[0] : ''
}

/** An exceljs-written ordinary workbook (shared strings, styles, widths) for the generic validation tests. */
async function basic(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Data')
  ws.addRow(['Name', 'Qty', 'Price'])
  ws.addRow(['bolt', 3, 1.5])
  ws.addRow(['nut', 4, 0.25])
  ws.getRow(1).font = { bold: true }
  ws.getColumn(1).width = 30
  ws.getCell('C2').numFmt = '0.00'
  wb.addWorksheet('Other').addRow(['keep', 'me'])
  wb.addWorksheet('Hidden', { state: 'hidden' }).addRow(['secret'])
  return Buffer.from(await wb.xlsx.writeBuffer())
}

const SHEET_XML = 'xl/worksheets/sheet1.xml'
const sorted = (l: string[]): string[] => [...l].sort()

describe('set_cells on a workbook laid out like Excel writes it', () => {
  it('changes only the sheet, the workbook calculation setting and the calc chain; every other part is byte for byte', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one(cells('Data', 'B2', [[10]])))
    expect(r.summary).toEqual(['Set 1 cell on "Data" from B2 to B2.'])
    expect(await changedParts(buf, r.buffer)).toEqual(sorted(['[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/calcChain.xml', SHEET_XML, 'xl/workbook.xml']))
    const before = await partsOf(buf)
    const after = await partsOf(r.buffer)
    for (const n of ['xl/styles.xml', 'xl/sharedStrings.xml', 'xl/tables/table1.xml', 'xl/charts/chart1.xml', 'xl/drawings/drawing1.xml', 'xl/comments1.xml', 'docProps/custom.xml', 'docProps/app.xml', 'xl/unknown/blob.dat', 'customXml/item1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml', 'xl/printerSettings/printerSettings1.bin', 'xl/drawings/vmlDrawing1.vml']) {
      expect(after.get(n)!.equals(before.get(n)!), n).toBe(true)
    }
    // the order of the parts is the original one
    expect([...after.keys()].filter((n) => before.has(n))).toEqual([...before.keys()].filter((n) => after.has(n)))
  })

  it('splices the sheet: only the touched row is rebuilt, everything else in it is the original text', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one(cells('Data', 'B2', [[10]])))
    const xml = await textOf(r.buffer, SHEET_XML)
    const orig = SHEET_DATA
    // row 1 and row 3 are the same text; rows 2 lost only its `spans` hint
    expect(xml).toContain(orig.slice(orig.indexOf('<row r="1"'), orig.indexOf('<row r="2"')))
    expect(xml).toContain(orig.slice(orig.indexOf('<row r="3"'), orig.indexOf('</sheetData>')))
    expect(xml).toContain('<row r="2" x14ac:dyDescent="0.25">')
    // everything outside sheetData is untouched
    for (const keep of [
      '<sheetPr><tabColor rgb="FF00B050"/></sheetPr>',
      '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>',
      '<cols><col min="1" max="1" width="20.7109375" customWidth="1"/><col min="2" max="3" width="12.7109375" style="2" customWidth="1"/></cols>',
      '<mergeCells count="1"><mergeCell ref="F1:G2"/></mergeCells>',
      '<conditionalFormatting sqref="B2:B3">',
      '<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="A2:A3"><formula1>"bolt,nut,screw"</formula1></dataValidation>',
      '<drawing r:id="rId1"/><legacyDrawing r:id="rId2"/><tableParts count="1"><tablePart r:id="rId4"/></tableParts>',
      '<x14:dataValidations xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main" count="1">'
    ]) {
      expect(xml, keep).toContain(keep)
    }
  })

  it('keeps the cell style of an overwritten cell (and none where there was none)', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'A2', [['washer', 10, 0.5, { formula: 'B2*C2' }]])))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'A2')).toBe('<c r="A2" t="inlineStr"><is><t>washer</t></is></c>')
    expect(cellXml(xml, 'B2')).toBe('<c r="B2" s="2"><v>10</v></c>')
    expect(cellXml(xml, 'C2')).toBe('<c r="C2" s="3"><v>0.5</v></c>')
    // a formula overwrites with no stored result, still in the same style
    expect(cellXml(xml, 'D2')).toBe('<c r="D2" s="2"><f>B2*C2</f></c>')
    expect(cellXml(xml, 'F2')).toBe('<c r="F2" s="4"/>')
  })

  it('gives a new cell in an existing row the row format when it has customFormat, else the column format, else none', async () => {
    const buf = await miniBook('<row r="1" s="3" customFormat="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2"><v>1</v></c></row>', '', {}, '<cols><col min="3" max="3" width="9" style="2" customWidth="1"/></cols>')
    const r = await editXlsx(buf, [cells('S', 'B1', [[5]]), cells('S', 'B2', [[6, 7, 8]])])
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'B1')).toBe('<c r="B1" s="3"><v>5</v></c>')
    expect(cellXml(xml, 'B2')).toBe('<c r="B2"><v>6</v></c>')
    expect(cellXml(xml, 'C2')).toBe('<c r="C2" s="2"><v>7</v></c>')
    expect(cellXml(xml, 'D2')).toBe('<c r="D2"><v>8</v></c>')
    // a row that did not exist takes the column format too
    const r2 = await editXlsx(buf, one(cells('S', 'C9', [[1]])))
    expect(cellXml(await textOf(r2.buffer, SHEET_XML), 'C9')).toBe('<c r="C9" s="2"><v>1</v></c>')
  })

  it('writes cells in order inside the row, new rows in order and grows the dimension', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'E3', [[1, 2], [3]])))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(xml).toMatch(/<c r="D3"[^]*<c r="E3"[^]*<c r="F3"/)
    expect(xml).toMatch(/<row r="3"[^]*<row r="4"[^]*<\/sheetData>/)
    expect(xml).toContain('<dimension ref="A1:G4"/>')
    const wb = await open(r.buffer)
    expect(wb.getWorksheet('Data')!.getCell('F3').value).toBe(2)
    expect(wb.getWorksheet('Data')!.getCell('E4').value).toBe(3)
  })

  it('clears a value and keeps its style; a cell with no style goes away', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'A2', [[null, null, null]])))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(xml).not.toContain('<c r="A2"')
    expect(cellXml(xml, 'B2')).toBe('<c r="B2" s="2"/>')
    expect(cellXml(xml, 'C2')).toBe('<c r="C2" s="3"/>')
    expect(cellXml(xml, 'D2')).toBe('<c r="D2" s="2"><f>B2*C2</f><v>0.45</v></c>')
  })

  it('clearing a cell that is not there creates no row and no cell', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one(cells('Data', 'A9', [[null, null]])))
    expect(await textOf(r.buffer, SHEET_XML)).toBe(SHEET_DATA)
  })

  it('keeps a string that starts with "=" as text, never a formula', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'H1', [['=cmd|\' /c calc\'!A1', '=1+1', '+SUM(A1)', '@x', '-1+2']])))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(xml.slice(xml.indexOf('<c r="H1"'), xml.indexOf('<row r="2"'))).not.toMatch(/<f[ >]/)
    expect(cellXml(xml, 'H1')).toContain('t="inlineStr"')
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getCell('H1').value).toBe("=cmd|' /c calc'!A1")
    expect(ws.getCell('I1').value).toBe('=1+1')
    expect(ws.getCell('J1').value).toBe('+SUM(A1)')
    expect(ws.getCell('K1').value).toBe('@x')
    expect(ws.getCell('L1').value).toBe('-1+2')
    expect(typeof ws.getCell('H1').value).toBe('string')
  })

  it('escapes markup, keeps leading spaces and line breaks, and writes booleans and numbers', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'H1', [['a<b>&"c\'', '  pad ', 'two\nlines\r', true, false, -0, 1e21, 0.1]])))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'H1')).toContain('a&lt;b&gt;&amp;"c\'')
    expect(cellXml(xml, 'I1')).toContain('<t xml:space="preserve">  pad </t>')
    expect(cellXml(xml, 'K1')).toContain('t="b"><v>1</v>')
    expect(cellXml(xml, 'M1')).toBe('<c r="M1"><v>0</v></c>')
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getCell('H1').value).toBe('a<b>&"c\'')
    expect(ws.getCell('I1').value).toBe('  pad ')
    expect(String(ws.getCell('J1').value).replace(/\r/g, '')).toBe('two\nlines')
    expect(ws.getCell('K1').value).toBe(true)
    expect(ws.getCell('L1').value).toBe(false)
    expect(ws.getCell('N1').value).toBe(1e21)
    expect(ws.getCell('O1').value).toBe(0.1)
  })

  it('writes a literal _xHHHH_ in text so that Excel does not read it as an escape', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'H1', [['_x0041_ and _x005F_ and _x41_']])))
    expect(cellXml(await textOf(r.buffer, SHEET_XML), 'H1')).toContain('<t>_x005F_x0041_ and _x005F_x005F_ and _x41_</t>')
  })

  it('removes characters XML cannot hold and says so', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'H1', [['a\u0000b\u0001c', 'd\u0002']])))
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('H1').value).toBe('abc')
    expect(r.notes.join(' ')).toMatch(/3 characters that XML cannot hold/)
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('I1').value).toBe('d')
  })

  it('writes { formula } with no stored result, asks Excel to recalculate and drops the calculation chain', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one(cells('Data', 'D2', [[{ formula: '=B2*C2*2' }], [{ formula: 'SUM(B2:B3)&"<x>"' }]])))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'D2')).toBe('<c r="D2" s="2"><f>B2*C2*2</f></c>')
    expect(cellXml(xml, 'D3')).toBe('<c r="D3" s="2"><f>SUM(B2:B3)&amp;"&lt;x&gt;"</f></c>')
    const wb = await textOf(r.buffer, 'xl/workbook.xml')
    expect(wb).toContain('<calcPr calcId="191029" fullCalcOnLoad="1"/>')
    expect(wb).toContain('<sheets><sheet name="Data" sheetId="1" r:id="rId1"/>')
    const z = await JSZip.loadAsync(r.buffer)
    expect(z.file('xl/calcChain.xml')).toBeNull()
    expect(await z.file('xl/_rels/workbook.xml.rels')!.async('string')).not.toContain('calcChain')
    expect(await z.file('[Content_Types].xml')!.async('string')).not.toContain('calcChain')
    expect(r.notes.join(' ')).toMatch(/without a stored result/)
    expect(r.notes.join(' ')).toMatch(/calculation chain/)
    expect(r.notes.join(' ')).toMatch(/recalculate fully when opened/)
    const v = (await open(r.buffer)).getWorksheet('Data')!.getCell('D2').value as { formula: string; result?: unknown }
    expect(v.formula).toBe('B2*C2*2')
    expect(v.result).toBeUndefined()
  })

  it('adds calcPr in its schema position when the workbook has none, and leaves other calculation settings alone', async () => {
    const noCalc = WORKBOOK.replace('<calcPr calcId="191029"/>', '')
    const r = await editXlsx(await makeBook({ 'xl/workbook.xml': noCalc }), one(cells('Data', 'A9', [['x']])))
    expect(await textOf(r.buffer, 'xl/workbook.xml')).toContain('</definedNames><calcPr fullCalcOnLoad="1"/><extLst>')
    const manual = WORKBOOK.replace('<calcPr calcId="191029"/>', '<calcPr calcId="191029" calcMode="manual" iterate="1"/>')
    const r2 = await editXlsx(await makeBook({ 'xl/workbook.xml': manual }), one(cells('Data', 'A9', [['x']])))
    expect(await textOf(r2.buffer, 'xl/workbook.xml')).toContain('<calcPr calcId="191029" calcMode="manual" iterate="1" fullCalcOnLoad="1"/>')
    // a mini workbook with no extLst: before the end tag
    const r3 = await editXlsx(await miniBook('<row r="1"><c r="A1"><v>1</v></c></row>'), one(cells('S', 'A2', [[2]])))
    expect(await textOf(r3.buffer, 'xl/workbook.xml')).toMatch(/<calcPr fullCalcOnLoad="1"\/><\/workbook>$/)
  })

  it('does not touch the workbook, the calc chain or shared strings for formatting only', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, [{ op: 'set_style', sheet: 'Data', range: 'A2', style: { bold: true } }, { op: 'set_column_width', sheet: 'Data', column: 'A', width: 30 }])
    expect(await changedParts(buf, r.buffer)).toEqual(sorted(['xl/styles.xml', SHEET_XML]))
  })

  it('shows the edited text through loadXlsxWorkbook and read_document', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'A4', [['washer', 9, 0.1]])))
    const wb = await open(r.buffer)
    expect(wb.getWorksheet('Data')!.getCell('A4').value).toBe('washer')
    expect(wb.getWorksheet('Data')!.getCell('A2').value).toBe('bolt') // a shared string the edit never touched
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Data', 'Summary', 'Scratch'])
    const plan = documentReadPlan(r.buffer.subarray(0, DOCUMENT_HEAD_BYTES), r.buffer.length)
    if ('refused' in plan) throw new Error(plan.refused)
    const t: DocumentText = await documentText(r.buffer.subarray(0, plan.maxBytes), plan, {}, r.buffer.length)
    if ('refused' in t) throw new Error(t.refused)
    expect(t.text).toContain('4\twasher\t9\t0.1')
    expect(t.text).toContain('1\tName\tQty\tPrice\tTotal')
  })

  it('matches the sheet name without regard to case and reports the real name', async () => {
    const r = await editXlsx(await makeBook(), one(cells('dAtA', 'A9', [['x']])))
    expect(r.summary[0]).toBe('Set 1 cell on "Data" from A9 to A9.')
  })
})

describe('what set_cells refuses', () => {
  it('writing into a non-anchor cell of a merged range (the anchor is fine)', async () => {
    const buf = await makeBook()
    for (const start of ['G1', 'F2', 'G2']) {
      const e = await refusal(buf, one(cells('Data', start, [['x']])))
      expect(e.message).toMatch(/inside a merged range/)
      expect(e.message).toMatch(/Write to F1 instead/)
    }
    const ok = await editXlsx(buf, one(cells('Data', 'F1', [['new']])))
    expect(cellXml(await textOf(ok.buffer, SHEET_XML), 'F1')).toBe('<c r="F1" s="4" t="inlineStr"><is><t>new</t></is></c>')
  })

  const FORMULAS =
    '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="array" ref="B1:B2">A1*2</f><v>2</v></c><c r="C1"><f t="shared" ref="C1:C2" si="0">A1+1</f><v>2</v></c><c r="E1"><f t="dataTable" ref="E1:E2" r1="A1"/><v>1</v></c></row><row r="2"><c r="B2"><v>2</v></c><c r="C2"><f t="shared" si="0"/><v>3</v></c><c r="E2"><v>1</v></c></row>'

  it('writing into an array formula, a what-if data table or onto a shared-formula anchor; a dependent may be overwritten', async () => {
    const buf = await miniBook(FORMULAS)
    expect((await refusal(buf, one(cells('S', 'B2', [[5]])))).message).toMatch(/array formula/)
    expect((await refusal(buf, one(cells('S', 'B1', [[5]])))).message).toMatch(/array formula/)
    expect((await refusal(buf, one(cells('S', 'E2', [[5]])))).message).toMatch(/what-if data table/)
    expect((await refusal(buf, one(cells('S', 'C1', [[5]])))).message).toMatch(/anchor of a shared formula/)
    const ok = await editXlsx(buf, one(cells('S', 'C2', [[5]])))
    const xml = await textOf(ok.buffer, SHEET_XML)
    expect(cellXml(xml, 'C2')).toBe('<c r="C2"><v>5</v></c>')
    // the array and the shared formula text are the original bytes
    expect(xml).toContain('<c r="B1"><f t="array" ref="B1:B2">A1*2</f><v>2</v></c><c r="C1"><f t="shared" ref="C1:C2" si="0">A1+1</f><v>2</v></c>')
  })

  it('overwriting a dynamic-array or rich-value cell (cm / vm)', async () => {
    const buf = await miniBook('<row r="1"><c r="A1" cm="1"><v>1</v></c><c r="B1" vm="1" t="e"><v>#VALUE!</v></c></row>')
    expect((await refusal(buf, one(cells('S', 'A1', [[5]])))).message).toMatch(/dynamic-array or rich-value/)
    expect((await refusal(buf, one(cells('S', 'B1', [[5]])))).message).toMatch(/dynamic-array or rich-value/)
    expect((await editXlsx(buf, one(cells('S', 'C1', [[5]])))).summary).toHaveLength(1)
  })

  it('changing a header cell of an Excel table to anything but its column name', async () => {
    const buf = await makeBook()
    for (const v of ['Quantity', 5, null, { formula: 'A1' }] as DocumentEditCell[]) {
      const e = await refusal(buf, one(cells('Data', 'B1', [[v]])))
      expect(e.message).toMatch(/header cell of an Excel table/)
      expect(e.data).toEqual(['Table1'])
    }
    // the same name is fine, and so is any cell inside the table's data
    const ok = await editXlsx(buf, one(cells('Data', 'A1', [['Name', 'Qty'], ['a', 9]])))
    expect(cellXml(await textOf(ok.buffer, SHEET_XML), 'B2')).toBe('<c r="B2" s="2"><v>9</v></c>')
  })

  it('a sheet protected in Excel, for every operation that changes it', async () => {
    const buf = await miniBook('<row r="1"><c r="A1"><v>1</v></c></row>', '<sheetProtection sheet="1" objects="1" scenarios="1"/>')
    const ops: Op[] = [
      cells('S', 'A1', [[2]]),
      { op: 'append_rows', sheet: 'S', rows: [[1]] },
      { op: 'set_number_format', sheet: 'S', range: 'A1', format: '0' },
      { op: 'set_column_width', sheet: 'S', column: 'A', width: 5 },
      { op: 'set_style', sheet: 'S', range: 'A1', style: { bold: true } },
      { op: 'copy_format', sheet: 'S', from: 'A1', to: 'B1' },
      { op: 'rename_sheet', sheet: 'S', name: 'X' },
      { op: 'delete_sheet', sheet: 'S' }
    ]
    for (const op of ops) {
      const e = await refusal(buf, one(op))
      expect(e.message, op.op).toMatch(/protected in Excel/)
      expect(e.data).toEqual(['S'])
    }
    // adding a sheet does not change the protected one, and sheet="0" is not protection
    expect((await editXlsx(buf, one({ op: 'add_sheet', name: 'More' }))).summary).toHaveLength(1)
    const off = await miniBook('<row r="1"><c r="A1"><v>1</v></c></row>', '<sheetProtection sheet="0"/>')
    expect((await editXlsx(off, one(cells('S', 'A1', [[2]])))).summary).toHaveLength(1)
    // the lock itself is kept
    const ok = await editXlsx(buf, one({ op: 'add_sheet', name: 'More' }))
    expect(await textOf(ok.buffer, SHEET_XML)).toContain('<sheetProtection sheet="1" objects="1" scenarios="1"/>')
  })

  it('a sheet whose rows or cells have no address', async () => {
    const e = await refusal(await miniBook('<row><c><v>1</v></c></row>'), one(cells('S', 'A1', [[2]])))
    expect(e.message).toMatch(/without their addresses/)
    const e2 = await refusal(await miniBook('<row r="2"><c r="A2"><v>1</v></c></row><row r="1"><c r="A1"><v>1</v></c></row>'), one(cells('S', 'A1', [[2]])))
    expect(e2.message).toMatch(/without their addresses, or out of order/)
  })

  it('a chart sheet', async () => {
    const wb = WORKBOOK.replace('</sheets>', '<sheet name="Chart" sheetId="9" r:id="rId9"/></sheets>')
    const rels = (await textOf(await makeBook(), 'xl/_rels/workbook.xml.rels')).replace('</Relationships>', '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/></Relationships>')
    const buf = await makeBook({ 'xl/workbook.xml': wb, 'xl/_rels/workbook.xml.rels': rels, 'xl/chartsheets/sheet1.xml': '<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>' })
    const e = await refusal(buf, one(cells('Chart', 'A1', [[1]])))
    expect(e.message).toMatch(/not an ordinary worksheet/)
    expect(e.data).toEqual(['Chart'])
    expect((await refusal(buf, one({ op: 'delete_sheet', sheet: 'Chart' }))).message).toMatch(/not an ordinary worksheet/)
  })
})

describe('append_rows', () => {
  it('copies the style of the row above cell by cell and extends the table', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one({ op: 'append_rows', sheet: 'Data', rows: [['washer', 7, 0.1, { formula: 'B4*C4' }]] }))
    expect(r.summary).toEqual(['Appended 1 row (4 cells) to "Data" at rows 4 to 4.'])
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'A4')).toBe('<c r="A4" t="inlineStr"><is><t>washer</t></is></c>')
    expect(cellXml(xml, 'B4')).toBe('<c r="B4" s="2"><v>7</v></c>')
    expect(cellXml(xml, 'C4')).toBe('<c r="C4" s="3"><v>0.1</v></c>')
    expect(cellXml(xml, 'D4')).toBe('<c r="D4" s="2"><f>B4*C4</f></c>')
    expect(xml).toContain('<dimension ref="A1:G4"/>')
    const table = await textOf(r.buffer, 'xl/tables/table1.xml')
    expect(table).toContain('ref="A1:D4" totalsRowShown="0"><autoFilter ref="A1:D4"/>')
    expect(table).toContain('<tableColumns count="4">')
    expect(r.notes.join(' ')).toMatch(/table "Table1" now covers A1:D4 \(it was A1:D3\)/)
    expect(await changedParts(buf, r.buffer)).toEqual(sorted(['[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/calcChain.xml', SHEET_XML, 'xl/tables/table1.xml', 'xl/workbook.xml']))
    const wb = await open(r.buffer)
    expect(wb.getWorksheet('Data')!.getCell('A4').value).toBe('washer')
  })

  it('copies the row format and fixed height, and each new row copies the one above it', async () => {
    const buf = await miniBook('<row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row><row r="2" s="4" customFormat="1" ht="30" customHeight="1" spans="1:2"><c r="A2" s="2"><v>1</v></c><c r="B2" s="3"><v>2</v></c></row>')
    const r = await editXlsx(buf, one({ op: 'append_rows', sheet: 'S', rows: [[5, 6, 7], [8]] }))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(xml).toContain('<row r="3" s="4" customFormat="1" ht="30" customHeight="1">')
    expect(xml).toContain('<row r="4" s="4" customFormat="1" ht="30" customHeight="1">')
    expect(cellXml(xml, 'A3')).toBe('<c r="A3" s="2"><v>5</v></c>')
    expect(cellXml(xml, 'B3')).toBe('<c r="B3" s="3"><v>6</v></c>')
    // no cell above C: the row's own format
    expect(cellXml(xml, 'C3')).toBe('<c r="C3" s="4"><v>7</v></c>')
    expect(cellXml(xml, 'A4')).toBe('<c r="A4" s="2"><v>8</v></c>')
  })

  it('does not copy anything with plain, only the new-cell rules', async () => {
    const r = await editXlsx(await makeBook(), one({ op: 'append_rows', sheet: 'Data', rows: [['washer', 7, 0.1, 1]], plain: true }))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'B4')).toBe('<c r="B4" s="2"><v>7</v></c>') // the column format of B:C
    expect(cellXml(xml, 'C4')).toBe('<c r="C4" s="2"><v>0.1</v></c>') // not C3's own s="3"
    expect(cellXml(xml, 'D4')).toBe('<c r="D4"><v>1</v></c>')
    expect(xml).toContain('<row r="4">')
  })

  it('keeps the format of a styled empty cell it writes into and counts only values as used rows', async () => {
    const buf = await miniBook('<row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2" s="4"/></row><row r="9"><c r="A9" s="3"/></row>')
    const r = await editXlsx(buf, one({ op: 'append_rows', sheet: 'S', rows: [['x'], ['y']] }))
    expect(r.summary).toEqual(['Appended 2 rows (2 cells) to "S" at rows 2 to 3.'])
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'A2')).toBe('<c r="A2" s="4" t="inlineStr"><is><t>x</t></is></c>')
    // the second new row copies the first, so it takes the format the first one kept
    expect(cellXml(xml, 'A3')).toBe('<c r="A3" s="4" t="inlineStr"><is><t>y</t></is></c>')
    expect(xml).toMatch(/<row r="2">/)
  })

  it('writes plain rows when the table does not end at the last used row, has a totals row, or the rows miss its columns', async () => {
    const table = await textOf(await makeBook(), 'xl/tables/table1.xml')
    const short = await makeBook({ 'xl/tables/table1.xml': table.replace(/A1:D3/g, 'A1:D2') })
    const r = await editXlsx(short, one({ op: 'append_rows', sheet: 'Data', rows: [['x', 1]] }))
    expect(await textOf(r.buffer, 'xl/tables/table1.xml')).toBe(await textOf(short, 'xl/tables/table1.xml'))
    const totals = await makeBook({ 'xl/tables/table1.xml': table.replace('totalsRowShown="0"', 'totalsRowCount="1"') })
    const r2 = await editXlsx(totals, one({ op: 'append_rows', sheet: 'Data', rows: [['x', 1]] }))
    expect(await textOf(r2.buffer, 'xl/tables/table1.xml')).toBe(await textOf(totals, 'xl/tables/table1.xml'))
    const far = await makeBook()
    const r3 = await editXlsx(far, one({ op: 'append_rows', sheet: 'Data', rows: [[null, null, null, null, null, 'only far right']] }))
    expect(await textOf(r3.buffer, 'xl/tables/table1.xml')).toBe(await textOf(far, 'xl/tables/table1.xml'))
    expect(r3.notes.join(' ')).not.toMatch(/table/)
  })

  it('starts at row 1 on an empty sheet and a later operation sees an earlier one', async () => {
    const buf = await miniBook('')
    const r = await editXlsx(buf, [
      { op: 'append_rows', sheet: 'S', rows: [['x']] },
      { op: 'append_rows', sheet: 'S', rows: [['y']] }
    ])
    expect(r.summary).toEqual(['Appended 1 row (1 cell) to "S" at rows 1 to 1.', 'Appended 1 row (1 cell) to "S" at rows 2 to 2.'])
    const ws = (await open(r.buffer)).getWorksheet('S')!
    expect([ws.getCell('A1').value, ws.getCell('A2').value]).toEqual(['x', 'y'])
  })

  it('refuses when the rows would pass the last sheet row, and writes through merged / table guards', async () => {
    const e = await refusal(await miniBook('<row r="1048575"><c r="A1048575"><v>1</v></c></row>'), one({ op: 'append_rows', sheet: 'S', rows: [['a'], ['b']] }))
    expect(e.message).toMatch(/past the last row/)
    const merged = await miniBook('<row r="1"><c r="A1"><v>1</v></c></row>', '<mergeCells count="1"><mergeCell ref="A2:B2"/></mergeCells>')
    expect((await refusal(merged, one({ op: 'append_rows', sheet: 'S', rows: [['a', 'b']] }))).message).toMatch(/merged range/)
  })

  it('validates plain', async () => {
    expect((await refusal(await basic(), one({ op: 'append_rows', sheet: 'Data', rows: [[1]], plain: 'yes' as unknown as boolean }))).message).toMatch(/"plain"/)
  })
})

describe('sheets', () => {
  it('adds a sheet at the end with a fresh part, id and relationship, and leaves the open tab', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one({ op: 'add_sheet', name: 'New & <Co>' }))
    expect(r.summary).toEqual(['Added sheet "New & <Co>" at position 4.'])
    const wb = await textOf(r.buffer, 'xl/workbook.xml')
    expect(wb).toContain('<sheet name="Scratch" sheetId="4" r:id="rId3"/><sheet name="New &amp; &lt;Co&gt;" sheetId="5" r:id="rId8"/></sheets>')
    expect(wb).toContain('activeTab="1"')
    expect(await textOf(r.buffer, 'xl/_rels/workbook.xml.rels')).toContain('<Relationship Id="rId8" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>')
    expect(await textOf(r.buffer, '[Content_Types].xml')).toContain('<Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>')
    expect(await changedParts(buf, r.buffer)).toEqual(sorted(['[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet4.xml']))
    const out = await open(r.buffer)
    expect(out.worksheets.map((w) => w.name)).toEqual(['Data', 'Summary', 'Scratch', 'New & <Co>'])
    // the new sheet takes writes in the same call
    const r2 = await editXlsx(buf, [{ op: 'add_sheet', name: 'Fresh' }, cells('Fresh', 'B2', [['hi']]), { op: 'append_rows', sheet: 'Fresh', rows: [['below']] }])
    const ws = (await open(r2.buffer)).getWorksheet('Fresh')!
    expect([ws.getCell('B2').value, ws.getCell('A3').value]).toEqual(['hi', 'below'])
  })

  it('inserts at an index and keeps names scoped to a sheet, and the open tab, on the same sheets', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, [{ op: 'add_sheet', name: 'First', index: 0 }, { op: 'add_sheet', name: 'Mid', index: 3 }])
    expect(r.summary).toEqual(['Added sheet "First" at position 1.', 'Added sheet "Mid" at position 4.'])
    const wb = await textOf(r.buffer, 'xl/workbook.xml')
    expect(wb).toMatch(/<sheet name="First" sheetId="5" r:id="rId8"\/><sheet name="Data".*<sheet name="Summary" sheetId="2" r:id="rId2"\/><sheet name="Mid" sheetId="6" r:id="rId9"\/><sheet name="Scratch" sheetId="4" r:id="rId3"\/><\/sheets>/)
    // Data 0 -> 1; Scratch 2 -> 3 for First and -> 4 for Mid, which went in before it; the open tab (Summary) 1 -> 2
    expect(wb).toContain('<definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">')
    expect(wb).toContain('<definedName name="_xlnm.Print_Titles" localSheetId="4">')
    expect(wb).toContain('activeTab="2"')
    expect(wb).not.toContain('firstSheet')
    const names = (await open(r.buffer)).worksheets.map((w) => w.name)
    expect(names).toEqual(['First', 'Data', 'Summary', 'Mid', 'Scratch'])
  })

  it('refuses bad, duplicate and out-of-range names and indexes, and 256 sheets', async () => {
    const buf = await basic()
    for (const name of ['', 'x'.repeat(32), 'a:b', 'a/b', 'a\\b', 'a?b', 'a*b', 'a[b', 'a]b', "'lead", "trail'", 'History', 'history', 'a\u0007b', '   ']) {
      expect((await refusal(buf, one({ op: 'add_sheet', name }))).message, name).toMatch(/sheet name/)
    }
    const dup = await refusal(buf, one({ op: 'add_sheet', name: 'DATA' }))
    expect(dup.message).toMatch(/already exists/)
    expect(dup.data).toEqual(['Data', 'Other', 'Hidden'])
    expect((await refusal(buf, one({ op: 'add_sheet', name: 'N', index: 9 }))).message).toMatch(/past the end/)
    expect((await refusal(buf, one({ op: 'add_sheet', name: 'N', index: -1 }))).message).toMatch(/index/)
    expect((await refusal(buf, one({ op: 'add_sheet', name: 'N', index: 1.5 }))).message).toMatch(/index/)
    expect(sheetNameProblem('x'.repeat(31))).toBeNull()
    expect(sheetNameProblem("it's ok")).toBeNull()
    const many = Array.from({ length: 255 }, (_, i) => `<sheet name="S${i + 1}" sheetId="${i + 1}" r:id="rId1"/>`).join('')
    const big = await miniBook('', '', { 'xl/workbook.xml': WORKBOOK.replace(/<sheets>.*<\/sheets>/, `<sheets>${many}</sheets>`) })
    expect((await refusal(big, one({ op: 'add_sheet', name: 'One more' }))).message).toMatch(/more than 255 sheets/)
  })

  it('refuses to change the sheets of a workbook whose structure is locked', async () => {
    const locked = await makeBook({ 'xl/workbook.xml': WORKBOOK.replace('<bookViews>', '<workbookProtection lockStructure="1"/><bookViews>') })
    for (const op of [{ op: 'add_sheet', name: 'N' }, { op: 'rename_sheet', sheet: 'Scratch', name: 'Z' }, { op: 'delete_sheet', sheet: 'Scratch' }] as Op[]) {
      expect((await refusal(locked, one(op))).message, op.op).toMatch(/structure is protected/)
    }
    expect((await editXlsx(locked, one(cells('Data', 'A9', [['x']])))).summary).toHaveLength(1)
  })

  it('renames a sheet: only workbook.xml changes, names scoped to it are rewritten, a change of case is always fine', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one({ op: 'rename_sheet', sheet: 'Scratch', name: "Tom's temp" }))
    expect(r.summary).toEqual(['Renamed sheet "Scratch" to "Tom\'s temp".'])
    expect(await changedParts(buf, r.buffer)).toEqual(['xl/workbook.xml'])
    const wb = await textOf(r.buffer, 'xl/workbook.xml')
    expect(wb).toContain('<sheet name="Tom\'s temp" sheetId="4" r:id="rId3"/>')
    expect(wb).toContain('<definedName name="_xlnm.Print_Titles" localSheetId="2">\'Tom\'\'s temp\'!$1:$1</definedName>')
    expect(wb).toContain('<definedName name="ScratchOnly" localSheetId="2">\'Tom\'\'s temp\'!$A$1</definedName>')
    expect(wb).toContain('<definedName name="Rate">Data!$C$2</definedName>')
    // no formulas, calc settings or calc chain change for a rename
    expect(wb).toContain('<calcPr calcId="191029"/>')
    const c = await editXlsx(buf, one({ op: 'rename_sheet', sheet: 'Data', name: 'DATA' }))
    expect((await open(c.buffer)).worksheets.map((w) => w.name)).toEqual(['DATA', 'Summary', 'Scratch'])
    const e = await refusal(buf, one({ op: 'rename_sheet', sheet: 'Scratch', name: 'data' }))
    expect(e.message).toMatch(/another sheet already has that name/)
    expect((await refusal(buf, one({ op: 'rename_sheet', sheet: 'Scratch', name: 'a:b' }))).message).toMatch(/new sheet name/)
  })

  it('refuses to rename a sheet that a defined name uses in a way it cannot rewrite exactly', async () => {
    const odd = WORKBOOK.replace('Scratch!$A$1', 'IF(Scratch!$A$1="x",1,2)')
    const e = await refusal(await makeBook({ 'xl/workbook.xml': odd }), one({ op: 'rename_sheet', sheet: 'Scratch', name: 'Z' }))
    expect(e.message).toMatch(/cannot rewrite exactly/)
    expect(e.data).toEqual(['ScratchOnly'])
    const threeD = WORKBOOK.replace('Scratch!$A$1', 'SUM(Data:Scratch!$A$1)')
    expect((await refusal(await makeBook({ 'xl/workbook.xml': threeD }), one({ op: 'rename_sheet', sheet: 'Scratch', name: 'Z' }))).message).toMatch(/refers to this sheet|cannot rewrite exactly/)
  })

  /** Each way a sheet can be mentioned; every one refuses a rename and a delete, and names where. */
  const noRate = WORKBOOK.replace('<definedName name="Rate">Data!$C$2</definedName>', '')
  const noX14 = SHEET_DATA.replace('Summary!$A$1:$A$2', 'Nothing!$A$1:$A$2')
  const mentions: Array<[string, Record<string, string>, string, RegExp]> = [
    ['a defined name', {}, 'Data', /^name Rate$/],
    ['a cell formula', { 'xl/workbook.xml': noRate }, 'Data', /^Summary!A1$/],
    ['an x14 data validation formula', { 'xl/worksheets/sheet1.xml': SHEET_DATA }, 'Summary', /^Data \(formula, validation or conditional format\)$/],
    ['a chart series', { 'xl/workbook.xml': noRate, 'xl/worksheets/sheet2.xml': SHEET_SUMMARY.replace(/Data!/g, 'Elsewhere!') }, 'Data', /^xl\/charts\/chart1\.xml$/],
    ['a validation list', { 'xl/worksheets/sheet2.xml': SHEET_SUMMARY.replace('</sheetData>', '</sheetData><dataValidations count="1"><dataValidation type="list" sqref="A2"><formula1>Scratch!$A$1:$A$3</formula1></dataValidation></dataValidations>') }, 'Scratch', /^Summary \(formula, validation or conditional format\)$/],
    ['a conditional format', { 'xl/worksheets/sheet2.xml': SHEET_SUMMARY.replace('</sheetData>', '</sheetData><conditionalFormatting sqref="A1"><cfRule type="expression" dxfId="0" priority="1"><formula>Scratch!A1=1</formula></cfRule></conditionalFormatting>') }, 'Scratch', /^Summary \(formula, validation or conditional format\)$/],
    ['a hyperlink to a cell', { 'xl/worksheets/sheet2.xml': SHEET_SUMMARY.replace('</sheetData>', '</sheetData><hyperlinks><hyperlink ref="A2" location="\'Scratch\'!A1" display="go"/></hyperlinks>') }, 'Scratch', /^Summary!A2$/],
    ['a 3-D reference', { 'xl/worksheets/sheet2.xml': SHEET_SUMMARY.replace('SUM(Data!B2:B3)', 'SUM(Data:Scratch!A1)') }, 'Scratch', /^Summary!A1$/],
    ['a pivot cache source', { 'xl/pivotCache/pivotCacheDefinition1.xml': '<pivotCacheDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cacheSource type="worksheet"><worksheetSource ref="A1:B2" sheet="Scratch"/></cacheSource></pivotCacheDefinition>' }, 'Scratch', /^xl\/pivotCache\/pivotCacheDefinition1\.xml$/],
    ['a shape linked to a cell', { 'xl/drawings/drawing1.xml': '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"><xdr:sp textlink="Scratch!$A$1"/></xdr:wsDr>' }, 'Scratch', /^xl\/drawings\/drawing1\.xml$/],
    ['a structured reference to its table', { 'xl/worksheets/sheet2.xml': SHEET_SUMMARY.replace('SUM(Data!B2:B3)', 'SUM(Table1[Qty])').replace('Data!D2', 'Elsewhere!D2'), 'xl/workbook.xml': noRate, 'xl/worksheets/sheet1.xml': noX14 }, 'Data', /^Summary!A1$/]
  ]
  for (const [what, over, sheet, where] of mentions) {
    it(`refuses to rename or delete a sheet that ${what} refers to`, async () => {
      const buf = await makeBook(over)
      if (what === 'a chart series') {
        // the chart sits on the sheet itself, so deleting the sheet takes it along
        expect((await editXlsx(buf, one({ op: 'delete_sheet', sheet }))).summary).toEqual(['Deleted sheet "Data".'])
      } else {
        const del = await refusal(buf, one({ op: 'delete_sheet', sheet }))
        expect(del.message).toMatch(/still refers to this sheet and would break/)
        expect(del.data[0]).toMatch(where)
      }
      if (what === 'a defined name' || what === 'a structured reference to its table') return
      const re = await refusal(buf, one({ op: 'rename_sheet', sheet, name: 'Zed' }))
      expect(re.message).toMatch(/still refers to this sheet by its old name/)
      expect(re.data[0]).toMatch(where)
    })
  }

  it('refuses to delete a sheet that a chart on another sheet plots', async () => {
    const chart2 = (await textOf(await makeBook(), 'xl/charts/chart1.xml')).replace(/Data!/g, 'Scratch!')
    const rels = (await textOf(await makeBook(), 'xl/drawings/_rels/drawing1.xml.rels')).replace('chart1.xml', 'chart2.xml')
    const buf = await makeBook({
      'xl/worksheets/sheet2.xml': SHEET_SUMMARY.replace('</sheetData>', '</sheetData><drawing r:id="rId1"/>').replace('</worksheet>', '</worksheet>'),
      'xl/worksheets/_rels/sheet2.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing2.xml"/></Relationships>',
      'xl/drawings/drawing2.xml': await textOf(await makeBook(), 'xl/drawings/drawing1.xml'),
      'xl/drawings/_rels/drawing2.xml.rels': rels,
      'xl/charts/chart2.xml': chart2
    })
    const e = await refusal(buf, one({ op: 'delete_sheet', sheet: 'Scratch' }))
    expect(e.message).toMatch(/still refers to this sheet and would break/)
    expect(e.data).toEqual(['xl/charts/chart2.xml'])
  })

  it('deletes a sheet with the parts only it uses, its scoped names, and moves the open tab', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one({ op: 'delete_sheet', sheet: 'Scratch' }))
    expect(r.summary).toEqual(['Deleted sheet "Scratch".'])
    const after = await partsOf(r.buffer)
    for (const gone of ['xl/worksheets/sheet3.xml', 'xl/worksheets/_rels/sheet3.xml.rels', 'xl/comments2.xml', 'xl/drawings/vmlDrawing2.vml', 'xl/printerSettings/printerSettings1.bin', 'xl/calcChain.xml']) expect(after.has(gone), gone).toBe(false)
    for (const stays of ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/comments1.xml', 'xl/drawings/vmlDrawing1.vml', 'xl/tables/table1.xml', 'xl/charts/chart1.xml', 'xl/styles.xml']) expect(after.has(stays), stays).toBe(true)
    expect(await changedParts(buf, r.buffer)).toEqual(
      ['[Content_Types].xml', 'xl/_rels/workbook.xml.rels', 'xl/calcChain.xml', 'xl/comments2.xml', 'xl/drawings/vmlDrawing2.vml', 'xl/printerSettings/printerSettings1.bin', 'xl/workbook.xml', 'xl/worksheets/_rels/sheet3.xml.rels', 'xl/worksheets/sheet3.xml'].sort()
    )
    const wb = await textOf(r.buffer, 'xl/workbook.xml')
    expect(wb).toContain('<sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Summary" sheetId="2" r:id="rId2"/></sheets>')
    expect(wb).not.toContain('Print_Titles')
    expect(wb).not.toContain('ScratchOnly')
    expect(wb).toContain('_xlnm._FilterDatabase" localSheetId="0"')
    expect(wb).toContain('fullCalcOnLoad="1"')
    const ct = await textOf(r.buffer, '[Content_Types].xml')
    expect(ct).not.toContain('sheet3.xml')
    expect(ct).not.toContain('comments2.xml')
    expect(ct).not.toContain('calcChain')
    expect(ct).toContain('/xl/comments1.xml')
    expect((await open(r.buffer)).worksheets.map((w) => w.name)).toEqual(['Data', 'Summary'])
  })

  it('moves the open tab onto a visible sheet, shifts later names, and keeps a part another sheet still uses', async () => {
    const noRef = WORKBOOK.replace('<definedName name="Rate">Data!$C$2</definedName>', '')
    const buf = await makeBook({ 'xl/worksheets/sheet1.xml': SHEET_DATA.replace('Summary!$A$1:$A$2', 'Nothing!$A$1'), 'xl/workbook.xml': noRef })
    // Summary (the open tab) goes: Data is the first visible sheet left and Scratch's names move from 2 to 1
    const r = await editXlsx(buf, one({ op: 'delete_sheet', sheet: 'Summary' }))
    const wb = await textOf(r.buffer, 'xl/workbook.xml')
    expect(wb).toContain('activeTab="0"')
    expect(wb).toContain('<definedName name="_xlnm.Print_Titles" localSheetId="1">')
    // a comments part that both sheets point at stays
    const shared = (await textOf(buf, 'xl/worksheets/_rels/sheet3.xml.rels')).replace('../comments2.xml', '../comments1.xml')
    const buf2 = await makeBook({ 'xl/worksheets/_rels/sheet3.xml.rels': shared })
    const r2 = await editXlsx(buf2, one({ op: 'delete_sheet', sheet: 'Scratch' }))
    const parts = await partsOf(r2.buffer)
    expect(parts.has('xl/comments1.xml')).toBe(true)
    expect(parts.has('xl/comments2.xml')).toBe(true) // now unreferenced, so it was not "only this sheet's"
    expect(await textOf(r2.buffer, '[Content_Types].xml')).toContain('/xl/comments1.xml')
  })

  it('refuses to delete the last visible sheet, but a hidden one may go; a pivot table on the sheet stops it', async () => {
    const buf = await miniBook('')
    expect((await refusal(buf, one({ op: 'delete_sheet', sheet: 'S' }))).message).toMatch(/last visible sheet/)
    const hid = await makeBook({ 'xl/workbook.xml': WORKBOOK.replace('<sheet name="Scratch" sheetId="4"', '<sheet name="Scratch" state="hidden" sheetId="4"') })
    expect((await editXlsx(hid, one({ op: 'delete_sheet', sheet: 'Scratch' }))).summary[0]).toBe('Deleted sheet "Scratch".')
    const pivotRels = (await textOf(await makeBook(), 'xl/worksheets/_rels/sheet3.xml.rels')).replace('</Relationships>', '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable" Target="../pivotTables/pivotTable1.xml"/></Relationships>')
    const e = await refusal(await makeBook({ 'xl/worksheets/_rels/sheet3.xml.rels': pivotRels }), one({ op: 'delete_sheet', sheet: 'Scratch' }))
    expect(e.message).toMatch(/pivot table, query table, slicer or timeline/)
  })

  it('sees a formula an earlier operation of the same call wrote', async () => {
    const buf = await makeBook()
    const e = await refusal(buf, [cells('Summary', 'C1', [[{ formula: 'Scratch!A1' }]]), { op: 'rename_sheet', sheet: 'Scratch', name: 'Zed' }])
    expect(e.message).toMatch(/operation 2 \(rename_sheet\)/)
    expect(e.data).toEqual(['Summary!C1'])
  })

  it('names the sheets as data when one does not exist', async () => {
    const e = await refusal(await basic(), one(cells('Nope', 'A1', [[1]])))
    expect(e.message).toMatch(/operation 1 \(set_cells\) names a sheet that is not in this workbook/)
    expect(e.data).toEqual(['Data', 'Other', 'Hidden'])
    expect(e.message).not.toContain('Data')
  })
})

describe('set_number_format', () => {
  it('derives a new cell format from the current one: the font, fill and border stay', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one({ op: 'set_number_format', sheet: 'Data', range: 'A1', format: '0.000' }))
    expect(r.summary).toEqual(['Set the number format of 1 cell on "Data" (A1) to "0.000".'])
    const styles = await textOf(r.buffer, 'xl/styles.xml')
    expect(styles).toContain('<numFmts count="2"><numFmt numFmtId="164" formatCode="0.0%"/><numFmt numFmtId="165" formatCode="0.000"/></numFmts>')
    expect(styles).toContain('<cellXfs count="6">')
    expect(styles).toContain('<xf numFmtId="165" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/></cellXfs>')
    // fonts, fills and borders are untouched, and so is every earlier xf
    expect(styles).toContain('<fonts count="3" x14ac:knownFonts="1">')
    expect(styles).toContain('<fills count="3">')
    expect(cellXml(await textOf(r.buffer, SHEET_XML), 'A1')).toBe('<c r="A1" s="5" t="s"><v>0</v></c>')
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getCell('A1').numFmt).toBe('0.000')
    expect(ws.getCell('A1').font?.bold).toBe(true)
    expect(ws.getCell('A1').value).toBe('Name')
    expect(ws.getCell('B2').numFmt).toBe('#,##0.00')
    expect(await changedParts(buf, r.buffer)).toEqual(sorted(['xl/styles.xml', SHEET_XML]))
  })

  it('uses the built-in id for the language-neutral formats, reuses an existing code, and one xf for equal cells', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, [
      { op: 'set_number_format', sheet: 'Data', range: 'B2:B3', format: '#,##0' },
      { op: 'set_number_format', sheet: 'Data', range: 'D2:D3', format: '#,##0' },
      { op: 'set_number_format', sheet: 'Data', range: 'A2', format: '0.0%' }
    ])
    const styles = await textOf(r.buffer, 'xl/styles.xml')
    expect(styles).toContain('<numFmts count="1">') // 0.0% was there; #,##0 is built-in 3
    // B and D share xf 2 and the same change, so they share one new xf; A2 (xf 0) gets another
    expect(styles).toContain('<cellXfs count="7">')
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'B2')).toContain('s="5"')
    expect(cellXml(xml, 'B3')).toContain('s="5"')
    expect(cellXml(xml, 'D2')).toContain('s="5"')
    expect(cellXml(xml, 'A2')).toContain('s="6"')
  })

  it('changes nothing for a format the cell already has', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one({ op: 'set_number_format', sheet: 'Data', range: 'C2:C3', format: '0.0%' }))
    expect(await changedParts(buf, r.buffer)).toEqual([])
  })

  it('creates a styled blank cell where there is none, in the row or a new row, with the column format as its base', async () => {
    const r = await editXlsx(await makeBook(), one({ op: 'set_number_format', sheet: 'Data', range: 'B5:C5', format: '0.00' }))
    const xml = await textOf(r.buffer, SHEET_XML)
    // B and C have column style 2, which has numFmt 4; "0.00" is built-in 2, so the new xf is xf 2 with numFmtId 2
    const s = /<c r="B5" s="(\d+)"\/><c r="C5" s="(\d+)"\/>/.exec(xml)
    expect(s).not.toBeNull()
    expect(s![1]).toBe(s![2])
    expect(await textOf(r.buffer, 'xl/styles.xml')).toContain('<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>')
  })

  it('normalises a reversed range and refuses bad ranges and formats', async () => {
    const r = await editXlsx(await basic(), one({ op: 'set_number_format', sheet: 'Data', range: 'C3:B2', format: '0.0' }))
    expect(r.summary[0]).toContain('(B2:C3)')
    const buf = await basic()
    const set = (range: string, format: string): Op => ({ op: 'set_number_format', sheet: 'Data', range, format })
    for (const range of ['', 'B', '2', 'B2:', 'B2:D9:E3', 'A0', 'XFE1', 'A1048577', '$B$2']) {
      expect((await refusal(buf, one(set(range, '0')))).message, range).toMatch(/"range"/)
    }
    expect((await refusal(buf, one(set('A1', '')))).message).toMatch(/"format"/)
    expect((await refusal(buf, one(set('A1', '0'.repeat(256))))).message).toMatch(/longer than 255/)
    expect((await refusal(buf, one(set('A1', '0\u0001')))).message).toMatch(/control or hidden/)
    expect((await refusal(buf, one(set('A1', '0"x')))).message).toMatch(/unbalanced/)
    expect((await refusal(buf, one(set('A1', '[Red]0]')))).message).toMatch(/unbalanced/)
    expect((await editXlsx(buf, one(set('A1', '0'.repeat(255))))).summary).toHaveLength(1)
    expect((await refusal(buf, one(set('A1:XFD1048576', '0')))).message).toMatch(/cells/)
  })

  it('escapes a format code that holds markup', async () => {
    const r = await editXlsx(await makeBook(), one({ op: 'set_number_format', sheet: 'Data', range: 'B2', format: '0 "a<b&c"' }))
    expect(await textOf(r.buffer, 'xl/styles.xml')).toContain('formatCode="0 &quot;a&lt;b&amp;c&quot;"')
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('B2').numFmt).toBe('0 "a<b&c"')
  })
})

describe('set_style', () => {
  async function styled(style: Record<string, unknown>, range = 'B2'): Promise<{ r: Awaited<ReturnType<typeof editXlsx>>; styles: string; ws: ExcelJS.Worksheet }> {
    const r = await editXlsx(await makeBook(), one({ op: 'set_style', sheet: 'Data', range, style } as Op))
    return { r, styles: await textOf(r.buffer, 'xl/styles.xml'), ws: (await open(r.buffer)).getWorksheet('Data')! }
  }

  it('bold keeps the number format: a new xf (an identical font is reused), old ones untouched', async () => {
    const { r, styles, ws } = await styled({ bold: true })
    expect(r.summary).toEqual(['Styled 1 cell on "Data" (B2).'])
    // the bold font that would be made is the workbook's own font 1, so it is reused and no font is added
    expect(styles).toContain('<fonts count="3" x14ac:knownFonts="1">')
    expect(styles).toContain('<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs>')
    expect(ws.getCell('B2').font?.bold).toBe(true)
    expect(ws.getCell('B2').numFmt).toBe('#,##0.00')
    expect(ws.getCell('B2').value).toBe(3)
    expect(ws.getCell('B3').font?.bold).toBeFalsy()
  })

  it('colour, italic, fill, alignment and wrap, together or one by one', async () => {
    const { styles, ws } = await styled({ italic: true, color: '#1F2937', fill: '#00ff00', align: 'center', wrap: true })
    expect(styles).toContain('<fonts count="4" x14ac:knownFonts="1">')
    expect(styles).toContain('<font><i/><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font></fonts>')
    expect(styles).toContain('<fill><patternFill patternType="solid"><fgColor rgb="FF00FF00"/><bgColor indexed="64"/></patternFill></fill></fills>')
    expect(styles).toContain('applyAlignment="1"><alignment horizontal="center" wrapText="1"/></xf></cellXfs>')
    const c = ws.getCell('B2')
    expect(c.font?.italic).toBe(true)
    expect(c.font?.color?.argb).toBe('FF1F2937')
    expect(c.fill).toMatchObject({ type: 'pattern', pattern: 'solid' })
    expect(c.alignment).toMatchObject({ horizontal: 'center', wrapText: true })
    expect(c.numFmt).toBe('#,##0.00')
  })

  it('merges into an existing alignment, turns bold and wrap off, and removes a fill with null', async () => {
    const r = await editXlsx(await makeBook(), [
      { op: 'set_style', sheet: 'Data', range: 'F1', style: { align: 'right', wrap: false } },
      { op: 'set_style', sheet: 'Data', range: 'A1', style: { bold: false, fill: null } }
    ])
    const styles = await textOf(r.buffer, 'xl/styles.xml')
    expect(styles).toContain('<alignment horizontal="right"/></xf>')
    expect(styles).not.toMatch(/horizontal="right" wrapText/)
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getCell('F1').alignment?.horizontal).toBe('right')
    expect(ws.getCell('F1').alignment?.wrapText).toBeFalsy()
    expect(ws.getCell('A1').font?.bold).toBeFalsy()
    expect(ws.getCell('A1').fill).toMatchObject({ pattern: 'none' })
    // fillId 0 is "none", so no fill was added for null
    expect(styles).toContain('<fills count="3">')
  })

  it('border presets: all, outline, bottom, none', async () => {
    const all = await styled({ border: 'all' }, 'B2')
    expect(all.styles).toContain('<borders count="3">')
    expect(all.ws.getCell('B2').border).toMatchObject({ left: { style: 'thin' }, right: { style: 'thin' }, top: { style: 'thin' }, bottom: { style: 'thin' } })
    const bottom = await styled({ border: 'bottom' }, 'B2:C2')
    expect(bottom.styles).toContain('<borders count="3">')
    expect(bottom.ws.getCell('C2').border?.bottom?.style).toBe('thin')
    expect(bottom.ws.getCell('C2').border?.top?.style).toBeUndefined()
    const out = await styled({ border: 'outline' }, 'B2:C3')
    expect(out.ws.getCell('B2').border).toMatchObject({ left: { style: 'thin' }, top: { style: 'thin' } })
    expect(out.ws.getCell('B2').border?.right?.style).toBeUndefined()
    expect(out.ws.getCell('C3').border).toMatchObject({ right: { style: 'thin' }, bottom: { style: 'thin' } })
    expect(out.ws.getCell('C3').border?.left?.style).toBeUndefined()
    expect(out.ws.getCell('B3').border).toMatchObject({ left: { style: 'thin' }, bottom: { style: 'thin' } })
    // four corners and edges: four distinct borders were added
    expect(out.styles).toContain('<borders count="6">')
    const none = await styled({ border: 'none' }, 'A1')
    expect(none.ws.getCell('A1').border?.left?.style).toBeUndefined()
    expect(none.ws.getCell('A1').font?.bold).toBe(true)
    expect(none.styles).toContain('<borders count="2">') // border 0 is already empty
  })

  it('adds one xf for a range of cells that look the same, and creates blank styled cells', async () => {
    const { styles } = await styled({ bold: true }, 'A2:A3')
    expect(styles).toContain('<cellXfs count="6">')
    const r = await editXlsx(await makeBook(), one({ op: 'set_style', sheet: 'Data', range: 'H8:I8', style: { fill: '#ffee99' } }))
    expect(cellXml(await textOf(r.buffer, SHEET_XML), 'H8')).toMatch(/^<c r="H8" s="\d+"\/>$/)
    expect(await textOf(r.buffer, SHEET_XML)).toContain('<dimension ref="A1:I8"/>')
  })

  it('styles cells inside a merged range and leaves values and formulas as they were', async () => {
    const r = await editXlsx(await makeBook(), one({ op: 'set_style', sheet: 'Data', range: 'D2:D3', style: { bold: true } }))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(xml).toMatch(/<c r="D2" s="5"><f>B2\*C2<\/f><v>0.45<\/v><\/c>/)
    const m = await editXlsx(await makeBook(), one({ op: 'set_style', sheet: 'Data', range: 'F1:G2', style: { bold: true } }))
    expect(cellXml(await textOf(m.buffer, SHEET_XML), 'F1')).toMatch(/<c r="F1" s="5" t="s"><v>6<\/v><\/c>/)
  })

  it('refuses an empty, unknown or badly typed style', async () => {
    const buf = await makeBook()
    const bad = async (style: unknown, re: RegExp): Promise<void> => expect((await refusal(buf, one({ op: 'set_style', sheet: 'Data', range: 'A1', style } as Op))).message, JSON.stringify(style)).toMatch(re)
    await bad({}, /at least one of/)
    await bad(null, /must be an object/)
    await bad([], /must be an object/)
    await bad({ underline: true }, /unknown field/)
    await bad({ bold: 'yes' }, /"bold" must be true or false/)
    await bad({ color: 'red' }, /"color" must be a colour/)
    await bad({ color: '#fff' }, /"color" must be a colour/)
    await bad({ fill: '#gggggg' }, /"fill" must be a colour/)
    await bad({ align: 'justify' }, /"align" must be/)
    await bad({ border: 'double' }, /"border" must be/)
    expect((await refusal(buf, one({ op: 'set_style', sheet: 'Data', range: 'A1:XFD1048576', style: { bold: true } }))).message).toMatch(/cells/)
    expect((await refusal(buf, one({ op: 'set_style', sheet: 'Data', range: 'A', style: { bold: true } }))).message).toMatch(/"range"/)
  })
})

describe('copy_format', () => {
  it('copies the format of a cell onto others and leaves their values', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, one({ op: 'copy_format', sheet: 'Data', from: 'A1', to: 'A2:A3' }))
    expect(r.summary).toEqual(['Copied the format of A1 onto 2 cells on "Data" (A2:A3).'])
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(cellXml(xml, 'A2')).toBe('<c r="A2" s="1" t="s"><v>4</v></c>')
    expect(cellXml(xml, 'A3')).toBe('<c r="A3" s="1" t="s"><v>5</v></c>')
    // no new xf: the index is copied
    expect(await changedParts(buf, r.buffer)).toEqual([SHEET_XML])
  })

  it('tiles a smaller source, creates cells where needed, and a missing source clears the format', async () => {
    const r = await editXlsx(await makeBook(), [
      { op: 'copy_format', sheet: 'Data', from: 'B2:C2', to: 'B3:E3' },
      { op: 'copy_format', sheet: 'Data', from: 'H9', to: 'B2' }
    ])
    const xml = await textOf(r.buffer, SHEET_XML)
    expect([cellXml(xml, 'B3'), cellXml(xml, 'C3'), cellXml(xml, 'D3'), cellXml(xml, 'E3')].map((c) => /s="(\d+)"/.exec(c)?.[1])).toEqual(['2', '3', '2', '3'])
    expect(cellXml(xml, 'B2')).toBe('<c r="B2"><v>3</v></c>')
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('B3').value).toBe(5)
  })

  it('reads every source before it writes when the ranges overlap', async () => {
    const r = await editXlsx(await makeBook(), one({ op: 'copy_format', sheet: 'Data', from: 'A1:B1', to: 'B1:C1' }))
    const xml = await textOf(r.buffer, SHEET_XML)
    expect([cellXml(xml, 'B1'), cellXml(xml, 'C1')].map((c) => /s="(\d+)"/.exec(c)?.[1])).toEqual(['1', '1'])
  })

  it('refuses bad ranges and a call past the cell cap', async () => {
    const buf = await makeBook()
    expect((await refusal(buf, one({ op: 'copy_format', sheet: 'Data', from: 'A', to: 'B1' }))).message).toMatch(/"from"/)
    expect((await refusal(buf, one({ op: 'copy_format', sheet: 'Data', from: 'A1', to: '' }))).message).toMatch(/"to"/)
    expect((await refusal(buf, one({ op: 'copy_format', sheet: 'Data', from: 'A1', to: 'A1:XFD1048576' }))).message).toMatch(/cells/)
  })

  // Security review H2: "from" was never bounded, so A1:XFD1048576 allocated 17 billion cells on the main thread.
  it('refuses a huge "from" before reading or allocating anything', async () => {
    const buf = await makeBook()
    const t0 = Date.now()
    for (const from of ['A1:XFD1048576', 'A1:XFD7', 'A1:C100000']) {
      const e = await refusal(buf, one({ op: 'copy_format', sheet: 'Data', from, to: 'A1' }))
      expect(e.message).toMatch(/"from" covers more than 100,000 cells; copy the format from a smaller range/)
    }
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  it('counts the part of the source that is read in the call budget, next to the target', async () => {
    const buf = await makeBook()
    // 60,000 source cells tile 60,000 target cells: 120,000 cells of work in one call
    const e = await refusal(buf, one({ op: 'copy_format', sheet: 'Data', from: 'A1:A60000', to: 'B1:B60000' }))
    expect(e.message).toMatch(/would take this call past 100,000 cells/)
    // a source larger than the target is read only where it tiles the target: one cell here
    const r = await editXlsx(buf, one({ op: 'copy_format', sheet: 'Data', from: 'A1:A60000', to: 'B2' }))
    expect(cellXml(await textOf(r.buffer, SHEET_XML), 'B2')).toBe('<c r="B2" s="1"><v>3</v></c>')
    // and the tiling is unchanged when the target is taller than the source it tiles
    const t = await editXlsx(buf, one({ op: 'copy_format', sheet: 'Data', from: 'A1:A2', to: 'E1:E5' }))
    const xml = await textOf(t.buffer, SHEET_XML)
    expect(['E1', 'E2', 'E3', 'E4', 'E5'].map((c) => /s="(\d+)"/.exec(cellXml(xml, c))?.[1])).toEqual(['1', undefined, '1', undefined, '1'])
  })

  it('bounds set_style and set_number_format ranges the same way', async () => {
    const buf = await makeBook()
    for (const op of [
      { op: 'set_style', sheet: 'Data', range: 'A1:XFD1048576', style: { bold: true } },
      { op: 'set_number_format', sheet: 'Data', range: 'A1:XFD1048576', format: '0.00' },
      { op: 'set_style', sheet: 'Data', range: 'A1:A100001', style: { bold: true } }
    ] as Op[]) {
      expect((await refusal(buf, one(op))).message).toMatch(/would take this call past 100,000 cells/)
    }
  })
})

// Security review M4: per-cell checks scanned whole lists from the file.
describe('large sheets: per-cell checks do not scan every merge, array formula or column span', () => {
  const NS_COUNT = 50_000
  const wide = (n: number, rows: number): DocumentEditCell[][] => Array.from({ length: rows }, (_, r) => Array.from({ length: n }, (_, c) => r * n + c))

  it('writes 100,000 cells on a sheet with 50,000 merged ranges in well under a few seconds', async () => {
    const merges = Array.from({ length: NS_COUNT }, (_, i) => `<mergeCell ref="AD${i + 1}:AE${i + 1}"/>`).join('')
    const book = await miniBook('', `<mergeCells count="${NS_COUNT}">${merges}</mergeCells>`)
    const t0 = Date.now()
    const r = await editXlsx(book, one(cells('S', 'A1', wide(20, 5000))))
    expect(Date.now() - t0).toBeLessThan(4000)
    expect(r.summary[0]).toMatch(/Set 100000 cells/)
    // the lookup still finds the merged non-anchor cell, and still lets the anchor through
    expect((await refusal(book, one(cells('S', 'AE40000', [[1]])))).message).toMatch(/inside a merged range.*Write to AD40000/)
    expect((await editXlsx(book, one(cells('S', 'AD40000', [[1]])))).summary[0]).toMatch(/Set 1 cell/)
  })

  it('writes 100,000 cells on a sheet with 50,000 single-cell array formulas in well under a few seconds', async () => {
    const rows = Array.from({ length: NS_COUNT }, (_, i) => `<row r="${i + 1}"><c r="AD${i + 1}"><f t="array" ref="AD${i + 1}">1+1</f><v>2</v></c></row>`).join('')
    const book = await miniBook(rows)
    const t0 = Date.now()
    await editXlsx(book, one(cells('S', 'A1', wide(20, 5000))))
    expect(Date.now() - t0).toBeLessThan(4000)
    expect((await refusal(book, one(cells('S', 'AD777', [[1]])))).message).toMatch(/part of an array formula/)
  })

  it('looks the column style up in a binary search, in any file order', async () => {
    const cols = Array.from({ length: 8000 }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="9" customWidth="1"${i === 4999 ? ' style="2"' : ''}/>`)
    const shuffled = [...cols.slice(4000), ...cols.slice(0, 4000)].join('')
    const book = await miniBook('<row r="1"><c r="A1"><v>1</v></c></row>', '', {}, `<cols>${shuffled}</cols>`)
    const r = await editXlsx(book, one(cells('S', `${colLetters(5000)}1`, [[7]])))
    expect(cellXml(await textOf(r.buffer, SHEET_XML), `${colLetters(5000)}1`)).toMatch(/^<c r="[A-Z]+1" s="2"><v>7<\/v><\/c>$/)
    const other = await editXlsx(book, one(cells('S', `${colLetters(4999)}1`, [[7]])))
    expect(cellXml(await textOf(other.buffer, SHEET_XML), `${colLetters(4999)}1`)).not.toContain('s="')
  })

  it('refuses a sheet whose merges or column spans overlap, and one with too many tall ranges, with a sentence', async () => {
    const overlap = await miniBook('', '<mergeCells count="2"><mergeCell ref="B1:D2"/><mergeCell ref="C2:E3"/></mergeCells>')
    expect((await refusal(overlap, one(cells('S', 'A1', [[1]])))).message).toMatch(/overlap, which Excel does not allow/)
    const cols = await miniBook('', '', {}, '<cols><col min="1" max="3" width="9"/><col min="3" max="4" width="9"/></cols>')
    expect((await refusal(cols, one({ op: 'set_column_width', sheet: 'S', column: 'F', width: 5 }))).message).toMatch(/overlap, which Excel does not allow/)
    const tall = Array.from({ length: 2001 }, (_, i) => `<mergeCell ref="${i < 1000 ? 'B' : 'D'}1:${i < 1000 ? 'B' : 'D'}1048576"/>`)
    // 2,001 full-height merges (duplicates are the point: they are all "tall") are over the scanned-list bound
    const many = await miniBook('', `<mergeCells count="2001">${tall.join('')}</mergeCells>`)
    expect((await refusal(many, one(cells('S', 'A1', [[1]])))).message).toMatch(/more merged cells, array formulas or data tables than OrgAI can check quickly/)
  })
})

describe('set_column_width', () => {
  it('splits a span, keeps its style, adds a column, and sets a hidden one for width 0', async () => {
    const buf = await makeBook()
    const r = await editXlsx(buf, [
      { op: 'set_column_width', sheet: 'Data', column: 'B', width: 40 },
      { op: 'set_column_width', sheet: 'Data', column: 4, width: 9.5 },
      { op: 'set_column_width', sheet: 'Data', column: 'A', width: 30 },
      { op: 'set_column_width', sheet: 'Data', column: 'F', width: 0 }
    ])
    expect(r.summary).toEqual(['Set the width of column B on "Data" to 40.', 'Set the width of column D on "Data" to 9.5.', 'Set the width of column A on "Data" to 30.', 'Set the width of column F on "Data" to 0.'])
    const xml = await textOf(r.buffer, SHEET_XML)
    expect(xml).toContain(
      '<cols><col min="1" max="1" width="30" customWidth="1"/><col min="2" max="2" width="40" style="2" customWidth="1"/><col min="3" max="3" width="12.7109375" style="2" customWidth="1"/><col min="4" max="4" width="9.5" customWidth="1"/><col min="6" max="6" width="0" customWidth="1" hidden="1"/></cols>'
    )
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getColumn(2).width).toBe(40)
    expect(ws.getColumn(3).width).toBeCloseTo(12.71, 1)
    expect(ws.getColumn(1).width).toBe(30)
  })

  it('splits a span in the middle and creates cols when the sheet has none', async () => {
    const wide = await miniBook('', '', {}, '<cols><col min="1" max="5" width="10" style="2" customWidth="1"/></cols>')
    const r = await editXlsx(wide, one({ op: 'set_column_width', sheet: 'S', column: 3, width: 25 }))
    expect(await textOf(r.buffer, SHEET_XML)).toContain('<cols><col min="1" max="2" width="10" style="2" customWidth="1"/><col min="3" max="3" width="25" style="2" customWidth="1"/><col min="4" max="5" width="10" style="2" customWidth="1"/></cols>')
    const none = await editXlsx(await miniBook(''), one({ op: 'set_column_width', sheet: 'S', column: 'C', width: 12.5 }))
    expect(await textOf(none.buffer, SHEET_XML)).toContain('<cols><col min="3" max="3" width="12.5" customWidth="1"/></cols><sheetData>')
  })

  it('refuses a bad column or width', async () => {
    const buf = await basic()
    const w = (column: string | number, width: unknown): Op => ({ op: 'set_column_width', sheet: 'Data', column, width: width as number })
    for (const column of ['', 'A1', 'XFE', 'AAAA', 0, -1, 16385, 1.5, 'é']) expect((await refusal(buf, one(w(column, 10)))).message, String(column)).toMatch(/"column"/)
    for (const width of [-1, 256, Number.NaN, Number.POSITIVE_INFINITY, '10', null]) expect((await refusal(buf, one(w('A', width)))).message, String(width)).toMatch(/"width"/)
  })
})

describe('validation and all or nothing', () => {
  it('refuses bad A1 references and out-of-range blocks', async () => {
    const buf = await basic()
    for (const start of ['', 'A', '1', 'A0', 'AAAA1', 'XFE1', 'A1048577', 'A-1', '$A$1', 'A1:B2', ' A1', 'A01']) {
      expect((await refusal(buf, one(cells('Data', start, [[1]])))).message, start).toMatch(/"start"/)
    }
    expect((await refusal(buf, one(cells('Data', 'XFD1', [[1, 2]])))).message).toMatch(/past the last row or column/)
    expect((await refusal(buf, one(cells('Data', 'A1048576', [[1], [2]])))).message).toMatch(/past the last row or column/)
    expect((await editXlsx(buf, one(cells('Data', 'XFD1048576', [[1]])))).summary[0]).toContain('XFD1048576')
  })

  it('refuses values it cannot write', async () => {
    const buf = await basic()
    const bad = async (v: unknown, re: RegExp): Promise<void> => expect((await refusal(buf, one(cells('Data', 'A1', [[v as DocumentEditCell]])))).message, String(v)).toMatch(re)
    await bad(Number.NaN, /not finite/)
    await bad(Number.POSITIVE_INFINITY, /not finite/)
    await bad('x'.repeat(OUTPUT_XLSX_CELL_MAX_CHARS), /longer than/)
    await bad({ formula: 'A1', result: 5 }, /not \{ "formula"/)
    await bad({ text: 'x', hyperlink: 'http://evil' }, /not \{ "formula"/)
    await bad({ formula: 5 }, /formula that is not text/)
    await bad(new Date(), /must be text, a number/)
    await bad(undefined, /must be text, a number/)
    await bad([1], /must be text, a number/)
    await bad({ formula: 'WEBSERVICE("x")' }, /formula that calls WEBSERVICE/)
    await bad({ formula: "cmd|' /c calc'!A1" }, /DDE/)
    await bad({ formula: '[1]Sheet1!A1' }, /another workbook/)
    await bad({ formula: 'x'.repeat(8193) }, /longer than 8192/)
    const e = await refusal(buf, one(cells('Data', 'A1', [[1, 2], 'nope' as unknown as DocumentEditCell[]])))
    expect(e.message).toMatch(/row 2 is not a list/)
    expect((await refusal(buf, one(cells('Data', 'A1', [])))).message).toMatch(/non-empty list/)
    expect((await refusal(buf, [])).message).toMatch(/no operations/)
    expect((await refusal(buf, [{ op: 'replace_text', find: 'a', replace: 'b' } as unknown as Op])).message).toMatch(/not a spreadsheet operation/)
    expect((await refusal(buf, [null as unknown as Op])).message).toMatch(/not an object/)
  })

  it('enforces the cell cap per call, set_cells, append_rows and formats together', async () => {
    const buf = await basic()
    const grid = (n: number): DocumentEditCell[][] => Array.from({ length: Math.ceil(n / 1000) }, (_, r) => Array.from({ length: Math.min(1000, n - r * 1000) }, (_, c) => r * 1000 + c))
    const e = await refusal(buf, one(cells('Data', 'A1', grid(EDIT_DOCUMENT_CELLS_MAX + 1))))
    expect(e.message).toMatch(/100,000 cells/)
    const split = await refusal(buf, [cells('Data', 'A1', grid(EDIT_DOCUMENT_CELLS_MAX)), { op: 'append_rows', sheet: 'Data', rows: [[1]] }])
    expect(split.message).toMatch(/100,000 cells/)
    const r = await editXlsx(buf, one(cells('Data', 'A1', grid(EDIT_DOCUMENT_CELLS_MAX))))
    expect(r.summary[0]).toBe(`Set ${EDIT_DOCUMENT_CELLS_MAX} cells on "Data" from A1 to ALL100.`)
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('ALL100').value).toBe(EDIT_DOCUMENT_CELLS_MAX - 1)
  }, 60_000)

  it('refuses a result too big for OrgAI to open again instead of writing it', async () => {
    // 100,000 rows of one 40-character text each is about 13 MB of sheet XML, over the 8 MB the preview loads.
    const rows = Array.from({ length: EDIT_DOCUMENT_CELLS_MAX }, () => ['x'.repeat(40)])
    const e = await refusal(await basic(), one(cells('Data', 'A1', rows)))
    expect(e.message).toMatch(/too large for OrgAI to open or preview again/)
  }, 60_000)

  it('bounds the text of one call', async () => {
    const big = 'x'.repeat(30_000)
    const e = await refusal(await basic(), one(cells('Data', 'A1', Array.from({ length: 200 }, () => [big]))))
    expect(e.message).toMatch(/characters of text/)
  })

  it('returns nothing when a later operation fails', async () => {
    const buf = await makeBook()
    const before = Buffer.from(buf)
    let result: unknown
    let error: unknown
    try {
      result = await editXlsx(buf, [cells('Data', 'A9', [['changed']]), { op: 'add_sheet', name: 'New' }, { op: 'delete_sheet', sheet: 'Nope' }])
    } catch (e) {
      error = e
    }
    expect(result).toBeUndefined()
    expect(error).toBeInstanceOf(EditRefusal)
    expect((error as EditRefusal).message).toMatch(/operation 3 \(delete_sheet\)/)
    expect(buf.equals(before)).toBe(true)
  })
})

describe('workbooks it does not write itself', () => {
  it('edits an exceljs-written workbook and keeps its styles, widths, other sheets and hidden sheet', async () => {
    const r = await editXlsx(await basic(), [cells('Data', 'B2', [[10, 'x', true], [null, 7.5]]), { op: 'append_rows', sheet: 'Other', rows: [['more']] }])
    const wb = await open(r.buffer)
    const ws = wb.getWorksheet('Data')!
    expect([ws.getCell('B2').value, ws.getCell('C2').value, ws.getCell('D2').value, ws.getCell('C3').value]).toEqual([10, 'x', true, 7.5])
    expect(ws.getCell('A1').font?.bold).toBe(true)
    expect(ws.getColumn(1).width).toBe(30)
    expect(ws.getCell('C2').numFmt).toBe('0.00')
    expect(wb.worksheets.map((w) => `${w.name}:${w.state}`)).toEqual(['Data:visible', 'Other:visible', 'Hidden:hidden'])
    expect(wb.getWorksheet('Other')!.getCell('A2').value).toBe('more')
    expect(wb.getWorksheet('Hidden')!.getCell('A1').value).toBe('secret')
  })

  it('accepts what exceljs itself would have refused: a note on an empty cell, a shape in a drawing, a custom property', async () => {
    const r = await editXlsx(await makeBook(), one(cells('Data', 'A9', [['ok']])))
    expect((await partsOf(r.buffer)).has('docProps/custom.xml')).toBe(true)
  })

  it('refuses a package it cannot open and a part that is not XML', async () => {
    const e = await refusal(Buffer.from('not a zip'), one(cells('Data', 'A1', [[1]])))
    expect(e.message).toMatch(/could not open/)
    const bad = await refusal(await makeBook({ 'xl/worksheets/sheet1.xml': '<worksheet><sheetData></worksheet>' }), one(cells('Data', 'A1', [[1]])))
    expect(bad.message).toMatch(/could not be read as XML/)
    expect(bad.data).toEqual(['xl/worksheets/sheet1.xml'])
    const doctype = await refusal(await makeBook({ 'xl/styles.xml': '<!DOCTYPE x [<!ENTITY a "b">]><styleSheet/>' }), one({ op: 'set_style', sheet: 'Data', range: 'A1', style: { bold: true } }))
    expect(doctype.message).toMatch(/could not be read as XML/)
    const missing = await refusal(await makeBook({ 'xl/styles.xml': null }), one({ op: 'set_style', sheet: 'Data', range: 'A1', style: { bold: true } }))
    expect(missing.message).toMatch(/missing a part|no style table/)
  })

  it('refuses a part larger than the cap', async () => {
    const huge = SHEET_DATA.replace('</sheetData>', `<row r="9"><c r="A9" t="inlineStr"><is><t>${'x'.repeat(9 * 1024 * 1024)}</t></is></c></row></sheetData>`)
    const e = await refusal(await makeBook({ 'xl/worksheets/sheet1.xml': huge }), one(cells('Data', 'A1', [[1]])))
    expect(e.message).toMatch(/too large for OrgAI to edit safely/)
  }, 60_000)

  it('refuses a workbook with no workbook part', async () => {
    const e = await refusal(await makeBook({ '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>' }), one(cells('Data', 'A1', [[1]])))
    expect(e.message).toMatch(/no workbook part/)
  })
})
