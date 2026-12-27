import type { ProjectIndex } from './index'

const MAX_PROJECTS = 2
const MAX_BYTES = 32 * 1024 * 1024

interface SavedCatalog {
  key: string
  root: string
  bytes: number
  index: ProjectIndex
}

/** A small process-local cache owned by RunManager. Transfer an index only
 * when idle. No outstanding query, result packet, handle, conversation,
 * engagement record or worker instruction may cross the session boundary. */
export class ProjectMapPool {
  private catalogs = new Map<string, SavedCatalog>()
  private revision = 0

  clear(project?:string) {
    this.revision++
    for (const [id,entry] of this.catalogs) if (project === undefined || id === project) {
      this.catalogs.delete(id)
      entry.index.clear()
    }
  }

  lease(project:string,key:string) {
    const revision = this.revision
    return {
      take:(root:string) => {
        if (revision !== this.revision) return
        const catalog = this.catalogs.get(project)
        if (!catalog) return
        this.catalogs.delete(project)
        if (catalog.key === key && catalog.root === root) return catalog.index
        catalog.index.clear()
      },
      release:(root:string,index:ProjectIndex) => {
        if (revision !== this.revision || !index.size) return false
        const bytes = index.compact()
        if (bytes > MAX_BYTES) return false
        this.catalogs.get(project)?.index.clear()
        this.catalogs.delete(project)
        this.catalogs.set(project,{key,root,index,bytes})
        let total = 0
        for (const entry of this.catalogs.values()) total += entry.bytes
        while (total > MAX_BYTES || this.catalogs.size > MAX_PROJECTS) {
          const [id,oldest] = this.catalogs.entries().next().value!
          total -= oldest.bytes
          oldest.index.clear()
          this.catalogs.delete(id)
        }
        return true
      }
    }
  }
}
