import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { ProjectKind } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { Dialog } from '../ui/Dialog'
import { useConfirm } from '../ui/ConfirmDialog'
import { cancelRepoClone, repoSession } from '../../lib/repoCloneSession'
import { NewProjectForm } from './NewProjectForm'

const OPENER = '[data-testid=new-project]'

/**
 * The New project form in a dialog, for a Dashboard that already has projects. Esc, the close button and Cancel call
 * `onClose`; focus goes back to the "New project" button (Dialog restores the opener, and this repeats it for the case
 * where the dialog was opened without that button focused, such as a draft parked by the Connections link).
 * While a clone runs none of them closes silently: they ask first, and yes stops the clone.
 */
export function NewProjectDialog({ open, onClose, mockAvailable }: { open: boolean; onClose: () => void; mockAvailable: boolean }): ReactElement | null {
  const { confirm, dialog } = useConfirm()
  const requested = useAppStore((s) => s.newProjectKind)
  const [kind, setKind] = useState<ProjectKind | null>(null)
  const [session, setSession] = useState(0)
  const engagement = (requested ?? kind) === 'engagement'
  const close = async (): Promise<void> => {
    const now = repoSession()
    if (now.status === 'running' && !now.cancelling) {
      const ok = await confirm({
        title: 'Stop cloning?',
        body: now.mode === 'fork' ? 'Closing stops the clone and removes what it wrote. A fork already made stays on your GitHub account.' : 'Closing stops the clone and removes what it wrote.',
        confirmLabel: 'Stop and close',
        cancelLabel: 'Keep cloning',
        danger: true,
        confirmTestId: 'repo-clone-stop-confirm'
      })
      if (!ok) {
        // It may have ended behind the question, where focus could not reach its result: go there now.
        requestAnimationFrame(() => {
          const s = repoSession().status
          if (s === 'running') return
          document.querySelector<HTMLElement>('[data-testid=repo-cloned-line], [data-testid=repo-clone-error], [data-testid=repo-destination-error]')?.focus()
        })
        return
      }
      // It may have finished while the question was open; then the folder stays and the form offers it next time.
      cancelRepoClone({ quiet: true })
    }
    // Dialog retains its last children during exit. A quick reopen must get a fresh draft and entry point.
    setSession((previous) => previous + 1)
    setKind(null)
    onClose()
  }

  // Focus after showModal. Direct entries skip the kind picker.
  useEffect(() => {
    if (!open) return undefined
    const frame = requestAnimationFrame(() => {
      // Back on a running clone the kind choice is locked: the one control that does anything is Cancel clone.
      const cancel = document.querySelector<HTMLElement>('[data-testid=new-project-dialog] [data-testid=repo-clone-cancel]')
      if (cancel) {
        cancel.focus()
        return
      }
      const radios = Array.from(document.querySelectorAll<HTMLInputElement>('[data-testid=new-project-dialog] [data-testid=project-kind] input[type=radio]'))
      const first = document.querySelector<HTMLInputElement>('[data-testid=new-project-dialog] .np-source input:checked, [data-testid=new-project-dialog] .np-identity input')
      ;(radios.find((r) => r.checked) ?? radios[0] ?? first)?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  // After a close, make sure focus is on the opener (a no-op once the view has changed and the button is gone).
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open) {
      wasOpen.current = true
      return undefined
    }
    if (!wasOpen.current) return undefined
    wasOpen.current = false
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement
      if (active && active !== document.body && !active.closest('dialog')) return
      document.querySelector<HTMLElement>(OPENER)?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  return (
    <>
      <Dialog open={open} onClose={() => void close()} title={engagement ? 'New engagement' : 'New project'} size="lg" testId="new-project-dialog">
        <NewProjectForm key={session} mockAvailable={mockAvailable} onCancel={() => void close()} variant="dialog" onKindChange={setKind} />
      </Dialog>
      {dialog}
    </>
  )
}
