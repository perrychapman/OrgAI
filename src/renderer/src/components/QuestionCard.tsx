import type { ReactElement } from 'react'
import { useId, useState } from 'react'
import type { QuestionAnswer, UserQuestion } from '@shared/types'
import DecisionCard, { useDecisionAnswer } from './DecisionCard'
import { Button } from './ui/Button'
import { Checkbox } from './ui/Checkbox'
import { Textarea } from './ui/Textarea'
import { oneLine, questionTitle } from '../lib/decisionTitle'
import { isPlanApproval, PlanApprovalBody } from './PlanApprovalBody'

interface Props {
  runId: string
  question: UserQuestion
  /** Display name of the asking agent (the Architect for setup runs). */
  who: string
  onAnswer: (answer: QuestionAnswer) => void | Promise<void>
}

/** A multiple-choice question from an agent (ask_user). Blocks the agent until submitted. */
export default function QuestionCard({ runId, question, who, onAnswer }: Props): ReactElement {
  const [selected, setSelected] = useState<string[]>([])
  const [text, setText] = useState('')
  const { busy, error, submit: answer } = useDecisionAnswer()

  const toggle = (label: string): void => {
    if (question.allowMultiple) {
      setSelected((s) => (s.includes(label) ? s.filter((l) => l !== label) : [...s, label]))
    } else {
      setSelected((s) => (s[0] === label ? [] : [label]))
    }
  }

  const canSubmit = !busy && (selected.length > 0 || (question.allowFreeText && text.trim().length > 0))

  const submit = (): void => {
    if (!canSubmit) return
    const note = question.allowFreeText ? text.trim() : ''
    void answer(() => onAnswer(note ? { selected, text: note } : { selected }))
  }

  // The title carries the question; a very long one is clipped there, so the full text goes behind Details.
  // A question of several lines (a plan to approve: a goal, then a step per line) is shown whole, line by line, as plain
  // text: the first line is its heading, the title above only holds it flattened.
  const nl = question.question.indexOf('\n')
  const multiline = nl >= 0 && question.question.slice(nl).trim().length > 0
  const head = multiline ? question.question.slice(0, nl).trim() : ''
  const rest = multiline ? question.question.slice(nl + 1).replace(/^\s*\n/, '') : ''
  const fullId = useId()
  const plan = multiline && isPlanApproval(head, question.options)
  const title = plan ? head : questionTitle(question.question)
  const clipped = title.endsWith('…')
  // The group is named by one bounded line; a multi-line question hangs its whole text on it as the description.
  const groupLabel = oneLine(multiline && head ? head : question.question, multiline ? 120 : 300)

  return (
    <DecisionCard
      kind="question"
      error={error}
      runId={runId}
      title={title}
      focusDetails={plan}
      inline
      who={who}
      agentId={question.agentId}
      waitingSince={question.createdAt}
      helper={
        <>
          {who} is waiting for your answer. {question.allowMultiple ? 'Pick one or more.' : 'Pick one.'}
        </>
      }
      primary={
        <Button variant="primary" size="sm" disabled={!canSubmit} onClick={submit}>
          {busy ? 'Sending…' : 'Submit'}
        </Button>
      }
    >
      <div className="stack-3">
        {/* The title clips a long question; its whole text leads the body, above the options it is about. */}
        {multiline ? (
          // Plans share the card's scroller. Leave their text available as the options' description.
          <div
            className="question-full"
            id={fullId}
            data-testid="question-full"
            data-multiline="true"
            data-plan={plan || undefined}
            role={plan ? undefined : 'group'}
            aria-label={plan ? undefined : 'Full question'}
            tabIndex={plan ? undefined : 0}
          >
            <span className={plan ? 'question-full-head sr-only' : 'question-full-head'}>{head}</span>
            {plan ? <PlanApprovalBody text={rest} /> : rest && <span className="question-full-rest">{rest}</span>}
          </div>
        ) : (
          clipped && (
            <p className="question-full" id={fullId} data-testid="question-full">
              {question.question}
            </p>
          )
        )}
        <div
          className="question-options"
          role={question.allowMultiple ? 'group' : 'radiogroup'}
          aria-label={groupLabel}
          aria-describedby={multiline ? fullId : undefined}
        >
          {question.options.map((o) => {
            const checked = selected.includes(o.label)
            if (question.allowMultiple) {
              return (
                <div key={o.label} className={`question-option${checked ? ' selected' : ''}`}>
                  <Checkbox checked={checked} disabled={busy} onChange={() => toggle(o.label)} label={o.label} description={o.description} />
                </div>
              )
            }
            return (
              <label key={o.label} className={`question-option${checked ? ' selected' : ''}`} title={o.description ? oneLine(o.description, 300) : undefined}>
                <input
                  type="radio"
                  name={`q-${question.id}`}
                  checked={checked}
                  disabled={busy}
                  onChange={() => toggle(o.label)}
                  onClick={() => {
                    // Clicking the chosen radio again clears it; onChange does not fire for that.
                    if (checked) toggle(o.label)
                  }}
                />
                <span>
                  <span className="question-label">{o.label}</span>
                  {o.description && <span className="question-desc">{o.description}</span>}
                </span>
              </label>
            )
          })}
        </div>
        {question.allowFreeText && (
          <Textarea dictate
            value={text}
            disabled={busy}
            rows={2}
            aria-label="Your answer in your own words"
            onChange={setText}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit()
            }}
            placeholder={selected.length ? 'Anything to add? (optional)' : 'Or answer in your own words'}
          />
        )}
      </div>
    </DecisionCard>
  )
}
