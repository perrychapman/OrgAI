import type { ReactNode } from 'react'

/** How a viewer presents its own controls. The handlers stay with the viewer. */
export type FileBarForm = 'full' | 'compact'

export interface CompactFileBar {
  /** The footer host, immediately after the preview in DOM order. */
  host: HTMLElement | null
  /** Mark-up takes the leftmost position and temporarily folds away extras. */
  marking: boolean
  tools?: ReactNode
}

/** Slots rendered under OutputDetail's existing version, marks and edit context. */
export interface FileSheetLayout {
  headEnd: ReactNode
  larger?: ReactNode
  tabs?: ReactNode
  versionNotice?: ReactNode
  footer?: ReactNode
  markTools?: ReactNode
  marking: boolean
}
