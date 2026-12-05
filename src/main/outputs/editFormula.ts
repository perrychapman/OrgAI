/**
 * Formula gate of edit_document (xlsx cells written as `{ formula }`). Pure; the only door through which editXlsx.ts
 * writes a formula: it calls `formulaProblem` first and writes `{ formula: stripLeadingEquals(f) }` with no cached
 * result (so Excel computes it on open; editXlsx sets `fullCalcOnLoad`).
 *
 * A string cell is never a formula (editXlsx writes it as plain text even when it starts with "="); this file only
 * governs the explicit `{ formula }` form. The aim is that an agent-written formula can only compute from cells of
 * this workbook: it cannot reach the network, start a program, load an add-in, read a file, or leak where the file
 * lives.
 *
 * ## Why an allowlist of function names (for the security Reviewer)
 *
 * The first version refused a list of dangerous functions. A denylist fails the way the Reviewer found: Microsoft 365
 * has functions that read a local path, a UNC path or a URL (IMPORTTEXT, IMPORTCSV) and the list did not know them;
 * any function Microsoft adds later is allowed by default; and the literal checks below (a path, a URL, a file name
 * inside the formula text) are bypassed when the text is not literal: a text cell A1 holding `\\host\share\x.csv` and
 * `IMPORTTEXT(A1)`, or `"C"&":\..."`, or `INDIRECT(...)` building a reference from text. `fullCalcOnLoad` is set, so
 * Excel calculates on open with no click. So the gate is now default deny: a name directly before `(` (whitespace
 * allowed) outside string literals, quoted sheet names and structured-reference brackets must be a built-in Excel
 * worksheet function on BUILTIN_FUNCTIONS below, case-insensitive, with or without the `_xlfn.` / `_xlws.` /
 * `_xlfn._xlws.` prefixes Excel writes for newer functions. Anything else refuses: "calls X, which OrgAI does not
 * allow in formulas". That includes names defined in the workbook and LAMBDA / LET locals called as functions
 * (`LET(f,LAMBDA(x,x),f(1))` refuses: simplest and safe; the agent can compute in cells instead), `_xll.` add-in
 * functions, and names that merely look like a function. Names used without `(` (a defined name as a value, a LET
 * variable, a sheet or table name) are not calls and pass, with two exceptions (Reviewer recheck H): Excel calls a
 * built-in passed by name to MAP / REDUCE / SCAN / BYROW / BYCOL / MAKEARRAY / GROUPBY / PIVOTBY (`MAP(A1,WEBSERVICE)`,
 * written to the file as `_xleta.WEBSERVICE`), so a `_xleta.` name must be on the list (CELL never) and a bare name on
 * BARE_DENY (every function below that reaches outside, runs code, discloses paths or turns text into references, plus
 * IMPORT*, CUBE*, STOCK*) refuses wherever it appears. `_xll.` is refused wherever it appears. Non-standard spaces and
 * fullwidth parentheses are refused so a call cannot hide from the scanner.
 *
 * What each group left OFF the list would reach (none of them is on it):
 *  - Network and data leaving the workbook: WEBSERVICE (HTTP GET of an agent-chosen URL with cell data in the query
 *    string), FILTERXML (parses what WEBSERVICE returned), IMAGE (fetches a picture), IMPORTTEXT / IMPORTCSV and every
 *    other IMPORT* (read a file by local path, UNC path or URL: a UNC path leaks the user's NTLM hash, a local path
 *    reads any text file into the sheet, which the agent then reads back), STOCKHISTORY / STOCKSERIES and FIELDVALUE
 *    (online data services), TRANSLATE / DETECTLANGUAGE / COPILOT (send cell text to Microsoft services), PY (Python
 *    in Microsoft's cloud), every CUBE* function (an OLAP / data-model connection, possibly remote), RTD (loads a COM
 *    server by ProgID), SQL.REQUEST (an ODBC query), EUROCONVERT (an add-in), HYPERLINK (a clickable URL or file path
 *    whose text the agent chooses: the user is one click from a phishing link or a local file).
 *  - File system: the XLM file functions FOPEN FREAD FREADLN FWRITE FWRITELN FCLOSE FILES DIRECTORY, and IMPORT*.
 *  - Code execution and add-ins: CALL, REGISTER, REGISTER.ID (call functions in any DLL), EXEC, RUN, EVALUATE (evaluates
 *    text as a formula or macro), DDE (function form) and any `_xll.` name (a function exported by an add-in DLL). The
 *    classic "=cmd|' /c calc'!A1" is dynamic data exchange: the `|` operator names a DDE server and topic, so any `|`
 *    is refused everywhere, inside string literals too (a literal can be pasted into another formula later).
 *  - Text turned into references or code: INDIRECT builds a reference (including an external workbook or path
 *    reference) from a string, which defeats every literal check here; EVALUATE likewise. OFFSET, INDEX and CHOOSE
 *    take numbers, not text, and stay.
 *  - Path disclosure: INFO (directory, system, OS version) is off the list; CELL is on it only in the form
 *    CELL("<type>"...) with a plain string literal from {address, col, color, contents, format, parentheses, prefix,
 *    protect, row, type, width} followed by `,` or `)`. CELL("filename") returns the full path of the workbook, so the
 *    user's folder names would reach whoever the workbook is sent to; a type that is a reference (CELL(A1)), a
 *    concatenation (CELL("file"&"name")) or a short form is refused because the checker cannot know its value.
 *
 * ## Other checks, kept as a second line (they still catch literal paths and references)
 *  - External workbook references: `[1]Sheet1!A1`, `[Book.xlsx]S!A1`, `'C:\x\[Book.xlsx]S'!A1` make Excel open or ask
 *    to update links to another file (which may be a UNC / WebDAV path). A `[` that starts a reference token and is
 *    not a structured reference (`[@Col]`, `[#Headers]`, `[[#This Row],[Col]]`), and any `[` or path character inside
 *    a quoted sheet name, is refused. Structured references of this workbook's tables stay allowed.
 *  - File paths and URLs anywhere, string literals included: `://`, `\\`, a drive prefix `X:\` or `X:/`, and
 *    workbook / data file names (.xls .xlsx .xlsm .xlsb .xla .xlam .csv .txt). A literal "http://..." is harmless
 *    alone, but it is the form an attack on a later edit takes, and an agent has no reason to write one.
 *  - Control and hidden characters (hiddenCharIn: C0 / C1 controls, zero-width, bidi) and a length over
 *    EDIT_DOCUMENT_FORMULA_MAX_CHARS are refused: a formula must be one honest line that a person can read.
 *
 * ## How the list was compiled
 * From memory of Excel's built-in worksheet function catalogue (math and trig, statistical, compatibility, text,
 * logical, date and time, financial, engineering, lookup and reference, information, database, and the dynamic-array /
 * LET / LAMBDA family through Microsoft 365 2025), not copied from a vendor file or checked against a current Excel.
 * Unverified: that every name is spelled as Excel spells it, that the list is complete (a legitimate new function may
 * be refused until added: the failure is a refusal the user can see, never a silent pass), that every entry is free of
 * outside reach in a Microsoft 365 build newer than the author's knowledge, and that Excel never accepts a call syntax
 * the scanner does not see as `name (`. Names are matched on letters (Unicode), digits, `_`, `.` and `\`.
 * `_xlfn.` auto-prefixing of new functions (XLOOKUP, FILTER ...) is not done by editXlsx, so those may show #NAME?
 * until the user re-enters the cell; a prefix written by the agent is accepted.
 *
 * Not parsed: the full Excel grammar. The scanner only tracks string literals ("..." with "" escapes), quoted names
 * ('...' with '' escapes) and bracket groups, which is enough to place those checks.
 *
 * Checked by editFormula.test.ts (every refusal and the allowed shapes). Unverified: a real Excel opening any of these.
 */
import { EDIT_DOCUMENT_FORMULA_MAX_CHARS } from '@shared/types'
import { hiddenCharIn } from '../capabilities/sanitize'

const words = (s: string): string[] => s.split(/\s+/).filter(Boolean)

/** Built-in Excel worksheet functions a formula may call (upper case, prefix-free). Everything else is refused. */
export const BUILTIN_FUNCTIONS: ReadonlySet<string> = new Set([
  // Math and trigonometry
  ...words(`ABS ACOS ACOSH ACOT ACOTH AGGREGATE ARABIC ASIN ASINH ATAN ATAN2 ATANH BASE CEILING CEILING.MATH CEILING.PRECISE
    COMBIN COMBINA COS COSH COT COTH CSC CSCH DECIMAL DEGREES EVEN EXP FACT FACTDOUBLE FLOOR FLOOR.MATH FLOOR.PRECISE GCD INT
    ISO.CEILING LCM LN LOG LOG10 MDETERM MINVERSE MMULT MOD MROUND MULTINOMIAL MUNIT ODD PI POWER PRODUCT QUOTIENT RADIANS
    RAND RANDARRAY RANDBETWEEN ROMAN ROUND ROUNDDOWN ROUNDUP SEC SECH SERIESSUM SEQUENCE SIGN SIN SINH SQRT SQRTPI SUBTOTAL
    SUM SUMIF SUMIFS SUMPRODUCT SUMSQ SUMX2MY2 SUMX2PY2 SUMXMY2 TAN TANH TRUNC`),
  // Statistical
  ...words(`AVEDEV AVERAGE AVERAGEA AVERAGEIF AVERAGEIFS BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV CHISQ.DIST
    CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CONFIDENCE.NORM CONFIDENCE.T CORREL COUNT COUNTA COUNTBLANK COUNTIF
    COUNTIFS COVARIANCE.P COVARIANCE.S DEVSQ EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FISHER FISHERINV FORECAST
    FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FREQUENCY GAMMA GAMMA.DIST
    GAMMA.INV GAMMALN GAMMALN.PRECISE GAUSS GEOMEAN GROWTH HARMEAN HYPGEOM.DIST INTERCEPT KURT LARGE LINEST LOGEST
    LOGNORM.DIST LOGNORM.INV MAX MAXA MAXIFS MEDIAN MIN MINA MINIFS MODE.MULT MODE.SNGL NEGBINOM.DIST NORM.DIST NORM.INV
    NORM.S.DIST NORM.S.INV PEARSON PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC PERMUT PERMUTATIONA PHI
    POISSON.DIST PROB QUARTILE.EXC QUARTILE.INC RANK.AVG RANK.EQ RSQ SKEW SKEW.P SLOPE SMALL STANDARDIZE STDEV.P STDEV.S
    STDEVA STDEVPA STEYX T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TREND TRIMMEAN VAR.P VAR.S VARA VARPA WEIBULL.DIST
    Z.TEST`),
  // Compatibility (pre-2010 names)
  ...words(`BETADIST BETAINV BINOMDIST CHIDIST CHIINV CHITEST CONFIDENCE COVAR CRITBINOM EXPONDIST FDIST FINV FTEST GAMMADIST
    GAMMAINV HYPGEOMDIST LOGINV LOGNORMDIST MODE NEGBINOMDIST NORMDIST NORMINV NORMSDIST NORMSINV PERCENTILE PERCENTRANK
    POISSON QUARTILE RANK STDEV STDEVP TDIST TINV TTEST VAR VARP WEIBULL ZTEST`),
  // Text
  ...words(`ARRAYTOTEXT ASC BAHTTEXT CHAR CLEAN CODE CONCAT CONCATENATE DBCS DOLLAR ENCODEURL EXACT FIND FINDB FIXED JIS LEFT
    LEFTB LEN LENB LOWER MID MIDB NUMBERVALUE PHONETIC PROPER REGEXEXTRACT REGEXREPLACE REGEXTEST REPLACE REPLACEB REPT
    RIGHT RIGHTB SEARCH SEARCHB SUBSTITUTE T TEXT TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TRIM UNICHAR UNICODE UPPER VALUE
    VALUETOTEXT`),
  // Logical, LET / LAMBDA and its helpers
  ...words(`AND BYCOL BYROW FALSE IF IFERROR IFNA IFS ISOMITTED LAMBDA LET MAKEARRAY MAP NOT OR REDUCE SCAN SWITCH TRUE XOR`),
  // Date and time
  ...words(`DATE DATEDIF DATEVALUE DAY DAYS DAYS360 EDATE EOMONTH HOUR ISOWEEKNUM MINUTE MONTH NETWORKDAYS NETWORKDAYS.INTL
    NOW SECOND TIME TIMEVALUE TODAY WEEKDAY WEEKNUM WORKDAY WORKDAY.INTL YEAR YEARFRAC`),
  // Financial
  ...words(`ACCRINT ACCRINTM AMORDEGRC AMORLINC COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD CUMIPMT CUMPRINC DB DDB
    DISC DOLLARDE DOLLARFR DURATION EFFECT FV FVSCHEDULE INTRATE IPMT IRR ISPMT MDURATION MIRR NOMINAL NPER NPV ODDFPRICE
    ODDFYIELD ODDLPRICE ODDLYIELD PDURATION PMT PPMT PRICE PRICEDISC PRICEMAT PV RATE RECEIVED RRI SLN SYD TBILLEQ
    TBILLPRICE TBILLYIELD VDB XIRR XNPV YIELD YIELDDISC YIELDMAT`),
  // Engineering
  ...words(`BESSELI BESSELJ BESSELK BESSELY BIN2DEC BIN2HEX BIN2OCT BITAND BITLSHIFT BITOR BITRSHIFT BITXOR COMPLEX CONVERT
    DEC2BIN DEC2HEX DEC2OCT DELTA ERF ERF.PRECISE ERFC ERFC.PRECISE GESTEP HEX2BIN HEX2DEC HEX2OCT IMABS IMAGINARY
    IMARGUMENT IMCONJUGATE IMCOS IMCOSH IMCOT IMCSC IMCSCH IMDIV IMEXP IMLN IMLOG10 IMLOG2 IMPOWER IMPRODUCT IMREAL IMSEC
    IMSECH IMSIN IMSINH IMSQRT IMSUB IMSUM IMTAN OCT2BIN OCT2DEC OCT2HEX`),
  // Lookup and reference, dynamic arrays (INDIRECT and HYPERLINK are deliberately absent; CELL is handled apart)
  ...words(`ADDRESS ANCHORARRAY AREAS CHOOSE CHOOSECOLS CHOOSEROWS COLUMN COLUMNS DROP EXPAND FILTER FORMULATEXT GETPIVOTDATA
    GROUPBY HLOOKUP HSTACK INDEX LOOKUP MATCH OFFSET PERCENTOF PIVOTBY ROW ROWS SINGLE SORT SORTBY TAKE TOCOL TOROW
    TRANSPOSE UNIQUE VLOOKUP VSTACK WRAPCOLS WRAPROWS XLOOKUP XMATCH`),
  // Information (INFO is deliberately absent)
  ...words(`ERROR.TYPE ISBLANK ISERR ISERROR ISEVEN ISFORMULA ISLOGICAL ISNA ISNONTEXT ISNUMBER ISODD ISREF ISTEXT N NA SHEET
    SHEETS TYPE`),
  // Database
  ...words(`DAVERAGE DCOUNT DCOUNTA DGET DMAX DMIN DPRODUCT DSTDEV DSTDEVP DSUM DVAR DVARP`)
])

/** The first argument of CELL(...) that is safe: a plain text literal naming a property that does not leave the workbook. */
const CELL_SAFE_TYPES: ReadonlySet<string> = new Set(words('address col color contents format parentheses prefix protect row type width'))

/** The Excel prefixes for functions newer than 2007 (and web / dynamic array ones), removed before matching a name. */
const FN_PREFIX = /^(?:_xl(?:fn|ws)\.)+/i
/** Every prefix Excel writes before a function name, eta-reduced lambdas (`_xleta.`) included. */
const FN_PREFIX_ANY = /^(?:_xl(?:fn|ws|eta)\.)+/i

/**
 * Names refused even without "(" after them, because Excel calls a function passed by name (eta-reduced lambdas in
 * MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY, GROUPBY, PIVOTBY): every outside-reaching, code-running, path-disclosing or
 * text-to-reference function this module keeps off BUILTIN_FUNCTIONS. A workbook name spelled like one of them is
 * refused too (a false refusal, never a silent pass).
 */
const BARE_DENY: ReadonlySet<string> = new Set(
  words(`WEBSERVICE FILTERXML IMAGE INDIRECT INFO CELL HYPERLINK RTD CALL REGISTER REGISTER.ID EVALUATE EXEC RUN DDE
    FIELDVALUE TRANSLATE DETECTLANGUAGE COPILOT PY SQL.REQUEST EUROCONVERT FOPEN FREAD FREADLN FWRITE FWRITELN FCLOSE FILES
    DIRECTORY`)
)
/** The bare-name rule is a deny list (calls use the allowlist): these prefixes add the XLM GET.* information functions. */
const BARE_DENY_PREFIX = /^(?:IMPORT|CUBE|STOCK|GET\.)/
/** Whitespace Excel might accept between a name and "(" but the scanner does not skip, and fullwidth parentheses (Reviewer L-c). */
const ODD_SPACE_OR_PAREN = /[   -   　（）﹙﹚]/

const NAME_CHAR = /[\p{L}\p{N}_.\\]/u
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
  if (ODD_SPACE_OR_PAREN.test(body)) return 'contains a non-standard space or parenthesis; use plain spaces and ( )'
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
    if (/[\p{L}_\\]/u.test(ch)) {
      let j = i
      while (j < n && NAME_CHAR.test(s[j])) j++
      const word = s.slice(i, j)
      let k = j
      while (k < n && s[k] === ' ') k++
      if (/(^|\.)_xll\./i.test(word)) return 'uses an add-in function'
      if (s[k] !== '(') {
        // A function passed by name (eta-reduced: MAP(A1,WEBSERVICE), GROUPBY(..., _xleta.SUM)) is called by Excel
        // without a "(" in the text (Reviewer recheck H): a name marked _xleta. must be on the list (CELL never), and a
        // bare name that is a known outside-reaching or text-to-reference function refuses.
        // NFKC folds fullwidth and compatibility letters onto ASCII, so a look-alike spelling meets the deny list too.
        const bare = word.normalize('NFKC').replace(FN_PREFIX_ANY, '').toUpperCase()
        const eta = /(^|\.)_xleta\./i.test(`.${word}`)
        if (eta && (bare === 'CELL' || !BUILTIN_FUNCTIONS.has(bare))) return `passes ${bare.slice(0, 40)} as a function, which OrgAI does not allow in formulas`
        if (BARE_DENY.has(bare) || BARE_DENY_PREFIX.test(bare)) return `names ${bare.slice(0, 40)}, which OrgAI does not allow in formulas`
      }
      if (s[k] === '(') {
        const name = word.replace(FN_PREFIX, '').toUpperCase()
        if (name === 'CELL') {
          // Only a plain text literal naming a safe property; a reference or a concatenation could hide "filename".
          const arg = /^\(\s*"([^"]*)"\s*[,)]/.exec(s.slice(k))
          if (!arg) return 'calls CELL, which OrgAI allows only with a plain text type such as "address" or "row"'
          const type = arg[1].toLowerCase()
          if (type === 'filename') return 'calls CELL("filename"), which reveals the workbook\'s folder'
          if (!CELL_SAFE_TYPES.has(type)) return `calls CELL with the type "${arg[1].slice(0, 20)}", which OrgAI does not allow in formulas`
        } else if (!BUILTIN_FUNCTIONS.has(name)) {
          return `calls ${name.length > 40 ? `${name.slice(0, 40)}...` : name}, which OrgAI does not allow in formulas`
        }
      }
      i = j
      continue
    }
    i++
  }
  return null
}
