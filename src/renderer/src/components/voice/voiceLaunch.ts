/** Renderer-only intent owned by one New run page and its one accepted result.
 * It contains no audio or authority to arm a device. Never send it over IPC. */
export interface VoiceLaunch {
  projectId: string
  starting?: boolean
  typed?: boolean
  runId?: string
  submit?: (text: string) => Promise<void>
}

export interface VoiceSurface {
  canvas: HTMLElement
  compact?: HTMLElement
  lead?: string
  opening?: boolean
}

export interface NewRunVoice {
  launch?: VoiceLaunch
  open: () => void
  close: () => void
  register: (surface: VoiceSurface) => void
}
