import type { ReactElement } from 'react'
import { BaseEdge, getBezierPath, getSmoothStepPath, getStraightPath, type EdgeProps } from '@xyflow/react'

/** What a run view reporting line carries (Live.md N3): its path shape, whether it draws in now, whether work flows on it. */
export interface LiveEdgeData {
  shape?: 'default' | 'smoothstep' | 'straight'
  /** Draws in once (`motion-draw-line`, pathLength 1): the line to an agent that has just started. */
  draw?: boolean
  /** Carries the moving signal dot: the child is working. Never under reduced motion (the caller decides). */
  signal?: boolean
  [key: string]: unknown
}

/**
 * The run view's reporting line: a plain path in the caller's colour. A line to a newly started agent draws in once
 * (lib/lineDraw.ts picks at most 12, none under reduced motion); a line to a working agent carries a 5 px dot travelling
 * toward the child, one trip per --dur-signal (MOTION.md "Signal"). The dot is an SVG animateMotion, so it is not drawn
 * at all when the caller says no signal; CSS also hides it under reduced motion and Pause motion (live.css).
 */
export function LiveEdge(props: EdgeProps): ReactElement {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, style, data, interactionWidth, pathOptions } = props as EdgeProps & { pathOptions?: { borderRadius?: number } }
  const d = (data ?? {}) as LiveEdgeData
  const args = { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }
  const [path] = d.shape === 'straight' ? getStraightPath(args) : d.shape === 'smoothstep' ? getSmoothStepPath({ ...args, borderRadius: pathOptions?.borderRadius ?? 8 }) : getBezierPath(args)
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth} className={d.draw ? 'motion-draw-line' : undefined} {...(d.draw ? { pathLength: 1 } : {})} />
      {d.signal && (
        <circle className="live-edge-signal" r={2.5} aria-hidden="true">
          <animateMotion dur="2.4s" repeatCount="indefinite" path={path} />
        </circle>
      )}
    </>
  )
}
