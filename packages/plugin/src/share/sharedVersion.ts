/**
 * What a vault does with a file it shares with others - a shared note's or a
 * shared folder's - when the list names a version of it: the one decision
 * `SharedFiles` and `FolderFiles` both make (invariant 24). Another version is
 * taken only if it knew this vault's; anything else keeps both.
 *
 * - `agree`: the list names what this vault has.
 * - `wait`: this vault's own newer version is on its way into the list - put
 *   there by another of its devices, whose base arrived before the list did.
 *   Where the base names its write and the list holds it (`SharedBase.write`),
 *   that write is not on its way but lost: someone set the list at the same
 *   moment, and a `Y.Map` keeps one of two such sets by their client, not by
 *   which knew more. The caller puts this vault's version in again (1.1.6).
 * - `adopt`: unchanged here, and the list's version replaced exactly this one.
 * - `publish`: changed here, and the list still names the version it changed
 *   from: this vault's goes out (`prev` = that version) - from someone who may write.
 *   So too when the list went back to a version this file had, by a write that
 *   knew neither this vault's version nor the one it agreed on (1.1.6).
 * - `keep-both`: both changed, or the list moved past this version without
 *   knowing it: this vault's is kept aside, the list's taken - a canvas is
 *   merged instead, where `mergeBases` knows what both were made from. So too where this vault's version never saw the one
 *   it is held to have changed from (`unseen`).
 * - `unrelated`: no base, and the list's version replaced something else -
 *   a file of this vault's own that only shares the name, or one whose base
 *   was lost. A shared note's file then comes in next to it; elsewhere it is
 *   `keep-both`.
 */
export type VersionStep =
  | { step: 'agree' }
  | { step: 'wait' }
  | { step: 'adopt' }
  | { step: 'publish'; prev: string }
  | { step: 'keep-both' }
  | { step: 'unrelated' }

/**
 * `base`: what file and list last agreed on here, and the list's version this vault replaced if it put one in.
 * `had`: the list's version is one this file had before and was replaced here (`AttachmentIndex.replaced`). `unseen`: the
 * version here never saw the base's (`AttachmentIndex.unseen`), which another device of the account agreed on.
 */
export function versionStep(
  here: string,
  base: { hash: string; prev?: string } | undefined,
  listed: { hash: string; prev?: string },
  had = false,
  unseen = false
): VersionStep {
  if (here === listed.hash) return { step: 'agree' }
  // Put out as made from the base's, it took someone else's version away from everyone (audit 12, M1).
  if (unseen) return { step: 'keep-both' }
  // Unless the list's version names this vault's as the one it replaced: then someone put the older one back knowingly.
  if (base?.prev !== undefined && listed.hash === base.prev && here === base.hash && listed.prev !== here) return { step: 'wait' }
  // A version this file had before, which replaced neither this vault's nor the one it agreed on: a write made before
  // a later one and come in after it - a `Y.Map` keeps one of two by client, not by what each knew. What it holds is in
  // this vault's version already, which goes back in from someone who may write (1.1.6); kept twice, every device that
  // took the later version from the list made a copy of it.
  if (had && base !== undefined && listed.prev !== here && listed.prev !== base.hash) return { step: 'publish', prev: listed.hash }
  // No base - a crash before it was written -, yet the list's version
  // replaced exactly what this vault has: that is as good as one.
  const known = base?.hash ?? (listed.prev === here ? here : undefined)
  if (known === undefined) return { step: 'unrelated' }
  if (here === known) return listed.prev === known ? { step: 'adopt' } : { step: 'keep-both' }
  if (listed.hash === known) return { step: 'publish', prev: known }
  return { step: 'keep-both' }
}

/**
 * The version a file this vault and the list both changed was made from on both sides, for merging the two (a
 * canvas, 1.1.6): the one the list's version replaced, when it lies behind this vault's too - what this vault last
 * agreed on; the version this vault's replaced in the list, when someone put theirs in at the same moment and theirs
 * stayed; or the one the list's version this vault took had replaced, when someone else's set at the same moment comes
 * in after it - or any version this vault's is known to hold (`holds`): two devices that merged the same two versions,
 * each as its own and the other's, made two files alike but for the order of their cards. Or what this vault agreed on
 * when the list's version holds it: a merge of it and someone else's (1.1.7) - a reader, who never puts a version in,
 * met two writers' merges one after the other, the second made from the first one's other side, and kept two files.
 *
 * Every one of them that fits, the one this vault agreed on first - the newest both were made from, and the one it surely
 * has: a version only named, as replaced or held, may never have reached this vault's store, and a reader kept two files
 * when the base it took could not be had (1.1.7). Last, whatever else both are known to hold, an older one (1.1.12): that
 * reader had taken in one writer's merge, and the version the other's was made from had never been in the reader's store.
 * Empty when nobody knows - no base, or the list's version came from
 * elsewhere -, and both are kept as two files.
 *
 * A list's version this file had before (`had`) is merged only against the version its writer made it from: against
 * any other, what both have would come twice (the lines of a card both changed, kept one under the other). Against that
 * one it is a merge as any other (1.1.7): two writers who merged the same two versions, each as its own and the other's,
 * each took the other's in again, one got its own back and put it in made from the other's - and a reader that had taken
 * in both kept two files.
 *
 * `only`: where this vault's version never saw the base's (`unseen`, `versionStep`), what it is known to come from
 * (`AttachmentIndex.lineage`), and none but those count: merged against one it never saw, everything that one brought
 * would count as deleted here (audit 12, M1).
 */
export function mergeBases(
  base: { hash: string; prev?: string; parent?: string; holds?: string[] } | undefined,
  listed: { hash: string; prev?: string; holds?: string[] },
  had = false,
  only?: string[]
): string[] {
  if (!base) return []
  const { prev } = listed
  const found: string[] = []
  const add = (hash: string | undefined): void => {
    if (hash !== undefined && hash !== listed.hash && !found.includes(hash)) found.push(hash)
  }
  if (prev !== undefined && prev === base.hash) add(prev)
  if ((listed.holds ?? []).includes(base.hash)) add(base.hash)
  if (prev !== undefined && (prev === base.prev || prev === base.parent || (base.holds ?? []).includes(prev))) add(prev)
  if (!had) for (const hash of versionsHeld(listed.holds)) if ((base.holds ?? []).includes(hash)) add(hash)
  const fit = only ? found.filter((hash) => only.includes(hash)) : found
  if (had) return prev !== undefined && fit.includes(prev) ? [prev] : []
  return fit
}

/** How many earlier versions a list's entry, or a base, names as held in its version. */
export const HELD = 8

/**
 * The versions a version holds, from what its entry or base names, in order, each once and at most `HELD` (1.1.6).
 * Someone else's word: what is not a hash is left out.
 */
export function versionsHeld(...parts: unknown[]): string[] {
  const held: string[] = []
  const add = (value: unknown): void => {
    if (typeof value === 'string' && /^[0-9a-f]{1,128}$/.test(value) && !held.includes(value) && held.length < HELD) held.push(value)
  }
  for (const part of parts) {
    if (Array.isArray(part)) part.forEach(add)
    else add(part)
  }
  return held
}

/** What a notice says of the cards of a merged canvas whose text both sides changed in the same place. */
export function mergedCards(conflicts: number): string {
  return conflicts === 1
    ? 'One card changed in the same place on both sides keeps both versions of its text, one under the other.'
    : `${conflicts} cards changed in the same place on both sides keep both versions of their text, one under the other.`
}
