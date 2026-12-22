import type { VoiceIdentity } from './voiceIdentity'
import type { Pulse } from './voiceSignal'

const TAU = Math.PI * 2

/** Project a family of curves in the same coordinate system as the voice
 * meter. The profile owns the silhouette. Low and high bands drive different
 * parts of the geometry even when their combined amplitude is the same. */
export function drawLayers(ctx: CanvasRenderingContext2D, shape: Exclude<VoiceIdentity['shape'], 'waves'>,
  r: number, t: number, { low, high, level }: Pulse, edge: string, dark: boolean) {
  const tiny = r < 19
  const count = tiny ? 9 : r < 50 ? 19 : 38
  const steps = tiny ? 48 : 128
  const width = tiny ? .8 : r < 50 ? .86 : 1.12
  const line = (x: number, y: number) => ctx.lineTo(x * r, y * r)
  const stroke = (weight: number, thickness = 1) => {
    ctx.globalAlpha = Math.min(1, weight * (dark ? 1 : 1.14))
    ctx.lineWidth = width * thickness
    ctx.stroke()
  }
  const bead = (x: number, y: number, size: number) => {
    ctx.beginPath()
    ctx.arc(x * r, y * r, Math.max(1, size * r), 0, TAU)
    ctx.fillStyle = edge
    ctx.globalAlpha = .98
    ctx.fill()
  }
  ctx.rotate(Math.sin(t * .48) * .11)
  switch (shape) {
    case 'orbits': {
      // A gyroscope. Each set of tracks has its own orbiting point.
      ctx.rotate(.12 * t)
      for (let axis = 0; axis < 3; axis++) {
        ctx.rotate(TAU / 3)
        const b = .37 + .08 * Math.sin(t * .95 + axis) + low * .12
        const tracks = tiny ? 3 : Math.round(count * .38)
        for (let j = 0; j < tracks; j++) {
          const s = j / (tracks - 1)
          ctx.beginPath()
          ctx.ellipse(0, 0, r * (.79 + s * .23), r * (b + .15 * s), s * .22, 0, TAU)
          stroke(.3 + .4 * s)
        }
        const a = t * (1 + axis * .11) + axis * 1.7 + .25 * high
        ctx.save()
        ctx.rotate(.22)
        bead(Math.cos(a) * 1.02, Math.sin(a) * (b + .15), .037 + level * .024)
        ctx.restore()
      }
      bead(0, 0, .075 + .06 * high)
      return
    }
    case 'spiral': {
      // Two opposing fans of curved fibres wind into a small central eye.
      ctx.rotate(-t * .27)
      for (let wing = 0; wing < 2; wing++) {
        ctx.rotate(Math.PI)
        const strands = tiny ? 6 : Math.round(count * .63)
        for (let j = 0; j < strands; j++) {
          const s = j / strands
          ctx.beginPath()
          for (let i = 0; i <= steps; i++) {
            const u = i / steps
            const a = 5.1 * u + s * (2.1 + .34 * low) + .14 * Math.sin(t + s * TAU)
            const d = .095 + (.86 + .058 * Math.cos(a * 3 + 2 * t + s * 2) * (.6 + high)) * u ** .8
            line(d * Math.cos(a), d * Math.sin(a))
          }
          stroke(.16 + .4 * Math.sin(s * Math.PI), 1.03)
        }
      }
      return
    }
    case 'helix': {
      ctx.rotate(.48)
      for (let j = 0; j <= count; j++) {
        const v = 2 * j / count - 1
        const a = 4.4 * v + .65 * t + .35 * high
        const spread = Math.sqrt(1 - v * v) * (.76 + .07 * low)
        ctx.beginPath()
        ctx.ellipse(0, r * v * .77, r * spread, r * spread * (.12 + .18 * high), a, 0, TAU)
        stroke(.48 + .26 * Math.cos(2 * a))
      }
      return
    }
    case 'eclipse': {
      ctx.rotate(-.6)
      for (let j = 0; j <= count; j++) {
        const s = j / count
        const d = .84 - .46 * s
        ctx.beginPath()
        ctx.arc(r * s * (.32 + .07 * low), r * s * .18 * Math.sin(t), d * r, 0, TAU)
        stroke(.24 + .5 * Math.cos(s * 6 - t) ** 2)
      }
      for (let j = 0; j < (tiny ? 2 : 10); j++) {
        ctx.beginPath()
        ctx.ellipse(0, 0, r * (1.04 + .009 * j), r * (.21 + .018 * j + .15 * high), 0, 0, TAU)
        stroke(.63)
      }
      return
    }
    default: break
  }

  // Closed contours with a distinct outline at rest and at menu-icon size.
  if (shape === 'braid') ctx.rotate(-.19 + t * .12)
  if (shape === 'bloom') ctx.rotate(.15 + t * .15)
  if (shape === 'contours') ctx.rotate(.34)
  const resolution = shape === 'facets' ? 6 : steps
  for (let j = 0; j < count; j++) {
    const s = j / (count - 1)
    const k = .14 + .86 * s
    ctx.beginPath()
    for (let i = 0; i <= resolution; i++) {
      const a = i / resolution * TAU
      switch (shape) {
        case 'contours': {
          const offset = (1 - s) * (.26 + .09 * Math.sin(.65 * t))
          const d = k * (.89 + (.095 + low * .058) * Math.sin(3 * a - 3 * s + .65 * t) +
            (.045 + high * .04) * Math.cos(6 * a + 2 * s - .54 * t))
          line(d * Math.cos(a) - offset, d * Math.sin(a) + .55 * offset)
          break
        }
        case 'braid': {
          const b = a + (s - .5) * (.5 + low * .16)
          const d = .32 + .05 * Math.sin(s * Math.PI * 2 + a * 3 - t) + high * .015
          line(d * (Math.sin(a) + 2 * Math.sin(2 * b)), d * (Math.cos(a) - 2 * Math.cos(2 * b)))
          break
        }
        case 'bloom': {
          const b = a + s * .54
          const petals = Math.cos(5 * a + Math.sin(t) * .48)
          const d = k ** .71 * (.81 + (.2 + .07 * low) * petals + (.045 + .05 * high) * Math.cos(10 * a + t))
          line(d * Math.cos(b), d * Math.sin(b))
          break
        }
        case 'facets': {
          const b = a + .34 * t + Math.PI / 6 + s * (1.05 + .23 * low)
          const d = .38 + .62 * s + high * .034 * Math.sin(s * 16)
          line(d * Math.cos(b), d * Math.sin(b))
          break
        }
        case 'heart': {
          const beat = k * (1 + low * .08 + .025 * Math.sin(s * 10 - t * 2))
          const x = Math.sin(a) ** 3
          const y = (13 * Math.cos(a) - 5 * Math.cos(a * 2) - 2 * Math.cos(a * 3) - Math.cos(a * 4)) / 16
          line(x * beat, (-y - .16 + high * .065 * Math.sin(a * 5 + t)) * beat)
          break
        }
      }
    }
    ctx.closePath()
    const amplitude = .28 + .52 * (.5 + .5 * Math.sin(13 * s - t))
    stroke(shape === 'braid' ? amplitude * .72 : amplitude, j === count - 1 ? 1.48 : 1)
  }
}
