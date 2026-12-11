// Token-free. Mock adapter, temp ORGAI_DATA_DIR. Permission cards and Project settings > Permissions > Permissions
// (docs/design/permissions.md): at 1024x640 and 1600x1000, dark and light, a scripted work run raises a plain Bash
// card, a compound `cd <worktree> && git add && git commit` card and an Edit outside the project. Each card shows its
// location line, the effect sentence and the rule chips without opening Details; the compound title names the real
// action; the "Fewer prompts" link opens the Permissions section. Settings: the mode trade-off and note, an allowed
// folder added by typed path survives a reload, a relative path gets the "was not saved" notice, and the rules panel
// refuses `Edit` and accepts both prefix forms. A guarded [mock:fatigue] section SKIPs when the runtime has no such
// marker yet (no card within 10 s). [mock:auto-denied]: auto mode blocks `git push origin dev`; no rule can be offered
// for a push, so OrgAI raises the ordinary permission card with autoModeDenial ([data-testid="perm-auto-denied"] with the
// reason, the exact command, only Allow once and Deny, no escape codes). Allow once lets exactly one identical retry
// through (not `--force`, not a second identical push, which is asked afresh and denied here); a denied push is not
// asked again; `gh pr create --fill` gets the rules card Bash(gh pr create:*). Needs RunManager's autoModeDenial
// handling and the card's perm-auto-denied block. Card and allowance mechanics only: the mock waits for the answer, the
// real adapter does not (it relies on the model acting on a harness message, unverified live). Last sections,
// [mock:folder-offer] (code and engagement projects, a long spaced non-ASCII path in both themes at both sizes, the list
// at its cap of 20): no offer on cards 1 and 2, the offer on card 3, project grant, "Allow for this run", Enter, Deny.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { TMP, check, checkRadio, cleanup, createProject, findProject, finish, gotoProjects, launch, log, makeFixtureRepo, openProject, openProjectForm, pickSetup, projectTab, sleep, windowShift } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const NAME = 'E2E permissions (orgai test)'
const base = fs.mkdtempSync(path.join(TMP, 'orgai-e2e-perm-'))
const repo = path.join(base, 'notes-app')
const sibling = path.join(base, 'shared-lib')
const extra = path.join(base, 'extra-folder')
fs.mkdirSync(sibling, { recursive: true })
fs.mkdirSync(extra, { recursive: true })
makeFixtureRepo('perm', { at: repo })
const worktree = path.join(repo, '.claude', 'worktrees', 'agent-e2e1')

const scriptFile = path.join(base, 'script.json')
const CARDS_SCRIPT = {
  delayMs: 250,
  work: [
    { type: 'text', text: 'Checking the tree first.' },
    { type: 'tool', name: 'Bash', input: { command: 'git status --short' }, ask: true, result: '' },
    { type: 'tool', name: 'Bash', input: { command: `cd ${worktree} && git add -A && git commit -m e2e` }, ask: true, result: '' },
    { type: 'tool', name: 'Edit', input: { file_path: path.join(sibling, 'index.js'), old_string: 'a', new_string: 'b' }, ask: true, result: 'File updated.' },
    { type: 'text', text: 'All done.' }
  ]
}
const writeScript = (s) => fs.writeFileSync(scriptFile, JSON.stringify(s))
writeScript(CARDS_SCRIPT)
process.env.ORGAI_MOCK_SCRIPT = scriptFile

const { app, page, shot } = await launch({ shotPrefix: 'permissions' })
page.setDefaultTimeout(8000)

const setSize = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0].setContentSize(cw, ch), [w, h])
  await page.waitForFunction((cw) => Math.abs(window.innerWidth - cw) <= 1, w, { timeout: 10_000 }).catch(() => {})
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await sleep(600)
}
const setTheme = async (theme) => {
  await page.evaluate(async (t) => {
    const s = await window.orgai.settings.get()
    await window.orgai.settings.set({ ...s, appearance: { ...s.appearance, theme: t } })
  }, theme)
  await sleep(500)
}
const CARD = 'section.frame-tray article.decision-card[data-kind="permission"]'
const cardLabel = () => page.evaluate((sel) => document.querySelector(sel)?.getAttribute('aria-label') ?? '', CARD)
/** Wait for a permission card whose label differs from `prev` (or any card). Returns its label, '' on timeout. */
const nextCard = async (prev = '', timeout = 15_000) => {
  try {
    await page.waitForFunction(([sel, p]) => {
      const l = document.querySelector(sel)?.getAttribute('aria-label') ?? ''
      return l !== '' && l !== p
    }, [CARD, prev], { timeout })
  } catch {
    return ''
  }
  await sleep(300)
  return cardLabel()
}
/** True when the element is rendered and the top-most thing at its centre (not clipped, scrolled away or covered). */
const reallyVisible = (sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) return false
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || r.bottom > window.innerHeight || r.top < 0) return false
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 20), r.top + r.height / 2)
    return !!hit && (el === hit || el.contains(hit))
  }, sel)
const answer = async (name) => {
  await page.locator(CARD).first().getByRole('button', { name, exact: true }).click()
  await sleep(400)
}
const startRun = async (text) => {
  await projectTab(page, 'Live').click()
  if (!(await page.locator('.new-run').count())) {
    await page.keyboard.press('Control+t')
    await page.locator('.new-run').waitFor({ timeout: 8000 })
  }
  const ta = page.locator('.composer textarea')
  await ta.waitFor({ timeout: 10_000 })
  await ta.fill(text)
  await page.locator('.composer .btn.primary').click()
}
const endRun = async () => {
  const end = page.getByRole('button', { name: 'End session' })
  if (await end.count()) {
    await end.first().click().catch(() => {})
    await sleep(1200)
  }
}
const openPermissionsPane = async () => {
  await projectTab(page, 'Settings').click()
  await page.getByRole('tab', { name: 'Permissions', exact: true }).click()
  await page.locator('#settings-section-permissions').waitFor({ timeout: 10_000 })
}

/** Open the "Rules and folders you allowed" disclosure (closed on every mount) and assert its state flips. */
const openAllowed = async () => {
  const toggle = page.locator('[data-testid=permissions-summary-toggle]')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  check((await toggle.getAttribute('aria-expanded')) === 'true', 'the Rules and folders toggle is expanded after Show')
  await page.locator('[data-testid=allowed-folder-input]').waitFor({ state: 'visible', timeout: 8000 })
}

try {
  const project =await createProject(page, { mode: 'existing', path: repo, name: NAME })
  check(!!project, 'project created on the mock adapter')

  // ---- Cards: each size, both themes ----
  for (const [w, h] of [
    [1024, 640],
    [1600, 1000]
  ]) {
    const tag = `${w}x${h}`
    await setSize(w, h)
    await setTheme('dark')
    writeScript(CARDS_SCRIPT)
    await startRun(`Permission cards ${tag}`)

    // Card 1: a plain command in the project.
    const l1 = await nextCard('')
    check(l1 === 'Permission: Run git status --short', `the first card asks to run git status ${tag}`, l1)
    if (l1) {
      check(!/Claude/.test(await page.locator(CARD).first().innerText()), `no "Claude" in the permission card copy ${tag}`)
      const loc = page.locator(`${CARD} [data-testid=perm-location]`)
      check((await loc.getAttribute('data-kind')) === 'project' && /Starts in the project/.test(await loc.innerText()), `the location line says Starts in the project ${tag}`, await loc.innerText().catch(() => ''))
      for (const theme of ['dark', 'light']) {
        await setTheme(theme)
        check(await reallyVisible(`${CARD} [data-testid=perm-location]`), `the location line is visible without Details ${tag} ${theme}`)
        check(await reallyVisible(`${CARD} [data-testid=perm-scope-project]`), `the Always allow sentence is visible without Details ${tag} ${theme}`)
        check(await reallyVisible(`${CARD} [data-testid=perm-rule-chip]`), `a rule chip is visible without Details ${tag} ${theme}`)
        check((await reallyVisible(`${CARD} .decision-footer .btn.primary`)), `Allow once stays visible ${tag} ${theme}`)
        await shot(`card-bash-${tag}-${theme}`)
      }
      await setTheme('dark')
      const effect = await page.locator(`${CARD} [data-testid=perm-scope-project]`).innerText()
      check(/^Always allow in this project: stops asking for .+\.$/.test(effect), `the effect sentence names what Always allow stops asking for ${tag}`, effect)
      const chips = await page.locator(`${CARD} [data-testid=perm-rule-chip]`).allInnerTexts()
      check(chips.length >= 1 && chips.every((c) => c.trim().length > 0), `the card lists its rule chips ${tag}`, chips.join(' | '))
      // The scope list (behind Details in compact mode) explains all three answers.
      const details = page.locator(`${CARD} .decision-details`)
      if (await details.isVisible()) await details.click()
      const scopes = await page.locator(`${CARD} [data-testid=perm-scopes] li`).allInnerTexts()
      check(scopes.length === 1 && /until you end this session\.$/.test(scopes[0] ?? ''), `the scope list explains session ${tag}`, scopes.join(' | '))
      check(await page.locator(`${CARD} [data-testid=perm-settings-link]`).isVisible(), `the Fewer prompts link shows with the scope list ${tag}`)
      await answer('Allow once')
    }

    // Card 2: a compound command in a worktree; the title names the real action.
    const l2 = await nextCard(l1)
    check(l2 === 'Permission: Run git commit -m e2e (+1 more)', `the compound command title names git commit, not cd ${tag}`, l2)
    if (l2) {
      const loc = page.locator(`${CARD} [data-testid=perm-location]`)
      const text = await loc.innerText()
      check((await loc.getAttribute('data-kind')) === 'worktree' && text.includes('Starts in its own copy of the project') && text.includes('worktree agent-e2e1'), `the compound card is placed in its worktree ${tag}`, text)
      const badge = await page.locator(`${CARD} .decision-meta .badge`).allInnerTexts()
      check(badge.some((b) => /3 steps/.test(b)), `the compound card is badged with its step count ${tag}`, badge.join(','))
      await shot(`card-compound-${tag}`)
      await answer('Allow once')
    }

    // Card 3: an edit outside the project.
    const l3 = await nextCard(l2)
    check(l3 === 'Permission: Edit index.js', `the outside edit asks to edit index.js ${tag}`, l3)
    if (l3) {
      const loc = page.locator(`${CARD} [data-testid=perm-location]`)
      const text = await loc.innerText()
      check((await loc.getAttribute('data-kind')) === 'outside' && (await loc.getAttribute('data-attention')) === 'true' && text.includes('Outside the project:') && text.includes('shared-lib'), `the outside edit says Outside the project with its folder ${tag}`, text)
      check(await reallyVisible(`${CARD} [data-testid=perm-location]`), `the outside line is visible without Details ${tag}`)
      await setTheme('light')
      await shot(`card-outside-${tag}-light`)
      await setTheme('dark')
      if (w === 1600) {
        // The quiet link opens Project settings > Permissions with "Rules and folders you allowed" open and the saved
        // rules heading focused (ux-review-config-2 N11).
        // In a compact frame (a clamped window, e.g. a 684 px work area) the link sits behind Details, by design.
        const link = page.locator(`${CARD} [data-testid=perm-settings-link]`)
        const moreDetails = page.locator(`${CARD} .decision-details`)
        if (!(await link.isVisible()) && (await moreDetails.isVisible())) await moreDetails.click()
        await link.click()
        await page.locator('#settings-section-permissions').waitFor({ timeout: 10_000 })
        await sleep(400)
        const focused = await page.evaluate(() => {
          const a = document.activeElement
          return a?.matches('h2, h3') ? `${a.tagName}:${a.textContent}` : `(${a?.outerHTML.slice(0, 120)})`
        })
        check(focused === 'H3:Saved permission rules', 'the Fewer prompts link focuses the saved rules heading', focused)
        check((await page.locator('[data-testid=permissions-summary-toggle]').getAttribute('aria-expanded')) === 'true', 'the Fewer prompts link opens the rules and folders disclosure')
        const permShift = await windowShift(page)
        check(permShift.ok, 'the Fewer prompts link leaves the window unshifted', JSON.stringify(permShift))
        check((await page.getByRole('tab', { name: 'Permissions', exact: true }).getAttribute('aria-selected')) === 'true', 'the link opens the Permissions pane')
        await projectTab(page, 'Live').click()
        await nextCard('', 8000)
      }
      await answer('Allow once')
    }
    await sleep(800)
    await endRun()
  }

  // ---- "Always allow in this project" only when it saves something ----
  {
    await setSize(1600, 1000)
    await setTheme('dark')
    // The renderer store only follows saves made through the UI, so a mode is picked on the Permissions mode cards.
    const pickDefaultMode = async () => {
      await openPermissionsPane()
      await page.locator('[data-testid=permission-mode-card][data-mode=default]').click()
      await sleep(700)
      check((await findProject(page, NAME))?.permissionMode === 'default', 'the project is on Ask before risky actions for the mode-switch check')
    }
    const ALWAYS = (c) => c.getByRole('button', { name: 'Always allow in this project', exact: true })
    const modeOnly = { type: 'tool', name: 'Edit', input: { file_path: path.join(repo, 'index.js'), old_string: 'a', new_string: 'b' }, ask: true, suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }], result: 'File updated.' }
    const ruled = { type: 'tool', name: 'Bash', input: { command: 'git status --short' }, ask: true, result: '' }
    // The project is not on "Ask before risky actions": a mode-only suggestion saves nothing, so there is no button and no sentence.
    const startMode = (await findProject(page, NAME))?.permissionMode
    check(!!startMode && startMode !== 'default', 'a new project does not start on "Ask before risky actions" (mode-only fallback precondition)', String(startMode))
    writeScript({ delayMs: 250, work: [modeOnly, ruled, { type: 'text', text: 'Done.' }] })
    await startRun('Always allow only when it saves something')
    const m1 = await nextCard('')
    if (!m1) check(false, 'the mode-only card appeared')
    else {
      const card = page.locator(CARD).first()
      check(await card.getByRole('button', { name: 'Allow for session', exact: true }).isVisible(), 'the no-rule card offers Allow for session')
      check((await ALWAYS(card).count()) === 0, 'the no-rule card has no "Always allow in this project" button')
      check((await page.locator(`${CARD} [data-testid=perm-scope-project]`).count()) === 0, 'the no-rule card shows no Always allow sentence')
      check(!/saves nothing/.test(await card.innerText()), 'the no-rule card never says "saves nothing"')
      // The glance carries the session sentence when there is no project sentence (compact hides the helper), and it shows once.
      check(await reallyVisible(`${CARD} [data-testid=perm-scope-session]`), 'the no-rule card shows the session sentence in the glance')
      check(((await card.innerText()).match(/until you end this session/g) ?? []).length === 1, 'the session sentence appears once on the no-rule card')
      const names = await card.locator('.decision-footer button').allInnerTexts()
      check(names.map((n) => n.trim()).join('|') === 'Allow once|Allow for session|Deny', 'the no-rule card offers Allow once, Allow for session and Deny', names.join('|'))
      await shot('card-no-project-scope')
      await answer('Allow once')
    }
    // A savable rule keeps the button and its sentence.
    const m2 = await nextCard(m1)
    if (!m2) check(false, 'the rule card appeared')
    else {
      const card = page.locator(CARD).first()
      check((await ALWAYS(card).count()) === 1, 'a card with a savable rule offers "Always allow in this project"')
      check((await page.locator(`${CARD} [data-testid=perm-scope-project]`).count()) === 1, 'a card with a savable rule shows its Always allow sentence')
      await answer('Allow once')
    }
    await sleep(600)
    await endRun()
    // On "Ask before risky actions" the same suggestion switches the mode, so the button is back.
    await pickDefaultMode()
    writeScript({ delayMs: 250, work: [modeOnly, { type: 'text', text: 'Done.' }] })
    await startRun('Always allow with a mode switch')
    const m3 = await nextCard('')
    if (!m3) check(false, 'the mode-switch card appeared')
    else {
      check((await ALWAYS(page.locator(CARD).first()).count()) === 1, 'the mode-switch card offers "Always allow in this project"', m3)
      await answer('Allow once')
    }
    await sleep(600)
    await endRun()
  }

  // ---- Settings > Permissions ----
  await setSize(1600, 1000)
  for (const theme of ['dark', 'light']) {
    await setTheme(theme)
    await openPermissionsPane()
    const trade = await page.locator('[data-testid=permission-mode-tradeoff]').innerText()
    check(trade.length > 20 && /prompts|asks|approves/i.test(trade), `the mode shows its trade-off line (${theme})`, trade)
    const note = await page.locator('[data-testid=permission-mode-note]').innerText()
    check(/allowed folders/.test(note), `the mode note says where rules and folders apply (${theme})`, note)
    await shot(`settings-${theme}`)
  }
  await setTheme('dark')
  await openPermissionsPane()
  const mode = (await findProject(page, NAME))?.permissionMode
  const tradeNow = await page.locator('[data-testid=permission-mode-tradeoff]').innerText()
  if (mode === 'auto') check(/Fewest prompts/.test(tradeNow), 'Unattended reads "Fewest prompts"', tradeNow)

  // The summary row counts rules and folders before anything is allowed.
  check(/None yet/.test(await page.locator('[data-testid=permissions-summary]').innerText()), 'the summary says None yet with no rules or folders')
  // Allowed folders: typed absolute path, kept after a reload.
  await openAllowed()
  const input = page.locator('[data-testid=allowed-folder-input]')
  await input.fill(extra)
  await input.press('Enter')
  await page.locator(`[data-testid=allowed-folder-row]`).first().waitFor({ timeout: 8000 })
  await sleep(200)
  const afterAdd = await page.evaluate(() => ({
    focus: document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName,
    value: document.querySelector('[data-testid=allowed-folder-input]')?.value,
    said: document.querySelector('[data-testid=allowed-folder-announce]')?.textContent ?? ''
  }))
  check(afterAdd.focus === 'allowed-folder-input' && afterAdd.value === '', 'Enter adds the folder and keeps focus in the cleared input', JSON.stringify(afterAdd))
  check(/^Added .*extra-folder\.$/.test(afterAdd.said), 'the added folder is announced', afterAdd.said)
  const saved = (await findProject(page, NAME))?.allowedDirectories ?? []
  check(saved.length === 1 && path.resolve(saved[0]) === path.resolve(extra), 'the typed folder is saved to the project', JSON.stringify(saved))
  check(/1 folder you allowed/.test(await page.locator('[data-testid=permissions-summary]').innerText()), 'the summary counts the added folder')
  await page.reload()
  await page.waitForSelector('.sidebar', { timeout: 30_000 })
  await openProject(page, NAME)
  await openPermissionsPane()
  await openAllowed()
  const rows = await page.locator('[data-testid=allowed-folder-row]').allInnerTexts()
  check(rows.length === 1 && rows[0].includes('extra-folder'), 'the allowed folder is listed after a reload', rows.join(' | '))
  // A relative path is dropped by main and gets the quiet notice.
  await input.fill('relative/folder')
  await page.locator('[data-testid=allowed-folder-add]').click()
  await page.locator('[data-testid=allowed-folder-notice]').waitFor({ timeout: 8000 }).catch(() => {})
  const notice = await page.locator('[data-testid=allowed-folder-notice]').innerText().catch(() => '')
  check(notice.includes('relative/folder was not saved: must be an absolute folder'), 'a relative path shows the "was not saved" notice', notice)
  check((await page.locator('[data-testid=allowed-folder-row]').count()) === 1, 'the relative path is not listed')
  // A duplicate is refused before sending.
  await input.fill(extra)
  await page.locator('[data-testid=allowed-folder-add]').click()
  check(/already listed/.test(await page.locator('[data-testid=allowed-folder-error]').innerText().catch(() => '')), 'a duplicate folder is refused inline')
  await shot('settings-allowed-folders')
  // Remove.
  await page.locator('[data-testid=allowed-folder-remove]').first().click()
  await page.locator('[data-testid=allowed-folders-empty]').waitFor({ timeout: 8000 }).catch(() => {})
  await sleep(200)
  const afterRemove = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '')
  check(afterRemove === 'allowed-folder-input', 'removing the last folder moves focus to the folder input', afterRemove)
  check(((await findProject(page, NAME))?.allowedDirectories ?? []).length === 0, 'Remove clears the saved folder')

  // Reference folders (read only): add, row labels, move both ways with a confirm, working folder refusal.
  {
    const refInput = page.locator('[data-testid=reference-folder-input]')
    await refInput.fill(extra)
    await refInput.press('Enter')
    await page.locator('[data-testid=reference-folder-row]').first().waitFor({ timeout: 8000 })
    const refRow = (await page.locator('[data-testid=reference-folder-row]').first().innerText()).replace(/\s+/g, ' ')
    check(/Read only/.test(refRow), 'a reference row says Read only', refRow)
    check(((await findProject(page, NAME))?.referenceDirectories ?? []).length === 1, 'the reference folder is saved')
    check(/1 reference folder\b/.test(await page.locator('[data-testid=permissions-summary]').innerText()), 'the summary counts the reference folder')
    // Adding it to Allowed asks first; cancel keeps both lists.
    const allowedInput = page.locator('[data-testid=allowed-folder-input]')
    await allowedInput.fill(extra)
    await page.locator('[data-testid=allowed-folder-add]').click()
    await page.getByRole('dialog').getByText('Allow changes to it?').waitFor({ timeout: 8000 })
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await sleep(300)
    check((await page.locator('[data-testid=allowed-folder-row]').count()) === 0 && (await page.locator('[data-testid=reference-folder-row]').count()) === 1, 'cancel keeps both lists unchanged')
    // Row action moves it in one save.
    await page.locator('[data-testid=reference-folder-allow-changes]').first().click()
    await page.locator('[data-testid=allowed-folder-row]').first().waitFor({ timeout: 8000 })
    const movedRow = (await page.locator('[data-testid=allowed-folder-row]').first().innerText()).replace(/\s+/g, ' ')
    const afterMove = await findProject(page, NAME)
    check(/Can change/.test(movedRow) && (afterMove?.referenceDirectories ?? []).length === 0 && (afterMove?.allowedDirectories ?? []).length === 1, 'Allow changes moves the folder to Allowed', movedRow)
    await page.locator('[data-testid=allowed-folder-make-readonly]').first().click()
    await page.locator('[data-testid=reference-folder-row]').first().waitFor({ timeout: 8000 })
    const backAfter = await findProject(page, NAME)
    check((backAfter?.allowedDirectories ?? []).length === 0 && (backAfter?.referenceDirectories ?? []).length === 1, 'Make read only moves it back')
    // The working folder is refused in both cards.
    await refInput.fill(repo)
    await page.locator('[data-testid=reference-folder-add]').click()
    check(/This is the project folder\. Agents can already change files in it\./.test(await page.locator('[data-testid=reference-folder-error]').innerText().catch(() => '')), 'the working folder is refused as a reference folder')
    await allowedInput.fill(repo)
    await page.locator('[data-testid=allowed-folder-add]').click()
    check(/This is the project folder\. Agents can already change files in it\./.test(await page.locator('[data-testid=allowed-folder-error]').innerText().catch(() => '')), 'the working folder is refused as an allowed folder')
    await shot('settings-reference-folders')
    await allowedInput.fill('')
    await refInput.fill('')
    await page.locator('[data-testid=reference-folder-remove]').first().click()
    await page.locator('[data-testid=reference-folders-empty]').waitFor({ timeout: 8000 }).catch(() => {})
    check(((await findProject(page, NAME))?.referenceDirectories ?? []).length === 0, 'Remove clears the reference folder')
  }

  // Rules panel: refuse Edit, accept both prefix forms.
  const ruleInput = page.locator('[data-testid=rule-input]')
  // The panel can re-render (a rules refresh) between the fill and the click and clear the draft: "Enter a rule first".
  let refusal = ''
  for (let attempt = 0; attempt < 4; attempt++) {
    await ruleInput.fill('Edit')
    await page.waitForFunction(() => document.querySelector('[data-testid=rule-input]')?.value === 'Edit', null, { timeout: 3000 }).catch(() => {})
    await page.locator('[data-testid=rule-add]').click()
    refusal = await page.locator('[data-testid=rule-draft-error]').innerText().catch(() => '')
    if (!/Enter a rule first/.test(refusal)) break
    await page.waitForTimeout(500)
  }
  check(/whole-tool Edit rule/.test(refusal), 'the rules panel refuses a whole-tool Edit rule with a reason', refusal)
  await ruleInput.fill('Edit(/Users/me/docs/**)')
  await page.locator('[data-testid=rule-add]').click()
  const slash = await page.locator('[data-testid=rule-draft-error]').innerText().catch(() => '')
  check(/write \/\/ for an absolute path/.test(slash), 'a single leading / on a file rule is refused with the // hint', slash)
  await ruleInput.fill('Bash(rm -rf:*)')
  check(/Careful/.test(await page.locator('[data-testid=rule-draft-warning]').innerText().catch(() => '')), 'a destructive prefix shows a warning before Add')
  for (const rule of ['Bash(npm test:*)', 'Bash(npm test *)']) {
    await ruleInput.fill(rule)
    const kind = await page.locator('[data-testid=rule-draft-kind]').innerText().catch(() => '')
    check(/^Command prefix: .*Takes effect in open runs too\.$/.test(kind), `the draft line names ${rule} a command prefix that applies live`, kind)
    await page.locator('[data-testid=rule-add]').click()
    await page.locator(`[data-testid=rule-row][data-rule="${rule}"]`).waitFor({ timeout: 8000 }).catch(() => {})
    const chip = await page.locator(`[data-testid=rule-row][data-rule="${rule}"] [data-testid=rule-kind]`).innerText().catch(() => '')
    check(chip === 'command prefix', `${rule} is saved and marked command prefix`, chip)
  }
  await shot('settings-rules')
  const focusedName = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.getAttribute('data-testid') ?? '')
  const expectFocus = ['Remove rule Bash(npm test *)', 'New permission rule']
  for (const [i, rule] of ['Bash(npm test:*)', 'Bash(npm test *)'].entries()) {
    await page.getByRole('button', { name: `Remove rule ${rule}`, exact: true }).click().catch(() => {})
    await sleep(400)
    const focused = await focusedName()
    check(focused === expectFocus[i], `after removing ${rule} focus moves to ${expectFocus[i]}`, focused)
  }

  // ---- Project settings panes: acceptance checks (config-review spec 8) ----
  const paneTab = async (name) => {
    await projectTab(page, 'Settings').click()
    await page.getByRole('tab', { name, exact: true }).click()
    await page.locator('.settings-pane-title').waitFor({ timeout: 10_000 })
    await sleep(300)
  }
  const setAdvanced = (pane, open) =>
    page.evaluate(([p, o]) => {
      const el = document.querySelector(`details[data-testid=settings-advanced][data-pane="${p}"]`)
      if (el) el.open = o
    }, [pane, open])
  /** Tab stops from the pane h2 to the end of the pane: visible, enabled, tabbable controls (radios count once per name). */
  const tabStops = () =>
    page.evaluate(() => {
      const panel = document.querySelector('[role=tabpanel]')
      if (!panel) return []
      const sel = 'a[href], button, input, select, textarea, summary, [tabindex]'
      const seen = new Set()
      const out = []
      for (const el of panel.querySelectorAll(sel)) {
        if (el.disabled || el.getAttribute('tabindex') === '-1' || !el.checkVisibility()) continue
        if (el.closest('[data-testid=mock-adapter-toggle]') || el.matches('[data-testid=mock-adapter-toggle]')) continue
        if (el.type === 'radio') {
          const key = `radio:${el.name}`
          if (seen.has(key)) continue
          seen.add(key)
        }
        out.push(el.getAttribute('aria-label') || el.getAttribute('data-testid') || el.textContent.trim().slice(0, 30) || el.tagName)
      }
      return out
    })
  const scrollFits = () => page.evaluate(() => {
    const s = document.querySelector('.settings-scroll')
    return { sh: s?.scrollHeight ?? 0, ch: s?.clientHeight ?? 0 }
  })
  const setProjectAuth = (kind) =>
    page.evaluate(async (k) => {
      const list = await window.orgai.connections.list()
      const conn = list.find((c) => c.connection.id === 'anthropic').connection
      await window.orgai.connections.update({ ...conn, auth: k === 'apiKey' ? { kind: 'apiKey', envVar: 'ANTHROPIC_API_KEY' } : { kind: 'subscription' } })
    }, kind)
  const reloadToSettings = async () => {
    await page.reload()
    await page.waitForSelector('.sidebar', { timeout: 30_000 })
    await openProject(page, NAME)
  }
  const originalAuth = await page.evaluate(async () => (await window.orgai.connections.list()).find((c) => c.connection.id === 'anthropic').connection.auth)
  const anyConnected = await page.evaluate(async () => (await window.orgai.connections.list()).some((c) => c.status.state === 'connected'))
  log('anthropic connection auth before the pane checks:', JSON.stringify(originalAuth))

  for (const [w, h] of [
    [1024, 640],
    [1600, 1000]
  ]) {
    const tag = `${w}x${h}`
    await setSize(w, h)
    for (const theme of ['dark', 'light']) {
      await setTheme(theme)
      // (2) Permissions at rest does not scroll at 1024x640.
      await paneTab('Permissions')
      await setAdvanced('project-permissions', false)
      const summaryToggle = page.locator('[data-testid=permissions-summary-toggle]')
      if ((await summaryToggle.getAttribute('aria-expanded')) === 'true') await summaryToggle.click()
      await sleep(200)
      check((await page.locator('[data-testid=permissions-summary-toggle]').getAttribute('aria-expanded')) === 'false', `the Rules and folders summary starts hidden ${tag} ${theme}`)
      const fit = await scrollFits()
      // ui-overhaul: the mode is a card group with its effects table, so the pane may scroll; the cards are in view.
      const cards = await page.locator('[data-testid=permission-mode-cards]').boundingBox()
      check(!!cards && cards.y + cards.height <= h, `the mode cards are in view at rest ${tag} ${theme}`, JSON.stringify({ fit, cards }))
      // (5) tab stops at rest: the mode group (one stop), More options, the rules summary and Advanced.
      const perm = await tabStops()
      check(perm.length <= 4, `Permissions has at most 4 tab stops at rest ${tag} ${theme}`, perm.join(' | '))
      await shot(`pane-permissions-${tag}-${theme}`)
      await paneTab('Basics')
      const gen = await tabStops()
      if (anyConnected) check(gen.length <= 4, `General has at most 4 tab stops at rest ${tag} ${theme}`, gen.join(' | '))
      else log(`SKIP General tab stop count ${tag} ${theme}: no connection connected (the Connection section adds links), saw ${gen.length}`)
      const wd = page.locator('[data-testid=project-path]')
      check((await wd.getAttribute('title')) === repo && (await page.locator('input[aria-label="Working directory"]').count()) === 0, `the working directory is a read-only path with the full path in its title ${tag} ${theme}`)
      await shot(`pane-general-${tag}-${theme}`)
      // (4) subscription project: plan guard line, no percent input at rest.
      await paneTab('Spending limits')
      await setAdvanced('project-limits', false)
      await sleep(200)
      const lim = await tabStops()
      // ui-overhaul Limits board (ux-review H2): every limit a person sets is on the page with Advanced closed.
      const limAtRest = await Promise.all(['limit-run-input', 'limit-day-input', 'limit-month-input'].map((id) => page.locator(`[data-testid=${id}]`).isVisible()))
      check(limAtRest.every(Boolean), `Limits shows the per-run, day and month limits at rest ${tag} ${theme}`, `${limAtRest.join(',')} | ${lim.join(' | ')}`)
      check((await page.locator('[data-testid=plan-guard-line]').count()) === 1, `Limits shows the plan guard line on a subscription project ${tag} ${theme}`)
      check((await page.locator('[role=tabpanel] input[type=number]:visible').count()) === 3, `only the per-run, day and month number inputs are visible at rest on a subscription project ${tag} ${theme}`)
      // N2: the line says only what runs: no five-hour promise unless the share is set.
      const guardText = await page.locator('[data-testid=plan-guard-line]').innerText()
      check(!/five-hour/i.test(guardText) && /past 80% of your weekly window/.test(guardText) && /pauses until it resets/.test(guardText), `the plan guard line promises no five-hour stop without a share ${tag} ${theme}`, guardText)
      await shot(`pane-limits-${tag}-${theme}`)
    }
  }

  // N2: with a five-hour share set the line names it; cleared again afterwards.
  {
    await paneTab('Spending limits')
    await setAdvanced('project-limits', true)
    const share = page.getByLabel('Stop at a share of the five-hour window (%)', { exact: true })
    await share.fill('30')
    await sleep(600)
    const withShare = await page.locator('[data-testid=plan-guard-line]').innerText()
    check(/Stops at 30% of the five-hour window\./.test(withShare), 'the plan guard line names a set five-hour share', withShare)
    await share.fill('')
    await sleep(600)
    check(!/five-hour/.test(await page.locator('[data-testid=plan-guard-line]').innerText()), 'clearing the share drops the five-hour sentence')
    await setAdvanced('project-limits', false)
  }

  // The Limits and Permissions Advanced disclosures stay as the user left them across a reload (the App panes are
  // checked in connections.mjs), and a closed one stays closed.
  {
    for (const pane of ['project-limits', 'project-permissions']) {
      const name = pane === 'project-limits' ? 'Spending limits' : 'Permissions'
      await paneTab(name)
      await setAdvanced(pane, true)
      await sleep(300)
      await reloadToSettings()
      await paneTab(name)
      const sel = `details[data-testid=settings-advanced][data-pane="${pane}"]`
      check(await page.locator(sel).evaluate((el) => el.open), `${pane} Advanced stays open after a reload`)
      await setAdvanced(pane, false)
      await sleep(300)
      await reloadToSettings()
      await paneTab(name)
      check(!(await page.locator(sel).evaluate((el) => el.open)), `${pane} Advanced stays closed after a reload`)
    }
  }

  // N8: one short-name table for the permission mode on both settings pages.
  {
    await paneTab('Permissions')
    const projectModes = await page.locator('[data-testid=permission-mode-cards] .perm-card-mode').allTextContents()
    check(projectModes.includes('Ask for everything risky') && projectModes.includes('Auto-accept edits'), 'the project mode cards use the shared short names', projectModes.join(' | '))
    // ui-overhaul mode cards: a pick saves, the effects table follows, More options toggles, Bypass asks first.
    const before = (await findProject(page, NAME))?.permissionMode
    const card = (m) => page.locator(`[data-testid=permission-mode-card][data-mode=${m}]`)
    const target = before === 'acceptEdits' ? 'default' : 'acceptEdits'
    await card(target).click()
    await sleep(700)
    check((await findProject(page, NAME))?.permissionMode === target, `clicking a mode card saves ${target}`)
    check((await card(target).locator('.perm-card-current').count()) === 1, 'the chosen card says Current')
    const firstCell = (await page.locator('[data-testid=permission-mode-effects] td').first().innerText()).trim()
    check(firstCell === (target === 'acceptEdits' ? 'Goes ahead' : 'Asks first'), 'the effects table follows the mode', firstCell)
    const more = page.locator('[data-testid=permission-mode-more]')
    check((await more.getAttribute('aria-expanded')) === 'false' && (await card('bypassPermissions').count()) === 0, 'More options starts closed')
    await more.click()
    check((await more.getAttribute('aria-expanded')) === 'true' && (await card('bypassPermissions').count()) === 1, 'More options shows the other modes')
    await card('bypassPermissions').click()
    const confirmBtn = page.locator('[data-testid=permission-bypass-confirm]')
    await confirmBtn.waitFor({ timeout: 5000 }).catch(() => {})
    check(await confirmBtn.isVisible(), 'Skip all checks asks for confirmation')
    await page.keyboard.press('Escape')
    await sleep(500)
    check((await findProject(page, NAME))?.permissionMode === target, 'cancelling the confirmation keeps the mode')
    await card(before ?? 'auto').click()
    await sleep(700)
    check((await findProject(page, NAME))?.permissionMode === (before ?? 'auto'), 'the mode is restored')
    // Arrowing through the cards previews a mode without saving it; Enter saves, Escape drops it.
    const saved = (await findProject(page, NAME))?.permissionMode
    await card(saved).locator('input').focus()
    await page.keyboard.press(saved === 'default' ? 'ArrowRight' : 'ArrowLeft')
    await sleep(700)
    const arrowed = await page.evaluate(() => document.activeElement?.getAttribute('value'))
    check((await findProject(page, NAME))?.permissionMode === saved && arrowed !== saved, 'arrowing to another mode card does not save it', `${saved} -> ${arrowed}`)
    check(await page.locator('[data-testid=permission-mode-pending]').isVisible(), 'the arrowed-to mode says it is not saved yet')
    check((await page.locator('[data-testid=permission-mode-use], [data-testid=permission-mode-keep]').count()) === 0, 'the preview has no Use or Keep button')
    await page.keyboard.press('Escape')
    await sleep(300)
    check((await page.locator('[data-testid=permission-mode-pending]').count()) === 0 && (await findProject(page, NAME))?.permissionMode === saved, 'Escape drops the preview')
    await card(saved).locator('input').focus()
    await page.keyboard.press(saved === 'default' ? 'ArrowRight' : 'ArrowLeft')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await sleep(300)
    check((await page.locator('[data-testid=permission-mode-pending]').count()) === 0 && (await findProject(page, NAME))?.permissionMode === saved, 'moving focus out of the cards drops the preview')
    await card(saved).locator('input').focus()
    await page.keyboard.press(saved === 'default' ? 'ArrowRight' : 'ArrowLeft')
    await page.keyboard.press('Enter')
    await sleep(700)
    check((await findProject(page, NAME))?.permissionMode === arrowed, 'Enter saves the arrowed-to mode', String(arrowed))
    await card(saved).click()
    await sleep(700)
    check((await findProject(page, NAME))?.permissionMode === saved, 'the mode is restored after the keyboard check')
  }

  // N10: with worktrees off, the review switch says why it is disabled. Both rows live on the Branches pane now
  // (Branches board "Where work happens"), no longer in Permissions > Advanced.
  {
    await paneTab('Permissions')
    await setAdvanced('project-permissions', true)
    check((await page.getByRole('switch', { name: 'Isolate writers in worktrees', exact: true }).count()) === 0, 'worktree isolation is no longer in Permissions > Advanced')
    await setAdvanced('project-permissions', false)
    await paneTab('Branches')
    await page.locator('[data-testid=work-copies-section]').waitFor({ timeout: 5000 }).catch(() => {})
    const iso = page.getByRole('switch', { name: 'Isolate writers in worktrees', exact: true })
    if ((await iso.count()) && (await iso.isEnabled())) {
      const wasOn = (await iso.getAttribute('aria-checked')) === 'true'
      if (wasOn) await iso.click()
      await sleep(400)
      const review = page.getByRole('switch', { name: "Review each report's changes before merge", exact: true })
      const reason = await review.evaluate((el) => {
        const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
        return ids.map((i) => document.getElementById(i)?.textContent ?? '').join(' ')
      })
      check((await review.isDisabled()) && /Needs worktree isolation/.test(reason), 'the disabled review switch explains it needs worktree isolation', reason)
      if (wasOn) await iso.click()
      await sleep(300)
    } else check(true, 'worktree isolation is not switchable here; the N10 check was skipped')
    // Branches board rules (code projects): main branch list from git, tests gate and failed-branch retention save.
    const rules = page.locator('[data-testid=branch-rules-section]')
    if (await rules.count()) {
      const mainSel = rules.getByRole('combobox', { name: 'Main branch', exact: true })
      await page.waitForFunction(() => !document.querySelector('[data-testid=branch-rules-section] select')?.disabled, null, { timeout: 8000 }).catch(() => {})
      const opts = await mainSel.locator('option').allTextContents()
      check(opts.length >= 1 && /^Automatic/.test(opts[0]), 'Main branch offers Automatic (the detected default) first', opts.join(' | '))
      const tests = page.locator('[data-testid=require-tests-switch]')
      const wasTests = (await tests.getAttribute('aria-checked')) === 'true'
      await tests.click()
      await sleep(700)
      check((await findProject(page, NAME))?.requireTestsPass === !wasTests, 'Tests must pass saves to the project')
      await tests.click()
      await sleep(700)
      const keep = rules.getByRole('combobox', { name: 'Keep branches of failed runs for', exact: true })
      await keep.selectOption('7')
      await sleep(700)
      check((await findProject(page, NAME))?.keepFailedBranchesDays === 7, 'Keep branches of failed runs saves the days')
      await keep.selectOption('')
      await sleep(700)
    } else check(true, 'not a code project here; the Branches rules check was skipped')

    // Day and month caps (Limits board): at rest when metered, in Advanced on a plan; saved to the project.
    await paneTab('Spending limits')
    if (!(await page.locator('[data-testid=limit-day-input]').isVisible().catch(() => false))) await setAdvanced('project-limits', true)
    // The caps show only once main measures project spend (LimitsSection PERIOD_CAPS_LIVE).
    if ((await page.locator('[data-testid=limit-day-input]').count()) === 0) {
      check(true, 'day and month caps are held back until project spend is measured; the caps check was skipped')
      await setAdvanced('project-limits', false)
    } else {
    await page.locator('[data-testid=limit-day-input]').fill('12.5')
    await page.locator('[data-testid=limit-day-input]').press('Enter')
    await sleep(800)
    check((await findProject(page, NAME))?.maxDailyUsd === 12.5, 'a day limit (with cents) saves to the project')
    await page.getByRole('radiogroup', { name: 'When a limit is reached' }).locator('label', { hasText: 'Stop the run' }).click()
    await sleep(700)
    check((await findProject(page, NAME))?.onSpendLimit === 'stop', '"Stop the run" saves')
    await page.getByRole('radiogroup', { name: 'When a limit is reached' }).locator('label', { hasText: 'Pause and ask me' }).click()
    await page.locator('[data-testid=limit-day-input]').fill('')
    await page.locator('[data-testid=limit-day-input]').press('Enter')
    await sleep(800)
    check((await findProject(page, NAME))?.maxDailyUsd === undefined, 'clearing the day limit removes it')
    await setAdvanced('project-limits', false)
    }
  }

  // N6: the Team tab reaches the Team assistant select in one click (Permissions > Advanced, select focused).
  {
    await projectTab(page, 'Team').click()
    const gear = page.locator('[data-testid=team-assistant-settings]')
    await gear.waitFor({ timeout: 10_000 })
    check((await gear.getAttribute('aria-label')) === 'Team assistant settings', 'the Team assistant tray offers "Team assistant settings"')
    await gear.click()
    await page.locator('[data-testid=team-assistant-select]').waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
    await sleep(500)
    check((await page.getByRole('tab', { name: 'Permissions', exact: true }).getAttribute('aria-selected')) === 'true', 'Team assistant settings opens the Permissions pane')
    check(await page.evaluate(() => document.querySelector('details[data-testid=settings-advanced][data-pane="project-permissions"]')?.open === true), 'Team assistant settings opens Permissions Advanced')
    check(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'team-assistant-select'), 'Team assistant settings focuses the Team assistant select')
    const teamShift = await windowShift(page)
    check(teamShift.ok, 'Team assistant settings leaves the window unshifted', JSON.stringify(teamShift))
    await setAdvanced('project-permissions', false)
  }

  // (4) metered project: no five-hour or weekly text, Advanced open or closed. The connection is restored afterwards.
  try {
    await setProjectAuth('apiKey')
    await reloadToSettings()
    for (const [w, h] of [
      [1024, 640],
      [1600, 1000]
    ]) {
      await setSize(w, h)
      for (const theme of ['dark', 'light']) {
        await setTheme(theme)
        const tag = `${w}x${h} ${theme}`
        await paneTab('Spending limits')
        for (const open of [false, true]) {
          await setAdvanced('project-limits', open)
          await sleep(200)
          const text = await page.locator('[role=tabpanel]').innerText()
          check(!/five-hour|weekly/i.test(text), `Limits has no five-hour or weekly text on an API-key project, Advanced ${open ? 'open' : 'closed'} ${tag}`, text.slice(0, 200))
        }
        await setAdvanced('project-limits', false)
        check((await page.locator('[data-testid=plan-guard-line]').count()) === 0, `no plan guard line on an API-key project ${tag}`)
        check((await page.getByRole('spinbutton', { name: 'Estimated-cost cap per run' }).count()) === 1, `the cost cap is visible at rest on an API-key project ${tag}`)
        if (w === 1600 && theme === 'dark') await shot('pane-limits-metered')
      }
    }
  } finally {
    await page.evaluate(async (auth) => {
      const list = await window.orgai.connections.list()
      const conn = list.find((c) => c.connection.id === 'anthropic').connection
      await window.orgai.connections.update({ ...conn, auth })
    }, originalAuth)
    await reloadToSettings()
  }
  await setTheme('dark')
  await setSize(1600, 1000)

  // Advanced behaviours on the Permissions pane: name, Enter and Space, focus ring, open state across a reload.
  await paneTab('Permissions')
  await setAdvanced('project-permissions', false)
  const sum = page.locator('details[data-testid=settings-advanced][data-pane=project-permissions] > summary')
  check((await sum.innerText()).trim() === 'Advanced settings' && !(await sum.getAttribute('aria-label')), 'the Advanced summary reads "Advanced settings" with no aria-label override')
  const adv = page.locator('details[data-testid=settings-advanced][data-pane=project-permissions]')
  await sum.focus()
  await page.keyboard.press('Enter')
  check(await adv.evaluate((el) => el.open), 'Enter opens Advanced settings')
  await page.keyboard.press('Space')
  check(!(await adv.evaluate((el) => el.open)), 'Space closes Advanced settings')
  const ring = await sum.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { style: cs.outlineStyle, width: cs.outlineWidth, shadow: cs.boxShadow, focus: el.matches(':focus-visible') }
  })
  check(ring.focus && ring.style !== 'none' && parseFloat(ring.width) > 0, 'the Advanced summary shows a focus ring when keyboard focused', JSON.stringify(ring))
  await page.keyboard.press('Enter')
  check(await adv.evaluate((el) => el.open), 'Advanced reopens before the reload')
  check(await page.getByRole('switch', { name: 'Let runs message each other' }).isVisible(), 'the Runs rows are visible in the open Advanced settings')
  // The details toggle event stores the state asynchronously: wait for the stored value before reloading (slow CI runners).
  await page.waitForFunction(() => localStorage.getItem('orgai.settingsAdvanced.project-permissions') === '1', null, { timeout: 5_000 }).catch(() => {})
  await reloadToSettings()
  await paneTab('Permissions')
  await adv.waitFor({ timeout: 10_000 })
  check(await adv.evaluate((el) => el.open), 'the open Advanced state survives a reload')
  await setAdvanced('project-permissions', false)

  // Summary counts after the earlier steps: no folders or rules are left, so the row reads None yet.
  check(/None yet/.test(await page.locator('[data-testid=permissions-summary]').innerText()), 'the summary reads None yet after every folder and rule was removed')
  check((await page.locator('[data-testid=permission-mode-default]').innerText()).startsWith('App default for new projects:'), 'the mode row shows the App default hint')

  // (8) No "Claude" in permission copy; try to put the project on OpenAI first.
  const toOpenAi = await page.evaluate(async (name) => {
    try {
      const list = await window.orgai.projects.list()
      const p = list.find((x) => x.name === name)
      if (!p) return 'no project'
      await window.orgai.projects.save({ ...p, provider: { ...p.provider, connection: 'openai' } })
      const after = (await window.orgai.projects.list()).find((x) => x.name === name)
      return after?.provider?.connection === 'openai' ? 'openai' : `stayed ${after?.provider?.connection}`
    } catch (e) {
      return `error ${e}`
    }
  }, NAME)
  log('project connection switch to openai:', toOpenAi)
  if (toOpenAi === 'openai') await reloadToSettings()
  await paneTab('Permissions')
  await setAdvanced('project-permissions', true)
  await page.locator('[data-testid=permissions-summary-toggle]').click()
  const paneText = await page.locator('[role=tabpanel]').innerText()
  check(!/Claude/.test(paneText), `no "Claude" in the Permissions pane text (project on ${toOpenAi === 'openai' ? 'OpenAI' : 'the default connection; the mock could not switch to OpenAI'})`, (paneText.match(/.{0,40}Claude.{0,40}/) ?? [''])[0])
  await setAdvanced('project-permissions', false)
  if (toOpenAi === 'openai') {
    await page.evaluate(async (name) => {
      const p = (await window.orgai.projects.list()).find((x) => x.name === name)
      const { connection: _c, ...provider } = p.provider
      await window.orgai.projects.save({ ...p, provider })
    }, NAME)
    await reloadToSettings()
  }

  // ---- [mock:fatigue] (guarded: SKIP until the runtime marker is merged) ----
  writeScript({ delayMs: 250 })
  await startRun('[mock:fatigue] tidy up')
  const f1 = await nextCard('', 10_000)
  if (!f1 || !/npm test/.test(f1)) {
    // Without the marker the default work script runs: its only ask is mock-report-1's Edit of src/example.ts.
    if (f1) {
      const loc = page.locator(`${CARD} [data-testid=perm-location]`)
      const text = await loc.innerText().catch(() => '')
      check((await loc.getAttribute('data-kind').catch(() => null)) === 'project' && text.includes('src/example.ts'), "the default script's Edit card says In the project with its file", text)
      await answer('Allow once')
    }
    log('SKIP [mock:fatigue]: no npm test card within 10 s (runtime marker not merged yet)')
  } else {
    const chips = await page.locator(`${CARD} [data-testid=perm-rule-chip]`).allInnerTexts()
    check(chips.some((c) => c.includes('Bash(npm test:*)')), 'the fatigue cd && npm test card offers Bash(npm test:*)', chips.join(' | '))
    check(/Run npm test/.test(f1), 'the fatigue card title names npm test', f1)
    await answer('Allow for session')
    let sawOutside = false
    let repeatAsked = false
    let prev = f1
    for (let i = 0; i < 6; i++) {
      const next = await nextCard(prev, 6000)
      if (!next) break
      if (/npm test/.test(next)) repeatAsked = true
      const kind = await page.locator(`${CARD} [data-testid=perm-location]`).getAttribute('data-kind').catch(() => null)
      if (kind === 'outside') {
        sawOutside = true
        const text = await page.locator(`${CARD} [data-testid=perm-location]`).innerText()
        check(text.includes('Outside the project'), 'the fatigue outside edit says Outside the project', text)
        const effect = await page.locator(`${CARD} [data-testid=perm-scope-project]`).innerText().catch(() => '')
        check(/allowed folders|Edit freely, ask for commands/.test(effect), 'the outside edit explains what Always allow saves', effect)
        await shot('fatigue-outside')
      }
      prev = next
      await answer('Allow once')
    }
    check(sawOutside, 'the fatigue run raised an outside-the-project edit card')
    check(!repeatAsked, 'after Allow for session the repeat cd && npm test raised no card')
  }
  await endRun()

  // ---- [mock:auto-denied]: auto mode blocks `git push origin dev`; OrgAI raises the allow-once card itself ----
  const RULES_CARD = 'section.frame-tray article.decision-card[data-kind="rules"]'
  const latestRun = async () => {
    const runs = await page.evaluate((id) => window.orgai.runs.list(id), project?.id)
    const newest = [...(runs ?? [])].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0]
    return newest ? JSON.stringify(await page.evaluate((id) => window.orgai.runs.get(id), newest.id)) : ''
  }
  /** Wait until the newest run's record contains `text` (or the timeout); returns the record as JSON. */
  const runHas = async (text, timeout = 15_000) => {
    let rec = ''
    for (const start = Date.now(); Date.now() - start < timeout; await sleep(300)) {
      rec = await latestRun()
      if (rec.includes(text)) break
    }
    return rec
  }
  const rulesCard = async () => {
    try {
      await page.locator(RULES_CARD).first().waitFor({ timeout: 15_000 })
    } catch {
      return ''
    }
    await sleep(300)
    return (await page.locator(RULES_CARD).first().textContent()) ?? ''
  }
  const AUTO = `${CARD} [data-testid="perm-auto-denied"]`
  /** Wait for an allow-once card (a permission card with the perm-auto-denied block); returns the card's text, '' on timeout. */
  const autoCard = async () => {
    try {
      await page.locator(AUTO).first().waitFor({ timeout: 15_000 })
    } catch {
      return ''
    }
    await sleep(300)
    return (await page.locator(CARD).first().textContent()) ?? ''
  }
  /** The buttons the card offers, by accessible name. */
  const cardButtons = async () => (await page.locator(CARD).first().getByRole('button').allInnerTexts()).map((t) => t.trim()).filter(Boolean)
  const checkAutoCard = async (text, label) => {
    const reason = (await page.locator(AUTO).first().textContent().catch(() => '')) ?? ''
    check(/Auto mode blocked this call\./.test(reason), `${label}: the perm-auto-denied block carries the "Auto mode blocked" reason`, reason.slice(0, 300))
    check(reason.includes('allowing lets it run once, exactly as shown'), `${label}: the reason says an allow runs it once, exactly as shown`, reason.slice(0, 300))
    check(reason.includes('Pushing to a remote branch is outside the task'), `${label}: the provider note is quoted on the card`, reason.slice(0, 400))
    check(text.includes('git push origin dev'), `${label}: the card shows the exact command`, text.slice(0, 300))
    check(!/\u001b|\[31m|\[0m/.test(text), `${label}: no escape codes on the card`, text.slice(0, 300))
    const buttons = await cardButtons()
    check(buttons.includes('Allow once') && buttons.includes('Deny'), `${label}: the card offers Allow once and Deny`, buttons.join(' | '))
    check(!buttons.some((b) => /Always allow|Allow for session|Allow for this run/.test(b)), `${label}: no Always allow, session or run choice`, buttons.join(' | '))
    check((await page.locator(`${CARD} [data-testid=perm-rule-chip]`).count()) === 0, `${label}: no rule chips`)
  }
  const pushedCount = (rec) => (rec.match(/Pushed to origin\/dev\./g) ?? []).length

  writeScript({ delayMs: 250 })
  await startRun('[mock:auto-denied] push the branch')
  const allowText = await autoCard()
  if (!allowText) {
    check(false, 'the [mock:auto-denied] run raised an allow-once card (perm-auto-denied) within 15 s')
  } else {
    await checkAutoCard(allowText, 'first push')
    await shot('auto-denied-card')
    await answer('Allow once')
    await page.locator(AUTO).first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {})
    // The identical push after the allowance is consumed is a fresh decision: a second allow-once card, denied here.
    const again = await autoCard()
    check(!!again, 'the next identical push (allowance consumed) is asked afresh')
    if (again) await answer('Deny')
    const gh = await rulesCard()
    check(gh.includes('Bash(gh pr create:*)'), 'gh pr create --fill gets the rules card Bash(gh pr create:*)', gh.slice(0, 300))
    check(/Auto mode blocked this call\./.test(gh), 'the gh rules card carries the "Auto mode blocked" reason', gh.slice(0, 300))
    if (gh) await page.locator(RULES_CARD).first().getByRole('button', { name: 'Allow for this run', exact: true }).click()
    const rec = await runHas('Mock: the auto-denied script is done.')
    check(pushedCount(rec) === 1, 'Allow once lets exactly one identical retry through', String(pushedCount(rec)))
    check(!rec.includes('Force-pushed to origin/dev.'), 'the allowance does not let git push origin dev --force through', rec.slice(-400))
    check(rec.includes('You denied this exact call earlier in this run, so OrgAI did not ask again.'), 'after the deny the identical push is not asked again', rec.slice(-600))
    check(rec.includes('Opened pull request #1.'), 'the granted gh rule lets the retried gh call through', rec.slice(-400))
    check((await page.locator(CARD).count()) === 0 && (await page.locator(RULES_CARD).count()) === 0, 'no card left open at the end')
  }
  await endRun()
  await startRun('[mock:auto-denied] push again')
  const denyText = await autoCard()
  if (!denyText) {
    check(false, 'the second [mock:auto-denied] run raised an allow-once card within 15 s')
  } else {
    await answer('Deny')
    const gh = await rulesCard()
    if (gh) await page.locator(RULES_CARD).first().getByRole('button', { name: 'Deny', exact: true }).click()
    const rec = await runHas('Mock: the auto-denied script is done.')
    check(pushedCount(rec) === 0, 'denying lets nothing through', rec.slice(-400))
    check((rec.match(/You denied this exact call earlier in this run/g) ?? []).length >= 2, 'the denied push is remembered: later identical pushes are not asked again', rec.slice(-600))
    check((await page.locator(CARD).count()) === 0, 'no second allow-once card after the deny')
  }
  await endRun()

  // ---- [mock:folder-offer]: the folder offer on the permission card (docs/design/permissions.md "Folder offer") ----
  // The root asks five times under S = <project>-shared (read, read, grep, edit, read). The third ask carries the offer.
  // Projects are made through the New project form (pickSetup); S is created on disk because a grant of a folder that does
  // not exist fails closed to once. Mock only: the live adapters' behaviour for a folder granted mid-run is not covered here.
  const OFFER = `${CARD} [data-testid="perm-folder-offer"]`
  const FO_DONE = 'Mock: the folder offer script is done.'
  const sharedOf = (dir) => path.join(path.dirname(dir), `${path.basename(dir)}-shared`)
  const sameDir = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  const createEngagementProject = async (name, dir) => {
    fs.mkdirSync(dir, { recursive: true })
    await gotoProjects(page)
    const form = await openProjectForm(page)
    await checkRadio(form.locator('[data-testid=project-kind-option][data-kind=engagement] input[type=radio]'), 'the Engagement kind')
    await form.getByLabel('Name', { exact: true }).fill(name)
    await form.getByLabel('Working folder', { exact: true }).fill(dir)
    await pickSetup(form, true)
    await form.getByRole('button', { name: 'Create project', exact: true }).click()
    await page.waitForSelector('[data-testid=dashboard]', { state: 'detached', timeout: 60_000 })
    return findProject(page, name)
  }
  const allowedOf = async (name) => (await findProject(page, name))?.allowedDirectories ?? []
  let foProjectId = ''
  /** Wait until the newest run OF THIS SECTION'S PROJECT contains `text`; returns its record as JSON. */
  const foHas = async (text, timeout = 15_000) => {
    let rec = ''
    for (const start = Date.now(); Date.now() - start < timeout; await sleep(300)) {
      const runs = await page.evaluate((id) => window.orgai.runs.list(id), foProjectId)
      const newest = [...(runs ?? [])].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0]
      rec = newest ? JSON.stringify(await page.evaluate((id) => window.orgai.runs.get(id), newest.id)) : ''
      if (rec.includes(text)) break
    }
    return rec
  }
  /**
   * Scroll the offer's effect sentence into view inside ITS OWN scroller (the card body) and say whether it then lies fully
   * above the footer inside the card body. Reports the geometry. Never scrolls the page itself.
   */
  const effectReachable = () =>
    page.evaluate(([eff]) => {
      const el = document.querySelector(eff)
      if (!el) return { ok: false, why: 'no effect element' }
      let sc = el.parentElement
      while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement
      // The TEXT's own box (not the element's: a stretched paragraph is a separate finding, checked by `blank`).
      const textRect = () => {
        const rg = document.createRange()
        rg.selectNodeContents(el)
        return rg.getBoundingClientRect()
      }
      const t0 = textRect()
      const foot = document.querySelector('section.frame-tray article.decision-card[data-kind="permission"] .decision-footer')?.getBoundingClientRect()
      if (sc) {
        const sr = sc.getBoundingClientRect()
        sc.scrollTop += t0.top - sr.top - 8
      }
      const r = textRect()
      const area = sc ? sc.getBoundingClientRect() : null
      const blank = Math.round(el.getBoundingClientRect().height - r.height)
      const ok = !!foot && r.bottom <= foot.top + 1 && r.top >= (area ? area.top - 1 : 0) && r.bottom <= window.innerHeight
      return { ok, blank, scroller: sc ? sc.className : null, scrollable: !!sc, text: [Math.round(r.top), Math.round(r.bottom)], footTop: foot ? Math.round(foot.top) : null, area: area ? [Math.round(area.top), Math.round(area.bottom)] : null, vh: window.innerHeight }
    }, [`${OFFER} [data-testid=perm-folder-effect]`])
  /** Put keyboard focus on a card button (a decision card never takes focus from the composer's text field). */
  const focusButton = async (id) => {
    await page.locator(`${CARD} [data-testid="${id}"]`).focus()
    return page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '')
  }
  /** The next card's label, whether it carries the offer, and its text; null when no new card shows within the time. */
  const foStep = async (prev, timeout = 15_000) => {
    const label = await nextCard(prev, timeout)
    if (!label) return null
    return { label, offer: (await page.locator(OFFER).count()) > 0, text: (await page.locator(CARD).first().innerText().catch(() => '')).replace(/\s+/g, ' ') }
  }
  const foAnswerTestId = async (id) => {
    await page.locator(`${CARD} [data-testid="${id}"]`).click()
    await sleep(400)
  }
  /** Answer Allow once on cards until the script is done; returns how many cards came and how many carried the offer. */
  const foFinish = async (prev) => {
    let n = 0
    let offers = 0
    for (let step = await foStep(prev, 6000); step; step = await foStep(step.label, 6000)) {
      n++
      if (step.offer) offers++
      await answer('Allow once')
    }
    return { n, offers }
  }
  const openAllowedFolders = async (name) => {
    await openProject(page, name)
    await openPermissionsPane()
    await openAllowed()
  }
  const removeAllAllowed = async () => {
    for (let i = 0; i < 25 && (await page.locator('[data-testid=allowed-folder-remove]').count()); i++) {
      await page.locator('[data-testid=allowed-folder-remove]').first().click()
      await sleep(300)
    }
  }
  const stage = async (dir) => {
    fs.mkdirSync(sharedOf(dir), { recursive: true })
    writeScript({ delayMs: 250 })
  }

  for (const kind of ['code', 'engagement']) {
    const noun = kind === 'engagement' ? 'engagement' : 'project'
    const FN = `E2E folder offer ${kind} (orgai test)`
    const dir = path.join(base, `fo-${kind}`)
    let proj
    if (kind === 'code') {
      makeFixtureRepo(`fo-${kind}`, { at: dir })
      proj = await createProject(page, { mode: 'existing', path: dir, name: FN })
    } else {
      proj = await createEngagementProject(FN, dir)
    }
    check(!!proj, `folder offer ${kind}: project created`)
    if (!proj) continue
    foProjectId = proj.id
    const S = sharedOf(dir)
    await stage(dir)
    await setSize(1600, 1000)
    await openProject(page, FN)

    // Run 1: Allow once on cards 1 and 2 (no offer), the offer on card 3, then "Allow this folder for the project".
    await startRun('[mock:folder-offer] read the shared notes')
    const c1 = await foStep('')
    check(!!c1 && !c1.offer, `folder offer ${kind}: no offer on the first card`, c1?.label)
    await answer('Allow once')
    const c2 = await foStep(c1?.label ?? '')
    check(!!c2 && !c2.offer, `folder offer ${kind}: no offer on the second card`, c2?.label)
    await answer('Allow once')
    const c3 = await foStep(c2?.label ?? '')
    check(!!c3 && c3.offer, `folder offer ${kind}: the offer appears on the third card`, c3?.text.slice(0, 300))
    if (c3?.offer) {
      const head = (await page.locator(`${OFFER} .perm-folder-offer-head`).innerText()).replace(/\s+/g, ' ')
      check(/This run has asked 3 times to read files in/.test(head), `folder offer ${kind}: the offer says the count and the access`, head)
      const shown = await page.locator(`${OFFER} [data-testid=perm-folder-path]`).innerText()
      check(shown.includes(path.basename(S)), `folder offer ${kind}: the offer names the folder`, shown)
      check((await page.locator(`${OFFER} [data-testid=perm-folder-path]`).getAttribute('title')) === S, `folder offer ${kind}: the folder's full path is the title`)
      const effect = await page.locator(`${OFFER} [data-testid=perm-folder-effect]`).innerText()
      check(effect.includes(`in this ${noun} read and change files there`) && !/without asking/i.test(effect), `folder offer ${kind}: the effect line names the ${noun} and never says "without asking"`, effect)
      const names = {
        once: (await page.locator(`${CARD} [data-testid=perm-allow-once]`).innerText()).trim(),
        folder: (await page.locator(`${CARD} [data-testid=perm-allow-folder]`).innerText()).trim(),
        run: (await page.locator(`${CARD} [data-testid=perm-allow-folder-run]`).innerText()).trim()
      }
      check(names.once === 'Allow once' && names.folder === `Allow this folder for the ${noun}` && names.run === 'Allow for this run', `folder offer ${kind}: button names`, JSON.stringify(names))
      check((await page.locator(CARD).first().getByRole('button', { name: 'Deny', exact: true }).count()) === 1, `folder offer ${kind}: Deny is on the card`)
      // The card's autofocus yields to the composer's text field (by design), so only the primary look is checked here.
      check(((await page.locator(`${CARD} [data-testid=perm-allow-once]`).getAttribute('class')) ?? '').includes('primary'), `folder offer ${kind}: Allow once is the primary button`)
      check((await page.locator(`${CARD} [data-testid=perm-settings-link]`).innerText()).includes('Allowed folders in settings'), `folder offer ${kind}: the settings link says Allowed folders`)
      if (kind === 'code') {
        await shot('folder-offer-card')
        // The ordinary (short) path at the small size: is the effect sentence reachable, and is the card's body scrollable?
        await setSize(1024, 640)
        await sleep(300)
        const geo = await effectReachable()
        log('folder offer 1024x640 default path geometry', JSON.stringify(geo))
        check(geo.blank < 40, 'folder offer code: the effect paragraph is as tall as its text (no stretched blank area)', JSON.stringify(geo))
        check(geo.ok, 'folder offer code: the effect sentence is reachable by scrolling the card body at 1024x640 with an ordinary path', JSON.stringify(geo))
        await shot('folder-offer-card-1024x640')
        await setSize(1600, 1000)
      }
      check((await allowedOf(FN)).length === 0, `folder offer ${kind}: nothing saved before the answer`)
      await foAnswerTestId('perm-allow-folder')
    }
    const rec1 = await foHas(FO_DONE)
    check(rec1.includes(FO_DONE), `folder offer ${kind}: the script finished after the project answer`)
    check((await page.locator(CARD).count()) === 0, `folder offer ${kind}: later calls under the folder raised no card`)
    const saved1 = await allowedOf(FN)
    check(saved1.length === 1 && sameDir(saved1[0], S), `folder offer ${kind}: "Allow this folder" saved the folder to the project`, JSON.stringify(saved1))
    const receipt = page.locator('[data-testid=decision-receipt-folders]')
    check((await receipt.count()) === 1, `folder offer ${kind}: the tray receipt links to Allowed folders`)
    if (await receipt.count()) {
      await receipt.click()
      await page.locator('[data-testid=allowed-folder-row]').first().waitFor({ timeout: 8000 }).catch(() => {})
      const rows = await page.locator('[data-testid=allowed-folder-row]').allInnerTexts()
      check(rows.some((r) => r.includes(path.basename(S))), `folder offer ${kind}: the receipt opens Allowed folders with the folder listed`, rows.join(' | '))
    } else {
      await openAllowedFolders(FN)
    }
    await endRun()

    // Remove it again in Settings, then run 2: "Allow for this run" saves nothing to the project and ends the asking.
    await openProject(page, FN)
    await openPermissionsPane()
    await openAllowed()
    await removeAllAllowed()
    check((await allowedOf(FN)).length === 0, `folder offer ${kind}: the folder is removed again in Settings`)
    await startRun('[mock:folder-offer] second run')
    let s = await foStep('')
    check(!!s && !s.offer, `folder offer ${kind}: a new run asks again from the first card with no offer (the count is per run)`, s?.label)
    await answer('Allow once')
    s = await foStep(s?.label ?? '')
    await answer('Allow once')
    s = await foStep(s?.label ?? '')
    check(!!s && s.offer, `folder offer ${kind}: run 2 gets the offer on its third card`)
    if (s?.offer) await foAnswerTestId('perm-allow-folder-run')
    const rec2 = await foHas(FO_DONE)
    check(rec2.includes(FO_DONE), `folder offer ${kind}: run 2 finished after "Allow for this run"`)
    check((await page.locator(CARD).count()) === 0, `folder offer ${kind}: "Allow for this run" stopped the cards for the run`)
    check((await allowedOf(FN)).length === 0, `folder offer ${kind}: "Allow for this run" saved nothing to the project`, JSON.stringify(await allowedOf(FN)))
    check(rec2.includes('Allowed folder for this run only'), `folder offer ${kind}: the run log says the folder is for this run only`)
    await endRun()

    // Run 3: Enter on the focused card is Allow once, never the folder grant. Then the card 4 offer, and card 5 without.
    await startRun('[mock:folder-offer] third run, Enter')
    s = await foStep('')
    await answer('Allow once')
    s = await foStep(s?.label ?? '')
    await answer('Allow once')
    s = await foStep(s?.label ?? '')
    check(!!s && s.offer, `folder offer ${kind}: run 3 gets the offer on its third card`)
    const focus3 = await focusButton('perm-allow-once')
    check(focus3 === 'perm-allow-once', `folder offer ${kind}: Allow once can take the keyboard focus`, focus3)
    await page.keyboard.press('Enter')
    await sleep(500)
    const s4 = await foStep(s?.label ?? '')
    check(!!s4 && s4.offer, `folder offer ${kind}: after Enter (Allow once) the asking continues and card 4 carries the offer`, s4?.label)
    check(/change files in/.test(s4?.text ?? ''), `folder offer ${kind}: card 4 says change`, s4?.text.slice(0, 200))
    check((await allowedOf(FN)).length === 0, `folder offer ${kind}: Enter saved no folder`, JSON.stringify(await allowedOf(FN)))
    await answer('Allow once')
    const s5 = await foStep(s4?.label ?? '', 6000)
    check(!!s5 && !s5.offer, `folder offer ${kind}: card 5 has no offer after two declines`, s5?.label)
    if (s5) await answer('Allow once')
    check((await foHas(FO_DONE)).includes(FO_DONE), `folder offer ${kind}: run 3 finished`)
    await endRun()

    // Run 4: Deny on the offer keeps asking (the next, different call still asks) and saves nothing.
    await startRun('[mock:folder-offer] fourth run, Deny')
    s = await foStep('')
    await answer('Deny')
    s = await foStep(s?.label ?? '')
    await answer('Deny')
    s = await foStep(s?.label ?? '')
    check(!!s && s.offer, `folder offer ${kind}: run 4 offers on the third card after two denials`)
    if (s?.offer) await answer('Deny')
    const d4 = await foStep(s?.label ?? '', 8000)
    check(!!d4, `folder offer ${kind}: after Deny the next call (a different one) still asks`, d4?.label)
    if (d4) await answer('Deny')
    const rest = await foFinish(d4?.label ?? '')
    log(`folder offer ${kind}: after three denials card 4 offer=${d4?.offer}; further cards ${rest.n}, offers ${rest.offers}`)
    check((await allowedOf(FN)).length === 0, `folder offer ${kind}: Deny saved no folder`)
    check((await page.locator(CARD).count()) === 0, `folder offer ${kind}: no card left open`)
    await endRun()
    if (kind === 'engagement') {
      // Engagement wording on the card itself was checked on run 1 through the noun in the effect and the button names.
      check(true, 'folder offer engagement: done')
    }
  }

  // ---- Edge: a very long path with spaces and non-ASCII characters, both themes at both sizes ----
  {
    const EN = 'E2E folder offer edge (orgai test)'
    const longName = `Büro äpp 日本語 ${'sehr-lang-'.repeat(9)}Straße`
    const dir = path.join(base, longName)
    makeFixtureRepo('fo-edge', { at: dir })
    const proj = await createProject(page, { mode: 'existing', path: dir, name: EN })
    check(!!proj, 'folder offer edge: project with a long, spaced, non-ASCII path created')
    foProjectId = proj?.id ?? ''
    const S = sharedOf(dir)
    await stage(dir)
    await openProject(page, EN)
    await startRun('[mock:folder-offer] edge')
    let s = await foStep('')
    await answer('Allow once')
    s = await foStep(s?.label ?? '')
    await answer('Allow once')
    s = await foStep(s?.label ?? '')
    check(!!s && s.offer, 'folder offer edge: the offer appears for a long unicode path')
    if (s?.offer) {
      const pathEl = page.locator(`${OFFER} [data-testid=perm-folder-path]`)
      const shortText = await pathEl.innerText()
      check(shortText.length < S.length && shortText.includes('…'), 'folder offer edge: the long path is cut from the middle', shortText)
      check((await pathEl.getAttribute('title')) === S, 'folder offer edge: the title holds the exact full path')
      const expand = page.locator(`${OFFER} [data-testid=perm-folder-expand]`)
      check((await expand.count()) === 1 && (await expand.getAttribute('aria-expanded')) === 'false', 'folder offer edge: Show full path is offered, collapsed')
      for (const [w, h] of [[1600, 1000], [1024, 640]]) {
        await setSize(w, h)
        for (const theme of ['dark', 'light']) {
          await setTheme(theme)
          for (const open of [false, true]) {
            const tag = `${w}x${h} ${theme} ${open ? 'full' : 'short'}`
            if ((await expand.getAttribute('aria-expanded')) !== String(open)) {
              // A real click: the control must not sit under the card's sticky footer.
              const reach = await expand.click({ timeout: 3000 }).then(() => true, () => false)
              check(reach, `folder offer edge: the Show full path / Show less link can be clicked (${tag})`)
              if (!reach) await expand.evaluate((el) => el.click())
            }
            await sleep(200)
            const box = await page.evaluate((sel) => {
              const el = document.querySelector(sel)
              const r = el?.getBoundingClientRect()
              return { cardOver: el ? el.scrollWidth - el.clientWidth : -1, docOver: document.documentElement.scrollWidth - document.documentElement.clientWidth, right: r?.right ?? 0, vw: window.innerWidth }
            }, CARD)
            check(box.cardOver <= 1 && box.docOver <= 0 && box.right <= box.vw + 1, `folder offer edge: the card does not overflow sideways (${tag})`, JSON.stringify(box))
            for (const id of ['perm-allow-once', 'perm-allow-folder', 'perm-allow-folder-run']) {
              check(await reallyVisible(`${CARD} [data-testid=${id}]`), `folder offer edge: ${id} is on screen and reachable (${tag})`)
            }
            // The effect sentence is how the user learns what the folder grant means: it must be reachable by scrolling.
            const eg = await effectReachable()
            check(eg.blank < 40, `folder offer edge: the effect paragraph is as tall as its text (${tag})`, JSON.stringify(eg))
            check(eg.ok, `folder offer edge: the effect sentence can be scrolled into view above the footer (${tag})`, JSON.stringify(eg))
            if (open) {
              const full = await pathEl.innerText()
              check(full.replace(/\s+/g, '') === S.replace(/\s+/g, ''), `folder offer edge: Show full path shows the whole path (${tag})`, full)
            }
            await shot(`folder-offer-edge-${w}x${h}-${theme}-${open ? 'full' : 'short'}`)
          }
        }
      }
      await setSize(1600, 1000)
      await setTheme('dark')
      await foAnswerTestId('perm-allow-folder')
    }
    check((await foHas(FO_DONE)).includes(FO_DONE), 'folder offer edge: the script finished')
    const saved = await allowedOf(EN)
    check(saved.length === 1 && sameDir(saved[0], S), 'folder offer edge: the exact spaced non-ASCII path was saved', JSON.stringify(saved))
    await endRun()
  }

  // ---- Edge: the allowed list is at its cap of 20, so no offer is made ----
  {
    const CN = 'E2E folder offer cap (orgai test)'
    const dir = path.join(base, 'fo-cap')
    makeFixtureRepo('fo-cap', { at: dir })
    const proj = await createProject(page, { mode: 'existing', path: dir, name: CN })
    check(!!proj, 'folder offer cap: project created')
    foProjectId = proj?.id ?? ''
    const dirs = Array.from({ length: 20 }, (_, i) => {
      const d = path.join(base, `cap-${String(i).padStart(2, '0')}`)
      fs.mkdirSync(d, { recursive: true })
      return d
    })
    await page.evaluate(async ([id, list]) => {
      const p = await window.orgai.projects.get(id)
      await window.orgai.projects.save({ ...p, allowedDirectories: list })
    }, [proj.id, dirs])
    check((await allowedOf(CN)).length === 20, 'folder offer cap: 20 allowed folders saved')
    await stage(dir)
    await openProject(page, CN)
    await startRun('[mock:folder-offer] cap')
    const r = await foFinish('')
    check(r.n === 5, 'folder offer cap: all five asks raised a card (the folder is not allowed)', String(r.n))
    check(r.offers === 0, 'folder offer cap: no card carries the offer at 20 allowed folders', String(r.offers))
    check((await allowedOf(CN)).length === 20, 'folder offer cap: still 20 folders')
    await endRun()
  }
} catch (e) {
  check(false, 'permissions e2e ran without throwing', e.stack ?? String(e))
  await shot('error').catch(() => {})
} finally {
  await cleanup(app, page, NAME)
  fs.rmSync(base, { recursive: true, force: true })
}
finish('e2e/permissions')
