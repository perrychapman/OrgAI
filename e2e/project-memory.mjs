// Inspect project history in the built desktop, using two real team runs
// in a disposable profile. No provider or remote workspace is contacted.
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { check, cleanup, finish, launch, makeFixtureRepo, openProject, projectTab, removeFixture,
  setReduceMotion, setThemeAndWait, sleep, t, until } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const engage = process.argv.includes('--engagement')
const name = engage ? 'Quarterly reconciliation' : 'Ledger service'
const repo = makeFixtureRepo('project-memory', { initGit: !engage })
const { app, page } = await launch({ shotPrefix:'project-memory' })
const to = fileURLToPath(new URL('../.design/project-memory/screenshots/', import.meta.url))
const shots = process.env.ORGAI_MEMORY_SHOTS === '1'
const T = id => page.getByTestId(id)
const errors = []
page.on('pageerror', e => errors.push(e.message.slice(0,140)))
page.setDefaultTimeout(t(10000))
const resize = async (width,height) => {
  await app.evaluate(({BrowserWindow},[w,h]) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setMinimumSize(320,560)
    win.setContentSize(w,h)
  },[width,height])
  await sleep(250)
}
async function capture(label) {
  if (!shots) return
  mkdirSync(to,{recursive:true})
  await page.screenshot({ path:to+(engage?'engagement-':'code-') + label + '.png',fullPage:true,animations:'disabled' })
}
async function review(node,label) {
  const fit = async () => {
    if (label === 'live') {
      if (!await T('session-specialist-toggle').first().isVisible()) await T('plan-strip').press('Enter')
      const toggle = T('session-specialist-toggle').first()
      await toggle.waitFor({state:'visible'})
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.press('Space')
      await T('session-specialist-practice-evidence').first().waitFor()
    } else {
      const button=T('history-learning-open')
      if (await button.getAttribute('aria-expanded') !== 'true') await button.press('Enter')
      await T('history-learning-correct').waitFor({state:'visible'})
    }
    await node.waitFor({state:'visible'})
    await node.evaluate(el => el.scrollIntoView({ block:'center',behavior:'instant' }))
    await sleep(100)
    return node.evaluate(el => {
      const b = el.getBoundingClientRect()
      return { left:b.left,right:b.right,width:innerWidth,overflow:el.scrollWidth-el.clientWidth,
        visible:b.bottom>0 && b.top<innerHeight && b.width>0 && b.height>0 }
    })
  }
  if (shots) {
    for (const theme of ['light','dark']) {
      await setThemeAndWait(page,theme)
      for (const [w,h] of [[1280,800],[1024,640],[768,1024],[375,812]]) {
        await resize(w,h)
        const metrics = await fit()
        check(metrics.visible && metrics.left >= -1 && metrics.right <= metrics.width + 1 && metrics.overflow <= 1,
          label+' fits '+w+' '+theme,JSON.stringify(metrics))
        await capture(label+'-'+theme+'-'+w)
      }
      await resize(1280,800)
    }
    await setThemeAndWait(page,'light')
    await fit()
  } else {
    const metrics = await fit()
    check(metrics.visible && metrics.overflow <= 1, label+' fits the desktop')
  }
}
async function openDisclosure(element) {
  const summary = element.locator(':scope > summary')
  await summary.waitFor({state:'visible'})
  await summary.focus()
  if (!await element.evaluate(el => el.open)) await summary.press('Enter')
  if (!await element.evaluate(el => el.open)) throw new Error('Disclosure failed to open '+await summary.textContent())
}
try {
  await setReduceMotion(page,'on')
  await resize(1280,800)
  const id = await page.evaluate(async ({repo,name,engage}) => {
    const {connection} = await window.orgai.connections.createProxy({ name:'Ledger gateway',kind:'litellm',
      anthropicBaseUrl:'https://mock-proxy.example.com',apiKey:'mock' })
    await window.orgai.connections.connect(connection.id)
    await window.orgai.connections.setDefault(connection.id)
    const p = await window.orgai.projects.create({name,path:repo,kind:engage?'engagement':'code',mock:true})
    const saved = await window.orgai.projects.save({...p,provider:{...p.provider,connection:connection.id},
      autoContinue:true,maxAutoContinues:4,maxBudgetUsd:10,isolateWriters:false})
    return saved.id
  },{repo,name,engage})
  const history = () => page.evaluate(projectId => window.orgai.runs.learning({action:'read',projectId}),id)
  const ids = new Set()
  for (const round of [1,2]) {
    await page.reload()
    await page.waitForSelector('#sidebar')
    await openProject(page,name)
    await projectTab(page,'Live').click()
    if (!await page.locator('.new-run').count()) await page.keyboard.press('Control+t')
    const composer = page.locator('.new-run .composer textarea')
    await composer.fill('Check both regional totals. [mock:specialists]')
    await composer.press('Enter')
    const run = await until(async () => (await page.evaluate(id => window.orgai.runs.list(id),id)).find(r => !ids.has(r.id)),14000)
    if (!run) throw new Error('Missing run '+round)
    ids.add(run.id)
    const record = () => page.evaluate(id => window.orgai.runs.get(id),run.id)
    const done = await until(async () => {
      const r=await record()
      return r?.plan?.status === 'done' && r?.sessionLoop?.reuses === 1 && r
    },30000)
    if (!done) throw new Error('No completed specialist plan in round '+round)
    const workers = done.sessionLoop.specialists
    check(workers.every(w => w.practice?.steps.length), 'typed steps visible for every worker in round '+round)
    if (round === 2) {
      check(workers.some(w=>w.practice?.examples === 1),'checks transferred from the earlier session')
      if (!await T('session-specialist-toggle').first().isVisible()) await T('plan-strip').press('Enter')
      const toggle = T('session-specialist-toggle').first()
      await toggle.focus()
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.press('Space')
      await T('session-specialist-practice-evidence').first().waitFor()
      check(/(feedback|prior check)/.test(await T('session-specialist-practice-evidence').first().textContent()),
        'live shows one short explanation when past results changed a check')
      await review(T('session-specialist').first(),'live')
    }
    await page.evaluate(id => window.orgai.runs.stop(id),run.id)
    const kept = await until(async () => (await history()).entries.some(e=>e.memory && e.runId === run.id),5000)
    if (!kept) throw new Error('Learning not recorded. '+JSON.stringify([done.summary.team,done.staffing?.assignments.length,
      (await history()).entries.map(e=>[e.roleId,e.outcome,!!e.memory])]))
    check((await record()).sessionLoop.specialists[0].practice?.steps.length,'ended run retains display-only checks')
  }
  await projectTab(page,'History').click()
  await T('history-row-title').first().click()
  const open=T('history-learning-open')
  await open.waitFor()
  check(await open.getAttribute('aria-expanded')==='false','no extra questions or open panel in the normal run flow')
  await open.press('Enter')
  await T('history-learning-correct').waitFor()
  const content = await T('history-learning').textContent()
  check(!/[a-f0-9]{32}:[a-f0-9]{32}|Compare the source|mock-proxy\.example|role_[a-z0-9]+/.test(content),
    'feedback omits private fingerprints, IDs and instructions')
  check((await T('history-learning-check').textContent()).includes('2 checks accepted'),
    'one line summarizes the two accepted assignments without repeating each attempt')
  await review(T('history-learning'),'history')
  await T('history-learning-correct').press('Enter')
  await T('history-learning-confirm').waitFor()
  await capture('correction')
  await T('history-learning-confirm').press('Enter')
  check(await until(async () => (await history()).entries.some(e=>e.memory && e.outcome==='corrected'),5000),
    'marking a correction updates project memory')
  await T('history-learning-confirm').waitFor({state:'hidden'})
  await T('history-learning-forget').click()
  await T('history-learning-confirm').press('Enter')
  check(await until(async () => new Set((await history()).entries.map(e=>e.runId)).size===1,5000),
    'forget removes all checks for only one run')
  await T('history-learning-confirm').waitFor({state:'hidden'})
  await projectTab(page,'Settings').click()
  await page.getByRole('tab',{name:'Models',exact:true}).click()
  await T('learning-panel').waitFor()
  check(!await T('learning-practices').count(),'no memory workflow in Settings')
  await T('learning-panel').evaluate(el=>el.scrollIntoView({block:'center'}))
  await capture('preferences')
  await openDisclosure(T('learning-results-history'))
  await T('learning-reset').click()
  await T('learning-confirm').press('Enter')
  check(await until(async ()=>(await history()).entries.length===0,5000),'reset removes remaining project memory')
  check((await page.evaluate(id=>window.orgai.runs.list(id),id)).length===2,'reset preserves session records')
  await capture('reset')
  check(errors.length===0,'no renderer errors',errors.join(', '))
} catch (error) {
  await capture('diagnostic')
  check(false,'walkthrough completed',String(error).slice(0,1000))
} finally {
  await resize(1280,800).catch(()=>{})
  await cleanup(app,page,name)
  removeFixture(repo)
}
finish('project-memory')
