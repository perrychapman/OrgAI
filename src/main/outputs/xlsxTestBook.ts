/**
 * Test fixtures for the xlsx editor and template tests (editXlsx.test.ts, xlsxTemplate.test.ts): a workbook laid out
 * the way Excel writes one, built by hand with jszip (no exceljs), so the editor is tested against the XML it must keep.
 * Not imported by any production module.
 */
import JSZip from 'jszip'

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'

export const STYLES = `${HEAD}<styleSheet xmlns="${NS}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts><fonts count="3" x14ac:knownFonts="1"><font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font><font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font><font><i/><sz val="11"/><color rgb="FFFF0000"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="1"><dxf><font><color rgb="FF9C0006"/></font></dxf></dxfs><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`

const sheetHead = `<worksheet xmlns="${NS}" xmlns:r="${R}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac">`

export const SHEET_DATA = `${HEAD}${sheetHead}<sheetPr><tabColor rgb="FF00B050"/></sheetPr><dimension ref="A1:G3"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15" x14ac:dyDescent="0.25"/><cols><col min="1" max="1" width="20.7109375" customWidth="1"/><col min="2" max="3" width="12.7109375" style="2" customWidth="1"/></cols><sheetData><row r="1" spans="1:7" ht="21" customHeight="1" x14ac:dyDescent="0.25"><c r="A1" s="1" t="s"><v>0</v></c><c r="B1" s="1" t="s"><v>1</v></c><c r="C1" s="1" t="s"><v>2</v></c><c r="D1" s="1" t="s"><v>3</v></c><c r="F1" s="4" t="s"><v>6</v></c><c r="G1" s="4"/></row><row r="2" spans="1:7" x14ac:dyDescent="0.25"><c r="A2" t="s"><v>4</v></c><c r="B2" s="2"><v>3</v></c><c r="C2" s="3"><v>0.15</v></c><c r="D2" s="2"><f>B2*C2</f><v>0.45</v></c><c r="F2" s="4"/><c r="G2" s="4"/></row><row r="3" spans="1:7" x14ac:dyDescent="0.25"><c r="A3" t="s"><v>5</v></c><c r="B3" s="2"><v>5</v></c><c r="C3" s="3"><v>0.2</v></c><c r="D3" s="2"><f>B3*C3</f><v>1</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="F1:G2"/></mergeCells><conditionalFormatting sqref="B2:B3"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>4</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="A2:A3"><formula1>"bolt,nut,screw"</formula1></dataValidation></dataValidations><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><drawing r:id="rId1"/><legacyDrawing r:id="rId2"/><tableParts count="1"><tablePart r:id="rId4"/></tableParts><extLst><ext uri="{CCE6A557-97BC-48b9-AF9A-5B2B3B8C5B7C}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:dataValidations xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main" count="1"><x14:dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1"><x14:formula1><xm:f>Summary!$A$1:$A$2</xm:f></x14:formula1><xm:sqref>A4</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst></worksheet>`

export const SHEET_SUMMARY = `${HEAD}${sheetHead}<dimension ref="A1:B2"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData><row r="1"><c r="A1"><f>SUM(Data!B2:B3)</f><v>8</v></c><c r="B1"><f>Data!D2</f><v>0.45</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>note</t></is></c></row></sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`

export const SHEET_SCRATCH = `${HEAD}${sheetHead}<dimension ref="A1"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>tmp</t></is></c></row></sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" r:id="rId3"/><legacyDrawing r:id="rId2"/></worksheet>`

export const TABLE = `${HEAD}<table xmlns="${NS}" id="1" name="Table1" displayName="Table1" ref="A1:D3" totalsRowShown="0"><autoFilter ref="A1:D3"/><tableColumns count="4"><tableColumn id="1" name="Name"/><tableColumn id="2" name="Qty"/><tableColumn id="3" name="Price"/><tableColumn id="4" name="Total"><calculatedColumnFormula>Table1[[#This Row],[Qty]]*Table1[[#This Row],[Price]]</calculatedColumnFormula></tableColumn></tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`

const relsDoc = (items: Array<[string, string, string]>): string =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}${type}" Target="${target}"/>`).join('')}</Relationships>`

export const WORKBOOK = `${HEAD}<workbook xmlns="${NS}" xmlns:r="${R}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x15" xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main"><fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="22228"/><workbookPr defaultThemeVersion="166925"/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="12300" activeTab="1"/></bookViews><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Summary" sheetId="2" r:id="rId2"/><sheet name="Scratch" sheetId="4" r:id="rId3"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Data!$A$1:$D$3</definedName><definedName name="_xlnm.Print_Titles" localSheetId="2">Scratch!$1:$1</definedName><definedName name="Rate">Data!$C$2</definedName><definedName name="ScratchOnly" localSheetId="2">Scratch!$A$1</definedName></definedNames><calcPr calcId="191029"/><extLst><ext uri="{140A7094-0E35-4892-8432-C4D2E57EDEB5}"><x15:workbookPr chartTrackingRefBase="1"/></ext></extLst></workbook>`

const CT_BASE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const OVERRIDES: Array<[string, string]> = [
  ['/xl/workbook.xml', `${CT_BASE}sheet.main+xml`],
  ['/xl/worksheets/sheet1.xml', `${CT_BASE}worksheet+xml`],
  ['/xl/worksheets/sheet2.xml', `${CT_BASE}worksheet+xml`],
  ['/xl/worksheets/sheet3.xml', `${CT_BASE}worksheet+xml`],
  ['/xl/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'],
  ['/xl/styles.xml', `${CT_BASE}styles+xml`],
  ['/xl/sharedStrings.xml', `${CT_BASE}sharedStrings+xml`],
  ['/xl/calcChain.xml', `${CT_BASE}calcChain+xml`],
  ['/xl/tables/table1.xml', `${CT_BASE}table+xml`],
  ['/xl/drawings/drawing1.xml', 'application/vnd.openxmlformats-officedocument.drawing+xml'],
  ['/xl/charts/chart1.xml', 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'],
  ['/xl/comments1.xml', `${CT_BASE}comments+xml`],
  ['/xl/comments2.xml', `${CT_BASE}comments+xml`],
  ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'],
  ['/docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml'],
  ['/docProps/custom.xml', 'application/vnd.openxmlformats-officedocument.custom-properties+xml']
]

export const CONTENT_TYPES = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/><Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings"/><Default Extension="dat" ContentType="application/octet-stream"/>${OVERRIDES.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('')}</Types>`

const COMMENTS = (ref: string): string => `${HEAD}<comments xmlns="${NS}"><authors><author>Pat</author></authors><commentList><comment ref="${ref}" authorId="0"><text><r><t>check this</t></r></text></comment></commentList></comments>`

const CHART = `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}"><c:chart><c:plotArea><c:barChart><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Data!$B$1</c:f></c:strRef></c:tx><c:cat><c:strRef><c:f>Data!$A$2:$A$3</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>Data!$B$2:$B$3</c:f></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`

const DRAWING = `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor><xdr:from><xdr:col>8</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>14</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>16</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${R}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`

const SST = `${HEAD}<sst xmlns="${NS}" count="9" uniqueCount="7"><si><t>Name</t></si><si><t>Qty</t></si><si><t>Price</t></si><si><t>Total</t></si><si><t>bolt</t></si><si><t>nut</t></si><si><t>Merged note</t></si></sst>`

/** A legacy VML drawing the way Excel writes one: a shape type and one note shape per [row, column] (0-based). */
export function vmlNotes(id: string, cells: Array<[number, number]>): string {
  const shapes = cells
    .map(([row, col], i) => `<v:shape id="${id}_${i}" type="#_x0000_t202" style="position:absolute;margin-left:59.25pt;visibility:hidden"><v:textbox/><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:Row>${row}</x:Row><x:Column>${col}</x:Column></x:ClientData></v:shape>`)
    .join('')
  return `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202"><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${shapes}</xml>`
}

/** Every part of the fixture by name (text, or a Buffer for binary ones). */
export function fixtureParts(): Record<string, string | Buffer> {
  return {
    '[Content_Types].xml': CONTENT_TYPES,
    '_rels/.rels': relsDoc([
      ['rId1', 'officeDocument', 'xl/workbook.xml'],
      ['rId2', 'extended-properties', 'docProps/app.xml'],
      ['rId3', 'custom-properties', 'docProps/custom.xml']
    ]),
    'docProps/core.xml': `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Pat</dc:creator></cp:coreProperties>`,
    'docProps/app.xml': `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Excel</Application></Properties>`,
    'docProps/custom.xml': `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="MSIP_Label_x_Enabled"><vt:lpwstr xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">true</vt:lpwstr></property></Properties>`,
    'xl/workbook.xml': WORKBOOK,
    'xl/_rels/workbook.xml.rels': relsDoc([
      ['rId1', 'worksheet', 'worksheets/sheet1.xml'],
      ['rId2', 'worksheet', 'worksheets/sheet2.xml'],
      ['rId3', 'worksheet', 'worksheets/sheet3.xml'],
      ['rId4', 'theme', 'theme/theme1.xml'],
      ['rId5', 'styles', 'styles.xml'],
      ['rId6', 'sharedStrings', 'sharedStrings.xml'],
      ['rId7', 'calcChain', 'calcChain.xml']
    ]),
    'xl/worksheets/sheet1.xml': SHEET_DATA,
    'xl/worksheets/_rels/sheet1.xml.rels': relsDoc([
      ['rId1', 'drawing', '../drawings/drawing1.xml'],
      ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml'],
      ['rId3', 'comments', '../comments1.xml'],
      ['rId4', 'table', '../tables/table1.xml']
    ]),
    'xl/worksheets/sheet2.xml': SHEET_SUMMARY,
    'xl/worksheets/sheet3.xml': SHEET_SCRATCH,
    'xl/worksheets/_rels/sheet3.xml.rels': relsDoc([
      ['rId1', 'comments', '../comments2.xml'],
      ['rId2', 'vmlDrawing', '../drawings/vmlDrawing2.vml'],
      ['rId3', 'printerSettings', '../printerSettings/printerSettings1.bin']
    ]),
    'xl/styles.xml': STYLES,
    'xl/sharedStrings.xml': SST,
    'xl/theme/theme1.xml': `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements/></a:theme>`,
    'xl/calcChain.xml': `${HEAD}<calcChain xmlns="${NS}"><c r="D2" i="1"/><c r="D3"/><c r="A1" i="2"/></calcChain>`,
    'xl/tables/table1.xml': TABLE,
    'xl/drawings/drawing1.xml': DRAWING,
    'xl/drawings/_rels/drawing1.xml.rels': relsDoc([['rId1', 'chart', '../charts/chart1.xml']]),
    'xl/charts/chart1.xml': CHART,
    'xl/comments1.xml': COMMENTS('B2'),
    'xl/comments2.xml': COMMENTS('A1'),
    'xl/drawings/vmlDrawing1.vml': vmlNotes('s1', [[1, 1]]),
    'xl/drawings/vmlDrawing2.vml': vmlNotes('s2', [[0, 0]]),
    'xl/printerSettings/printerSettings1.bin': Buffer.from([1, 2, 3, 4, 5]),
    'xl/unknown/blob.dat': Buffer.from('unknown part that nobody here models', 'utf8'),
    'customXml/item1.xml': `${HEAD}<note>custom xml</note>`
  }
}

/** The fixture as an .xlsx; `over` replaces a part's text, or removes it with null. */
export async function makeBook(over: Record<string, string | Buffer | null> = {}): Promise<Buffer> {
  const parts = { ...fixtureParts() }
  for (const [k, v] of Object.entries(over)) {
    if (v === null) delete parts[k]
    else parts[k] = v
  }
  const z = new JSZip()
  for (const [name, body] of Object.entries(parts)) z.file(name, body)
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/** A small workbook: one sheet "S" (sheet1.xml) with the given sheetData, the fixture's styles, no extras. */
export async function miniBook(sheetData: string, sheetExtra = '', over: Record<string, string | Buffer | null> = {}, before = ''): Promise<Buffer> {
  const sheet = `${HEAD}${sheetHead}<dimension ref="A1"/>${before}<sheetData>${sheetData}</sheetData>${sheetExtra}</worksheet>`
  const z = new JSZip()
  const parts: Record<string, string | Buffer> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CT_BASE}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${CT_BASE}worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${CT_BASE}styles+xml"/></Types>`,
    '_rels/.rels': relsDoc([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${NS}" xmlns:r="${R}"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relsDoc([
      ['rId1', 'worksheet', 'worksheets/sheet1.xml'],
      ['rId2', 'styles', 'styles.xml']
    ]),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/styles.xml': STYLES
  }
  for (const [k, v] of Object.entries(over)) {
    if (v === null) delete parts[k]
    else parts[k] = v
  }
  for (const [name, body] of Object.entries(parts)) z.file(name, body)
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/** Every file of a package by name (decompressed bytes). */
export async function partsOf(buf: Buffer): Promise<Map<string, Buffer>> {
  const z = await JSZip.loadAsync(buf)
  const out = new Map<string, Buffer>()
  for (const name of Object.keys(z.files)) {
    if (z.files[name].dir) continue
    out.set(name, await z.file(name)!.async('nodebuffer'))
  }
  return out
}

export async function textOf(buf: Buffer, name: string): Promise<string> {
  const z = await JSZip.loadAsync(buf)
  const f = z.file(name)
  if (!f) throw new Error(`no part ${name}`)
  return f.async('string')
}

/** Names of the parts whose bytes differ between two packages (added, removed or changed). */
export async function changedParts(before: Buffer, after: Buffer): Promise<string[]> {
  const a = await partsOf(before)
  const b = await partsOf(after)
  const out: string[] = []
  for (const [n, bytes] of a) if (!b.has(n) || !b.get(n)!.equals(bytes)) out.push(n)
  for (const n of b.keys()) if (!a.has(n)) out.push(n)
  return out.sort()
}
