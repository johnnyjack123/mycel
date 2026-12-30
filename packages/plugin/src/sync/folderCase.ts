import { TFolder, type App } from 'obsidian'
import type { AttachmentIndex } from './AttachmentIndex.js'
import type { StateStore } from './StateStore.js'
import type { VaultIndex } from './VaultIndex.js'
import { vaultFind } from './vaultPaths.js'
import { log } from '../log.js'

function parentOf(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

/**
 * A folder renamed on another device by its letters' case alone, `Notes` to `notes`: the folder is renamed here, not each of
 * its files. To Windows, macOS and most phones the two are one folder, so a file moved from one into the other stays where it
 * is and the folder keeps its name: at the next start its notes lay at the old name again, and were renamed back for every
 * device (audit 18, M2).
 */
export class FolderCase {
  private last: Promise<void> = Promise.resolve()

  constructor(
    private readonly app: App,
    private readonly index: VaultIndex,
    private readonly files: AttachmentIndex,
    private readonly state: StateStore
  ) {}

  /** Before a note or file goes into `folder`: gives that folder, and those above it, the case they have there. */
  follow(folder: string): Promise<void> {
    // One at a time: notes and files of one folder are followed side by side.
    this.last = this.last.then(() => this.rename(folder)).catch((error: unknown) => log.warn(`${folder}: giving the folder its name's case failed`, error))
    return this.last
  }

  private async rename(folder: string): Promise<void> {
    const { vault } = this.app
    if (!folder || vault.getAbstractFileByPath(folder)) return
    await this.rename(parentOf(folder))
    const here = vaultFind(vault, folder)
    if (!(here instanceof TFolder) || here.path === folder) return
    const old = here.path
    // Something stays under the old name: only a part went, which a device that tells the two apart can do.
    const stays = [...this.index.live(), ...this.files.live()].some(({ entry }) => entry.path.startsWith(`${old}/`))
    if (stays) return
    // Before the rename: its events, one per file, must find each note where it is by then.
    this.state.folderMoved(old, folder)
    try {
      await vault.rename(here, folder)
    } catch (error) {
      this.state.folderMoved(folder, old)
      throw error
    }
    log.info(`${old}: called ${folder} on another device, and here now`)
  }
}
