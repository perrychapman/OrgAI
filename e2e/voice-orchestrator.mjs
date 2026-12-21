// Offline. No device, real provider or account access. Optionally feed preinstalled
// model fixtures through the actual desktop bridge rather than the speech doubles.
import { cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR, removeFixture, check, cleanup, createProject, findProject, finish, launch, makeFixtureRepo, setThemeAndWait, setWindowSize, sleep, t } from './lib.mjs'

if (process.env.E2E_DATA_DIR) throw Error('Use an isolated profile for this walkthrough.')
process.env.ORGAI_MOCK = '1'
const repo = makeFixtureRepo('jarvis')
const name = 'Release readiness'
const native = process.env.ORGAI_VOICE_MODEL_FIXTURE && process.env.ORGAI_VOICE_NATURAL_FIXTURE
if (native) {
  for (const [src, dir] of [[process.env.ORGAI_VOICE_MODEL_FIXTURE, 'voice-models-v1'], [native, 'voice-natural-v1']]) {
    cpSync(src, join(DATA_DIR, 'data/voice', dir), {recursive:true,force:false,errorOnExist:true})
  }
}
const file = join(DATA_DIR, 'voice-team.json')
writeFileSync(file,JSON.stringify({
  delayMs: 450,
  work: [
    { type:'text', text:'Of course. I’ll ask the team to check the build and review the changes.' },
    { type:'spawn', id:'build', name:'build', role:'implementer', description:'Checking the latest build' },
    { type:'spawn', id:'review', name:'review', role:'reviewer', description:'Reviewing recent changes' },
    { type:'spawn', id:'unit', name:'tests', role:'tester', parent:'build', description:'Running the test suite' },
    { type:'spawn', id:'pack', name:'package', role:'packager', parent:'build', description:'Checking the Windows package' },
    { type:'spawn', id:'research', name:'notes', role:'researcher', parent:'review', description:'Checking release notes' },
    { type:'spawn', id:'design', name:'design', role:'designer', parent:'review', description:'Reviewing the layout' },
    { type:'wait', ms:3600 },
    { type:'finish', id:'unit', result:'The tests passed.' },
    { type:'finish', id:'pack', result:'The package is ready.' },
    { type:'finish', id:'research', result:'The notes are current.' },
    { type:'finish', id:'design', result:'The layout fits.' },
    { type:'finish', id:'build', result:'The build passed.' },
    { type:'finish', id:'review', result:'No blocking issues.' },
    { type:'text', text:'Good news! The build passed, and the review is complete. What would you like to do next?' }
  ],
  reply:'I’ll check the second file and let you know.'
}))
process.env.ORGAI_MOCK_SCRIPT=file
const {app,page,shot}=await launch({shotPrefix:'orchestrator',fakeMedia:true})
const by=id=>page.getByTestId(id)
const phase=value=>page.locator('[data-testid=voice-turn][data-phase="'+value+'"]')
page.setDefaultTimeout(t(native ? 35000 : 14000))
try {
  await app.evaluate(({BrowserWindow,ipcMain},useNative)=>{
    BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true)
    if (useNative) return
    const mock=(name,fn)=>{ipcMain.removeHandler('voice:'+name);ipcMain.handle('voice:'+name,fn)}
    mock('status',()=>({phase:'ready',progress:1,bundled:true,downloadBytes:0,speakers:[{id:324,name:'Daniel · British'},{id:303,name:'Heart · American'}]}))
    mock('arm',()=>{})
    mock('cancel',()=>{})
    mock('transcribe',()=> 'Please check the latest changes.')
    mock('speak',()=>({sampleRate:24000,samples:Float32Array.from({length:24000},(_,i)=>0.08*Math.sin(i*.07))}))
  },!!native)
  await page.evaluate(async useNative=>{
    document.hasFocus=()=>true
    Object.defineProperty(document,'hidden',{configurable:true,value:false})
    window.dispatchEvent(new Event('focus'))
    localStorage.setItem('orgai.voice',JSON.stringify({pauseMs:800,delivery:'expressive'}))
    const ctx=new AudioContext()
    const stream=ctx.createMediaStreamDestination()
    const audio=useNative ? await window.orgai.voice.speak({speaker:303,text:'Please check the latest changes.',speed:1}) :
      {sampleRate:24000,samples:Float32Array.from({length:39000},(_,i)=>0.06*Math.sin(i*.12))}
    const buffer=ctx.createBuffer(1,audio.samples.length,audio.sampleRate)
    buffer.copyToChannel(new Float32Array(audio.samples),0)
    window.utter=async()=>{
      await ctx.resume()
      const source=ctx.createBufferSource()
      source.buffer=buffer
      source.connect(stream)
      source.start()
    }
    window.opens=0
    navigator.mediaDevices.getUserMedia=async opts=>{
      if(opts.video || !opts.audio?.noiseSuppression)throw Error('Unexpected capture')
      window.opens++
      window.track=stream.stream.getAudioTracks()[0]
      return stream.stream
    }
    const sample=AnalyserNode.prototype.getFloatTimeDomainData
    window.meters={mic:0,speech:0}
    AnalyserNode.prototype.getFloatTimeDomainData=function(data){
      sample.call(this,data)
      const kind=this.context.sampleRate===16000?'mic':'speech'
      window.meters[kind]=Math.max(window.meters[kind],...data)
    }
  },!!native)
  await createProject(page,{mode:'existing',path:repo,name})
  const project=await findProject(page,name)
  const role=(slug,name,reportsTo,spawnable=[])=>({
    ...project.roles[0],id:'team-'+slug,name,slug,reportsTo:reportsTo&&'team-'+reportsTo,
    canSpawn:!!spawnable.length,spawnable:spawnable.map(s=>'team-'+s),mcpServers:[],skills:[]
  })
  const roles=[
    role('orchestrator','Orchestrator',null,['implementer','reviewer']),
    role('implementer','Build lead','orchestrator',['tester','packager']),
    role('reviewer','Reviewer','orchestrator',['researcher','designer']),
    role('tester','Testing','implementer'),role('packager','Packaging','implementer'),
    role('researcher','Research','reviewer'),role('designer','Design','reviewer')
  ]
  await page.evaluate(p=>window.orgai.projects.save(p),{...project,roles})
  const runs=()=>page.evaluate(id=>window.orgai.runs.list(id),project.id)
  await page.getByRole('tablist',{name:'Project sections'}).getByRole('tab',{name:'Live',exact:true}).click()
  await by('new-run-jarvis').waitFor()
  await setWindowSize(app,page,1440,900)
  await setThemeAndWait(page,'dark')
  await shot('entry')
  await by('new-run-jarvis').click()
  await by('voice-orb').waitFor()
  await sleep(360)
  await shot('before-start')
  check((await runs()).length===0 && await page.evaluate(()=>!window.opens),'New run opens Jarvis before spending or opening a mic')
  await by('voice-test-speaker').click()
  await phase('speaking').waitFor()
  await page.waitForFunction(()=>window.meters.speech>0.01)
  await phase('ready').waitFor()
  check(await page.evaluate(()=>window.opens===0),'Test speaker plays through the output without recording or starting a run')
  await by('voice-output-help').click()
  await by('voice-speaker').waitFor()
  check(await by('voice-speaker').inputValue()==='324' && await by('voice-output').inputValue()==='',
    'Daniel opens at the system output and output preferences are one click from the speaker test')
  await by('voice-sample').fill('Jarvis, which agents are working?')
  await by('voice-next').click()
  await by('voice-preview').filter({hasText:'Stop preview'}).waitFor()
  check(await by('voice-speaker').inputValue()==='303' && await page.evaluate(()=>!window.opens),
    'A second natural voice previews the custom sentence with the microphone off')
  await by('voice-preview').filter({hasText:'Preview voice'}).waitFor()
  await by('voice-speaker').selectOption('324')
  await page.keyboard.press('Escape')
  await by('voice-setup-dialog').waitFor({state:'hidden'})
  await by('voice-turn-start').click()
  await phase('speaking').waitFor()
  check((await runs()).length===0,'The greeting is local and does not contact the run provider')
  await phase('listening').waitFor()
  await sleep(420)
  await page.evaluate(()=>window.utter())
  await phase('hearing').waitFor()
  await page.waitForFunction(async id=>(await window.orgai.runs.list(id)).length>0,project.id)
  const [session]=await runs()
  console.log('Initial message',session.prompt)
  check(/check.*changes/i.test(session.prompt) && (await runs()).length===1,'Speech starts the intended project run exactly once')
  await by('jarvis-agent').nth(1).waitFor()
  await sleep(500)
  await shot('team')
  check(await page.evaluate(()=>window.track.readyState==='live'&&window.opens===1&&window.meters.mic>0.01),
    'One explicitly opened track continues across New run and live conversation')
  check(await page.locator('.jarvis-wires [data-from=root]').count()===2,'Both real reports are linked to the orchestrator')
  await by('jarvis-agent').first().click()
  await by('jarvis-detail-close').waitFor()
  await shot('inspector')
  await page.keyboard.press('Escape')
  await by('jarvis-detail-close').waitFor({state:'hidden'})
  check(await by('voice-turn-stop').isVisible(),'Escape from a report closes only its details')
  await by('jarvis-agent').nth(5).waitFor()
  await sleep(550)
  await shot('branches')
  check(await page.locator('.jarvis-wires [data-from=build]').count()===2 &&
    await page.locator('.jarvis-wires [data-from=review]').count()===2,
    'Nested reports branch from their actual managers')
  const geometry=()=>by('jarvis-network').evaluate(el=>{
    const bounds=el.getBoundingClientRect()
    const rects=[...el.querySelectorAll('.jarvis-satellite,.jarvis-roster,.jarvis-lead-label')].map(n=>n.getBoundingClientRect())
    return rects.every((a,i)=>a.left>=bounds.left-1 && a.right<=bounds.right+1 && a.top>=bounds.top-1 && a.bottom<=bounds.bottom+1 &&
      rects.every((b,j)=>i===j || a.bottom<=b.top || a.top>=b.bottom || a.right<=b.left || a.left>=b.right))
  })
  check(await geometry(),'All team nodes and labels fit at desktop size')
  await phase('speaking').filter({hasText:/Good news|build passed|review is complete/i}).waitFor()
  await shot('reply')
  check(await by('jarvis-agent').count()===6,'Finished agents stay visible with the result')
  await phase('listening').waitFor()
  await setWindowSize(app,page,1024,640)
  await setThemeAndWait(page,'light')
  await sleep(440)
  await shot('small')
  check(await geometry(),'Team labels and controls stay clear at 1024 by 640')
  await by('jarvis-roster').click()
  check(await page.locator('.jarvis-row').count()===6,'Small windows retain every nested report in Team activity')
  await by('jarvis-detail-close').click()
  await by('voice-turn-stop').click()
  await page.waitForFunction(()=>window.track.readyState==='ended')
  check((await runs()).length===1,'Stopping voice closes the microphone and leaves the original run intact')
  await setWindowSize(app,page,1366,768)
  await page.getByRole('tablist',{name:'Project sections'}).getByRole('tab',{name:'Home',exact:true}).click()
  const draft='Review the latest changes and summarize them.'
  await by('home-new-run-text').fill(draft)
  await sleep(480)
  await shot('home')
  await by('home-open-jarvis').click()
  await by('voice-orb').waitFor()
  const task=page.locator('.new-run .composer textarea')
  check(await task.inputValue()===draft && (await runs()).length===1,'Project Home opens Jarvis with the draft intact, without a start')
  const changeMode=async label=>page.locator('[data-testid=new-run-mode] label',{hasText:label}).click()
  await changeMode('Ask')
  await by('jarvis-orchestrator').filter({hasText:'Assistant'}).waitFor()
  await changeMode('Team')
  await by('jarvis-orchestrator').filter({hasText:'Orchestrator'}).waitFor()
  check(true,'The lead name follows the mode switch before the first turn')
  check(await by('voice-turn-start').getAttribute('aria-disabled')==='true','A draft cannot be silently replaced with speech')
  await by('voice-read-typed').click()
  check(await by('voice-read-typed').getAttribute('aria-checked')==='false','Spoken replies can be switched off before a typed start')
  await by('voice-read-typed').click()
  await shot('typed')
  await by('new-run-start').click()
  await phase('speaking').filter({hasText:/ask the team|of course/i}).waitFor()
  check((await runs()).length===2&&await page.evaluate(()=>window.opens===1),'A typed Jarvis run speaks the lead reply with the mic off')
  await by('voice-stop-sample').click()
  await by('voice-read-typed').waitFor()
  check(await by('voice-read-typed').getAttribute('aria-checked')==='false','Stop playback stops automatic narration for this run')
  await by('voice-hear-last').click()
  await phase('speaking').waitFor()
  await by('voice-stop-sample').click()
  check(await page.evaluate(()=>window.opens===1),'Hear last reply works without arming a microphone')
  await page.locator('.run-tab-new').click()
  await by('new-run-jarvis').click()
  await task.fill('Simulate a slow provider start.')
  await app.evaluate(({ipcMain})=>{
    ipcMain.removeHandler('runs:start')
    globalThis.starts=0
    ipcMain.handle('runs:start',async()=>{
      globalThis.starts++
      await new Promise(resolve=>{ globalThis.finishStart=resolve })
      throw new Error('Fixture declined the start.')
    })
  })
  await by('new-run-start').click()
  await page.locator('.voice-caption').filter({hasText:/run is starting/i}).waitFor()
  await by('voice-turn-start').evaluate(el=>el.click())
  await task.press('Control+Enter')
  check(await app.evaluate(()=>globalThis.starts===1)&&await page.evaluate(()=>window.opens===1),
    'A pending typed launch cannot race a new microphone or a second start')
  await app.evaluate(()=>globalThis.finishStart())
  await page.waitForFunction(()=>document.querySelector('.new-run .composer textarea')?.value==='Simulate a slow provider start.')
  check((await runs()).length===2,'Declining a delayed start restores the original task and creates no run')
} catch(e) {
  await shot('failure').catch(()=>{})
  console.log('Visible voice text:',(await page.locator('[data-testid=voice-turn], [role=alert]').allInnerTexts()).map(t=>t.slice(0,380)))
  throw e
} finally {
  await cleanup(app,page,name)
  removeFixture(repo)
}
finish('voice-orchestrator')
