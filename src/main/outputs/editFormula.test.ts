import { describe, expect, it } from 'vitest'
import { EDIT_DOCUMENT_FORMULA_MAX_CHARS } from '@shared/types'
import { formulaProblem, stripLeadingEquals } from './editFormula'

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
    'CUBEMEMBERPROPERTY', 'CUBESETCOUNT', 'FOPEN', 'FWRITE', 'RUN'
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

  it('refuses CELL("filename") but not other CELL uses', () => {
    bad('=CELL("filename",A1)', 'folder')
    bad('=CELL( "FileName" )', 'folder')
    ok('=CELL("row",A1)')
  })

  it('allows these names as plain text or inside a quoted name', () => {
    ok('="WEBSERVICE(x)"')
    ok('=SUM(A1,B1)&" HYPERLINK"')
    ok("='INFO'!A1")
    ok('=CALLS+1')
    ok('=IMAGES(1)')
  })
})
