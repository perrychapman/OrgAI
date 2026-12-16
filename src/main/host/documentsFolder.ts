import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix, win32 } from 'node:path'

/**
 * The user's real Documents folder(s), for the card folder rule (permissionRules.ts isOfferableDirectory via
 * RunManagerOptions.documentsDirs; folder offer review N2). The desktop passes Electron's app.getPath('documents') as
 * `known`; the CLI host has no Electron and resolves it here. Always includes `<home>/Documents`. Fails soft: anything it
 * cannot read is left out (the lexical rules and the file-system backstop in isGrantableDirectory still apply). With
 * `known` given nothing else is read (Electron reads the same registry value / XDG setting).
 * - win32: `HKCU\...\Explorer\User Shell Folders` value `Personal` through `%SystemRoot%\System32\reg.exe query` (never
 *   a `reg` found on PATH; 2 s timeout, no window),
 *   `%VAR%` expanded from `env`. This is where OneDrive for Business and Group Policy redirect Documents.
 * - linux: `XDG_DOCUMENTS_DIR` from `env`, else from `~/.config/user-dirs.dirs` (`$HOME` expanded).
 * - darwin: `~/Documents` only.
 */
export function resolveDocumentsDirs(opts: {
  platform: NodeJS.Platform
  home: string
  env?: NodeJS.ProcessEnv
  known?: string
  /** Test seam for the registry query; returns the `reg query` output. */
  regQuery?: () => string
  /** Test seam for `~/.config/user-dirs.dirs`. */
  readUserDirs?: () => string
}): string[] {
  const p = opts.platform === 'win32' ? win32 : posix
  const env = opts.env ?? process.env
  const out: string[] = []
  const add = (d: unknown): void => {
    if (typeof d !== 'string' || !d.trim()) return
    const v = d.trim()
    if (!p.isAbsolute(v) || (opts.platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(v))) return
    const abs = p.resolve(v)
    if (!out.includes(abs)) out.push(abs)
  }
  add(opts.known)
  if (opts.home && p.isAbsolute(opts.home)) add(p.join(opts.home, 'Documents'))
  // Electron's answer already reads the same registry value / XDG setting.
  if (opts.known) return out
  try {
    if (opts.platform === 'win32') {
      const text =
        opts.regQuery?.() ??
        execFileSync(win32.join(/^[a-zA-Z]:[\\/]/.test(env.SystemRoot ?? '') ? (env.SystemRoot as string) : 'C:\\Windows', 'System32', 'reg.exe'), ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'], {
          encoding: 'utf8',
          timeout: 2000,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore']
        })
      const m = /^\s*Personal\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/im.exec(text)
      if (m) {
        const lower = new Map(Object.entries(env).map(([k, v]) => [k.toLowerCase(), v]))
        let unknown = false
        const expanded = m[1].replace(/%([^%]+)%/g, (_all, name: string) => {
          const v = lower.get(name.toLowerCase())
          if (typeof v !== 'string') unknown = true
          return typeof v === 'string' ? v : ''
        })
        if (!unknown) add(expanded)
      }
    } else if (opts.platform === 'linux') {
      const fromEnv = env.XDG_DOCUMENTS_DIR
      if (typeof fromEnv === 'string' && fromEnv.trim()) add(fromEnv)
      else {
        const text = opts.readUserDirs?.() ?? readFileSync(posix.join(opts.home, '.config', 'user-dirs.dirs'), 'utf8')
        const m = /^\s*XDG_DOCUMENTS_DIR\s*=\s*"([^"\n]*)"/m.exec(text)
        if (m) add(m[1].replace(/^\$HOME(?=\/|$)/, opts.home))
      }
    }
  } catch {
    // Fails soft: unreadable registry or file, timeout, no `reg` on PATH.
  }
  return out
}
