import { useEffect, useRef, type ReactElement } from 'react'
import { voiceIdentity, type VoiceIdentity } from './voiceIdentity'
import { drawLayers } from './orbLayers'
import { useReducedMotion } from '../../lib/canvas'
import { makeSampler, SILENT, type Pulse, type VoiceMeters } from './voiceSignal'
import type { VoicePhase } from './voiceRun'

const TAU = Math.PI * 2

interface Palette {
  primary: string
  secondary: string
  edge: string
  surface: string
  ink: string
  glow: boolean
  activity: string
}

/** A projected, rippling sphere. Each latitude has a front and back, with different
 * intensities. The attack follows amplitude, the two harmonics follow voice bands. */
function draw(ctx: CanvasRenderingContext2D, w: number, h: number, palette: Palette, shape: VoiceIdentity['shape'],
  t: number, pulse: Pulse, pause: number): void {
  const { primary, secondary, edge, ink, surface, glow } = palette
  const { level, low, high } = pulse
  // Use a light transparent endpoint on pale surfaces to avoid a dark rim.
  const fade = glow ? 'rgba(10, 12, 20, 0)' : 'rgba(248, 249, 255, 0)'
  const tiny = Math.min(w, h) <= 44
  const radius = tiny ? Math.min(w, h) * .43 : Math.min(w * 0.33, h * 0.37)
  const r = radius * (1 + level * 0.095)
  ctx.clearRect(0, 0, w, h)
  ctx.save()
  ctx.translate(w * 0.5, h * 0.5)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const spread = Math.min(w / 2, h / 2, r * 1.6)
  const halo = ctx.createRadialGradient(0, 0, r * 0.48, 0, 0, spread)
  halo.addColorStop(0, primary)
  halo.addColorStop(0.45, primary)
  halo.addColorStop(1, fade)
  ctx.globalAlpha = (glow ? 0.21 : 0.1) + level * 0.08
  ctx.fillStyle = halo
  ctx.fillRect(-spread, -spread, spread * 2, spread * 2)

  // Two fading ribbons meet the sphere at its equator.
  const thread = ctx.createLinearGradient(-w * 0.5, 0, w * 0.5, 0)
  thread.addColorStop(0, fade)
  thread.addColorStop(0.35, primary)
  thread.addColorStop(0.65, secondary)
  thread.addColorStop(1, fade)
  ctx.strokeStyle = thread
  ctx.lineWidth = 0.8
  for (let strand = 0; !tiny && strand < 16; strand++) {
    const s = strand / 15
    ctx.globalAlpha = 0.17 + (1 - s) * 0.22
    ctx.beginPath()
    for (let i = -120; i <= 120; i++) {
      const x = i / 240 * w
      const p = x / r
      const y = Math.sin(p * 3.4 - t * 1.5 + s * 3.1) * (0.11 + 0.16 * low) +
        Math.cos(p * 7 + s * 1.8 + t) * (0.035 + 0.17 * high)
      ctx.lineTo(x, r * y * Math.exp(-Math.abs(p) * 0.29) * (0.5 + s + level))
    }
    ctx.stroke()
  }
  const core = ctx.createRadialGradient(0, 0, r * 0.45, 0, 0, r * 1.08)
  core.addColorStop(0, surface)
  core.addColorStop(1, fade)
  ctx.fillStyle = core
  ctx.globalAlpha = 0.94
  ctx.fillRect(-r * 1.08, -r * 1.08, r * 2.16, r * 2.16)

  ctx.save()
  const filament = ctx.createLinearGradient(-r * 0.82, -r * 0.4, r * 0.85, r * 0.7)
  filament.addColorStop(0, primary)
  filament.addColorStop(0.4, edge)
  filament.addColorStop(0.72, primary)
  filament.addColorStop(1, secondary)
  ctx.strokeStyle = filament
  if (glow) ctx.globalCompositeOperation = 'lighter'
  if (shape === 'waves') drawWaves(ctx, r, t, pulse)
  else drawLayers(ctx, shape, r, t, pulse, edge, glow)
  ctx.restore()

  if (tiny) { ctx.restore(); return }
  // Sparse fixed graduations give the moving lines a still frame of reference.
  ctx.lineWidth = 1
  const dial = radius * 1.24
  for (let i = 0; i < 120; i++) {
    const a = TAU * i / 120
    const major = i % 10 === 0
    const end = dial + (major ? 5 : 1.5)
    ctx.strokeStyle = major ? palette.activity : ink
    ctx.globalAlpha = major ? 0.75 : 0.25
    ctx.beginPath()
    ctx.moveTo(dial * Math.cos(a), dial * Math.sin(a))
    ctx.lineTo(end * Math.cos(a), end * Math.sin(a))
    ctx.stroke()
  }
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + t * 0.15
    ctx.beginPath()
    ctx.arc(0, 0, dial - 4, a + 0.09, a + 1.02)
    ctx.globalAlpha = 0.4
    ctx.strokeStyle = i % 2 ? secondary : primary
    ctx.stroke()
  }
  if (pause > 0) {
    ctx.beginPath()
    ctx.arc(0, 0, dial - 4, -Math.PI / 2, TAU * pause - Math.PI / 2)
    ctx.strokeStyle = palette.activity
    ctx.globalAlpha = 1
    ctx.lineWidth = 3
    ctx.stroke()
  }
  ctx.restore()
}

function drawWaves(ctx: CanvasRenderingContext2D, r: number, t: number, { low, high }: Pulse) {
  ctx.rotate(-0.38 + Math.sin(t * 0.67) * 0.13)
  const tilt = 0.42 + Math.sin(t * 0.91) * 0.19
  const sinTilt = Math.sin(tilt)
  const cosTilt = Math.cos(tilt)
  const density = r < 19 ? 10 : r < 75 ? 34 : 58
  for (let face = -1; face <= 1; face += 2) {
    for (let j = 1; j < density; j++) {
      const lat = j / density * Math.PI
      const scale = Math.sin(lat)
      const y = Math.cos(lat)
      const weight = 0.5 + 0.5 * Math.sin(7 * lat + t * 1.4)
      ctx.lineWidth = face === 1 ? 0.75 + weight * 0.6 : 0.75
      ctx.globalAlpha = face === 1 ? 0.43 + 0.39 * weight : 0.16 + 0.1 * weight
      ctx.beginPath()
      for (let i = 0; i <= 76; i++) {
        const a = face * i / 76 * Math.PI
        const wave = (0.10 + 0.085 * low) * Math.sin(a * 3 + 3.8 * lat + t * 1.6) +
          (0.045 + 0.055 * high) * Math.cos(a * 5 - 6 * lat + t * 1.2)
        const u = (1 + wave * scale) * scale
        const x = u * Math.cos(a)
        const z = u * Math.sin(a)
        const v = y + scale * wave * Math.cos(a + lat + t * 0.5)
        const depth = 1 + (v * sinTilt + z * cosTilt) * 0.13
        ctx.lineTo(r * x * depth, r * (v * cosTilt - z * sinTilt) * depth)
      }
      ctx.stroke()
    }
  }
}

export function VoiceOrb({ speaker, meters, phase, still, working = false, testId = 'voice-orb' }: {
  speaker?: string; meters: VoiceMeters; phase: VoicePhase; still: boolean; working?: boolean; testId?: string
}): ReactElement {
  const identity = voiceIdentity(speaker)
  const canvas = useRef<HTMLCanvasElement>(null)
  const clock = useRef(0)
  const reduced = useReducedMotion()
  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const sample = makeSampler()
    const dynamic = !still && !reduced && (working || (phase !== 'ready' && phase !== 'paused'))
    let frame = 0
    let previous = 0
    let w = 0
    let h = 0
    let palette: Palette
    let signal = SILENT
    function render(now: number): void {
      if (!el || !ctx || !w || !h || document.hidden) return
      if (dynamic) frame = requestAnimationFrame(render)
      const elapsed = now - previous
      if (previous && elapsed < 32) return
      if (previous) clock.current += Math.min(elapsed, 100) / 1000
      previous = now
      const output = meters.reply?.context.state === 'running' && phase === 'speaking'
      const next = dynamic ? sample(output ? meters.reply : meters.mic) : SILENT
      const blend = next.level > signal.level ? 0.72 : 0.24
      signal = {
        level: signal.level + (next.level - signal.level) * blend,
        low: signal.low + (next.low - signal.low) * blend,
        high: signal.high + (next.high - signal.high) * blend
      }
      draw(ctx, w, h, palette, identity.shape, clock.current, signal, dynamic ? meters.pause : 0)
    }
    const refresh = (): void => {
      cancelAnimationFrame(frame)
      previous = 0
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      w = el.clientWidth
      h = el.clientHeight
      el.width = Math.round(w * ratio)
      el.height = Math.round(h * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      const css = getComputedStyle(el)
      const color = (name: string) => css.getPropertyValue('--' + name).trim()
      const glow = css.colorScheme === 'dark'
      const { hue, accent } = identity
      palette = {
        primary: 'hsl(' + hue + ' 89% ' + (glow ? '65%' : '37%') + ')',
        secondary: 'hsl(' + accent + ' 90% ' + (glow ? '64%' : '44%') + ')',
        edge: 'hsl(' + hue + ' 100% ' + (glow ? '88%' : '28%') + ')',
        surface: color('surface-0'), ink: color('text-primary'), activity: color('voice-primary') || color('info'), glow
      }
      render(performance.now())
    }
    const size = new ResizeObserver(refresh)
    size.observe(el)
    const theme = new MutationObserver(refresh)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    scheme.addEventListener('change', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      size.disconnect()
      theme.disconnect()
      scheme.removeEventListener('change', refresh)
      document.removeEventListener('visibilitychange', refresh)
      cancelAnimationFrame(frame)
    }
  }, [identity, meters, phase, reduced, still, working])
  return <canvas className="voice-orb" data-shape={identity.shape} data-testid={testId} ref={canvas} aria-hidden="true"
    data-motion={reduced || still ? 'off' : 'on'} />
}
