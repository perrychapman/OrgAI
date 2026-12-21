// Offline file-based evaluation. See docs/voice-noise.md for fixture provenance.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { createRequire, registerHooks } from 'node:module'
import { mock } from 'node:test'
import { parseArgs } from 'node:util'
import { microphoneOnset } from '../src/main/voice/activityOnset.ts'
import { sustainedLevel } from '../src/renderer/src/components/voice/voiceNoise.ts'

const require = createRequire(import.meta.url)
const { values } = parseArgs({ options: {
  fixtures: { type: 'string' }, speech: { type: 'string' }, model: { type: 'string' },
  asr: { type: 'string' }, onset: { type: 'string', default: '0.064' }, verbose: { type: 'boolean' },
  'playback-only': { type: 'boolean' }, scenario: { type: 'string' }
} })
const { fixtures, speech, model } = values
if (!fixtures || !speech) throw new Error('Supply --fixtures <noise directory> --speech <generated WAV directory>.')

const RATE = 16_000
const FRAME = 1024
const rms = samples => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
const gain = db => 10 ** (db / 20)
const scaleTo = (samples, level) => {
  const factor = level / rms(samples)
  return Float32Array.from(samples, value => value * factor)
}

function readAudio(path, limit = 10) {
  const result = spawnSync('ffmpeg', [
    '-v', 'error', '-i', path, '-t', String(limit), '-ac', '1', '-ar', String(RATE),
    '-af', 'highpass=f=80', '-f', 'f32le', '-'
  ], { maxBuffer: 2_000_000, windowsHide: true })
  if (result.status !== 0) throw new Error(`Could not decode ${path}: ${result.error ?? result.stderr}`)
  const samples = new Float32Array(result.stdout.length / 4)
  for (let i = 0; i < samples.length; i++) samples[i] = result.stdout.readFloatLE(i * 4)
  return samples
}

function trim(samples) {
  const hop = RATE / 100
  let first = 0
  let last = samples.length
  const threshold = rms(samples) * 0.16
  while (first < last && rms(samples.subarray(first, first + hop)) < threshold) first += hop
  while (last > first && rms(samples.subarray(last - hop, last)) < threshold) last -= hop
  if (first >= last) throw new Error('Speech fixture contains no measurable speech.')
  return samples.subarray(Math.max(0, first - hop * 2), Math.min(samples.length, last + hop * 2))
}

function blend(signal, noise, snr, start = RATE, offset = 0) {
  const background = new Float32Array(start + signal.length + RATE * 2)
  for (let i = 0; i < background.length; i++) background[i] = noise[(offset + i) % noise.length]
  const factor = rms(signal) * gain(-snr) / rms(background.subarray(start, start + signal.length))
  for (let i = 0; i < background.length; i++) {
    background[i] = Math.max(-1, Math.min(1, background[i] * factor + (signal[i - start] ?? 0)))
  }
  return background
}

function fixedLevel() {
  let voiced = 0
  let quiet = 0
  return frame => {
    if (sustainedLevel(frame) > .008) {
      voiced += frame.length
      quiet = 0
    } else if (voiced && (quiet += frame.length) >= RATE * 1.2) {
      voiced = quiet = 0
    }
    return voiced >= RATE * .18
  }
}

const classifiers = { RMS: fixedLevel }
if (model) {
  const { Vad } = require('sherpa-onnx-node')
  for (const threshold of [.3, .5, .65]) {
    const vad = new Vad({
      sileroVad: { model, threshold, minSpeechDuration: Number(values.onset), minSilenceDuration: .128, windowSize: 512, maxSpeechDuration: 12 },
      numThreads: 1, provider: 'cpu', sampleRate: RATE
    }, 15)
    classifiers[`Silero ${threshold}`] = () => {
      vad.reset()
      const onset = microphoneOnset()
      return frame => {
        const samples = onset(frame)
        if (!samples.length) return false
        vad.acceptWaveform(samples)
        while (!vad.isEmpty()) vad.pop()
        return vad.isDetected()
      }
    }
  }
}

const utterances = ['Daniel-0.wav', 'Heart-1.wav', 'eng2-Daniel-4.wav', 'eng2-Heart-4.wav']
  .map(file => ({ file, samples: trim(readAudio(join(speech, file))) }))
const backgrounds = [
  ['fan', 'fan-copper.ogg'], ['keyboard-A', '1-137-A-32.wav'], ['keyboard-B', '1-53501-A-32.wav'],
  ['vacuum-A', '1-100210-A-36.wav'], ['vacuum-B', '1-19840-A-36.wav'],
  ['washer-A', '1-21896-A-35.wav'], ['washer-B', '1-23996-A-35.wav'], ['piano', 'music.ogg']
].map(([name, file]) => ({ name, samples: readAudio(join(fixtures, file)) }))
const backgroundVoice = trim(readAudio(join(speech, 'Emma-2.wav')))
backgrounds.push({ name: 'TV speech proxy', samples: backgroundVoice })

const cases = []
// Device pre-roll can be digital silence before a fan becomes audible.
for (const db of [-48, -34, -28, -24]) {
  const fan = scaleTo(backgrounds[0].samples.subarray(0, RATE * 1.5), gain(db))
  for (const lead of [0, 512, 2048, 4096, RATE]) for (const offset of [0, 256]) {
    const samples = new Float32Array(lead + offset + fan.length)
    samples.set(fan, lead + offset)
    cases.push({ group: 'fan startup', title: 'fan ' + db + ' dBFS', samples })
  }
}
for (const background of backgrounds) {
  for (const db of [-44, -34, -24]) {
    cases.push({ group: 'noise only', title: `${background.name} ${db} dBFS`, samples: scaleTo(background.samples, gain(db)) })
  }
}

for (const { file, samples } of utterances) {
  for (const db of [-28, -38, -46, -52]) {
    cases.push({ group: `clean ${db} dBFS`, title: file, from: 0, until: samples.length, samples: scaleTo(samples, gain(db)) })
  }
  for (const background of backgrounds) {
    for (const snr of [15, 5, 0, -5]) {
      for (const start of [0, RATE]) {
        const group = background.name === 'TV speech proxy' ? 'competing speech' : 'speech in noise'
        cases.push({ group: `${group} ${snr} dB`, title: `${file} + ${background.name} ${start ? 'warm' : 'cold'}`,
          from: start, until: start + samples.length, samples: blend(scaleTo(samples, gain(-34)), background.samples, snr, start) })
      }
    }
  }
}

const report = new Map()
let nativeCpuMs = 0
let nativeFrames = 0
for (const test of values['playback-only'] ? [] : cases) {
  for (const [name, detector] of Object.entries(classifiers)) {
    const detect = detector()
    const detections = []
    let active = false
    for (let i = 0; i + FRAME <= test.samples.length; i += FRAME) {
      const frame = test.samples.subarray(i, i + FRAME)
      const began = performance.now()
      const next = detect(frame)
      if (name === 'Silero 0.5') {
        nativeCpuMs += performance.now() - began
        nativeFrames++
      }
      if (next && !active) detections.push(i + FRAME)
      active = next
    }
    const early = detections.some(i => test.from === undefined || i <= test.from)
    const hit = detections.find(i => i > test.from && i <= test.until)
    const key = `${test.group} / ${name}`
    const totals = report.get(key) ?? { group: test.group, detector: name, total: 0, falseEarly: 0, hits: 0, valid: 0, delays: [] }
    totals.total++
    if (early) totals.falseEarly++
    if (hit !== undefined) {
      totals.hits++
      if (!early) totals.valid++
      totals.delays.push((hit - test.from) / 16)
    }
    report.set(key, totals)
    if (values.verbose && (early || hit === undefined && test.from !== undefined)) {
      console.log(key, test.title, early ? 'false trigger' : 'miss')
    }
  }
}
if (report.size) console.table([...report.values()].map(({ delays, ...totals }) => ({ ...totals,
  medianMs: delays.sort((a, b) => a - b)[Math.floor(delays.length / 2)] ?? '—',
  p95Ms: delays[Math.ceil(delays.length * .95) - 1] ?? '—'
})))
if (nativeFrames) console.log(`Silero 0.5 averaged ${(nativeCpuMs / nativeFrames).toFixed(3)} ms of inference per 64 ms frame over ${nativeFrames} frames.`)

if (values.asr) {
  const { OfflineRecognizer } = require('sherpa-onnx-node')
  const load = file => join(values.asr, file)
  const recognizer = new OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      whisper: {
        encoder: load('tiny.en-encoder.int8.onnx'), decoder: load('tiny.en-decoder.int8.onnx'),
        language: 'en', task: 'transcribe'
      },
      tokens: load('tiny.en-tokens.txt'), numThreads: 2, provider: 'cpu', debug: false
    },
    decodingMethod: 'greedy_search'
  })
  const transcribe = samples => {
    const stream = recognizer.createStream()
    stream.acceptWaveform({ sampleRate: RATE, samples })
    recognizer.decode(stream)
    return recognizer.getResult(stream).text.trim()
  }
  const words = text => text.toLowerCase().replaceAll('’', "'").replace(/\bu\.k\./g, 'uk').match(/[a-z']+/g) ?? []
  const edits = (expected, actual) => {
    let previous = Array.from({ length: actual.length + 1 }, (_, index) => index)
    expected.forEach((word, i) => {
      const row = [i + 1]
      actual.forEach((heard, j) => row.push(Math.min(previous[j] + (word === heard ? 0 : 1), previous[j + 1] + 1, row[j] + 1)))
      previous = row
    })
    return previous.at(-1)
  }
  const expected = words("Wait, there's one more thing. The U.K. team can't ship it yet.")
  const soundtrack = ['fan', 'keyboard-A', 'vacuum-A', 'washer-A', 'piano', 'TV speech proxy']
  const texts = []
  for (const { file, samples } of utterances.slice(2)) {
    const signal = scaleTo(samples, gain(-34))
    for (const trial of [{ name: 'clean' }, ...soundtrack.flatMap(name => [15, 5, 0, -5].map(snr => ({ name, snr })))]) {
      const noise = backgrounds.find(item => item.name === trial.name)
      const input = noise ? blend(signal, noise.samples, trial.snr) : signal
      const text = transcribe(input)
      const actual = words(text)
      texts.push({ speaker: file, noise: trial.name, snr: trial.snr ?? '—', text,
        wordEdits: edits(expected, actual), expectedWords: expected.length, negation: /\b(?:can['’]t|cannot|can not)\b/i.test(text) })
    }
  }
  console.table(texts)
}

// Use the renderer's real gate under a virtual audio clock. This models echo
// leakage across a few room delays and a partial/noisy pickup after pause.
const gateUrl = new URL('../src/renderer/src/components/voice/playbackGate.ts', import.meta.url).href
const hook = registerHooks({
  resolve(specifier, context, next) {
    const local = context.parentURL === gateUrl && ['./voiceNoise', './playbackEcho'].includes(specifier)
    return next(local ? `${specifier}.ts` : specifier, context)
  }
})
const { playbackGate } = await import(gateUrl)
hook.deregister()
const detectors = ['RMS', ...(model ? ['Silero 0.5', 'Silero + reference'] : [])]
const echo = scaleTo(utterances[1].samples, gain(-30))
const fan = scaleTo(backgrounds[0].samples, gain(-39))
const tv = scaleTo(backgroundVoice, gain(-31))
const results = []
const gateTimes = []
let elapsed = 0
mock.timers.enable({ apis: ['setTimeout'] })
Object.defineProperty(performance, 'now', { configurable: true, value: () => elapsed })
try {
  for (const variant of detectors) {
    const guarded = variant === 'Silero + reference'
    const classifier = classifiers[guarded ? 'Silero 0.5' : variant]
    for (const scenario of [
      'echo only', 'colored echo', 'high latency echo', 'echo + fan', 'echo + TV',
      'echo + quiet user', 'echo + quiet user + fan', 'echo + sustained user + fan',
      'echo + short interruption', 'high latency echo + sustained user'
    ]) {
      if (values.scenario && !scenario.includes(values.scenario)) continue
      const short = scenario.includes('short')
      const user = scenario.includes('user') || short
      const longDelay = scenario.startsWith('high latency')
      const start = (longDelay ? 24 : 9) * FRAME
      const trialStarted = elapsed
      const speech = scaleTo(short ? utterances[2].samples.subarray(0, Math.floor(RATE * .45)) : utterances[2].samples,
        gain(scenario.includes('quiet') ? -43 : -33))
      let clarifiedAt
      const gate = playbackGate(error => { throw error }, 1200, true, guarded ? () => {
        clarifiedAt = elapsed
        return true
      } : undefined)
      let detect = classifier()
      let pauses = 0
      let resumes = 0
      let output = 0
      let currentEnd = 0
      let probeBegan = 0
      let pausedWhileNoConfirmedUser = 0
      let referenceChecks = 0
      let confirmedAt
      let overlapMs
      let sourceIndex = 0
      let flushAt = -Infinity
      const render = new Float32Array(97 * FRAME)
      const referenceRate = 48_000
      const reference = new Float32Array(32_768)
      gate.attach(async () => { detect = classifier(); flushAt = elapsed })
      gate.output({
        async pause() { output = 0; pauses++; probeBegan = elapsed },
        resume() { output = 1; resumes++; pausedWhileNoConfirmedUser += elapsed - probeBegan },
        reference: guarded ? () => {
          referenceChecks++
          const startAt = currentEnd * 3 - reference.length
          for (let j = 0; j < reference.length; j++) {
            const at = (startAt + j) / 3
            const index = Math.floor(at)
            const fraction = at - index
            reference[j] = (render[index] ?? 0) * (1 - fraction) + (render[index + 1] ?? 0) * fraction
          }
          return { samples: reference, sampleRate: referenceRate }
        } : undefined
      })
      output = 1
      let speaker = 0
      for (let i = 0; i + FRAME < render.length; i += FRAME) {
        for (let j = i; j < i + FRAME; j++) {
          render[j] = echo[sourceIndex % echo.length] * output
          if (output) sourceIndex++
        }
        currentEnd = i + FRAME
        const frame = Float32Array.from({ length: FRAME }, (_, offset) => {
          const j = i + offset
          const primaryDelay = longDelay ? 8192 : 768
          const reflectedDelay = longDelay ? 8416 : 2816
          const leaked = (render[j - primaryDelay] ?? 0) * .65 + (render[j - reflectedDelay] ?? 0) * .15
          // Give the colored room a fractional direct delay, softened high
          // frequencies, and a weak third reflection beyond the first two.
          speaker = .8 * leaked + .2 * speaker
          const leakage = scenario === 'colored echo'
            ? .75 * speaker + .25 * (render[j - primaryDelay - 1] ?? 0) * .65 + (render[j - 1497] ?? 0) * .035
            : leaked
          const near = user ? (speech[j - start] ?? 0) : 0
          const background = (scenario.includes('fan') ? fan[j % fan.length] : 0) + (scenario.includes('TV') ? tv[j % tv.length] : 0)
          return leakage + near + background
        })
        elapsed += 64
        mock.timers.tick(64)
        // The pause, the decay delay and the flush each advance their promise.
        for (let turn = 0; turn < 4; turn++) await Promise.resolve()
        const active = variant === 'RMS' ? undefined : detect(frame)
        const measured = process.hrtime.bigint()
        const result = gate.filter(frame, active)
        if (guarded) gateTimes.push(Number(process.hrtime.bigint() - measured) / 1e6)
        // Let pause() settle before the next capture frame arrives.
        for (let turn = 0; turn < 4; turn++) await Promise.resolve()
        if (values.verbose && guarded && scenario === 'echo only' && probeBegan === elapsed) {
          console.log('echo-only probe at', elapsed - trialStarted, 'frame RMS', rms(frame), 'prior reference checks', referenceChecks)
        }
        if (values.verbose && guarded && short && i >= start && i < start + RATE) {
          console.log('short-interruption frame', (i + FRAME - start) / 16, 'ms', {
            level: rms(frame).toFixed(4),
            nearEnd: i - start < speech.length ? rms(speech.subarray(i - start, i + FRAME - start)).toFixed(4) : '0.0000',
            active, paused: !output, flushed: probeBegan > 0 && flushAt >= probeBegan
          })
        }
        if (clarifiedAt !== undefined) break
        if (!result.length) continue
        confirmedAt = (i + FRAME - start) / 16
        const overlap = gate.takeOverlap()
        overlapMs = overlap?.reduce((total, part) => total + part.length / 16, 0) ?? 'uncertain'
        break
      }
      const falseAccept = confirmedAt !== undefined && (!user || confirmedAt <= 0)
      if (!output && clarifiedAt === undefined && (confirmedAt === undefined || falseAccept)) pausedWhileNoConfirmedUser += elapsed - probeBegan
      results.push({ detector: variant, scenario, pauses, resumes, unconfirmedPauseMs: pausedWhileNoConfirmedUser,
        falseAccept, confirmedMsAfterUserOnset: user ? confirmedAt ?? '—' : '—', overlapMs: overlapMs ?? '—',
        clarificationMsAfterUserOnset: clarifiedAt === undefined ? '—' : user ? clarifiedAt - trialStarted - start / 16 : 'false prompt',
        referenceChecks: guarded ? referenceChecks : '—' })
      // Invalidate any outstanding probe before advancing beyond the trial.
      gate.output({ pause: async () => {}, resume() {} })
      elapsed += 3000
      mock.timers.tick(3000)
      for (let turn = 0; turn < 4; turn++) await Promise.resolve()
    }
  }
} finally {
  mock.timers.reset()
  delete performance.now
}
console.table(results)
if (gateTimes.length) {
  gateTimes.sort((a, b) => a - b)
  console.log(`Reference gate duration over ${gateTimes.length} frames (including snapshot) p50 ${gateTimes[Math.floor(gateTimes.length * .5)].toFixed(3)} ms, p95 ${gateTimes[Math.floor(gateTimes.length * .95)].toFixed(3)} ms, max ${gateTimes.at(-1).toFixed(3)} ms.`)
}
