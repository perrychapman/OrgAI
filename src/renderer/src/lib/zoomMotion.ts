import { tokenMs } from './useExitPresence'

/**
 * Duration for a toolbar zoom or Fit ease on a React Flow view (run canvas, Team chart, Knowledge graph): the
 * `--dur-base` token, 0 under reduced motion. Drag and wheel zoom never ease and must not call this. Replaces the
 * literal `ZOOM_MS = 150` (MOTION.md 3.7).
 */
export function zoomEaseMs(reduced: boolean, read: (token: string) => number = tokenMs): number {
  return reduced ? 0 : read('--dur-base')
}
