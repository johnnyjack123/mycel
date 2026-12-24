import { NEVER, OWN_FOLDER, openFolder } from '@mycel/shared/files'
import { log } from './log.js'

// The folders the backup server and its command line open (`@mycel/shared/files`), each for no more than it is used for.

/**
 * The repositories: read and made, never changed or deleted. What is in them is restic's alone; a mistake here must
 * not be able to cost a backup.
 */
export const REPOSITORIES = ['read', 'create'] as const

/** Not rclone's own folder in the data folder either: its remotes are the operator's, and only restic starts rclone. */
export const NEVER_IN_DATA = [...NEVER, '/rclone']

export function openDataFolder(dataDir: string): void {
  openFolder(dataDir, OWN_FOLDER, NEVER_IN_DATA)
}

/** For the operator's commands about a whole sync server, and the backup server itself. */
export function openRepositories(encryptedRoot: string): void {
  openFolder(encryptedRoot, REPOSITORIES)
}

/**
 * All of them, for the backup server. Only the data folder must be there: a vault backed up to a cloud needs neither
 * of the two others. A decrypted copy holds whatever its vault does, so nothing in it is denied by its name.
 */
export function openAllFolders(options: { dataDir: string; encryptedRoot: string; decryptedRoot: string; workDir: string }): void {
  openDataFolder(options.dataDir)
  for (const open of [() => openRepositories(options.encryptedRoot), () => openFolder(options.decryptedRoot, OWN_FOLDER), () => openFolder(options.workDir, OWN_FOLDER)]) {
    try {
      open()
    } catch (error) {
      log.warn('a folder cannot be used', error)
    }
  }
}
