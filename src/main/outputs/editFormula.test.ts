import { describe, expect, it } from 'vitest'
import { EDIT_DOCUMENT_FORMULA_MAX_CHARS } from '@shared/types'
import { BUILTIN_FUNCTIONS, formulaProblem, stripLeadingEquals } from './editFormula'

const bad = (f: unknown, part: string): void => {
  const p = formulaProblem(f)
  expect(p, String(f)).not.toBeNull()
  expect(p).toContain(part)
}
const ok = (f: string): void => expect(formulaProblem(f), f).toBeNull()

describe('formulaProblem: allowed', () => {
  it('accepts ordinary formulas, with or without a leading "="', () => {
    ok('SUM(A1:A10)')
    ok('=SUM(A1:A10)')
    ok('=VLOOKUP(A2,Sheet2!$A:$B,2,FALSE)')
    ok('=IF(A1>1,"yes, it is","no")')
    ok('=IF(A1="it\'s",1,0)')
    ok('=SUM(\'My Sheet\'!A1:B2)')
    ok("='It''s here'!A1*2")
    ok('=Table1[Col]')
    ok('=SUM(Table1[[#This Row],[Col]])')
    ok('=[@Col]*2')
    ok('=SUM(Table1[[Col1]:[Col2]])')
    ok('=SUM(Table1[#Headers])')
    ok('=_xlfn.XLOOKUP(A1,B:B,C:C)')
    ok('=CELL("address",A1)')
    ok('=TEXT(A1,"0.00")&" units"')
    ok('=1E5+1.5')
    ok('={1,2;3,4}')
  })

  it('strips exactly one leading "="', () => {
    expect(stripLeadingEquals('=A1+1')).toBe('A1+1')
    expect(stripLeadingEquals('A1+1')).toBe('A1+1')
    expect(stripLeadingEquals('==A1')).toBe('=A1')
  })
})

describe('formulaProblem: shape', () => {
  it('refuses non-strings, empty text, a second "=", too long and hidden characters', () => {
    bad(undefined, 'not text')
    bad(5, 'not text')
    bad({ formula: 'A1' }, 'not text')
    bad('', 'empty')
    bad('=', 'empty')
    bad('=   ', 'empty')
    bad('==A1', 'two equals')
    bad(`=${'1+'.repeat(EDIT_DOCUMENT_FORMULA_MAX_CHARS)}1`, 'longer than')
    ok(`=${'A'.repeat(EDIT_DOCUMENT_FORMULA_MAX_CHARS - 1)}`.slice(0, EDIT_DOCUMENT_FORMULA_MAX_CHARS + 1))
    bad('=A1\n+1', 'hidden or control')
    bad('=A1\u0007', 'hidden or control')
    bad('=A1\u200b+1', 'hidden or control')
    bad('=A1\u202e+1', 'hidden or control')
    bad('=A1\t+1', 'hidden or control')
  })
})

describe('formulaProblem: DDE', () => {
  it('refuses a pipe anywhere, string literals included', () => {
    bad("=cmd|' /c calc'!A1", 'DDE')
    bad('=A1|B1', 'DDE')
    bad('="a|b"', 'DDE')
    bad("=SUM('x|y'!A1)", 'DDE')
  })
})

describe('formulaProblem: external references, paths and URLs', () => {
  it('refuses external workbook references', () => {
    bad('=[1]Sheet1!A1', 'another workbook')
    bad('=SUM([1]Sheet1!A1:A3)', 'another workbook')
    bad('=[Book.xlsx]S!A1', 'file name')
    bad('=A1+[Book]S!A1', 'another workbook')
    bad("='C:\\x\\[Book.xlsx]S'!A1", 'file path')
    bad("='[Book]S'!A1", 'another workbook')
    bad("='/tmp/[b]S'!A1", 'another workbook')
  })

  it('refuses paths and URLs, in literals too', () => {
    bad('="http://evil.example/x"', 'web address or file path')
    bad('="https://evil.example/x"', 'web address or file path')
    bad('="file:///etc/passwd"', 'web address or file path')
    bad('="\\\\host\\share\\f"', 'web address or file path')
    bad('=A1&"C:\\Users\\me"', 'web address or file path')
    bad('=A1&"D:/x"', 'web address or file path')
    bad('=A1&"book.xlsx"', 'file name')
    bad('=A1&"BOOK.XLSM"', 'file name')
    bad('=A1&"a.xls"', 'file name')
    bad('=A1&"a.xlsb"', 'file name')
    bad('=A1&"a.xla"', 'file name')
    bad('=A1&"a.xlam"', 'file name')
    bad('=A1&"data.csv"', 'file name')
    bad('=A1&"notes.txt"', 'file name')
  })

  it('does not mistake ordinary text for a drive or file name', () => {
    ok('=IF(A1=1,"a:b","c")')
    ok('=A1&"txtfile"')
    ok('=A1&".csvx"')
  })

  it('refuses an unclosed literal, quote or bracket', () => {
    bad('=A1&"abc', 'never closed')
    bad("='abc'!A1+'x", 'never closed')
    bad('=Table1[Col', 'never closed')
  })
})

describe('formulaProblem: functions', () => {
  const names = [
    'WEBSERVICE', 'FILTERXML', 'HYPERLINK', 'IMAGE', 'STOCKHISTORY', 'RTD', 'DDE', 'CALL', 'REGISTER', 'REGISTER.ID', 'EXEC', 'EVALUATE', 'INFO',
    'SQL.REQUEST', 'PY', 'COPILOT', 'TRANSLATE', 'DETECTLANGUAGE', 'CUBEVALUE', 'CUBEMEMBER', 'CUBESET', 'CUBERANKEDMEMBER', 'CUBEKPIMEMBER',
    'CUBEMEMBERPROPERTY', 'CUBESETCOUNT', 'FOPEN', 'FWRITE', 'RUN', 'FREAD', 'FREADLN', 'FWRITELN', 'FCLOSE', 'FILES', 'DIRECTORY',
    'IMPORTTEXT', 'IMPORTCSV', 'IMPORTWHATEVER', 'INDIRECT', 'STOCKSERIES', 'FIELDVALUE', 'EUROCONVERT'
  ]
  for (const name of names) {
    it(`refuses ${name} in any case, prefixed or not`, () => {
      bad(`=${name}(A1)`, name)
      bad(`=${name.toLowerCase()}(A1)`, name)
      bad(`=1+${name}  (A1)`, name)
      bad(`=_xlfn.${name}(A1)`, name)
      bad(`=_xlws.${name}(A1)`, name)
      bad(`=SUM(1,_XLFN.${name}(A1))`, name)
    })
  }

  it('refuses add-in (_xll.) names, called or not', () => {
    bad('=_xll.MyFunc(A1)', 'add-in')
    bad('=_XLL.Thing', 'add-in')
    bad('=1+_xll.X(2)', 'add-in')
  })

  it('refuses a reference or text built to reach a path, which no literal check can see', () => {
    // A1 holding \\host\share\x.csv, or a path put together from pieces.
    bad('=IMPORTTEXT(A1)', 'IMPORTTEXT')
    bad('=_xlfn.IMPORTCSV(A1)', 'IMPORTCSV')
    bad('=INDIRECT(A1)', 'INDIRECT')
    bad('=INDIRECT("A"&1)', 'INDIRECT')
    bad('=IMPORTTEXT("C"&":"&CHAR(92)&"x")', 'IMPORTTEXT')
    bad('=IMPORTTEXT ( A1 )', 'IMPORTTEXT')
    bad('=IFERROR(IMPORTCSV(A1),"")', 'IMPORTCSV')
    bad('=SUM(1,Sheet1!INDIRECT(A1))', 'INDIRECT')
  })

  it('allows CELL only with a plain text literal from the safe list', () => {
    for (const t of ['address', 'col', 'color', 'contents', 'format', 'parentheses', 'prefix', 'protect', 'row', 'type', 'width']) {
      ok(`=CELL("${t}",A1)`)
      ok(`=cell( "${t.toUpperCase()}" , A1)`)
    }
    ok('=CELL("address")')
    bad('=CELL("filename",A1)', 'folder')
    bad('=CELL( "FileName" )', 'folder')
    bad('=_xlfn.CELL("filename")', 'folder')
    bad('=CELL(A1)', 'CELL')
    bad('=CELL(A1,B1)', 'CELL')
    bad('=CELL("file"&"name")', 'CELL')
    bad('=CELL("file"&"name",A1)', 'CELL')
    bad('=CELL("file",A1)', 'CELL')
    bad('=CELL("", A1)', 'CELL')
    bad('=CELL()', 'CELL')
    bad('=CELL("row""x",A1)', 'CELL')
  })

  it('refuses a name that is not a built-in function, with the standard clause', () => {
    bad('=FOO(1)', 'calls FOO, which OrgAI does not allow in formulas')
    bad('=MyNamedFunction(A1)', 'MYNAMEDFUNCTION')
    bad('=SUM(1)+foo (2)', 'calls FOO')
    bad('=LET(f,LAMBDA(x,x*2),f(3))', 'calls F, which OrgAI does not allow')
    bad('=_xlpm.f(1)', 'does not allow')
    bad('=_xlfn.NOTAFUNCTION(1)', 'NOTAFUNCTION')
    bad('=SUM(A1)&É(1)', 'does not allow')
    const long = formulaProblem(`=${'F'.repeat(100)}(1)`)
    expect(long).toContain('...')
    expect(long!.length).toBeLessThan(120)
  })

  it('allows a broad set of ordinary formulas', () => {
    ok('=SUM(A1:A10)')
    ok('=IF(A1>1,"yes (really), it is","no")')
    ok('=VLOOKUP(A2,Sheet2!$A:$B,2,FALSE)')
    ok('=XLOOKUP(A1,B:B,C:C,"none")')
    ok('=_xlfn.XLOOKUP(A1,B:B,C:C)')
    ok('=_xlfn._xlws.FILTER(A1:B9,B1:B9>1)')
    ok('=_xlws.SORT(A1:A9)')
    ok('=INDEX(B:B,MATCH(A1,A:A,0))')
    ok('=TEXT(A1,"yyyy-mm-dd")&" ("&TEXT(B1,"0.00")&")"')
    ok('=DATE(2025,1,31)+DAYS(B1,A1)')
    ok('=SUMIFS(C:C,A:A,"x",B:B,">"&D1)')
    ok('=LET(x,A1*2,y,x+1,x*y)')
    ok('=MAP(A1:A5,LAMBDA(v,v*2))')
    ok('=LAMBDA(a,b,a+b)(1,2)')
    ok('=REDUCE(0,A1:A5,LAMBDA(acc,v,acc+v))')
    ok("=SUM('My Sheet'!A1:B2)+'It''s here'!C3")
    ok('=SUM(Table1[Sales])/COUNTA(Table1[[#Data],[Sales]])')
    ok('=IFERROR(IFNA(MATCH(A1,B:B,0),0),-1)')
    ok('=TEXTSPLIT(A1,",")')
    ok('=VSTACK(A1:A3,B1:B3)')
    ok('=TAKE(SORTBY(A1:B9,B1:B9,-1),3)')
    ok('=UNIQUE(A1:A9)')
    ok('=SEQUENCE(5,1,1,1)')
    ok('=OFFSET(A1,1,1)')
    ok('=CHOOSE(2,A1,B1)')
    ok('=STDEV.S(A1:A9)+NORM.S.DIST(1,TRUE)')
    ok('=PMT(0.05/12,60,-10000)')
    ok('=ROUND(AVERAGE(A1:A9),2)')
    ok('=IMSUM(A1,B1)')
    ok('=DSUM(A1:C9,"Qty",E1:E2)')
    ok('=ISBLANK(A1)+ISNUMBER(B1)')
    ok('=Sales+TaxRate')
    ok('=GROUPBY(A1:A9,B1:B9,SUM)')
  })

  it('has an allowlist that holds none of the refused names and is not trivially small', () => {
    expect(BUILTIN_FUNCTIONS.size).toBeGreaterThan(400)
    for (const n of ['WEBSERVICE', 'FILTERXML', 'HYPERLINK', 'IMAGE', 'STOCKHISTORY', 'STOCKSERIES', 'RTD', 'DDE', 'CALL', 'REGISTER', 'REGISTER.ID', 'EXEC', 'EVALUATE', 'INFO', 'SQL.REQUEST', 'PY', 'COPILOT', 'TRANSLATE', 'DETECTLANGUAGE', 'RUN', 'FOPEN', 'INDIRECT', 'CELL', 'EUROCONVERT', 'FIELDVALUE']) {
      expect(BUILTIN_FUNCTIONS.has(n), n).toBe(false)
    }
    for (const n of BUILTIN_FUNCTIONS) {
      expect(n, n).toBe(n.toUpperCase())
      expect(n.startsWith('IMPORT'), n).toBe(false)
      expect(n.startsWith('CUBE'), n).toBe(false)
      expect(n.startsWith('_'), n).toBe(false)
    }
  })

  it('allows these names as plain text or inside a quoted name, and as names that are not called', () => {
    ok('="WEBSERVICE(x)"')
    ok('="IMPORTTEXT(A1)"')
    ok('=SUM(A1,B1)&" HYPERLINK"')
    ok("='INFO'!A1")
    ok('=CALLS+1')
    ok('=Revenue*2')
  })

  it('refuses a function passed by name (eta-reduced lambdas) and names of outside-reaching functions without "(" (recheck H)', () => {
    bad('=MAP(A1,WEBSERVICE)', 'WEBSERVICE')
    bad('=GROUPBY(A1:A9,B1:B9,_xleta.WEBSERVICE)', 'WEBSERVICE')
    bad('=MAP(B1,_xlfn._xleta.IMPORTTEXT)', 'IMPORTTEXT')
    bad('=MAP(A1,INDIRECT)', 'INDIRECT')
    bad('=MAP("filename",CELL)', 'CELL')
    bad('=MAP(A1,_xleta.CELL)', 'CELL')
    bad('=MAP(A1,_xleta.NOTAFUNCTION)', 'NOTAFUNCTION')
    bad('=IMPORTTEXT+1', 'IMPORTTEXT')
    bad('=REDUCE(0,A1:A3,CUBEVALUE)', 'CUBEVALUE')
    bad('=BYROW(A1:B2,stockhistory)', 'STOCKHISTORY')
    bad('=MAP(A1,_xlfn._xll.FOO)', 'add-in')
    bad('=MAP(A1,GET.DOCUMENT)', 'GET.DOCUMENT')
    bad('=MAP(A1,ＷＥＢＳＥＲＶＩＣＥ)', 'WEBSERVICE')
    ok('=GROUPBY(A1:A9,B1:B9,_xleta.SUM)')
    ok('=BYROW(A1:B2,SUM)')
  })

  it('refuses non-standard spaces and fullwidth parentheses (recheck L-c)', () => {
    bad('=WEBSERVICE (A1)', 'non-standard space')
    bad('=SUM　(A1)', 'non-standard space')
    bad('=WEBSERVICE（A1）', 'non-standard space')
  })
})
