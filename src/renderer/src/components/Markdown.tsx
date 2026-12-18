import type { ReactElement, ReactNode } from 'react'
import { createContext, isValidElement, memo, useContext } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CopyButton } from './ui/CopyButton'
import { LocalMedia } from './LocalMedia'
import { localMediaPath } from '../lib/transcriptMedia'

/** Only these schemes ever become links. Relative, javascript:, data:, file: and everything else render as plain text. */
const SAFE_LINK = /^https?:/i
const LinkedImage = createContext(false)

function MarkdownImage({ projectId, src, alt }: { projectId?: string; src?: string; alt?: string }): ReactElement {
  const linked = useContext(LinkedImage)
  return projectId && src && !linked
    ? <LocalMedia request={{ projectId, path: src }} alt={alt} />
    : <span className="md-image-alt">{alt ? `[image: ${alt}]` : '[image]'}</span>
}

/** react-markdown's urlTransform: returns '' (no link) for anything outside the allowlist. */
export function safeUrl(url: string): string {
  return SAFE_LINK.test(url.trim()) ? url : ''
}

function textOf(n: ReactNode): string {
  if (typeof n === 'string' || typeof n === 'number') return String(n)
  if (Array.isArray(n)) return n.map(textOf).join('')
  if (isValidElement(n)) return textOf((n.props as { children?: ReactNode }).children)
  return ''
}

function TranscriptCode({ children }: { children?: ReactNode }): ReactElement {
  // Markdown adds one terminal newline. Leave deliberate blank lines and indentation intact.
  const code = textOf(children).replace(/\n$/, '')
  return (
    <div className="transcript-code">
      <div className="transcript-code-actions"><CopyButton text={code} label="Copy code" /></div>
      <pre>{children}</pre>
    </div>
  )
}

/** The link's host when the visible text does not mention it (text can claim one site and go to another), else ''. */
export function spoofHost(href: string, children: ReactNode): string {
  let host = ''
  try {
    host = new URL(href).host.toLowerCase()
  } catch {
    return ''
  }
  if (!host) return ''
  const shown = textOf(children).toLowerCase()
  const bare = host.replace(/^www\./, '')
  const mentions = (h: string): boolean =>
    new RegExp(`(^|[^a-z0-9.-])${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])(?!\\.[a-z0-9])`, 'i').test(shown)
  // Text that names the real host on label boundaries ("al.com" is not "paypal.com") needs no suffix. Any other
  // text, including a URL or domain that is not this host, gets the real host shown.
  return mentions(host) || mentions(bare) ? '' : host
}

/**
 * Renders model output as GitHub-flavored Markdown. Untrusted text: no raw HTML (no rehype-raw, and `skipHtml` drops
 * any HTML node), links limited to http(s). Only completed transcript messages can request checked local previews.
 * Other images become alt text. Links open in the default browser through the main
 * process's window-open handler, with noopener and noreferrer.
 */
function MarkdownView({ text, mediaProject, copyCode }: { text: string; mediaProject?: string; copyCode?: boolean }): ReactElement {
  let previews = 0
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url, key) => {
          if (key !== 'src') return safeUrl(url)
          if (!mediaProject || previews >= 8) return ''
          const path = localMediaPath(url)
          if (path) previews++
          return path ?? ''
        }}
        components={{
          // hast-util-to-jsx-runtime uses any own key, even one set to undefined, so only add `pre` when it is wanted.
          ...(copyCode ? { pre: TranscriptCode } : {}),
          a: ({ href, children }) =>
            href ? (
              <a href={href} title={href} target="_blank" rel="noreferrer noopener">
                <LinkedImage.Provider value={true}>{children}</LinkedImage.Provider>
                {spoofHost(href, children) && <span className="md-link-host"> ({spoofHost(href, children)})</span>}
              </a>
            ) : (
              <span>{children}</span>
            ),
          img: ({ alt, src }) => <MarkdownImage projectId={mediaProject} src={typeof src === 'string' ? src : undefined} alt={alt} />
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

export const Markdown = memo(MarkdownView)
