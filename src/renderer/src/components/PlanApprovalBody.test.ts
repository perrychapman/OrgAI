import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { isPlanApproval, PlanApprovalBody } from './PlanApprovalBody'

const options = [{ label: 'Approve' }, { label: 'Ask for changes' }]
const render = (text: string) => renderToStaticMarkup(createElement(PlanApprovalBody, { text }))

it('limits formatting to the run plan and change questions with matching choices', () => {
  const head = 'Approve this plan before any step starts? (Written by the agent.)'
  expect(isPlanApproval(head, options)).toBe(true)
  expect(isPlanApproval('Approve this change to the approved plan? (Written by the agent.)', options)).toBe(true)
  expect(isPlanApproval('Review this?', options)).toBe(false)
  expect(isPlanApproval(head, [])).toBe(false)
})

it('separates goal, steps and details while keeping agent text inert', () => {
  const html = render('Goal: Ship <img>\n\nSteps:\np1. Build (dry run)\np2. Test (after p1; staff qa; paths src)')
  expect(html).toContain('approval-goal')
  expect(html).toContain('Ship &lt;img&gt;')
  expect(html).toContain('Build (dry run)')
  expect(render('p1. Verify (after reboot) (after p2)')).toContain('Verify (after reboot)')
  expect(html.match(/approval-id/g)).toHaveLength(2)
  expect(html).toContain('class="approval-detail"> (after p1; staff qa; paths src)')
})

it('keeps both change sections, staff transitions and partial final lines', () => {
  const html = render('New steps:\np10. Check\n\nDifferent staff:\np2. Test (staff a -> b)\np…')
  expect(html.match(/approval-label/g)).toHaveLength(2)
  expect(html).toContain('staff a -&gt; b')
  expect(html).toContain('p…')
})
