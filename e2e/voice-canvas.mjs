// Uses the real run bridge with a mock adapter, real AudioWorklet and synthetic audio.
// No microphone, model downloads, credentials or paid requests.
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { check, cleanup, createProject, findProject, finish, launch, makeFixtureRepo, setReduceMotion, setThemeAndWait,
  setWindowSize, sleep, t, TMP } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const name = 'Release readiness'
const base = mkdtempSync(join(TMP, 'orgai-voice-canvas-'))
const repo = join(base, 'repo')
makeFixtureRepo('voice', { at: repo })
const { app, page, shot } = await launch({ shotPrefix: 'voice-canvas', fakeMedia: true })
const voice = id => page.getByTestId('voice-' + id)
const phase = value => page.locator('[data-testid="voice-turn"][data-phase="' + value + '"]')
const listen = () => phase('listening').waitFor()
const captured = () => page.evaluate(() => window.testTrack?.readyState)
const pause = () => page.evaluate(() => { window.testGain.gain.value = 0 })
const speak = async text => {
  await app.evaluate((_, words) => { globalThis.fixture.words = words }, text)
  await page.evaluate(() => { window.testGain.gain.value = 0.075 })
  await phase('hearing').filter({ hasText: text }).waitFor()
  await pause()
}
const report = () => app.evaluate(() => globalThis.fixture)
page.setDefaultTimeout(t(16000))
try {
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    // The test signal must reach the analyser, never the user's speakers.
    BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true)
    const fixture = globalThis.fixture = { words: '', spoken: [], armed: 0, cancelled: 0 }
    const mock = (operation, handler) => {
      ipcMain.removeHandler('voice:' + operation)
      ipcMain.handle('voice:' + operation, handler)
    }
    mock('status', () => ({ phase: 'ready', progress: 1, bundled: true, speakers: [
      { id: 200, name: 'Arthur · British' }, { id: 201, name: 'Ivy · British' },
      { id: 202, name: 'Nora · American' }, { id: 203, name: 'Miles · American' }
    ] }))
    mock('arm', () => { fixture.armed++ })
    mock('cancel', () => { fixture.cancelled++ })
    mock('transcribe', (_, pcm) => {
      if (fixture.rolling && pcm.length >= 191000) {
        const first = fixture.words
        fixture.words = 'A different part needs detailed documentation and a separate testing plan'
        fixture.rolling = false
        return first
      }
      if (fixture.complete && pcm.subarray(-1600).every(value => Math.abs(value) < 0.002)) {
        if (++fixture.finalCalls === 2) return fixture.complete
      }
      return fixture.words
    })
    mock('speak', (_, request) => {
      fixture.spoken.push(request)
      return { samples: Float32Array.from({ length: 96000 }, (_, i) => 0.08 * Math.sin(i * 0.2)), sampleRate: 24000 }
    })
  })
  await page.evaluate(() => {
    document.hasFocus = () => true
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    window.dispatchEvent(new Event('focus'))
    const ctx = new AudioContext()
    const sample = AnalyserNode.prototype.getFloatTimeDomainData
    window.measured = { input: 0, output: 0 }
    AnalyserNode.prototype.getFloatTimeDomainData = function (data) {
      sample.call(this, data)
      const target = this.context.sampleRate === 16000 ? 'input' : 'output'
      window.measured[target] = Math.max(window.measured[target], Math.max(...data))
    }
    navigator.mediaDevices.getUserMedia = async request => {
      if (request.video !== false || !request.audio.echoCancellation || !request.audio.noiseSuppression) throw Error('Unexpected device constraints')
      if (window.delayCapture) await new Promise(resolve => { window.grantCapture = resolve })
      await ctx.resume()
      const destination = ctx.createMediaStreamDestination()
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      gain.gain.value = 0
      oscillator.connect(gain).connect(destination)
      oscillator.start()
      window.testTrack = destination.stream.getAudioTracks()[0]
      window.testGain = gain
      return destination.stream
    }
  })
  await createProject(page, { mode: 'existing', path: repo, name })
  const project = await findProject(page, name)
  await page.getByRole('tablist', { name: 'Project sections' }).getByRole('tab', { name: 'Live', exact: true }).click()
  await page.locator('.new-run').waitFor()
  await page.locator('.composer textarea').fill('Check the release plan [mock:staffing]')
  await page.locator('.composer .btn.primary').click()
  await page.getByTestId('canvas-drawer').waitFor()
  await page.waitForFunction(async id => (await window.orgai.runs.list(id))[0]?.status === 'idle', project.id)
  const runId = await page.evaluate(async id => (await window.orgai.runs.list(id))[0].id, project.id)
  const turns = () => page.evaluate(async id => (await window.orgai.runs.get(id)).transcript.filter(line =>
    line.agentId === 'root' && line.block.kind === 'user' && !line.source).map(line => line.block.text), runId)
  const initial = await turns()
  await setWindowSize(app, page, 1280, 800)
  await setThemeAndWait(page, 'dark')
  await page.getByTestId('canvas-style-button').click()
  await voice('canvas-open').click()
  await voice('canvas').waitFor()
  check((await report()).armed === 0 && !await captured(), 'Opening the canvas is silent and never arms capture')
  check(await voice('turn-start').evaluate(el => el === document.activeElement), 'Keyboard focus lands on explicit Start')
  check(await voice('read-typed').getAttribute('aria-checked') === 'false' &&
    (await voice('progress').innerText()).includes('2 of 2 steps done'), 'An existing run opens with progress visible and automatic speech off')
  await voice('recap').press('Enter')
  await phase('speaking').filter({ hasText: /Both steps are done/ }).waitFor()
  check(await voice('stop-sample').evaluate(el => el === document.activeElement), 'Keyboard focus follows the playback control')
  check(!(await report()).armed && !await captured() && (await turns()).length === initial.length,
    'Keyboard catch-up reads the plan and latest answer with no microphone or provider turn')
  await voice('stop-sample').click()
  await voice('turn-start').waitFor()
  await page.waitForFunction(() => document.activeElement?.dataset.testid === 'voice-recap')
  await shot('run-ready')
  if (process.env.ORGAI_VOICE_LAYOUT === '1') {
    // The production window has a desktop minimum. Stress the same stage below it in this isolated mock window.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(320, 420))
    for (const [width, height] of [[320, 750], [375, 812], [768, 1024], [1024, 640], [1280, 800]]) {
      await setWindowSize(app, page, width, height, 200)
      for (const theme of ['light', 'dark']) {
        await setThemeAndWait(page, theme, 200)
        const geometry = await voice('canvas').evaluate(el => {
          const rect = el.getBoundingClientRect()
          const primary = el.querySelector('[data-testid=voice-turn-start]').getBoundingClientRect()
          return { viewport: [innerWidth, innerHeight], stage: [rect.width, rect.height], scroll: el.scrollWidth - el.clientWidth,
            fits: primary.left >= rect.left && primary.right <= rect.right && primary.top >= rect.top && primary.bottom <= rect.bottom }
        })
        console.log('Layout', theme, JSON.stringify(geometry))
        check(geometry.scroll < 2 && geometry.fits, 'Canvas fits at ' + width + ' in ' + theme, JSON.stringify(geometry))
        await shot('run-' + theme + '-' + width)
      }
    }
  }
  await voice('canvas-settings').click()
  check(await voice('delivery').locator('input:checked').inputValue() === 'expressive', 'A new built-in voice profile defaults to expressive delivery')
  await voice('speaker').click()
  await voice('option-202').click()
  await voice('nav-conversation').click()
  await voice('greeting').click()
  await voice('pause').selectOption('800')
  await page.keyboard.press('Escape')
  await voice('turn').filter({ hasText: 'Nora' }).waitFor()
  await voice('turn-start').press('Enter')
  await listen()
  check(await captured() === 'live', 'Explicit start opens the synthetic audio track')
  await voice('canvas-toggle').click()
  await page.locator('.composer .voice-turn').waitFor()
  check(await captured() === 'live' && (await report()).armed === 1, 'Returning to the team keeps the same live conversation')
  await shot('compact')
  await voice('canvas-toggle').click()
  await voice('orb').waitFor()
  await voice('motion').click()
  const still = await voice('orb').evaluate(async canvas => {
    const before = canvas.toDataURL()
    await new Promise(resolve => setTimeout(resolve, 220))
    return before.length > 2000 && canvas.toDataURL() === before
  })
  check(still, 'Pausing motion holds the rendered sphere without pausing audio')
  await voice('motion').click()
  await setReduceMotion(page, 'on')
  await page.locator('[data-testid=voice-orb][data-motion=off]').waitFor()
  check(!await voice('motion').count(), 'The app motion preference overrides animation')
  await setReduceMotion(page, 'off')
  await page.locator('[data-testid=voice-orb][data-motion=on]').waitFor()
  await speak('Nora, status.')
  await phase('speaking').waitFor()
  await page.waitForFunction(() => window.measured.output > 0.01)
  const status = await report()
  check(status.spoken.at(-1).text.includes('2 of 2 steps') && status.spoken.at(-1).speaker === 202,
    'Spoken status uses the current plan and the selected voice', JSON.stringify(status.spoken.at(-1)))
  check(await page.evaluate(() => window.measured.input > 0.01 && window.measured.output > 0.01),
    'The canvas sampled nonzero microphone and playback signals')
  await shot('spoken-status')
  await voice('skip').click()
  await listen()
  await voice('repeat').click()
  await phase('speaking').waitFor()
  check((await report()).spoken.at(-1).text.includes('Both steps are done') && (await turns()).length === initial.length,
    'Repeat reads the root reply and neither local action bills a turn')
  await voice('mute').click()
  await listen()
  await sleep(450)
  await speak('Tell me what changed in the release')
  await page.waitForFunction(async id => (await window.orgai.runs.get(id)).transcript
    .some(e => e.block.kind === 'user' && e.block.text === 'Tell me what changed in the release'), runId)
  await listen()
  const sent = await turns()
  check(sent.length === initial.length + 1 && sent.at(-1) === 'Tell me what changed in the release',
    'A pause sends exactly one message to the original work run')
  check((await report()).spoken.length === status.spoken.length + 1, 'Muted replies still appear as text without speech')
  await voice('mute').click()
  await voice('pause-mic').click()
  await phase('paused').waitFor()
  check(await captured() === 'ended', 'Pause closes the mic track before offering Resume')
  await shot('paused')
  await voice('turn-start').click()
  await listen()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await voice('turn').waitFor({ state: 'hidden' })
  check(await captured() === 'ended', 'A focus change stops capture and returns to the run')
  await voice('conversation').click()
  await voice('turn-start').click()
  await listen()
  await speak('Nora—stop listening.')
  await voice('turn').waitFor({ state: 'hidden' })
  check(await captured() === 'ended' && (await turns()).length === sent.length, 'Spoken stop stays local and releases capture')
  await voice('conversation').click()
  await voice('turn-start').click()
  await listen()
  await page.locator('.composer textarea').fill('Keep this draft')
  await voice('turn').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.testTrack.readyState === 'ended')
  check(await page.locator('.composer textarea').inputValue() === 'Keep this draft', 'Typing ends voice and preserves the draft')
  await page.locator('.composer textarea').fill('')
  check(!await voice('turn').count(), 'Clearing a draft never reopens a previous session')
  await voice('conversation').click()
  await voice('turn-start').click()
  await listen()
  await app.evaluate(() => { globalThis.fixture.words = 'Keep my unfinished thought' })
  await page.evaluate(() => { window.testGain.gain.value = 0.075 })
  await phase('hearing').filter({ hasText: 'Keep my unfinished thought' }).waitFor()
  await voice('pause-mic').click()
  await page.waitForFunction(() => document.querySelector('.composer textarea').value === 'Keep my unfinished thought')
  check(await captured() === 'ended' && (await turns()).length === sent.length, 'Pausing mid-utterance recovers the caption for review without sending')
  await page.locator('.composer textarea').fill('')
  await page.evaluate(() => { window.delayCapture = true })
  await voice('conversation').click()
  await voice('turn-start').click()
  await page.waitForFunction(() => !!window.grantCapture)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await voice('turn-start').waitFor()
  await sleep(180)
  check(await voice('turn-start').getAttribute('aria-disabled') === 'true', 'A late device grant cannot race a new capture')
  await page.evaluate(() => { window.delayCapture = false; window.grantCapture() })
  await voice('turn').waitFor({ state: 'hidden' })
  check(await captured() === 'ended', 'The late track was immediately released')
  await voice('conversation').click()
  await voice('turn-start').click()
  await listen()
  await speak('Mute replies.')
  await voice('mute').and(page.getByRole('button', { name: 'Turn on spoken replies' })).waitFor()
  await speak('Unmute replies.')
  await voice('mute').and(page.getByRole('button', { name: 'Mute spoken replies' })).waitFor()
  check((await turns()).length === sent.length, 'The spoken mute controls never submit messages')
  await speak('Quiet updates.')
  await phase('speaking').filter({ hasText: /save the updates/ }).waitFor()
  await listen()
  await sleep(400)
  await speak('Resume updates.')
  await phase('speaking').filter({ hasText: /keep you posted/ }).waitFor()
  await listen()
  check((await turns()).length === sent.length, 'Progress preferences can be changed by voice without a provider request')
  const push = event => app.evaluate(({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0].webContents.send('runs:event', event), event)
  const beforeCard = (await report()).armed
  await page.evaluate(() => { window.beforeCard = window.testTrack })
  await push({ type: 'question.request', runId, question: {
    id: 'q_voice', runId, agentId: 'root', question: 'Which build should we inspect?', allowMultiple: false,
    allowFreeText: false, createdAt: Date.now(), options: [{ label: 'Current' }, { label: 'Previous' }]
  } })
  await phase('speaking').filter({ hasText: /question for you/ }).waitFor()
  check((await report()).spoken.at(-1).text.includes('question for you') && !(await report()).spoken.at(-1).text.includes('Which build'),
    'The user hears an attention cue without reading private decision content')
  await push({ type: 'permission.request', runId, request: {
    id: 'p_voice', runId, agentId: 'root', toolName: 'Read', input: { file_path: 'private.txt' },
    summary: 'Read the private document', createdAt: Date.now()
  } })
  await push({ type: 'question.resolved', runId, questionId: 'q_voice', answer: { selected: [] }, cancelled: true })
  await phase('speaking').filter({ hasText: /need your approval/i }).waitFor()
  await phase('decision').waitFor()
  check(await captured() === 'live' && (await report()).armed === beforeCard && !(await report()).spoken.at(-1).text.includes('private'),
    'Removing one of two cards keeps the original microphone and the remaining approval private')
  await shot('approval')
  await sleep(420)
  await app.evaluate(() => { globalThis.fixture.words = 'Yes, approve it.' })
  await page.evaluate(() => { window.testGain.gain.value = .075 })
  await phase('hearing').waitFor()
  await pause()
  await phase('decision').waitFor()
  check((await turns()).length === sent.length && !await page.locator('.composer textarea').inputValue() &&
    await page.getByTestId('decisions').count() > 0, 'Spoken assent neither approves a card nor queues a request or draft')
  await app.evaluate(() => { globalThis.fixture.words = 'This must never carry over.' })
  await page.evaluate(() => { window.testGain.gain.value = .075 })
  await phase('hearing').waitFor()
  await push({ type: 'permission.resolved', runId, requestId: 'p_voice', cancelled: true })
  await sleep(470)
  await pause()
  // This is a hesitation within the card-side answer, shorter than the
  // selected 800 ms turn boundary. The second clause must also be dropped.
  await sleep(480)
  check(await phase('settling').isVisible(), 'A short hesitation after a decision is not the end of a turn')
  await page.evaluate(() => { window.testGain.gain.value = .075 })
  await sleep(1150)
  await pause()
  await listen()
  await sleep(1250)
  check(await page.evaluate(() => window.beforeCard === window.testTrack && window.testTrack.readyState === 'live') &&
    (await report()).armed === beforeCard && (await turns()).length === sent.length,
    'Resolution resumes the same voice session without sending speech that crossed the decision')
  await voice('repeat').click()
  await phase('speaking').waitFor()
  await app.evaluate(() => {
    globalThis.fixture.finalCalls = 0
    globalThis.fixture.complete = 'Do not change the release notes.'
  })
  const armedBefore = (await report()).armed
  const awaitingRepeat = () => phase('clarifying').waitFor()
  const asking = () => phase('speaking').and(page.locator('[data-clarifying=true]')).waitFor()
  await speak('Change the release notes.')
  await asking()
  const prompt = (await report()).spoken.at(-1)
  check(await captured() === 'live' && (await turns()).length === sent.length &&
    await page.locator('.composer textarea').inputValue() === '' && prompt.speaker === 202 &&
    /say that again/i.test(prompt.text) && !/release notes/i.test(prompt.text),
    'A disputed negation prompts a local question in the selected voice without reading, sending or drafting either version')
  await shot('verbal-question')
  await app.evaluate(() => { globalThis.fixture.complete = undefined })
  await awaitingRepeat()
  await shot('clarifying')
  await sleep(380)
  await speak('Yes, do it.')
  await asking()
  check((await turns()).length === sent.length, 'An acknowledgement cannot approve an uncertain instruction')
  const asked = (await report()).spoken
  await speak(asked.at(-1).text)
  await awaitingRepeat()
  check((await report()).spoken.length === asked.length && (await turns()).length === sent.length,
    'Echo of the question neither sends nor starts a speech loop')
  await sleep(420)
  const correction = 'Leave the release notes alone and check only the tests.'
  await speak(correction)
  await page.waitForFunction(async ([id, text]) => (await window.orgai.runs.get(id)).transcript
    .some(e => e.block.kind === 'user' && e.block.text === text), [runId, correction])
  await listen()
  const clarified = await turns()
  check(clarified.length === sent.length + 1 && clarified.at(-1) === correction &&
    await captured() === 'live' && (await report()).armed === armedBefore && !await page.locator('.composer textarea').inputValue(),
    'Only the clarified request reaches the original run once, without a click or another microphone grant')
  if (process.env.ORGAI_VOICE_LAYOUT === '1') {
    // An onset during the gap after the last clip must not silently drop initial words.
    await voice('repeat').click()
    await phase('speaking').waitFor()
    await app.evaluate(() => { globalThis.fixture.words = 'Check the next release' })
    await voice('turn').evaluate(el => {
      const observer = new MutationObserver(() => {
        if (el.dataset.phase !== 'listening') return
        observer.disconnect()
        window.testGain.gain.value = 0.075
      })
      observer.observe(el, { attributes: true, attributeFilter: ['data-phase'] })
    })
    await phase('hearing').filter({ hasText: 'Check the next release' }).waitFor()
    await pause()
    await awaitingRepeat()
    check((await turns()).length === clarified.length && await captured() === 'live' && !await page.locator('.composer textarea').inputValue(),
      'Speech across speaker decay asks for clarification and leaves the mic live')
    await sleep(420)
    await speak('Never mind.')
    await listen()
    check((await turns()).length === clarified.length, 'Never mind drops the interruption without touching the run')
    // A second, novel 12-second block cannot turn an uncertain first block into a clean send.
    await voice('repeat').click()
    await phase('speaking').waitFor()
    await app.evaluate((_, words) => {
      globalThis.fixture.words = words
      globalThis.fixture.rolling = true
    }, correction)
    await page.evaluate(() => { window.testGain.gain.value = 0.075 })
    await phase('hearing').filter({ hasText: 'A different part' }).waitFor({ timeout: t(30000) })
    await pause()
    await asking()
    check((await turns()).length === clarified.length && !await page.locator('.composer textarea').inputValue(),
      'An echo-like first block keeps the entire multi-block utterance out of the provider and composer')
    await push({ type: 'question.request', runId, question: {
      id: 'q_clarify', runId, agentId: 'root', question: 'Can I proceed?', allowMultiple: false,
      allowFreeText: false, createdAt: Date.now(), options: [{ label: 'Yes' }, { label: 'No' }]
    } })
    await phase('speaking').filter({ hasText: /question for you/ }).waitFor()
    await phase('decision').waitFor()
    check((await captured()) === 'live' && (await turns()).length === clarified.length,
      'A real decision interrupts local clarification and leaves the session active')
    await app.evaluate(() => {
      globalThis.fixture.words = 'An answer meant only for the card.'
      globalThis.fixture.rolling = true
    })
    await page.evaluate(() => { window.testGain.gain.value = .075 })
    await phase('hearing').waitFor()
    for (let i = 0; i < 80 && (await report()).rolling; i++) await sleep(250)
    check(!(await report()).rolling, 'A full speech segment was decoded while the card was visible')
    await voice('turn-stop').click()
    await voice('turn').waitFor({ state: 'hidden' })
    await pause()
    await push({ type: 'question.resolved', runId, questionId: 'q_clarify', answer: { selected: [] }, cancelled: true })
    await sleep(350)
    check(await captured() === 'ended' && !(await voice('turn').count()) &&
      !await page.locator('.composer textarea').inputValue() && (await turns()).length === clarified.length,
      'Stopping during a card never restores its speech as a draft or restarts the mic on resolution')
  } else {
    await voice('turn-stop').click()
    await voice('turn').waitFor({ state: 'hidden' })
  }
  // Replay desktop events for a long turn without changing the provider or
  // touching the real run record. Re-enter it with the microphone off first.
  const leadText = (id, text) => push({ type: 'transcript', runId, entry: {
    id, at: Date.now(), agentId: 'root', block: { kind: 'text', text }
  } })
  await push({ type: 'run.status', runId, status: 'running' })
  // These are real renderer events in the disposable mock window. A refused
  // close can be a successful transport call. Preserve its outcome and detail.
  async function closeReceipt(id, content, isError = false) {
    const append = block => push({ type: 'transcript', runId, entry: {
      id: id + block.kind, agentId: 'root', at: Date.now(), block
    } })
    await append({ kind: 'tool_use', id, name: 'mcp__orgai__complete_plan', input: { summary: 'Check deliveries' } })
    await append({ kind: 'tool_result', toolUseId: id, content, isError })
  }
  await closeReceipt('paused-plan', 'WAITING Plan still active. s1.1 running. Continue independent work or end this turn.')
  await closeReceipt('changed-plan', 'RECHECK Plan still active. Check the latest supplier response. Then complete the plan.')
  await closeReceipt('failed-plan', 'The connection was interrupted. Open the plan and try again.', true)
  const activities = page.locator('.live-stream summary.stream-tool-line')
  await activities.filter({ hasText:'Waiting for reports' }).last().waitFor()
  await activities.filter({ hasText:'Plan needs review' }).last().waitFor()
  const failure = activities.filter({ hasText:'Plan completion request' }).filter({ hasText:'Failed' }).last()
  await failure.waitFor()
  check(!/Plan marked complete|Give the user|independent work/.test((await activities.allTextContents()).slice(-3).join(' ')),
    'Pending, changed and failed close requests do not announce a completed plan or expose control instructions')
  await failure.focus()
  await failure.press('Enter')
  check(await failure.evaluate(el => el.parentElement.open && el.parentElement.querySelector('pre.is-failed')?.textContent.includes('try again')),
    'Failure details remain available by keyboard')
  await failure.press('Space')
  await failure.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  check(await failure.evaluate(el => {
    const list = el.closest('.live-stream').getBoundingClientRect()
    const row = el.getBoundingClientRect()
    return !el.parentElement.open && document.activeElement === el && row.top >= list.top && row.bottom <= list.bottom
  }), 'Closing a failure keeps keyboard focus on the visible disclosure above Jump to latest')
  await shot('plan-outcomes')
  await leadText('early', 'Old update that should stay silent.')
  await leadText('another', 'I compared the bids.')
  await push({ type: 'plan.updated', runId, plan: {
    status: 'active', goal: 'Choose a supplier', updatedAt: Date.now(), autoContinues: 0, steps: [
      { id: 'p1', status: 'done', title: 'Compare bids' },
      { id: 'p2', status: 'blocked', title: 'Check delivery dates', note: 'Private card details' },
      { id: 'p3', status: 'pending', title: 'Draft the schedule', after: ['p2'] }
    ]
  } })
  await voice('conversation').click()
  await voice('progress').filter({ hasText: /1 of 3 steps done.*1 blocked/ }).waitFor()
  const priorOpening = 'The earlier comparison is complete.'
  await push({ type: 'agent.partial', runId, agentId: 'root', text: priorOpening + ' One supplier' })
  await sleep(150)
  const beforeFollow = await report()
  await voice('read-typed').click()
  await sleep(500)
  check(!(await report()).spoken.slice(beforeFollow.spoken.length).some(r => r.text.includes(priorOpening)),
    'Enabling spoken replies skips an opening already visible in the live stream')
  await leadText('milestone', priorOpening + ' One supplier has confirmed delivery.')
  await push({ type: 'agent.partial', runId, agentId: 'root', text: '' })
  await phase('speaking').filter({ hasText: /One supplier has confirmed/ }).waitFor()
  check((await report()).armed === beforeFollow.armed && await captured() === 'ended' &&
    !(await report()).spoken.slice(beforeFollow.spoken.length).some(r => /Old update|compared the bids/.test(r.text) || r.text.includes(priorOpening)),
  'Opting into new replies mid-run ignores the backlog and keeps the mic closed')
  await voice('stop-sample').click()
  await voice('turn-start').click()
  await phase('waiting').waitFor()
  await speak('What is blocked?')
  await phase('speaking').filter({ hasText: /Check delivery dates/ }).waitFor()
  await shot('blocker')
  await voice('skip').click()
  await phase('waiting').waitFor()
  await sleep(500)
  await speak('Also draft a delivery note')
  await phase('queued').waitFor()
  await shot('follow-up')
  await voice('cancel-follow-up').click()
  await phase('speaking').filter({ hasText: /cleared your follow-up/ }).waitFor()
  check(await voice('turn-stop').evaluate(el => el === document.activeElement), 'Cancelling the queue leaves keyboard focus on Stop voice')
  await voice('skip').click()
  await phase('waiting').waitFor()
  await leadText('decision', 'The shortlist is ready.\n\nThe backup bid is not final. We haven’t agreed on dates. ' +
    'Delivery is blocked until Friday. Do not place an order yet.\n\nShould I check the other quote?')
  await push({ type: 'run.status', runId, status: 'idle' })
  await phase('speaking').filter({ hasText: /The shortlist is ready/ }).waitFor()
  await phase('speaking').filter({ hasText: /Do not place an order/ }).waitFor()
  await voice('skip').click()
  await listen()
  await voice('more').click()
  await phase('speaking').filter({ hasText: /agreed on dates/ }).waitFor()
  check((await turns()).length === clarified.length && !await page.locator('.composer textarea').inputValue() &&
    !(await report()).spoken.slice(beforeFollow.spoken.length).some(r => /Old update|Private card details|important conditions in the written/i.test(r.text)),
  'Long answers, more detail, a local blocker check and a cancelled follow-up cost no turns and never replay history')
  await voice('turn-stop').click()
  await voice('turn').waitFor({ state: 'hidden' })
  // Keep the real bridge for all preceding turns. Model delayed refusal only at the end.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('runs:send')
    ipcMain.handle('runs:send', () => new Promise((_, reject) => {
      globalThis.refuseTurn = () => reject(Error('Test refusal'))
    }))
  })
  await voice('conversation').click()
  await voice('turn-start').click()
  await listen()
  await speak('Save this if the run changes')
  await phase('waiting').waitFor()
  await voice('status').click()
  await phase('speaking').waitFor()
  check(true, 'Local status is available during delayed acceptance')
  await app.evaluate(() => globalThis.refuseTurn())
  await voice('turn').waitFor({ state: 'hidden' })
  check(await captured() === 'ended' && await page.locator('.composer textarea').inputValue() === 'Save this if the run changes',
    'A refused turn releases the mic and returns to the originating draft')
} catch (err) {
  await shot('failure').catch(() => {})
  throw err
} finally {
  await cleanup(app, page, name)
  rmSync(base, { recursive: true, force: true })
}
finish('voice-canvas')
