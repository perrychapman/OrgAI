// Which look a preview takes (docs/design/outputs-viewer.md "Per-kind looks, structure and resizing"). Pure.
import type { OutputKind, OutputPreview } from '@shared/types'

export type PreviewLook = 'markdown' | 'code' | 'page' | 'sheet' | 'slides' | 'svg' | 'image' | 'diagram' | 'none'

/** The `data-look` of `.output-preview`: what the file should look like (a Word page, a spreadsheet, rendered Markdown...). */
export function previewLook(preview: OutputPreview['kind'], kind: OutputKind): PreviewLook {
  switch (preview) {
    case 'document':
      return 'page'
    case 'sheets':
      return 'sheet'
    case 'slides':
      return 'slides'
    case 'svg':
      return 'svg'
    case 'image':
      return 'image'
    case 'text':
      if (kind === 'markdown') return 'markdown'
      if (kind === 'csv') return 'sheet'
      if (kind === 'mermaid') return 'diagram'
      return 'code'
    default:
      return 'none'
  }
}
