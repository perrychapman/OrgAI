import type { CSSProperties } from 'react'

// A name keeps the same visual signature across the local and Studio engines.
// The phase ring is separate so a change in activity never changes the speaker.
const portraits = {
  Jasper:   { shape: 'contours', hue: 38, accent: 13 },
  Aiden:    { shape: 'orbits', hue: 221, accent: 192 },
  Daniel:   { shape: 'waves', hue: 189, accent: 239 },
  Eva:      { shape: 'bloom', hue: 9, accent: 337 },
  Sohee:    { shape: 'spiral', hue: 157, accent: 181 },
  Isabella: { shape: 'braid', hue: 265, accent: 318 },
  Michael:  { shape: 'facets', hue: 46, accent: 24 },
  Puck:     { shape: 'helix', hue: 110, accent: 169 },
  Heart:    { shape: 'heart', hue: 345, accent: 15 },
  Bella:    { shape: 'eclipse', hue: 304, accent: 252 }
} as const

export type VoiceIdentity = typeof portraits[keyof typeof portraits]

// Older offline collections are mutually exclusive with the two current
// ones. Assign their visible speakers distinct shapes within each collection.
const classic = new Map<string, VoiceIdentity>([
  ['Arthur', portraits.Daniel], ['Ivy', portraits.Eva], ['Nora', portraits.Isabella],
  ['Miles', portraits.Jasper], ['Lewis', portraits.Sohee], ['George', portraits.Jasper],
  ['American Female', portraits.Daniel], ['Sarah', portraits.Eva], ['Emma', portraits.Aiden],
  ['Nicole', portraits.Heart], ['Sky', portraits.Bella], ['Adam', portraits.Puck]
])

export function voiceName(speaker?: string): string {
  return speaker?.replace(/^Pocket · /, '').split(' · ')[0].trim() || 'Assistant'
}

export function voiceIdentity(speaker?: string): VoiceIdentity {
  const name = voiceName(speaker)
  if (Object.hasOwn(portraits, name)) return portraits[name as keyof typeof portraits]
  return classic.get(name) ?? portraits.Daniel
}

export function speakerStyle(speaker?: string): CSSProperties {
  const { hue, accent } = voiceIdentity(speaker)
  return {
    '--speaker-tone': 'hsl(' + hue + ' 83% 56%)',
    '--speaker-accent': 'hsl(' + accent + ' 85% 56%)'
  } as CSSProperties
}

/** A single active phrase, never an additional trigger. */
export function voiceAddress(speaker: string | undefined, prefs: { requireAddress?: boolean; fixedAddress?: boolean }) {
  return prefs.requireAddress && prefs.fixedAddress ? 'Voice Assistant' : voiceName(speaker)
}
