import { parse, type ParserPlugin } from '@babel/parser'
import { HIDDEN_CHARS, isKeyLikeValue } from '../capabilities/sanitize'

const MAX_SOURCE = 160_000
const MAX_NODES = 32_000
const MAX_SYMBOLS = 240
const MAX_IMPORTS = 120
const MAX_NAMES = 24
const MAX_IDENTIFIER = 80
const MAX_IMPORT_PATH = 180

export interface ExtractedSymbol {
  name: string
  kind: string
  line: number
  endLine: number
  refs: string[]
  exported?: boolean
}

interface ExtractedImport {
  path: string
  names: string[]
  line: number
}

export interface SymbolExtraction {
  symbols: ExtractedSymbol[]
  imports: ExtractedImport[]
  partial: boolean
}

const IDENTIFIER = /^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u
const CREDENTIAL_PREFIX = /^(?:(?:gh[pousr]|github_pat|npm|hf|sk_live|sk_test|rk_live|rk_test)_|(?:sk-ant|glpat|xox[abposr])-|AIza|AKIA[0-9A-Z]{16}$|ASIA[0-9A-Z]{16}$)/

function credentialLike(value: string): boolean {
  return CREDENTIAL_PREFIX.test(value) || isKeyLikeValue(value)
}

function safeName(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length <= MAX_IDENTIFIER && IDENTIFIER.test(value) &&
    !HIDDEN_CHARS.test(value) && !credentialLike(value)) return value
}

function safeImportPath(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.length || value.length > MAX_IMPORT_PATH) return
  const path = value.startsWith('node:') ? value.slice(5) : value
  const segments = path.split('/')
  if (segments.every((part, i) => {
    if (part === '.' || part === '..') return true
    const name = i === 0 && part.startsWith('@') ? part.slice(1) : part
    if (!name && i === 0 && part === '@' && segments.length > 1) return true
    return /^[\w.+~-]+$/.test(name) && name.length <= MAX_IDENTIFIER &&
      !credentialLike(name) && !name.split('.').some(credentialLike)
  })) return value
}

function addName(result: SymbolExtraction, names: string[], value: unknown): void {
  const name = safeName(value)
  if (!name || names.includes(name)) return
  if (names.length >= MAX_NAMES) result.partial = true
  else names.push(name)
}

function addSymbol(result: SymbolExtraction, value: unknown, kind: string, line: number, endLine: number, exported = false): ExtractedSymbol | undefined {
  const name = safeName(value)
  if (!name) return
  if (result.symbols.length >= MAX_SYMBOLS) {
    result.partial = true
    return
  }
  const symbol: ExtractedSymbol = { name, kind, line, endLine, refs: [] }
  if (exported) symbol.exported = true
  result.symbols.push(symbol)
  return symbol
}

function addImport(result: SymbolExtraction, value: unknown, line: number, names: Array<string | undefined> = []): void {
  const path = safeImportPath(value)
  if (!path) return
  let entry = result.imports.find(item => item.path === path && item.line === line)
  if (!entry) {
    if (result.imports.length >= MAX_IMPORTS) {
      result.partial = true
      return
    }
    entry = { path, names: [], line }
    result.imports.push(entry)
  }
  for (const name of names) addName(result, entry.names, name)
}

// Only the Babel node fields needed for navigation. The walk never visits parser metadata or emits source slices.
interface Ast {
  type: string
  loc?: { start: { line: number }; end: { line: number } } | null
  name?: string | Ast
  kind?: string
  value?: string | Ast
  id?: Ast
  key?: Ast
  left?: Ast
  right?: Ast
  init?: Ast
  local?: Ast
  imported?: Ast
  exported?: Ast
  source?: Ast
  declaration?: Ast
  moduleReference?: Ast
  expression?: Ast
  argument?: Ast
  arguments?: Ast[]
  specifiers?: Ast[]
  elements?: Array<Ast | null>
  properties?: Ast[]
  computed?: boolean
  callee?: Ast
  tag?: Ast
  object?: Ast
  property?: Ast
  typeName?: Ast
  exprName?: Ast
  qualifier?: Ast
  superClass?: Ast
}

const asNode = (value: unknown): Ast | undefined => value && typeof value === 'object' && 'type' in value &&
  typeof value.type === 'string' ? value as Ast : undefined

function identifier(node: Ast | undefined): string | undefined {
  if ((node?.type === 'Identifier' || node?.type === 'JSXIdentifier') && typeof node.name === 'string') return safeName(node.name)
  if (node?.type === 'PrivateName' && node.id?.type === 'Identifier') return safeName(node.id.name)
}

function referenceName(node: Ast | undefined): string | undefined {
  switch (node?.type) {
    case 'MemberExpression':
    case 'OptionalMemberExpression': return node.computed ? undefined : identifier(node.property)
    case 'JSXMemberExpression': return identifier(node.property)
    case 'TSQualifiedName': return identifier(node.right)
    default: return identifier(node)
  }
}

function bindingNames(pattern: Ast | undefined, result: SymbolExtraction, includeKeys = false): string[] {
  const names: string[] = []
  if (!pattern) return names
  const pending = [pattern]
  let visited = 0
  while (pending.length && visited++ < 512 && names.length < MAX_NAMES) {
    const node = pending.pop()!
    const name = identifier(node)
    if (name) addName(result, names, name)
    let nested: Array<Ast | null> | undefined
    switch (node.type) {
      case 'ObjectPattern': nested = node.properties; break
      case 'ArrayPattern': nested = node.elements; break
      case 'ObjectProperty':
        if (includeKeys && !node.computed) addName(result, names, identifier(node.key))
        nested = typeof node.value === 'object' && node.value ? [node.value] : undefined
        break
      case 'AssignmentPattern': nested = node.left ? [node.left] : undefined; break
      case 'RestElement': nested = node.argument ? [node.argument] : undefined; break
    }
    if (nested) for (let i = Math.min(nested.length, 512) - 1; i >= 0; i--) {
      const child = nested[i]
      if (child) pending.push(child)
    }
  }
  if (pending.length) result.partial = true
  return names
}

const AST_DECLARATIONS = new Map([
  ['FunctionDeclaration', 'function'], ['TSDeclareFunction', 'function'], ['ClassDeclaration', 'class'],
  ['TSInterfaceDeclaration', 'interface'], ['TSTypeAliasDeclaration', 'type'], ['TSEnumDeclaration', 'enum'],
  ['TSModuleDeclaration', 'namespace'], ['TSImportEqualsDeclaration', 'alias']
])

const AST_METHODS = new Set(['ClassMethod', 'ClassPrivateMethod', 'ObjectMethod', 'TSDeclareMethod', 'TSMethodSignature'])
const AST_PROPERTIES = new Set(['ObjectProperty', 'ClassProperty', 'ClassPrivateProperty', 'ClassAccessorProperty', 'TSPropertySignature'])
const AST_CALLS = new Set(['CallExpression', 'OptionalCallExpression', 'NewExpression', 'TaggedTemplateExpression'])
const AST_TYPE_REFS = new Set(['TSTypeReference', 'TSExpressionWithTypeArguments', 'TSClassImplements', 'TSInterfaceHeritage', 'TSTypeQuery'])
const CALLABLE_EXPRESSIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'ClassExpression'])
const AST_METADATA = new Set(['loc', 'extra', 'comments', 'leadingComments', 'trailingComments', 'innerComments', 'tokens', 'errors'])

function expressionKind(node: Ast): string {
  return node.type === 'ClassExpression' ? 'class' : 'function'
}

function requiredModule(node: Ast | undefined): Ast | undefined {
  if (node?.type === 'CallExpression' && identifier(node.callee) === 'require' && node.arguments?.length === 1) return node.arguments[0]
  if (node?.type === 'ImportExpression') return node.source
  if (node?.type === 'TSExternalModuleReference') return node.expression
}

function importValue(node: Ast | undefined): string | undefined {
  return node?.type === 'StringLiteral' && typeof node.value === 'string' ? node.value : undefined
}

function moduleSpecifiers(node: Ast): Array<string | undefined> {
  return node.specifiers?.slice(0, MAX_NAMES + 1).flatMap(specifier => [
    specifier.type === 'ImportDefaultSpecifier' ? 'default' : identifier(specifier.imported) ?? identifier(specifier.local),
    identifier(specifier.exported) ?? identifier(specifier.local)
  ]) ?? []
}

interface AstFrame {
  node: Ast
  owner?: ExtractedSymbol
  topLevel?: boolean
  exported?: boolean
  inferDefault?: boolean
  boundExpression?: boolean
}

function extractJavaScript(source: string, extension: string, result: SymbolExtraction): void {
  const typescript = ['ts', 'tsx', 'mts', 'cts'].includes(extension)
  const plugins: ParserPlugin[] = ['decorators-legacy']
  if (typescript) plugins.push('typescript')
  if (!typescript || extension === 'tsx') plugins.push('jsx')
  let program: Ast
  try {
    const parsed = parse(source, { sourceType: 'unambiguous', plugins, errorRecovery: true, attachComment: false, createImportExpressions: true })
    program = parsed.program as Ast
    if (parsed.errors?.length) result.partial = true
  } catch {
    result.partial = true
    return
  }

  const pending: AstFrame[] = [{ node: program }]
  const topLevelSymbols: ExtractedSymbol[] = []
  const exportedLocals = new Set<string>()
  let visited = 0
  while (pending.length && visited++ < MAX_NODES) {
    const frame = pending.pop()!
    const { node } = frame
    const line = node.loc?.start.line ?? 1
    const endLine = node.loc?.end.line ?? line
    let owner = frame.owner
    let bound: Ast | undefined
    const define = (name: string | undefined, kind: string, exported = frame.exported): ExtractedSymbol | undefined => {
      const symbol = addSymbol(result, name, kind, line, endLine, exported)
      if (symbol && frame.topLevel) topLevelSymbols.push(symbol)
      return symbol
    }
    const ref = (name: string | undefined): void => {
      if (owner && owner.name !== name) addName(result, owner.refs, name)
    }

    const declarationKind = AST_DECLARATIONS.get(node.type)
    if (declarationKind) {
      owner = define(identifier(node.id) ?? (frame.inferDefault ? 'default' : undefined), declarationKind) ?? owner
      ref(referenceName(node.superClass))
      if (node.type === 'TSImportEqualsDeclaration') {
        addImport(result, importValue(requiredModule(node.moduleReference)), line, [identifier(node.id)])
        ref(referenceName(node.moduleReference))
      }
    } else if (node.type === 'VariableDeclarator') {
      const callable = node.init && CALLABLE_EXPRESSIONS.has(node.init.type)
      const alias = referenceName(node.init)
      const member = node.init?.type === 'MemberExpression' && !node.init.computed ? node.init : undefined
      const imported = requiredModule(node.init) ?? requiredModule(member?.object)
      if (frame.topLevel || callable || imported) {
        const names = bindingNames(node.id, result)
        const kind = callable && node.init ? expressionKind(node.init) : alias ? 'alias' : 'variable'
        const declarations = names.map(name => define(name, kind)).filter(symbol => symbol !== undefined)
        owner = declarations[0] ?? owner
        for (const symbol of declarations) addName(result, symbol.refs, alias === symbol.name ? undefined : alias)
        if (imported) addImport(result, importValue(imported), node.init?.loc?.start.line ?? line,
          [identifier(member?.property), ...bindingNames(node.id, result, true)])
        if (callable && declarations.length) bound = node.init
      }
    } else if (AST_METHODS.has(node.type) && !node.computed) {
      owner = define(identifier(node.key), 'method') ?? owner
    } else if (AST_PROPERTIES.has(node.type) && !node.computed && typeof node.value === 'object' && node.value && CALLABLE_EXPRESSIONS.has(node.value.type)) {
      const symbol = define(identifier(node.key), node.value.type === 'ClassExpression' ? 'class' : 'method')
      if (symbol) {
        owner = symbol
        bound = node.value
      }
    } else if (CALLABLE_EXPRESSIONS.has(node.type) && !frame.boundExpression) {
      owner = define(identifier(node.id) ?? (frame.inferDefault ? 'default' : undefined), expressionKind(node)) ?? owner
      ref(referenceName(node.superClass))
    }

    if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
      if ((node.specifiers?.length ?? 0) > MAX_NAMES) result.partial = true
      addImport(result, importValue(node.source), line, moduleSpecifiers(node))
      if (node.type === 'ExportNamedDeclaration') for (const specifier of node.specifiers?.slice(0, MAX_SYMBOLS) ?? []) {
        const local = identifier(specifier.local)
        const exported = identifier(specifier.exported)
        if (!node.source && local && exportedLocals.size < MAX_SYMBOLS) exportedLocals.add(local)
        if (node.source || local !== exported) {
          const alias = define(exported, 'alias', true)
          if (alias) addName(result, alias.refs, local === exported ? undefined : local)
        }
      }
    }
    if (node.type === 'ExportDefaultDeclaration') {
      const local = identifier(node.declaration) ?? identifier(node.declaration?.id)
      const childKind = node.declaration?.type
      if (local || (childKind && !AST_DECLARATIONS.has(childKind) && !CALLABLE_EXPRESSIONS.has(childKind))) {
        const alias = define('default', 'alias', true)
        if (alias) {
          addName(result, alias.refs, local)
          owner = alias
        }
        if (local && exportedLocals.size < MAX_SYMBOLS) exportedLocals.add(local)
      }
    }

    const module = requiredModule(node)
    if (module) addImport(result, importValue(module), line)
    if (AST_CALLS.has(node.type) && !module) ref(referenceName(node.callee ?? node.tag))
    if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') ref(referenceName(node))
    if (AST_TYPE_REFS.has(node.type)) ref(referenceName(node.typeName ?? node.expression ?? node.exprName))
    if (node.type === 'JSXOpeningElement' && typeof node.name === 'object') {
      const tag = referenceName(node.name)
      if (tag && (node.name.type === 'JSXMemberExpression' || /^[A-Z_$]/.test(tag))) ref(tag)
    }
    if (node.type === 'AssignmentExpression' && frame.topLevel && node.left?.type === 'MemberExpression' && !node.left.computed) {
      const moduleDefault = identifier(node.left.object) === 'module' && identifier(node.left.property) === 'exports'
      const exported = identifier(node.left.object) === 'exports' ||
        moduleDefault || (referenceName(node.left.object) === 'exports' && identifier(node.left.object?.object) === 'module')
      if (exported) {
        const callable = node.right && CALLABLE_EXPRESSIONS.has(node.right.type) ? node.right : undefined
        owner = define(moduleDefault ? 'default' : identifier(node.left.property), callable ? expressionKind(callable) : 'alias', true) ?? owner
        ref(referenceName(node.right))
        bound = callable
      }
    }

    const children: AstFrame[] = []
    for (const [field, value] of Object.entries(node)) {
      if (AST_METADATA.has(field)) continue
      const topLevel = node.type === 'Program' || (frame.topLevel &&
        (field === 'declaration' || field === 'declarations' || node.type === 'ExpressionStatement'))
      const exported = (field === 'declaration' && node.type.startsWith('Export')) ||
        (field === 'declarations' && frame.exported)
      const pushChild = (candidate: unknown): void => {
        const child = asNode(candidate)
        if (!child) return
        if (children.length + pending.length + visited >= MAX_NODES) result.partial = true
        else children.push({ node: child, owner, topLevel, exported, boundExpression: child === bound,
          inferDefault: field === 'declaration' && node.type === 'ExportDefaultDeclaration' })
      }
      if (Array.isArray(value)) for (const child of value) pushChild(child)
      else pushChild(value)
    }
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i])
  }
  if (pending.length) result.partial = true
  for (const symbol of topLevelSymbols) if (exportedLocals.has(symbol.name)) symbol.exported = true
}

type LexLanguage = 'python' | 'go' | 'rust' | 'java' | 'csharp'

interface LexToken {
  text: string
  line: number
  column: number
  path?: string
}

const MAX_TOKENS = 24_000
const MAX_HEADER_TOKENS = 120
const LEX_NAME = /[$_\p{ID_Start}][$\p{ID_Continue}]*/uy
const RUST_RAW_STRING = /(?:br|r)(#{0,255})"/y
const TWO_CHARACTER_TOKENS = new Set(['::', '=>', '->'])
const PYTHON_F_PREFIX = /(?:^|[^\p{ID_Continue}])(?:fr?|rf)$/iu

function interpolationEnd(source: string, start: number, language: LexLanguage, width: number, depth: number): number {
  if (depth >= 16) return source.length
  let braces = 0
  let groups = 0
  let format = false
  const close = '}'.repeat(width)
  for (let i = start; i < source.length; i++) {
    const char = source[i]
    if (char === '}' && !braces && source.startsWith(close, i)) return i + width
    if (char === '{') braces++
    else if (char === '}' && braces) braces--
    else if (char === '(' || char === '[') groups++
    else if (char === ')' || char === ']') groups--
    else if (char === ':' && !braces && !groups) format = true
    else if (!format && (char === '"' || char === "'" || (char === '@' && source[i + 1] === '"'))) {
      const quoted = quotedToken(source, i, language, depth + 1)
      if (!quoted?.closed) return source.length
      i = quoted.end - 1
    } else if (!format && language === 'python' && char === '#') {
      while (i + 1 < source.length && source[i + 1] !== '\n' && source[i + 1] !== '\r') i++
    } else if (!format && language === 'csharp' && char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      if (end < 0) return source.length
      i = end + 1
    } else if (!format && language === 'csharp' && char === '/' && source[i + 1] === '/') {
      while (i + 1 < source.length && source[i + 1] !== '\n' && source[i + 1] !== '\r') i++
    }
  }
  return source.length
}

function quotedToken(source: string, index: number, language: LexLanguage, depth = 0): { end: number; closed: boolean; path?: string } | undefined {
  const char = source[index]
  RUST_RAW_STRING.lastIndex = index
  const raw = language === 'rust' && (char === 'r' || char === 'b') ? RUST_RAW_STRING.exec(source) : null
  const atQuote = language === 'csharp' && char === '@' && source[index + 1] === '"'
  const verbatim = atQuote || (language === 'csharp' && char === '"' && source.slice(index - 2, index) === '@$')
  if (!raw && !verbatim && char !== '"' && char !== "'" && (language !== 'go' || char !== '`')) return

  const triple = !raw && !verbatim && (language === 'python' || language === 'java' || language === 'csharp') &&
    source.slice(index, index + 3) === char.repeat(3)
  let opening = raw?.[0].length ?? (atQuote ? 2 : triple ? 3 : 1)
  if (triple && language === 'csharp') while (source[index + opening] === '"') opening++
  const delimiter = raw ? '"' + raw[1] : verbatim ? '"' : char.repeat(opening)
  const multiline = raw || verbatim || triple || char === '`' || language === 'rust'
  const start = index + opening
  let width = language === 'python' && PYTHON_F_PREFIX.test(source.slice(Math.max(0, index - 3), index)) ? 1 : 0
  if (language === 'csharp') {
    for (let i = index - 1; source[i] === '$'; i--) width++
    if (!triple && width > 1) width = 1
  }
  if (width > MAX_IDENTIFIER || (width > 0 && opening > MAX_IDENTIFIER)) return { end: source.length, closed: false }
  const open = '{'.repeat(width)
  let end = triple && language === 'csharp' && !width ? source.indexOf(delimiter, start) : start
  if (end < 0) return { end: source.length, closed: false }
  let escaped = false
  while (end < source.length) {
    if (verbatim && source[end] === '"' && source[end + 1] === '"') { end += 2; continue }
    if (source.startsWith(delimiter, end)) {
      const path = !escaped && language === 'go' && char !== "'" && end - start <= MAX_IMPORT_PATH
        ? safeImportPath(source.slice(start, end)) : undefined
      return { end: end + delimiter.length, closed: true, path }
    }
    if (width && source.startsWith(open, end)) {
      if (width === 1 && (language === 'python' || !triple) && source[end + 1] === '{') end += 2
      else end = interpolationEnd(source, end + width, language, width, depth)
      continue
    }
    if (!raw && !verbatim && !(triple && language === 'csharp') && char !== '`' && source[end] === '\\') {
      escaped = true
      end = Math.min(end + (source.slice(end + 1, end + 3) === '\r\n' ? 3 : 2), source.length)
      continue
    }
    if (!multiline && (source[end] === '\n' || source[end] === '\r')) break
    end++
  }
  return { end, closed: false }
}

function tokenize(source: string, language: LexLanguage, result: SymbolExtraction): LexToken[] {
  const tokens: LexToken[] = []
  let index = 0
  let line = 1
  let column = 0
  const advance = (end: number): void => {
    while (index < end) {
      const char = source[index++]
      if (char === '\n' || (char === '\r' && source[index] !== '\n')) {
        line++
        column = 0
      } else if (char === '\t') column += 8 - column % 8
      else column++
    }
  }
  const newline = /[\n\r]/g
  while (index < source.length && tokens.length < MAX_TOKENS) {
    const char = source[index]
    const next = source[index + 1]
    if (/\s/u.test(char)) {
      advance(index + 1)
      continue
    }
    if ((language === 'python' && char === '#') || (language !== 'python' && char === '/' && next === '/')) {
      newline.lastIndex = index
      advance(newline.exec(source)?.index ?? source.length)
      continue
    }
    if (language !== 'python' && char === '/' && next === '*') {
      let depth = 1
      let end = index + 2
      while (end < source.length && depth) {
        const pair = source.slice(end, end + 2)
        if (pair === '*/') { depth--; end += 2 }
        else if (language === 'rust' && pair === '/*') { depth++; end += 2 }
        else end++
      }
      if (depth) result.partial = true
      advance(end)
      continue
    }

    const location = { line, column }
    if (language === 'rust' && char === "'") {
      LEX_NAME.lastIndex = index + 1
      const lifetime = LEX_NAME.exec(source)
      if (lifetime && source[LEX_NAME.lastIndex] !== "'") {
        advance(LEX_NAME.lastIndex)
        continue
      }
    }
    const quoted = quotedToken(source, index, language)
    if (quoted) {
      if (!quoted.closed) result.partial = true
      tokens.push({ text: '', path: quoted.path, ...location })
      advance(quoted.end)
      continue
    }

    LEX_NAME.lastIndex = index
    const name = LEX_NAME.exec(source)
    if (name) {
      tokens.push({ text: name[0].length <= MAX_IDENTIFIER ? name[0] : '', ...location })
      advance(LEX_NAME.lastIndex)
    } else {
      const pair = source.slice(index, index + 2)
      const text = TWO_CHARACTER_TOKENS.has(pair) ? pair : char
      tokens.push({ text, ...location })
      advance(index + text.length)
    }
  }
  if (index < source.length) result.partial = true
  return tokens
}

function matchingTokens(tokens: LexToken[], result: SymbolExtraction): Map<number, number> {
  const pairs = new Map<number, number>()
  const stack: Array<{ index: number; close: string }> = []
  for (let i = 0; i < tokens.length; i++) {
    const text = tokens[i].text
    const close = text === '(' ? ')' : text === '[' ? ']' : text === '{' ? '}' : undefined
    if (close) stack.push({ index: i, close })
    if (text === ')' || text === ']' || text === '}') {
      const open = stack.pop()
      if (open?.close === text) pairs.set(open.index, i)
      else result.partial = true
    }
  }
  if (stack.length) result.partial = true
  return pairs
}

interface LexDeclaration {
  name: string
  kind: string
  header: number
  exported?: boolean
}

const BRACE_TYPES = new Set(['class', 'interface', 'enum', 'record', 'struct', 'namespace', 'trait', 'union', 'mod'])
const RUST_MODIFIERS = new Set(['async', 'unsafe', 'extern', 'default'])
const JVM_MODIFIERS = new Set([
  'public', 'protected', 'private', 'internal', 'static', 'final', 'abstract', 'synchronized', 'native',
  'partial', 'override', 'virtual', 'sealed', 'async', 'unsafe', 'extern', 'new', 'readonly', 'required', 'volatile',
  'strictfp', 'transient', 'default', 'file', 'ref'
])
const CONTROL_WORDS = new Set([
  'if', 'elif', 'else', 'for', 'foreach', 'while', 'switch', 'match', 'with', 'except', 'catch', 'synchronized',
  'using', 'assert', 'await', 'return', 'yield', 'raise', 'throw', 'new', 'sizeof', 'typeof', 'nameof', 'super',
  'do', 'lock', 'fixed', 'checked', 'unchecked', 'defer', 'go', 'package', 'import', 'use'
])

function lexicalDeclaration(tokens: LexToken[], pairs: Map<number, number>, start: number, language: LexLanguage, owner?: ExtractedSymbol): LexDeclaration | undefined {
  const word = (offset: number): string | undefined => tokens[offset]?.text
  const initial = word(start)
  let head = start
  let exported = false
  let kind: string | undefined
  let header: number | undefined
  if (language === 'python') {
    if (initial === 'async') head++
    const keyword = word(head)
    header = word(head + 2) === '[' ? (pairs.get(head + 2) ?? head + 1) + 1 : head + 2
    if (keyword === 'def' && word(header) === '(') kind = owner?.kind === 'class' ? 'method' : 'function'
    else if (keyword === 'class' && (word(header) === '(' || word(header) === ':')) kind = 'class'
    else if (keyword === 'type' && word(header) === '=') kind = 'type'
    if (kind) exported = tokens[start].column === 0 && !word(head + 1)?.startsWith('_')
  } else if (language === 'go') {
    if (initial === 'func') {
      if (word(start + 1) === '(') {
        const receiver = pairs.get(start + 1)
        if (receiver === undefined) return
        head = receiver
        kind = 'method'
      } else kind = 'function'
      if (!['(', '['].includes(word(head + 2) ?? '')) return
    } else if (initial === 'type') kind = BRACE_TYPES.has(word(head + 2) ?? '') ? word(head + 2) : 'type'
    else if (initial === 'const' || initial === 'var') kind = 'variable'
    exported = /^[A-Z]/.test(word(head + 1) ?? '')
  } else if (language === 'rust') {
    if (initial === 'pub') {
      head++
      if (word(head) === '(') head = (pairs.get(head) ?? head) + 1
      else exported = true
    }
    for (let i = 0; i < 8; i++) {
      const modifier = word(head)
      if (modifier === 'const' && word(head + 1) === 'fn') head++
      else if (modifier && RUST_MODIFIERS.has(modifier)) {
        head++
        if (modifier === 'extern' && word(head) === '') head++
      } else break
    }
    const keyword = word(head)
    if (keyword === 'fn') kind = 'function'
    else if (keyword && (BRACE_TYPES.has(keyword) || keyword === 'type')) kind = keyword
    else if (keyword === 'const' || keyword === 'static') {
      kind = 'variable'
      if (word(head + 1) === 'mut') head++
    }
  } else {
    while (head - start < 16 && JVM_MODIFIERS.has(word(head) ?? '')) {
      if (word(head) === 'public' || word(head) === 'protected') exported = true
      head++
    }
    const keyword = word(head)
    if (keyword && BRACE_TYPES.has(keyword)) kind = keyword
    else {
      if (!keyword || CONTROL_WORDS.has(keyword)) return
      for (let cursor = head; cursor < Math.min(tokens.length, head + MAX_HEADER_TOKENS); cursor++) {
        const text = word(cursor)
        if (text === '=' || text === ';' || text === '{' || text === '}' || text === '=>') break
        if (text !== '(') continue
        const close = pairs.get(cursor)
        let nameAt = cursor - 1
        if (word(nameAt) === '>') {
          let depth = 1
          for (nameAt--; nameAt >= head; nameAt--) {
            if (word(nameAt) === '>') depth++
            if (word(nameAt) === '<' && --depth === 0) { nameAt--; break }
          }
        }
        const candidate = word(nameAt)
        const constructor = nameAt === head && owner?.name === candidate
        if (close !== undefined && (nameAt > head || constructor) && word(nameAt - 1) !== '.' &&
          safeName(candidate) && ['{', ';', ':', '=>', 'throws'].includes(word(close + 1) ?? '')) {
          head = nameAt - 1
          header = cursor
          kind = 'method'
        }
        break
      }
    }
  }
  const name = kind ? safeName(word(head + 1)) : undefined
  if (name && kind) return { name, kind, header: header ?? head + 2, exported }
}

function lexicalEnd(tokens: LexToken[], pairs: Map<number, number>, start: number, declaration: LexDeclaration, language: LexLanguage): number {
  const begin = tokens[start]
  const end = Math.min(tokens.length, declaration.header + MAX_HEADER_TOKENS)
  let cursor = declaration.header
  if (declaration.kind === 'variable' || declaration.kind === 'type') {
    while (cursor < end && tokens[cursor].line === begin.line && tokens[cursor].text !== ';') cursor++
    return Math.max(start, cursor - 1)
  }
  for (; cursor < end; cursor++) {
    const token = tokens[cursor]
    if (token.text === '{' && language !== 'python') return pairs.get(cursor) ?? tokens.length - 1
    if (token.text === '=>') {
      for (let body = cursor + 1; body < end; body++) {
        if (tokens[body].text === ';') return body
        body = pairs.get(body) ?? body
      }
      break
    }
    if (token.text === ';' || token.text === '}') break
    if (language === 'python' && token.text === ':') {
      let body = cursor + 1
      while (body < tokens.length && (tokens[body].line === token.line || tokens[body].column > begin.column ||
        tokens[body].line === tokens[body - 1].line)) body++
      return Math.max(start, body - 1)
    }
    if (cursor > declaration.header && token.line > tokens[cursor - 1].line && token.column <= begin.column) break
    cursor = pairs.get(cursor) ?? cursor
  }
  return Math.max(start, Math.min(cursor, tokens.length - 1))
}

function lexicalImports(tokens: LexToken[], pairs: Map<number, number>, start: number, language: LexLanguage, result: SymbolExtraction): void {
  const { text: keyword, line } = tokens[start]
  const end = Math.min(tokens.length, start + MAX_HEADER_TOKENS)
  if (language === 'go' && keyword === 'import') {
    const grouped = tokens[start + 1]?.text === '('
    const groupEnd = grouped ? pairs.get(start + 1) : undefined
    if (groupEnd !== undefined && groupEnd > end) result.partial = true
    const close = grouped ? Math.min(groupEnd ?? end, end) : Math.min(start + 3, end)
    for (let i = start + (grouped ? 2 : 1); i < close; i++) {
      const entry = tokens[i]
      if (entry.line !== line && !grouped) break
      if (entry.path) addImport(result, entry.path, entry.line, [tokens[i - 1].line === entry.line ? tokens[i - 1].text : undefined]
        .filter(name => name !== 'import'))
    }
  } else if (language === 'python' && keyword === 'from') {
    let cursor = start + 1
    let path = ''
    while (cursor < end && tokens[cursor].line === line && tokens[cursor].text !== 'import') {
      const part = tokens[cursor++].text
      if (part !== '.' && !safeName(part)) return
      path += part
    }
    if (tokens[cursor]?.text !== 'import') return
    const grouped = tokens[cursor + 1]?.text === '('
    const close = grouped ? Math.min(pairs.get(cursor + 1) ?? end, end) : end
    const names: string[] = []
    for (let i = cursor + (grouped ? 2 : 1); i < close && (grouped || tokens[i].line === line); i++) {
      if (tokens[i].text === ';') break
      if (tokens[i].text !== 'as') addName(result, names, tokens[i].text)
    }
    addImport(result, path, line, names)
  } else if (language === 'python' && keyword === 'import') {
    let cursor = start + 1
    while (cursor < end && tokens[cursor].line === line) {
      const first = safeName(tokens[cursor++].text)
      if (!first) break
      let path = first
      while (cursor + 1 < end && tokens[cursor].text === '.' && safeName(tokens[cursor + 1].text)) {
        path += '.' + tokens[cursor + 1].text
        cursor += 2
      }
      let local = first
      if (tokens[cursor]?.text === 'as' && cursor + 1 < end) {
        local = tokens[cursor + 1].text
        cursor += 2
      }
      addImport(result, path, line, [local])
      if (tokens[cursor]?.text !== ',') break
      cursor++
    }
  } else if ((language === 'java' && keyword === 'import') || (language === 'csharp' && keyword === 'using') || (language === 'rust' && keyword === 'use')) {
    let cursor = start + 1
    if (tokens[cursor]?.text === 'static') cursor++
    let alias: string | undefined
    if (language === 'csharp' && tokens[cursor + 1]?.text === '=') {
      alias = safeName(tokens[cursor].text)
      cursor += 2
    }
    const segments: string[] = []
    const separator = language === 'rust' ? '::' : '.'
    while (cursor < end) {
      const part = safeName(tokens[cursor].text)
      if (!part) break
      segments.push(part)
      cursor++
      if (tokens[cursor]?.text !== separator) break
      cursor++
    }
    const names = [alias, segments.at(-1)]
    if (language === 'rust' && tokens[cursor]?.text === 'as') names.push(safeName(tokens[++cursor]?.text))
    if (language === 'rust' && tokens[cursor]?.text === '{') {
      const close = Math.min(pairs.get(cursor) ?? end, end)
      while (++cursor < close) if (tokens[cursor].text !== 'as') names.push(safeName(tokens[cursor].text))
      cursor++
    }
    if (tokens[cursor]?.text === '*') cursor++
    if (tokens[cursor]?.text === ';') addImport(result, segments.join(language === 'rust' ? '/' : '.'), line, names)
  }
}

function extractLexically(source: string, language: LexLanguage, result: SymbolExtraction): void {
  const tokens = tokenize(source, language, result)
  const pairs = matchingTokens(tokens, result)
  const owners: Array<{ symbol: ExtractedSymbol; until: number }> = []
  for (let i = 0; i < tokens.length; i++) {
    while (owners.length && owners.at(-1)!.until < i) owners.pop()
    const owner = owners.at(-1)?.symbol
    const token = tokens[i]
    const previous = tokens[i - 1]
    if (!previous || token.line > previous.line || (language !== 'python' && ['{', '}', ';'].includes(previous.text))) {
      const declaration = lexicalDeclaration(tokens, pairs, i, language, owner)
      if (declaration) {
        const until = lexicalEnd(tokens, pairs, i, declaration, language)
        const symbol = addSymbol(result, declaration.name, declaration.kind, token.line, tokens[until].line, declaration.exported)
        if (symbol) owners.push({ symbol, until })
      }
      lexicalImports(tokens, pairs, i, language, result)
      if (language === 'rust' && token.text === 'pub' && tokens[i + 1]?.text === 'use') lexicalImports(tokens, pairs, i + 1, language, result)
    }
    if (owner && token.text !== owner.name && !CONTROL_WORDS.has(token.text) && tokens[i + 1]?.text === '(') {
      addName(result, owner.refs, token.text)
    }
  }
}

const JAVASCRIPT = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'])
const LEX_LANGUAGES = new Map<string, LexLanguage>([
  ['py', 'python'], ['pyi', 'python'], ['go', 'go'], ['rs', 'rust'], ['java', 'java'], ['cs', 'csharp']
])

/** Extract bounded navigation metadata. File names select a parser and are never opened or returned. */
export function extractSymbols(file: string, text: string): SymbolExtraction {
  const result: SymbolExtraction = { symbols: [], imports: [], partial: false }
  const extension = /\.([a-z]{1,4})$/i.exec(file)?.[1].toLowerCase() ?? ''
  const language = LEX_LANGUAGES.get(extension)
  if (!JAVASCRIPT.has(extension) && !language) return result
  const source = text.slice(0, MAX_SOURCE)
  result.partial = source.length < text.length
  if (language) extractLexically(source, language, result)
  else extractJavaScript(source, extension, result)
  result.symbols.sort((a, b) => a.line - b.line)
  result.imports.sort((a, b) => a.line - b.line)
  return result
}
