import type { ReactElement } from 'react'
import type { Project } from '@shared/types'
import { projectKindOf } from '@shared/defaults'
import CodeHome from '../components/home/CodeHome'
import EngagementHome from '../components/home/EngagementHome'

/**
 * The Home tab of a stored project (app redesign docs/design/app-design-system/pages/Project.md and Engagement.md): the
 * code home or the engagement home, both on the kit's page frame, grid, cards and charts; the Engagement chip in the top
 * bar marks the kind. Never shown for the assistants (virtual projects; App.tsx).
 */
export default function ProjectHomeView({ project }: { project: Project }): ReactElement {
  return projectKindOf(project) === 'engagement' ? <EngagementHome project={project} /> : <CodeHome project={project} />
}
