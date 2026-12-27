import { hiddenCharIn, isKeyLikeValue } from '../capabilities/sanitize'
import { maskKeyLike } from '../runtime/codexAppServer'

const KNOWN_TOKEN = /(?<![$\p{ID_Continue}])(?:gh[pousr]_[a-z0-9]{8,}|github_pat_\w{8,}|(?:glpat-|xox[abposr]-)[\w-]{8,}|(?:AKIA|ASIA)[a-z0-9]{16}|AIza[\w-]{35}|(?:npm|hf)_[a-z0-9]{25,}|(?:sk|rk)_(?:live|test)_[a-z0-9]{12,})(?![$\p{ID_Continue}])/iu
const JWT = /(?<![$\p{ID_Continue}])eyJ[\w-]{5,}\.[\w-]{8,}\.[\w-]{8,}(?![$\p{ID_Continue}])/u
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export const hasPrivateMapKey = (text: string): boolean => /-----BEGIN [^-\r\n]*PRIVATE KEY/i.test(text)

/** Check complete, unclipped display text, including tokens embedded in code, links and prose. */
export function isUnsafeMapText(text: string): boolean {
  if (hiddenCharIn(text, { multiline: true }) || hasPrivateMapKey(text) || KNOWN_TOKEN.test(text) ||
      JWT.test(text) || maskKeyLike(text) !== text) return true
  for (const [run] of text.matchAll(/(?<![$\p{ID_Continue}])[\w+/-]{32,}={0,2}(?![$\p{ID_Continue}])/gu)) {
    // A slash can belong to base64 or to a path. Padding and '+' distinguish base64 from normal paths.
    const tokens = /[+=]/.test(run) ? [run.replaceAll('/', '+')] : run.split('/')
    for (const token of tokens) {
      if (!isKeyLikeValue(token) || UUID.test(token)) continue
      // Digits interspersed in an opaque value distinguish it from ordinary names with a version or year.
      if (/[+=]/.test(token) || (token.match(/\d+/g)?.length ?? 0) >= 3) return true
    }
  }
  return false
}
