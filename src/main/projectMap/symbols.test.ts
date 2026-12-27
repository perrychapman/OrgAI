import { describe, expect, it } from 'vitest'
import { extractSymbols } from './symbols'

describe('extractSymbols', () => {
  it('extracts TypeScript declarations, aliases and the references owned by each definition', () => {
    const source = `import { open as connect, type Settings } from './client'
import Panel from '@shared/panel'
export type Request = Settings
export interface Handler { handle(request: Request): void }
export class Service implements Handler {
  #start(request: Request) { return connect(request) }
  handle(request: Request) { return this.#start(request) }
  render = () => <Panel />
}
function createService() {
  function initialize() { return new Service() }
  return initialize()
}
export { createService as makeService }
export default Service`
    const result = extractSymbols('src/Service.tsx', source)
    const byName = new Map(result.symbols.map(symbol => [symbol.name, symbol]))

    expect(result.partial).toBe(false)
    expect(result.imports).toEqual([
      { path: './client', names: ['open', 'connect', 'Settings'], line: 1 },
      { path: '@shared/panel', names: ['default', 'Panel'], line: 2 }
    ])
    expect(byName.get('Request')).toMatchObject({ kind: 'type', exported: true, refs: ['Settings'], line: 3, endLine: 3 })
    expect(byName.get('Service')).toMatchObject({ kind: 'class', exported: true, refs: ['Handler'], line: 5, endLine: 9 })
    expect(byName.get('start')).toMatchObject({ kind: 'method', refs: ['Request', 'connect'], line: 6, endLine: 6 })
    expect(byName.get('handle')).toMatchObject({ kind: 'method', refs: ['Request', 'start'], line: 7 })
    expect(byName.get('render')).toMatchObject({ kind: 'method', refs: ['Panel'] })
    expect(byName.get('createService')).toMatchObject({ kind: 'function', exported: true, refs: ['initialize'], endLine: 13 })
    expect(byName.get('initialize')).toMatchObject({ kind: 'function', refs: ['Service'], line: 11 })
    expect(byName.get('makeService')).toMatchObject({ kind: 'alias', exported: true, refs: ['createService'] })
    expect(byName.get('default')).toMatchObject({ kind: 'alias', exported: true, refs: ['Service'] })
  })

  it('records CommonJS, default declarations, re-exports and dynamic imports', () => {
    const common = extractSymbols('module.cjs', `const { load: read } = require('./data')
exports.run = () => read()
module.exports = function main() { return import('../run.mjs') }
const lookup = require('catalog').find`)
    const modern = extractSymbols('module.mts', `export { call as invoke } from 'toolkit/calls'
export * from './events.js'
export default function main() { return import('node:fs/promises') }`)
    expect(common.imports).toEqual([
      { path: './data', names: ['load', 'read'], line: 1 },
      { path: '../run.mjs', names: [], line: 3 },
      { path: 'catalog', names: ['find', 'lookup'], line: 4 }
    ])
    expect(common.symbols).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'run', kind: 'function', exported: true, refs: ['read'] }),
      expect.objectContaining({ name: 'default', kind: 'function', exported: true })
    ]))
    expect(modern.imports.map(entry => entry.path)).toEqual(['toolkit/calls', './events.js', 'node:fs/promises'])
    expect(modern.symbols).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'invoke', exported: true, refs: ['call'] }),
      expect.objectContaining({ name: 'default', exported: true, refs: ['main'] }),
      expect.objectContaining({ name: 'main', exported: true })
    ]))
  })

  it('discards raw literals, comments, unsafe specifiers and credential-shaped names', () => {
    const token = 'ghp_abcdefghijklmnopqrstuvwxyz123456'
    const result = extractSymbols('C:\\Users\\example\\private.ts', String.raw`
      // function commentSecret() {}
      import 'file:///private/home/settings'
      import '/private/home/local'
      import 'C:\\Users\\example\\private.js'
      import '\\server\\share'
      import 'https://user:password@server/path'
      import './folder?token=credential'
      import './${token}.js'
      import './ghp_short.js'
      const ${token} = 'secret-value'
      function load() {
        const client = require('./client')
        client['dynamicSecret']('argumentSecret')
        client.fetch('literalSecret', /regularSecret/)
        return client[${token}]()
      }
    `)
    expect(result.imports).toEqual([{ path: './client', names: ['client'], line: 13 }])
    expect(result.symbols.map(symbol => symbol.name)).toEqual(['load', 'client'])
    expect(result.symbols[0].refs).toEqual(['fetch'])
    expect(JSON.stringify(result)).not.toMatch(/secret|private|password|Users|server|ghp_/i)
  })

  it('preserves recoverable AST definitions and marks syntax errors and cutoffs', () => {
    expect(extractSymbols('broken.ts', 'export const duplicate = 1; const duplicate = 2;')).toMatchObject({
      partial: true, symbols: [expect.objectContaining({ name: 'duplicate' }), expect.objectContaining({ name: 'duplicate' })]
    })
    expect(extractSymbols('broken.ts', 'function torn(())).neverComplete')).toEqual({ symbols: [], imports: [], partial: true })
    expect(extractSymbols('deep.js', '('.repeat(16_000) + '1' + ')'.repeat(16_000)).partial).toBe(true)

    const crowded = Array.from({ length: 600 }, (_, i) => `function fn${i}() { call${i}() }`).join('\n')
    const bounded = extractSymbols('many.js', crowded)
    expect(bounded).toEqual(extractSymbols('many.js', crowded))
    expect(bounded.partial).toBe(true)
    expect(bounded.symbols).toHaveLength(240)
    const calls = Array.from({ length: 300 }, (_, i) => `target${i}()`).join(';')
    const referenced = extractSymbols('calls.js', `function run() { ${calls} }`)
    expect(referenced.partial).toBe(true)
    expect(referenced.symbols[0].refs).toHaveLength(24)
    const clipped = extractSymbols('long.py', 'def visible():\n    open_file()\n# ' + 'a'.repeat(200_000) + '\ndef hidden(): pass')
    expect(clipped.partial).toBe(true)
    expect(clipped.symbols).toMatchObject([{ name: 'visible', refs: ['open_file'] }])
    expect(extractSymbols('README.md', 'class Ignored {}')).toEqual({ symbols: [], imports: [], partial: false })
  })

  it('recognizes Python scopes and skips docstrings and comments', () => {
    const result = extractSymbols('layout.py', `from .backend import load as fetch
import path.tools as paths
class Widget:
    """Example
    def fake():
        secret_call()
    """
    async def refresh(self):
        def prepare():
            return paths.build()
        # fake_call()
        return fetch(prepare())

def installed():
    return Widget()
`)
    expect(result.partial).toBe(false)
    expect(result.imports).toEqual([
      { path: '.backend', names: ['load', 'fetch'], line: 1 },
      { path: 'path.tools', names: ['paths'], line: 2 }
    ])
    expect(result.symbols).toMatchObject([
      { name: 'Widget', kind: 'class', line: 3, endLine: 12 },
      { name: 'refresh', kind: 'method', line: 8, endLine: 12, refs: ['fetch', 'prepare'] },
      { name: 'prepare', kind: 'function', line: 9, endLine: 10, refs: ['build'] },
      { name: 'installed', kind: 'function', line: 14, endLine: 15, refs: ['Widget'] }
    ])
  })

  it('recognizes Go receiver methods and Rust types, functions and grouped imports', () => {
    const go = extractSymbols('handler.go', `package handlers
import (
  "encoding/json"
  net "net/http"
)
type Manager struct {
  status int
}
func (m *Manager) Encode() []byte {
  return json.Marshal(m.status)
}`)
    const rust = extractSymbols('handler.rs', `use crate::io::{read as fetch, write};
/* Example /* fn comment() {} */ */
pub struct Manager {}
impl Manager {
    pub fn encode(&self) {
        let example = r#"fn secret() {}"#;
        fetch();
    }
}`)
    expect(go.partial).toBe(false)
    expect(go.imports).toEqual([{ path: 'encoding/json', names: [], line: 3 }, { path: 'net/http', names: ['net'], line: 4 }])
    expect(go.symbols).toMatchObject([
      { name: 'Manager', kind: 'struct', exported: true, line: 6, endLine: 8 },
      { name: 'Encode', kind: 'method', exported: true, line: 9, endLine: 11, refs: ['Marshal'] }
    ])
    expect(rust.partial).toBe(false)
    expect(rust.imports).toEqual([{ path: 'crate/io', names: ['io', 'read', 'fetch', 'write'], line: 1 }])
    expect(rust.symbols).toMatchObject([
      { name: 'Manager', kind: 'struct', exported: true, line: 3, endLine: 3 },
      { name: 'encode', kind: 'function', exported: true, line: 5, endLine: 8, refs: ['fetch'] }
    ])
  })

  it('recognizes Java and C# declarations without adding calls or multiline strings as definitions', () => {
    const java = extractSymbols('Item.java', `import acme.lib.Storage;
public final class Item {
  public Item() { }
  public String save() {
    return Storage.put("""
      String fake() { return secret(); }
      """);
  }
}`)
    const cs = extractSymbols('Item.cs', `using Storage = Acme.Storage;
public sealed class Item {
  public string Save() => Storage.Put(@"String fake() { secret(); }");
  public string Load() { return Storage.Get(); }
}`)
    expect(java.partial).toBe(false)
    expect(java.imports).toEqual([{ path: 'acme.lib.Storage', names: ['Storage'], line: 1 }])
    expect(java.symbols).toMatchObject([
      { name: 'Item', kind: 'class', line: 2, endLine: 9 },
      { name: 'Item', kind: 'method', line: 3, endLine: 3 },
      { name: 'save', kind: 'method', line: 4, endLine: 8, refs: ['put'] }
    ])
    expect(cs.partial).toBe(false)
    expect(cs.imports).toEqual([{ path: 'Acme.Storage', names: ['Storage'], line: 1 }])
    expect(cs.symbols).toMatchObject([
      { name: 'Item', kind: 'class', line: 2, endLine: 5 },
      { name: 'Save', kind: 'method', line: 3, endLine: 3, refs: ['Put'] },
      { name: 'Load', kind: 'method', line: 4, endLine: 4, refs: ['Get'] }
    ])
  })

  it('keeps quotes and apparent declarations inside interpolated literals out of the fallback index', () => {
    const python = extractSymbols('format.py', `text = f"""{
    """
def fake():
    secret_call()
"""
}"""
def actual():
    return work()
`)
    const csharp = extractSymbols('Format.cs', `class Formatter {
    string text = $"{Format(@"
    public void Fake() { SecretCall(); }
    ")}";
    public string Actual() => Work();
}`)
    expect(python.partial).toBe(false)
    expect(python.symbols).toMatchObject([{ name: 'actual', line: 7, endLine: 8, refs: ['work'] }])
    expect(csharp.partial).toBe(false)
    expect(csharp.symbols.map(symbol => symbol.name)).toEqual(['Formatter', 'Actual'])
    expect(JSON.stringify(csharp)).not.toMatch(/fake|secret/i)
  })
})
