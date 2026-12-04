/**
 * Formula gate of edit_document (xlsx cells written as `{ formula }`). Pure; the only door through which editXlsx.ts
 * writes a formula: it calls `formulaProblem` first and writes `{ formula: stripLeadingEquals(f) }` with no cached
 * result (so Excel computes it on open; editXlsx sets `fullCalcOnLoad`).
 *
 * A string cell is never a formula (editXlsx writes it as plain text even when it starts with "="); this file only
 * governs the explicit `{ formula }` form. The aim is that an agent-written formula can only compute from cells of
 * this workbook: it cannot reach the network, start a program, load an add-in, read a file, or leak where the file
 * lives. Why each class is refused (for the security Reviewer):
 *
 *  - Network fetch / data leaving the workbook: WEBSERVICE (HTTP GET of an agent-chosen URL, with cell data in the
 *    query string), FILTERXML (parses what WEBSERVICE returned), IMAGE (fetches a picture from a URL), STOCKHISTORY
 *    and the other connected data functions (STOCKHISTORY, TRANSLATE, DETECTLANGUAGE: send cell text to Microsoft
 *    services), COPILOT and PY (cloud services; PY runs Python in Microsoft's cloud), every CUBE* function (queries
 *    an OLAP / data-model connection, which can be a remote server), RTD (real-time data: loads a COM server by
 *    ProgID), HYPERLINK (a clickable URL or file path whose text is chosen by the agent; the user is one click from a
 *    phishing link or a local file).
 *  - Code execution / add-in reach: CALL, REGISTER, REGISTER.ID (call functions in any DLL), EXEC, RUN, EVALUATE
 *    (evaluates text as a formula or macro), the XLM file functions FOPEN FREAD FREADLN FWRITE FWRITELN FCLOSE FILES
 *    DIRECTORY, DDE (the function form), and any `_xll.` name (a function exported by an Excel add-in DLL). The
 *    classic "=cmd|' /c calc'!A1" is dynamic data exchange: the `|` operator names a DDE server and topic, so any `|`
 *    is refused everywhere, inside string literals too (a literal can be pasted into another formula later).
 *  - Path disclosure: INFO (directory, system, OS version), CELL("filename") (full path of the workbook, so the user's
 *    folder names reach whoever the workbook is sent to).
 *  - External workbook references: `[1]Sheet1!A1`, `[Book.xlsx]S!A1`, `'C:\x\[Book.xlsx]S'!A1` make Excel open or ask
 *    to update links to another file (which may be a UNC / WebDAV path that leaks the user's NTLM hash). A `[` that
 *    starts a reference token and is not a structured reference (`[@Col]`, `[#Headers]`, `[[#This Row],[Col]]`), and
 *    any `[` or path character inside a quoted sheet name, is refused. Structured references of this workbook's
 *    tables (`Table1[Col]`, `Table1[[#This Row],[Col]]`) stay allowed.
 *  - File paths and URLs anywhere, string literals included: `://`, `\\`, a drive prefix `X:\` or `X:/`, and
 *    workbook / data file names (.xls .xlsx .xlsm .xlsb .xla .xlam .csv .txt). A literal "http://..." is harmless
 *    alone, but it is the form an attack on a later edit takes, and an agent has no reason to write one.
 *  - Control and hidden characters (hiddenCharIn: C0 / C1 controls, zero-width, bidi) and a length over
 *    EDIT_DOCUMENT_FORMULA_MAX_CHARS are refused: a formula must be one honest line that a person can read.
 *
 * Function names are matched case-insensitively, with or without the `_xlfn.` / `_xlws.` prefixes Excel writes for
 * newer functions, when directly followed (whitespace allowed) by `(` outside string literals, quoted sheet names and
 * structured-reference brackets. Not parsed: the full Excel grammar. The scanner only tracks string literals ("..."
 * with "" escapes), quoted names ('...' with '' escapes) and bracket groups, which is enough to place those checks.
 *
 * Checked by editFormula.test.ts (every refusal and the allowed shapes). Unverified: a real Excel opening any of
 * these; the list is the author's knowledge of Excel, not a vendor list, and `_xlfn.` auto-prefixing of new functions
 * (XLOOKUP, FILTER ...) is not done, so those may show #NAME? until the user re-enters the cell.
 */
import { EDIT_DOCUMENT_FORMULA_MAX_CHARS } from '@shared/types'
import { hiddenCharIn } from '../capabilities/sanitize'

/** Functions refused by name (upper case, prefix-free); CUBE* is matched by prefix. */
const REFUSED_FUNCTIONS: Record<string, string> = {
  WEBSERVICE: 'fetches data from the network',
  FILTERXML: 'parses data fetched from the network',
  HYPERLINK: 'builds a clickable link or file path',
  IMAGE: 'fetches a picture from a web address',
  STOCKHISTORY: 'fetches data from an online service',
  RTD: 'loads a real-time data server',
  DDE: 'talks to another program (dynamic data exchange)',
  CALL: 'calls code in a DLL',
  REGISTER: 'loads code from a DLL',
  'REGISTER.ID': 'loads code from a DLL',
  EXEC: 'starts a program',
  RUN: 'runs a macro',
  EVALUATE: 'evaluates text as a formula',
  INFO: 'reveals the computer and folder the workbook is on',
  'SQL.REQUEST': 'queries an outside database',
  PY: 'runs code in an online service',
  COPILOT: 'sends cell text to an online service',
  TRANSLATE: 'sends cell text to an online service',
  DETECTLANGUAGE: 'sends cell text to an online service',
  FOPEN: 'opens a file',
  FREAD: 'reads a file',
  FREADLN: 'reads a file',
  FWRITE: 'writes a file',
  FWRITELN: 'writes a file',
  FCLOSE: 'closes a file',
  FILES: 'lists files',
  DIRECTORY: 'lists folders'
}

/** The Excel prefixes for functions newer than 2007 (and web / dynamic array ones), removed before matching a name. */
const FN_PREFIX = /^(?:_xl(?:fn|ws)\.)+/i

const NAME_CHAR = /[A-Za-z0-9_.\\]/
/** Characters Excel does not allow in a sheet name; a quoted name holding one is a file path or an external reference. */
const NOT_IN_SHEET_NAME = /[\\/:*?[\]]/
const FILE_NAME = /\.(?:xlsx|xlsm|xlsb|xls|xlam|xla|csv|txt)(?![A-Za-z0-9])/i

/** The text written to the file: one leading "=" removed. */
export function stripLeadingEquals(f: string): string {
  return f.startsWith('=') ? f.slice(1) : f
}

/** Why `f` may not be written as a formula (a clause that completes "the formula ..."), or null when it may. */
export function formulaProblem(f: unknown): string | null {
  if (typeof f !== 'string') return 'is not text'
  const body = stripLeadingEquals(f)
  if (!body.trim()) return 'is empty'
  if (body.startsWith('=')) return 'starts with two equals signs'
  if (body.length > EDIT_DOCUMENT_FORMULA_MAX_CHARS) return `is longer than ${EDIT_DOCUMENT_FORMULA_MAX_CHARS} characters`
  const hidden = hiddenCharIn(body)
  if (hidden) return `contains a hidden or control character (${hidden})`
  if (body.includes('|')) return 'contains "|", which Excel reads as a call to another program (DDE)'
  if (body.includes('://') || body.includes('\\\\') || /(?:^|[^A-Za-z0-9])[A-Za-z]:[\\/]/.test(body)) return 'contains a web address or file path'
  const file = FILE_NAME.exec(body)
  if (file) return `contains a file name ("${file[0].toLowerCase()}")`
  return scan(body)
}

/** One pass over the text outside literals: external references, quoted names, brackets and function names. */
function scan(s: string): string | null {
  const n = s.length
  let i = 0
  while (i < n) {
    const ch = s[i]
    if (ch === '"') {
      // String literal, "" is an escaped quote. Its content was already checked by the whole-text rules.
      i++
      for (;;) {
        if (i >= n) return 'has a text value that is never closed'
        if (s[i] === '"') {
          if (s[i + 1] === '"') {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      continue
    }
    if (ch === "'") {
      // Quoted sheet name, '' is an escaped apostrophe.
      let j = i + 1
      let name = ''
      for (;;) {
        if (j >= n) return 'has a quoted sheet name that is never closed'
        if (s[j] === "'") {
          if (s[j + 1] === "'") {
            name += "'"
            j += 2
            continue
          }
          break
        }
        name += s[j]
        j++
      }
      if (NOT_IN_SHEET_NAME.test(name)) return 'refers to another workbook or a file path'
      i = j + 1
      continue
    }
    if (ch === '[') {
      const tokenStart = i === 0 || !(NAME_CHAR.test(s[i - 1] ?? '') || s[i - 1] === ']' || s[i - 1] === ')')
      const first = s[i + 1]
      if (tokenStart && first !== '@' && first !== '#' && first !== '[') return 'refers to another workbook'
      // Skip the bracket group: nested [], with ' escaping the next character.
      let depth = 0
      let j = i
      for (; j < n; j++) {
        const c = s[j]
        if (c === "'") {
          j++
          continue
        }
        if (c === '[') depth++
        else if (c === ']') {
          depth--
          if (depth === 0) break
        }
      }
      if (depth !== 0) return 'has a bracket that is never closed'
      i = j + 1
      continue
    }
    if (/[A-Za-z_\\]/.test(ch)) {
      let j = i
      while (j < n && NAME_CHAR.test(s[j])) j++
      const word = s.slice(i, j)
      let k = j
      while (k < n && s[k] === ' ') k++
      if (/^_xll\./i.test(word)) return 'uses an add-in function'
      if (s[k] === '(') {
        const name = word.replace(FN_PREFIX, '').toUpperCase()
        if (name.startsWith('CUBE')) return `calls ${name}, which queries an outside data source`
        const why = REFUSED_FUNCTIONS[name]
        if (why) return `calls ${name}, which ${why}`
        if (name === 'CELL') {
          const arg = /^\(\s*"([^"]*)"/.exec(s.slice(k))
          if (arg && arg[1].toLowerCase() === 'filename') return 'calls CELL("filename"), which reveals the workbook\'s folder'
        }
      }
      i = j
      continue
    }
    i++
  }
  return null
}
