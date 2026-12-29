// The editor binding on its own, in real CodeMirror editors in jsdom, with
// two documents kept in sync through a relay that delays every update a
// little, like a network. `test:vault` covers the binding together with the
// store and the real server; this one pins down the details of keeping an
// editor and a Y.Text identical.
//
//   npm run test:sync
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
const globals = globalThis as Record<string, unknown>
globals.window = dom.window
globals.document = dom.window.document
for (const key of [
  'navigator', 'Node', 'Element', 'HTMLElement', 'DocumentFragment', 'Range', 'Text',
  'DOMParser', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame',
  'cancelAnimationFrame', 'CustomEvent', 'Event', 'KeyboardEvent', 'InputEvent',
  'ClipboardEvent', 'DragEvent', 'MouseEvent', 'CompositionEvent', 'ResizeObserver',
  'IntersectionObserver'
]) {
  const value = (dom.window as unknown as Record<string, unknown>)[key]
  if (globals[key] === undefined && value !== undefined) globals[key] = value
}
// jsdom has no layout. CodeMirror measures text in an animation frame and
// throws there without this - harmless, but it buries the test output.
const rangeProto = dom.window.Range.prototype as unknown as { getClientRects?: () => unknown }
rangeProto.getClientRects ??= () => []
// Obsidian's element helpers, which the plugin's widgets use (carets, the Time Machine's marks).
const { installDomHelpers } = await import('obsidian')
installDomHelpers()

// Imported after the DOM globals exist; CodeMirror reads them at module scope.
const { EditorState } = await import('@codemirror/state')
const { EditorView } = await import('@codemirror/view')
const { history, undo } = await import('@codemirror/commands')
const Y = await import('yjs')
const { deltaToChanges, editorSyncExtension } = await import('../src/editor/binding.js')
const { reconcile } = await import('../src/sync/Reconciler.js')
const { noteField, noteOf, showNote } = await import('./stubs/fake-vault.js')
const { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } = await import('y-protocols/awareness')

type Binding = import('../src/editor/binding.js').EditorBinding
type Session = import('../src/editor/binding.js').EditorSession
type NoteRef = import('../src/editor/binding.js').NoteRef
type YDoc = InstanceType<typeof Y.Doc>

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Stands in for the server: every update reaches the others a few
 * milliseconds later, so edits on both sides are truly concurrent.
 */
class Relay {
  readonly state = new Y.Doc()
  private readonly members = new Set<YDoc>()
  /** How long an update takes to reach the others. */
  delayMs = 5

  join(doc: YDoc): Promise<void> {
    this.members.add(doc)
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === this) return
      setTimeout(() => {
        Y.applyUpdate(this.state, update, this)
        for (const other of this.members) if (other !== doc) Y.applyUpdate(other, update, this)
      }, this.delayMs)
    })
    return new Promise((resolve) =>
      setTimeout(() => {
        Y.applyUpdate(doc, Y.encodeStateAsUpdate(this.state), this)
        resolve()
      }, 5)
    )
  }

  leave(doc: YDoc): void {
    this.members.delete(doc)
  }
}

const relay = new Relay()

const failures: string[] = []
function check(ok: boolean, label: string, detail?: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`)
  if (!ok) {
    failures.push(label)
    if (detail !== undefined) console.log('      got:', JSON.stringify(detail))
  }
}

async function eventually(predicate: () => boolean, timeoutMs = 5_000): Promise<boolean> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true
    await delay(30)
  }
  return predicate()
}

// --- the delta mapping, without a server ------------------------------------
{
  const source = new Y.Doc()
  const sourceText = source.getText('content')
  sourceText.insert(0, '0123456789')
  const target = new Y.Doc()
  Y.applyUpdate(target, Y.encodeStateAsUpdate(source))
  let delta: Parameters<typeof deltaToChanges>[0] = []
  target.getText('content').observe((event) => {
    delta = event.delta
  })
  source.transact(() => {
    sourceText.insert(2, 'ab')
    sourceText.delete(7, 2)
  })
  Y.applyUpdate(target, Y.encodeStateAsUpdate(source, Y.encodeStateVector(target)))
  const applied = EditorState.create({ doc: '0123456789' }).update({ changes: deltaToChanges(delta) }).state.doc
  check(
    applied.toString() === target.getText('content').toString(),
    'a delta with several parts maps onto the editor in the right places',
    applied.toString()
  )
}

// --- two editors through the relay ---------------------------------------------

class Host {
  releases = 0
  acquired = 0
  recent: string | null = null
  readOnly = false
  awareness: InstanceType<typeof Awareness> | null = null

  constructor(
    readonly note: NoteRef,
    readonly ytext: InstanceType<typeof Y.Text>,
    readonly base: string,
    // Stands in for settling: the real host only hands out a document whose
    // server state has arrived.
    private readonly settled: Promise<void>
  ) {}

  attached(): void {}
  detached(): void {}

  async acquire(note: NoteRef, _binding: Binding): Promise<Session | null> {
    if (note !== this.note) return null
    await this.settled
    this.acquired += 1
    return {
      ytext: this.ytext,
      awareness: this.awareness,
      readOnly: this.readOnly,
      isUnedited: (text: string) => text === this.base || text === this.recent,
      recentWrite: () => this.recent,
      resolve: async (local: string, remote: string, released: string | null) => {
        const pristine = (this.ytext.doc?.store.clients.size ?? 0) === 0
        const outcome = reconcile({ base: released ?? this.base, local, remote, pristine })
        if (outcome.kind === 'merge') return outcome.text
        return outcome.kind === 'seed' || outcome.kind === 'adopt-local' ? local : remote
      },
      agreedText: () => this.ytext.toString(),
      isStale: () => false,
      release: () => {
        this.releases += 1
      }
    }
  }
}

function client(label: string, editorText: string, base: string) {
  const doc = new Y.Doc()
  const ytext = doc.getText('content')
  const synced = relay.join(doc)
  const note: NoteRef = { path: `${label}.md` }
  const host = new Host(note, ytext, base, synced)
  const view = new EditorView({
    state: EditorState.create({
      doc: editorText,
      extensions: [noteField.init(() => note), history(), editorSyncExtension(host, noteOf)]
    }),
    parent: document.body
  })
  return {
    label,
    doc,
    ytext,
    synced,
    host,
    view,
    note,
    text: (): string => view.state.doc.toString(),
    type: (text: string, at = view.state.doc.length): void => {
      view.dispatch({ changes: { from: at, insert: text }, userEvent: 'input.type' })
    }
  }
}

// The binding only ever starts on a settled note, so the room holds the text
// before either editor binds.
relay.state.getText('content').insert(0, 'Hello world')

// A shows what the file said at the last agreement; B shows a copy nobody
// has typed in since an older agreement, which the document has moved past.
const a = client('A', 'Hello world', 'Hello world')
const b = client('B', 'Hello', 'Hello')
await Promise.all([a.synced, b.synced])
check(a.ytext.toString() === 'Hello world' && b.ytext.toString() === 'Hello world', 'both clients synced')

check(await eventually(() => a.host.acquired === 1 && b.host.acquired === 1), 'both editors bind on their own')
check(await eventually(() => b.text() === 'Hello world'), 'an unedited editor takes on the document', b.text())

a.type(' from A')
check(await eventually(() => b.text() === 'Hello world from A'), 'A -> B')
b.type('B: ', 0)
check(await eventually(() => a.text() === 'B: Hello world from A'), 'B -> A')

a.type('<A>')
b.type('<B>', 0)
check(await eventually(() => a.text() === b.text() && a.text().length === 'B: Hello world from A<A><B>'.length), 'concurrent edits converge')
check(a.text() === a.ytext.toString() && b.text() === b.ytext.toString(), 'editors match their Y.Text')

// Undo is for your own typing.
b.type('!')
await eventually(() => a.text().endsWith('!'))
a.type('?')
await eventually(() => b.text().endsWith('?'))
undo(b.view)
check(
  await eventually(() => a.text() === b.text() && b.text().endsWith('?') && !b.text().includes('!')),
  'undo takes back your own typing and leaves the other side alone',
  b.text()
)

// Obsidian reloading an unchanged file replaces the whole buffer with the
// same text. Taken literally that is "delete everything, insert everything",
// and two devices doing it at once doubled the note on every round trip.
{
  let updates = 0
  const count = (): void => {
    updates += 1
  }
  a.doc.on('update', count)
  const before = a.text()
  for (let i = 0; i < 5; i += 1) {
    a.view.dispatch({ changes: { from: 0, to: a.view.state.doc.length, insert: before } })
    b.view.dispatch({ changes: { from: 0, to: b.view.state.doc.length, insert: b.text() } })
  }
  await delay(600)
  a.doc.off('update', count)
  check(updates === 0, 'replacing the buffer with identical text changes nothing', updates)
  check(a.text() === before && b.text() === before, 'and nothing grows', { a: a.text(), b: b.text() })
}

// A wholesale replacement that does change something becomes that change
// alone. Taken literally it re-inserts every character, which undoes what
// the other side deleted at the same moment.
{
  const long = `${'word '.repeat(80)}end`
  a.view.dispatch({ changes: { from: 0, to: a.view.state.doc.length, insert: long }, userEvent: 'input.paste' })
  await eventually(() => b.text() === long)
  const changed = long.replace('word word word end', 'word WORD word end')
  a.view.dispatch({ changes: { from: 0, to: a.view.state.doc.length, insert: changed } })
  b.view.dispatch({ changes: { from: 0, to: 5 }, userEvent: 'delete' })
  check(
    await eventually(() => a.text() === b.text() && a.text() === changed.slice(5)),
    'a wholesale replacement keeps what the other side deleted at the same moment',
    { a: a.text().slice(0, 30), b: b.text().slice(0, 30), length: a.text().length, expected: changed.length - 5 }
  )
}

// Obsidian reloading, into an editor bound in the meantime, a file this
// device wrote before the binding started. The document has moved on.
{
  const current = a.text()
  a.host.recent = current.slice(0, -4)
  a.view.dispatch({ changes: { from: 0, to: a.view.state.doc.length, insert: a.host.recent } })
  check(
    await eventually(() => a.text() === current && a.ytext.toString() === current),
    'reloading our own earlier write does not revert the document',
    { editor: a.text().slice(-20), doc: a.ytext.toString().slice(-20) }
  )
  a.host.recent = null
}

// Obsidian puts another note into the editor without rebuilding the state.
{
  const shared = a.ytext.toString()
  const other: NoteRef = { path: 'Other.md' }
  a.view.dispatch({
    changes: { from: 0, to: a.view.state.doc.length, insert: 'a different note' },
    effects: showNote.of(other)
  })
  a.view.dispatch({ changes: { from: 0, insert: 'typed in the other note ' }, userEvent: 'input.type' })
  await delay(500)
  check(a.ytext.toString() === shared && b.text() === shared, 'the next note does not leak into this one')
  check(a.host.releases === 1, 'and the binding let go of the document')

  // Back to the note, as Obsidian does on a file switch: a fresh state, with
  // what is on disk.
  a.view.setState(
    EditorState.create({
      doc: shared,
      extensions: [noteField.init(() => a.note), history(), editorSyncExtension(a.host, noteOf)]
    })
  )
  check(await eventually(() => a.host.acquired === 2), 'switching back binds again')
  a.type(' back')
  check(await eventually(() => b.text() === `${shared} back`), 'and typing reaches the other side', b.text().slice(-20))
}

// Edits made before the binding started are merged, not dropped.
{
  const shared = b.ytext.toString()
  const c = client('C', `${shared}\nwritten before binding`, shared)
  await c.synced
  check(
    await eventually(() => b.text() === `${shared}\nwritten before binding` && c.text() === b.text()),
    'text typed before the binding started reaches the document once',
    { b: b.text().slice(-40), c: c.text().slice(-40) }
  )
  c.view.destroy()
  check(c.host.releases === 1, 'destroying the editor releases the document')
  relay.leave(c.doc)
}

// A note someone shared to read only.
{
  const shared = b.ytext.toString()
  const reader = client('R', shared, shared)
  reader.host.readOnly = true
  await reader.synced
  check(await eventually(() => reader.host.acquired === 1 && reader.view.state.readOnly), 'a read-only note binds, and the editor refuses input')
  reader.view.dispatch({ changes: { from: 0, insert: 'slipped in ' } })
  check(
    await eventually(() => reader.text() === shared) && reader.ytext.toString() === shared && b.text() === shared,
    'a change that gets into its buffer anyway is taken back, not sent'
  )
  b.type(' more')
  check(await eventually(() => reader.text() === `${shared} more`), 'while what the others write still arrives')
  relay.leave(reader.doc)
}

// Presence on a shared note: carets that only move, without anyone typing.
// Typing rebuilds the carets anyway, which is why that alone proved nothing.
{
  const shared = b.ytext.toString()
  const p = client('P', shared, shared)
  const q = client('Q', shared, shared)
  const presence = [p, q].map((side) => {
    const awareness = new Awareness(side.doc)
    awareness.setLocalStateField('user', { id: side.label, name: side.label, color: '#f00', colorLight: '#fcc' })
    side.host.awareness = awareness
    return awareness
  })
  // The socket's part: every update of one side reaches the other a moment later.
  let presenceDelayMs = 5
  presence.forEach((awareness, index) => {
    const other = presence[1 - index] as InstanceType<typeof Awareness>
    awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === 'relay') return
      const update = encodeAwarenessUpdate(awareness, added.concat(updated, removed))
      setTimeout(() => applyAwarenessUpdate(other, update, 'relay'), presenceDelayMs)
    })
  })
  await Promise.all([p.synced, q.synced])
  check(await eventually(() => p.host.acquired === 1 && q.host.acquired === 1), 'two editors of a shared note bind')
  const caretOn = (side: typeof p): number => {
    const caret = side.view.dom.querySelector('.mycel-remote-caret')
    return caret ? side.view.posAtDOM(caret) : -1
  }
  p.view.dispatch({ selection: { anchor: 3 } })
  check(await eventually(() => caretOn(q) === 3), "Q sees P's caret", caretOn(q))
  p.view.dispatch({ selection: { anchor: 9 } })
  check(await eventually(() => caretOn(q) === 9), "and follows it when P only moves it, typing nothing", caretOn(q))
  q.view.dispatch({ selection: { anchor: 5 } })
  check(await eventually(() => caretOn(p) === 5), "P sees Q's caret move too", caretOn(p))

  // Typing: the letters and the caret travel apart, either first. Drawn by its
  // anchor alone the caret sat in front of each new letter until the caret
  // came, or vanished until the letter did - a flicker on every keystroke.
  {
    const typeAt = (at: number, letter: string): void => {
      p.view.dispatch({ changes: { from: at, insert: letter }, selection: { anchor: at + 1 }, userEvent: 'input.type' })
    }
    check(await eventually(() => caretOn(q) === 9), "Q sees P's caret before P types")
    presenceDelayMs = 200
    typeAt(9, 'X')
    check(await eventually(() => q.text().slice(9, 10) === 'X'), 'the letter arrives before the caret')
    check(caretOn(q) === 10, "P's caret is behind the letter as soon as the letter is there", caretOn(q))
    await delay(250)
    presenceDelayMs = 5
    relay.delayMs = 200
    typeAt(10, 'Y')
    await delay(60)
    check(q.text().slice(10, 11) !== 'Y' && caretOn(q) === 10, "with the caret first, it stays where it was until the letter comes - it never vanishes", caretOn(q))
    check(await eventually(() => q.text().slice(10, 11) === 'Y' && caretOn(q) === 11), 'and is behind the letter once it came', caretOn(q))
    relay.delayMs = 5
  }
  for (const side of [p, q]) {
    side.view.destroy()
    relay.leave(side.doc)
  }
}

/// --- "Compare versions": both versions line beside line, the note put together passage by passage (0.9.23, 0.9.26) ---
{
  const obsidian = await import('obsidian')
  obsidian.installDomHelpers()
  const { Modal } = obsidian
  const { ReviewModal } = await import('../src/history/ReviewModal.js')
  const review = {
    id: 'r1',
    docId: 'd1',
    path: 'Einkauf.md',
    at: Date.now(),
    kind: 'no-base' as const,
    mine: '# Einkauf\n- Milch\n- Eier\nend\n',
    theirs: '# Einkauf\n- Brot\nend\n',
    merged: '# Einkauf\n- Brot\n- Milch\n- Eier\nend\n'
  }
  const opened = (applied: string[], dismissed: string[]): InstanceType<typeof ReviewModal> => {
    const modal = new ReviewModal(
      {} as never,
      review,
      async (text) => {
        applied.push(text)
        return 'applied'
      },
      async () => {
        dismissed.push(review.id)
      }
    )
    modal.open()
    return modal
  }
  const passages = (modal: InstanceType<typeof ReviewModal>): HTMLElement[] => Array.from(modal.contentEl.querySelectorAll<HTMLElement>('.mycel-merge-passage'))
  const button = (root: HTMLElement, text: string): HTMLButtonElement | undefined =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((each) => each.textContent?.trim() === text)
  const progress = (modal: InstanceType<typeof ReviewModal>): string => modal.contentEl.querySelector('.mycel-merge-progress')?.textContent ?? ''
  const texts = (root: Element, selector: string): string[] => Array.from(root.querySelectorAll(selector)).map((el) => el.textContent ?? '')

  const middleLines = (root: Element | undefined): string[] => (root ? texts(root, '.mycel-merge-item .mycel-merge-text') : [])

  // jsdom lays nothing out: every line and line of the middle gets a row of its own, 20 pixels
  // high, in the order it stands, and the window's hit test is told what lies under the pointer.
  let under: Element | null = null
  ;(document as unknown as { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint = () => under
  const layOut = (root: Element): void => {
    Array.from(root.querySelectorAll<HTMLElement>('.mycel-merge-line, .mycel-merge-item, .mycel-merge-slot')).forEach((el, at) => {
      const top = at * 20
      el.getBoundingClientRect = () => ({ top, bottom: top + 20, left: 0, right: 100, width: 100, height: 20, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    })
  }
  const pointer = (type: string, target: EventTarget, y: number): void => {
    target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: 50, clientY: y, button: 0, pointerType: 'mouse' }))
  }
  /** Presses `from`, moves onto `onto` - its upper or lower half - and lets go there. */
  const dragTo = async (modal: InstanceType<typeof ReviewModal>, from: Element | null | undefined, onto: Element | null | undefined, half: 'upper' | 'lower' = 'upper', release = true): Promise<void> => {
    if (!from || !onto) throw new Error('nothing to drag, or nowhere to')
    layOut(modal.contentEl)
    const y = onto.getBoundingClientRect().top + (half === 'upper' ? 5 : 15)
    pointer('pointerdown', from, 0)
    under = onto
    pointer('pointermove', document, y)
    if (!release) return
    pointer('pointerup', document, y)
    // The click a release makes is swallowed until then.
    await delay(5)
  }

  const applied: string[] = []
  const dismissed: string[] = []
  const modal = opened(applied, dismissed)
  const rows = passages(modal)
  check(
    rows.length === 1 && rows[0]?.classList.contains('is-open') === true && rows[0]?.querySelector('.mycel-merge-placeholder') !== null && progress(modal) === '1 of 1 passage still open',
    'the window opens with each passage that differs empty in the middle',
    { rows: rows.length, progress: progress(modal) }
  )
  const same = modal.contentEl.querySelector('.mycel-merge-same') as HTMLElement
  check(
    texts(same, '.mycel-merge-line.is-mine .mycel-merge-text').join() === '# Einkauf' &&
      texts(same, '.mycel-merge-line.is-result .mycel-merge-text').join() === '# Einkauf' &&
      texts(same, '.mycel-merge-line.is-theirs .mycel-merge-text').join() === '# Einkauf',
    'a line both versions have stands in all three columns - this device, the result and the other version',
    texts(same, '.mycel-merge-line .mycel-merge-text')
  )
  const passage = rows[0] as HTMLElement
  check(
    texts(passage, '.mycel-merge-line.is-mine .mycel-merge-text').join('|') === '- Milch|- Eier' &&
      texts(passage, '.mycel-merge-line.is-theirs .mycel-merge-text').join('|') === '- Brot' &&
      passage.querySelectorAll('.mycel-merge-line.is-theirs.is-gap').length === 1 &&
      texts(passage, '.mycel-merge-line.is-mine .mycel-merge-num').join() === '2,3',
    'a passage shows each side whole with its line numbers, a gap where one side has fewer lines',
    { mine: texts(passage, '.mycel-merge-line.is-mine'), theirs: texts(passage, '.mycel-merge-line.is-theirs') }
  )
  const take = (side: 'mine' | 'theirs'): void => passages(modal)[0]?.querySelector<HTMLButtonElement>(`.mycel-merge-take-cell.is-${side} .mycel-merge-take`)?.click()
  take('theirs')
  take('mine')
  check(
    middleLines(passages(modal)[0]).join('|') === '- Brot|- Milch|- Eier' && !passages(modal)[0]?.classList.contains('is-open') && progress(modal) === 'All 1 passage decided',
    'Take brings each side into the middle, in the order taken, a line each',
    { middle: middleLines(passages(modal)[0]), progress: progress(modal) }
  )
  passages(modal)[0]?.querySelector<HTMLElement>('.mycel-merge-item .mycel-merge-text')?.click()
  const textarea = passages(modal)[0]?.querySelector('textarea')
  check(textarea?.value === '- Brot\n- Milch\n- Eier', 'clicked into, the middle becomes a field to write in, holding its lines', textarea?.value)
  if (textarea) {
    textarea.value = '- Brot\n- Milch\n- Hafermilch'
    textarea.dispatchEvent(new window.Event('input'))
    textarea.dispatchEvent(new window.FocusEvent('blur'))
  }
  check(
    middleLines(passages(modal)[0]).join('|') === '- Brot|- Milch|- Hafermilch' && passages(modal)[0]?.querySelector('.mycel-merge-item.is-typed .mycel-merge-text')?.textContent === '- Hafermilch',
    'left, it shows its lines again - the one written by hand marked as such',
    middleLines(passages(modal)[0])
  )
  button(modal.contentEl, 'Apply')?.click()
  await delay(20)
  check(applied.join() === '# Einkauf\n- Brot\n- Milch\n- Hafermilch\nend\n' && Modal.open.length === 0, 'what is written in the middle by hand is what Apply writes', applied)

  // Lines dragged by their number, from either side, to where they belong (0.9.32).
  const picked: string[] = []
  const lined = opened(picked, [])
  const number = (side: 'mine' | 'theirs', text: string): HTMLButtonElement | undefined =>
    Array.from(lined.contentEl.querySelectorAll<HTMLButtonElement>(`.mycel-merge-line.is-${side} .mycel-merge-num`)).find((each) => each.textContent === text)
  const hint = (modal: InstanceType<typeof ReviewModal>): string => modal.contentEl.querySelector('.mycel-merge-hint')?.textContent ?? ''
  number('theirs', '2')?.click()
  check(
    number('theirs', '2')?.closest('.mycel-merge-line')?.classList.contains('is-selected') === true &&
      middleLines(passages(lined)[0]).length === 0 &&
      hint(lined).includes('1 line of the other version selected'),
    "a line's number clicked selects the line - nothing goes into the middle yet",
    hint(lined)
  )
  number('theirs', '2')?.click()
  check(
    lined.contentEl.querySelectorAll('.is-selected').length === 0 &&
      hint(lined).startsWith('Drag lines by their number') &&
      !lined.contentEl.querySelector('.mycel-merge-hint')?.classList.contains('is-selection'),
    'clicked again, it is let go - the line under the buttons says again how to drag, and stays',
    hint(lined)
  )
  await dragTo(lined, number('theirs', '2'), passages(lined)[0]?.querySelector('.mycel-merge-slot'))
  check(
    middleLines(passages(lined)[0]).join() === '- Brot' && progress(lined) === 'All 1 passage decided' && lined.contentEl.querySelector('.mycel-merge-ghost, .mycel-merge-drop') === null && document.querySelector('.mycel-merge-ghost') === null,
    'a number dragged into an empty middle brings its line there; nothing of the drag is left behind',
    middleLines(passages(lined)[0])
  )
  await dragTo(lined, number('mine', '3'), passages(lined)[0]?.querySelector('.mycel-merge-item'), 'upper')
  check(middleLines(passages(lined)[0]).join('|') === '- Eier|- Brot', "let go over a line's upper half, it goes before that line", middleLines(passages(lined)[0]))
  await dragTo(lined, number('mine', '2'), passages(lined)[0]?.querySelectorAll('.mycel-merge-item')[1], 'lower')
  check(
    middleLines(passages(lined)[0]).join('|') === '- Eier|- Brot|- Milch' && passages(lined)[0]?.querySelectorAll('.mycel-merge-line.is-picked').length === 3,
    'over its lower half, after it; every line in the middle is marked in its version',
    middleLines(passages(lined)[0])
  )
  // Lines of the middle, by their handle: moved, and out again.
  const grip = (modal: InstanceType<typeof ReviewModal>, text: string): HTMLButtonElement | null | undefined =>
    Array.from(modal.contentEl.querySelectorAll('.mycel-merge-item'))
      .find((item) => item.querySelector('.mycel-merge-text')?.textContent === text)
      ?.querySelector<HTMLButtonElement>('.mycel-merge-grip')
  await dragTo(lined, grip(lined, '- Eier'), passages(lined)[0]?.querySelectorAll('.mycel-merge-item')[2], 'lower')
  check(middleLines(passages(lined)[0]).join('|') === '- Brot|- Milch|- Eier', 'a line of the middle dragged by its handle moves', middleLines(passages(lined)[0]))
  await dragTo(lined, grip(lined, '- Milch'), number('mine', '2')?.closest('.mycel-merge-line'), 'upper', false)
  check(
    document.querySelector('.mycel-merge-ghost')?.textContent === 'Take out of the middle' && document.querySelector('.mycel-merge-ghost')?.classList.contains('is-removing') === true,
    'held over a version, it says it is taken out',
    document.querySelector('.mycel-merge-ghost')?.textContent
  )
  pointer('pointerup', document, 5)
  await delay(5)
  check(
    middleLines(passages(lined)[0]).join('|') === '- Brot|- Eier' && number('mine', '2')?.closest('.mycel-merge-line')?.classList.contains('is-picked') === false,
    'let go there, it is out of the middle and no longer marked in its version',
    middleLines(passages(lined)[0])
  )
  grip(lined, '- Eier')?.click()
  lined.contentEl.querySelector('.mycel-merge-list')?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
  check(middleLines(passages(lined)[0]).join('|') === '- Brot', 'a line of the middle selected, Delete takes it out', middleLines(passages(lined)[0]))
  await dragTo(lined, number('mine', '3'), passages(lined)[0]?.querySelector('.mycel-merge-item'), 'lower')

  // Copying from one side gives that side's lines alone, without numbers or the other columns.
  const passageEl = passages(lined)[0] as HTMLElement
  const mineTexts = Array.from(passageEl.querySelectorAll<HTMLElement>('.mycel-merge-line.is-mine .mycel-merge-text'))
  const from = mineTexts[0]?.firstChild
  const to = mineTexts[1]?.firstChild
  let copied: string | null = null
  if (from && to) {
    mineTexts[0]?.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
    const range = document.createRange()
    range.setStart(from, 2)
    range.setEnd(to, (to.textContent ?? '').length)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    const event = new window.Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: {
        setData: (_type: string, text: string) => {
          copied = text
        }
      }
    })
    mineTexts[0]?.dispatchEvent(event)
  }
  check(copied === 'Milch\n- Eier', 'copying a selection made in one version takes its text alone, line by line', copied)
  button(lined.contentEl, 'Apply')?.click()
  await delay(20)
  check(picked.join() === '# Einkauf\n- Brot\n- Eier\nend\n', 'and Apply writes the note so put together', picked)

  // Nothing taken: asked first, left out only when confirmed.
  const empty: string[] = []
  const second = opened(empty, [])
  button(second.contentEl, 'Apply')?.click()
  await delay(20)
  const asked = Modal.open.at(-1)
  check(
    asked !== undefined && asked !== second && (asked.titleEl.textContent ?? '').includes('1 passage is still empty') && empty.length === 0,
    'Apply with a passage still empty asks first',
    asked?.titleEl.textContent
  )
  if (asked) button(asked.contentEl, 'Stop')?.click()
  await delay(20)
  check(empty.length === 0 && Modal.open.at(-1) === second, 'Stop goes back to the window, nothing applied')
  button(second.contentEl, 'Apply')?.click()
  await delay(20)
  const again = Modal.open.at(-1)
  if (again && again !== second) button(again.contentEl, 'Apply anyway')?.click()
  await delay(20)
  check(empty.join() === '# Einkauf\nend\n', 'and "Apply anyway" leaves the empty passage out', empty)

  const done: string[] = []
  const third = opened([], done)
  button(third.contentEl, 'Done')?.click()
  await delay(20)
  check(done.join() === 'r1' && Modal.open.length === 0, 'Done takes the note off the list as it is')

  // The user's two blocks (2026-11-26), one under the other: this device's taken, the other's
  // lines 11 to 17 selected and dragged below this device's closing "---" (0.9.32).
  const head = 'Gleicher Stand\n\nAuf beiden Seiten:\n\n---\ncontent content\ncontent content\n\n---\n\n'
  const block = (device: string): string => `${device}:\n\n---\ncontent content ${device}\ncontent content ${device}\n\n---\n`
  const blocks = {
    ...review,
    id: 'r2',
    mine: `${head}${block('PC')}\ngleicher text, selbe Zeile\ngleicher Text, andere Zeile\n`,
    theirs: `${head}${block('Laptop')}\ngleicher text, selbe Zeile\n\ngleicher Text, andere Zeile\n`
  }
  const blockWindow = (applied: string[]): InstanceType<typeof ReviewModal> => {
    const modal = new ReviewModal({} as never, blocks, async (text) => {
      applied.push(text)
      return 'applied'
    }, async () => undefined)
    modal.open()
    return modal
  }
  /** The number of a line of a side, wherever it stands - in a passage or among the lines both have. */
  const numberOf = (modal: InstanceType<typeof ReviewModal>, side: 'mine' | 'theirs', line: number): HTMLButtonElement | undefined =>
    Array.from(modal.contentEl.querySelectorAll<HTMLButtonElement>(`.mycel-merge-line.is-${side} .mycel-merge-num`)).find((each) => each.textContent === String(line))
  /** The middle's copy of a line both have, by this device's number for it. */
  const sharedMiddle = (modal: InstanceType<typeof ReviewModal>, line: number): Element | null | undefined =>
    numberOf(modal, 'mine', line)?.closest('.mycel-merge-line')?.nextElementSibling
  const press = (el: HTMLElement | undefined, shiftKey = false): void => {
    el?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, shiftKey }))
  }

  const stacked: string[] = []
  const board = blockWindow(stacked)
  check(passages(board).length === 3 && progress(board) === '3 of 3 passages still open', 'the two blocks stand as three passages', progress(board))
  passages(board)[0]?.querySelector<HTMLButtonElement>('.mycel-merge-take-cell.is-mine .mycel-merge-take')?.click()
  passages(board)[1]?.querySelector<HTMLButtonElement>('.mycel-merge-take-cell.is-mine .mycel-merge-take')?.click()
  press(numberOf(board, 'theirs', 11))
  press(numberOf(board, 'theirs', 17), true)
  check(
    board.contentEl.querySelectorAll('.mycel-merge-line.is-theirs.is-selected').length === 7 && hint(board).includes('7 lines of the other version selected'),
    'a number clicked and another Shift-clicked select every line between, the lines both have too',
    hint(board)
  )
  await dragTo(board, numberOf(board, 'theirs', 14), sharedMiddle(board, 17), 'lower', false)
  const marker = board.contentEl.querySelector<HTMLElement>('.mycel-merge-drop')
  check(
    document.querySelector('.mycel-merge-ghost')?.textContent === '7 lines' &&
      marker?.classList.contains('is-shown') === true &&
      board.contentEl.querySelectorAll('.mycel-merge-line.is-theirs.is-dragging').length === 7,
    'dragging one of them carries all seven, a line drawn where they would go',
    { ghost: document.querySelector('.mycel-merge-ghost')?.textContent, marker: marker?.className }
  )
  pointer('pointerup', document, 0)
  await delay(5)
  const inserted = board.contentEl.querySelector('.mycel-merge-passage.is-inserted')
  check(
    passages(board).length === 4 &&
      middleLines(inserted ?? undefined).join('|') === block('Laptop').slice(0, -1).split('\n').join('|') &&
      inserted?.previousElementSibling?.classList.contains('mycel-merge-same') === true &&
      progress(board) === '1 of 3 passages still open' &&
      board.contentEl.querySelectorAll('.is-selected').length === 0,
    "let go after the closing \"---\", a place of their own opens there, with the other's whole block - no passage to decide",
    { middle: middleLines(inserted ?? undefined), progress: progress(board) }
  )
  passages(board)[3]?.querySelector<HTMLButtonElement>('.mycel-merge-take-cell.is-mine .mycel-merge-take')?.click()
  button(board.contentEl, 'Apply')?.click()
  await delay(20)
  check(
    stacked.join() === `${head}${block('PC')}${block('Laptop')}\ngleicher text, selbe Zeile\ngleicher Text, andere Zeile\n`,
    'Apply writes both blocks whole, one under the other',
    stacked
  )

  // A place opened goes again: emptied by the eraser, by dragging its lines out, by "Empty again".
  const undone = blockWindow([])
  await dragTo(undone, numberOf(undone, 'theirs', 11), sharedMiddle(undone, 17), 'lower')
  check(passages(undone).length === 4, 'a line dragged between lines both have opens a place', passages(undone).length)
  undone.contentEl.querySelector<HTMLButtonElement>('.mycel-merge-passage.is-inserted .mycel-merge-clear')?.click()
  check(passages(undone).length === 3 && progress(undone) === '3 of 3 passages still open', 'the eraser empties it, and it goes', progress(undone))
  // The lines both have at the top fold away but for the last few; shown, the first one is there.
  undone.contentEl.querySelector<HTMLButtonElement>('.mycel-merge-fold')?.click()
  await dragTo(undone, numberOf(undone, 'theirs', 11), sharedMiddle(undone, 1), 'upper')
  const top = undone.contentEl.querySelector('.mycel-merge-passage.is-inserted')
  check(
    top !== null && top.previousElementSibling?.classList.contains('mycel-merge-head') === true,
    'one let go over the upper half of the first line opens a place at the very top',
    top?.previousElementSibling?.className
  )
  await dragTo(undone, grip(undone, 'Laptop:'), passages(undone)[1]?.querySelector('.mycel-merge-slot'))
  check(
    passages(undone).length === 3 && middleLines(passages(undone)[0]).join() === 'Laptop:' && undone.contentEl.querySelector('.is-inserted') === null,
    'its last line dragged into a passage, the place goes',
    middleLines(passages(undone)[0])
  )
  await dragTo(undone, numberOf(undone, 'mine', 14), sharedMiddle(undone, 9), 'lower')
  check(passages(undone).length === 4, 'one let go between two lines both have opens a place there', passages(undone).length)
  button(undone.contentEl, 'Empty again')?.click()
  check(passages(undone).length === 3 && progress(undone) === '3 of 3 passages still open', '"Empty again" empties every passage and closes every place opened', progress(undone))
  undone.close()
}

/// --- Moves nobody saw (1.0.7, docs/MOVES.md): the window, both versions side by side, the joining window's rows ---
{
  const obsidian = await import('obsidian')
  obsidian.installDomHelpers()
  const { Modal } = obsidian
  const { MovesModal, MoveCompareModal } = await import('../src/history/MovesModal.js')
  const { JoinModal } = await import('../src/history/JoinModal.js')
  type Question = import('../src/sync/Moves.js').MoveQuestion
  type Answer = import('../src/sync/Moves.js').MoveAnswer
  type FolderQuestion = import('../src/sync/Moves.js').FolderQuestion
  type FolderAnswer = import('../src/sync/Moves.js').FolderAnswer
  const button = (root: HTMLElement, text: string): HTMLButtonElement | undefined =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((each) => each.textContent?.trim() === text)
  const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))
  const at = Date.UTC(2026, 11, 1, 9, 30)
  const questions: Question[] = [
    {
      kind: 'note',
      id: 'n1',
      path: 'Projects/Plan.md',
      changedAt: at,
      foreign: false,
      candidates: [
        { path: 'Archive/Plan.md', alike: 0.873, changedAt: at, size: 120 },
        { path: 'Old/Plan.md', alike: 0.2, changedAt: at, size: 40 }
      ]
    },
    { kind: 'note', id: 'n2', path: 'Shared/Theirs.md', changedAt: null, foreign: true, candidates: [] },
    { kind: 'file', id: 'f1', path: 'img/a.png', changedAt: at, foreign: false, candidates: [{ path: 'pics/a.png', alike: 1, changedAt: at, size: 9 }] },
    { kind: 'note', id: 'n3', path: 'Notes/Idea.md', changedAt: at, foreign: false, candidates: [{ path: 'Inbox/Idea.md', alike: 1, changedAt: at, size: 5 }] }
  ]
  const answers: Array<{ id: string; answer: Answer }> = []
  let open = [...questions]
  const moves = {
    folders: [] as FolderQuestion[],
    get waiting() {
      return [...open]
    },
    get held() {
      return open.length
    },
    async answer(question: Question, answer: Answer) {
      answers.push({ id: question.id, answer })
      open = open.filter((q) => q !== question)
      return { ok: true, text: `done ${answer.kind}` }
    },
    async texts() {
      return { here: 'a\nb\nc\nd\ne\nf\ng\nh\nchanged here\n', there: 'a\nb\nc\nd\ne\nf\ng\nh\nchanged there\n' }
    },
    async bytes() {
      return { here: null, there: null }
    }
  }
  let closedWith: number | null = null
  const modal = new MovesModal({} as never, moves as never, (left) => {
    closedWith = left
  })
  modal.open()
  const cards = Array.from(modal.contentEl.querySelectorAll<HTMLElement>('.mycel-moves-card'))
  check(cards.length === 4 && modal.titleEl.textContent === 'Moved or deleted while Mycel was not running?', 'one card per note or file gone, titled for moves and deletes alike', [cards.length, modal.titleEl.textContent])
  const first = cards[0]
  const rows = Array.from(first.querySelectorAll<HTMLElement>('.mycel-moves-candidate'))
  check(
    rows.length === 2 && rows[0].textContent?.includes('87 % alike') === true && rows[1].querySelector('.mycel-moves-low')?.textContent === 'differs a lot',
    'every candidate with its percentage, one below half marked as differing a lot',
    rows.map((row) => row.textContent)
  )
  check(button(cards[1], 'Deleted') === undefined && button(cards[1], 'Bring it back') !== undefined, "someone else's note offers no delete, which would leave the share, only bringing it back")
  check(button(cards[0], 'Deleted') !== undefined && cards[2].textContent?.includes('identical') === true, 'an own note can be deleted; a file of the same content reads identical')
  // Two with one candidate at least half alike: answered at once, the rest left for a click each.
  const bulk = button(modal.contentEl, "All: keep this device's places")
  check(bulk !== undefined, 'with two certain ones, one button answers them all')
  button(rows[0], 'Moved here - keep this place')?.click()
  await settled()
  check(
    answers[0]?.id === 'n1' && JSON.stringify(answers[0].answer) === JSON.stringify({ kind: 'moved', to: 'Archive/Plan.md', keep: 'here' }),
    'a candidate taken keeps its place here',
    answers[0]
  )
  const answered = modal.contentEl.querySelectorAll('.mycel-moves-card')[0]
  check(answered.querySelector('.mycel-moves-outcome.is-ok')?.textContent === 'done moved' && answered.querySelector('.mycel-moves-candidate') === null, 'the card then says what was done, and offers nothing more')
  bulk?.click()
  await settled()
  check(
    answers.map((a) => a.id).join() === 'n1,f1,n3' && answers.slice(1).every((a) => a.answer.kind === 'moved' && a.answer.keep === 'here'),
    'the button for all takes each certain one with its own file',
    answers.map((a) => a.id)
  )
  button(modal.contentEl, 'Later')?.click()
  check(closedWith === 1 && Modal.open.length === 0, 'Later closes it with the one still open told', closedWith)

  // A shared folder gone as a whole: one card, before the notes', and its notes only once it was answered about.
  {
    const inTeam: Question = { kind: 'note', id: 'n9', path: 'Team/Log.md', changedAt: at, foreign: false, folderId: 'team', candidates: [] }
    const folderAnswers: FolderAnswer[] = []
    let answered = false
    const team: FolderQuestion = {
      folderId: 'team',
      path: 'Team',
      foreign: false,
      count: 3,
      candidates: [{ path: 'Work/Team', found: new Map([['n7', 'Work/Team/Hub.md'], ['n8', 'Work/Team/Plan.md']]), others: 1 }]
    }
    const withFolder = {
      get folders() {
        return answered ? [] : [team]
      },
      get waiting() {
        return answered ? [inTeam] : []
      },
      held: 3,
      async answerFolder(_question: FolderQuestion, given: FolderAnswer) {
        folderAnswers.push(given)
        answered = true
        return { ok: true, text: 'done' }
      }
    }
    const window = new MovesModal({} as never, withFolder as never, () => undefined)
    window.open()
    const all = (): HTMLElement[] => Array.from(window.contentEl.querySelectorAll<HTMLElement>('.mycel-moves-card'))
    check(
      all().length === 1 && all()[0].textContent?.includes('2 of 3 notes and files') === true && all()[0].querySelector('.mycel-moves-low')?.textContent?.includes('one note or file that is not shared') === true,
      'a shared folder gone has one card: what was found where, and what else lies there',
      all().map((card) => card.textContent)
    )
    check(['It is here now', 'Put it back', 'Deleted - end the share', 'Bring it back', 'Ask about each note'].every((text) => button(all()[0], text) !== undefined), 'with every answer there is')
    button(all()[0], 'It is here now')?.click()
    await settled()
    check(JSON.stringify(folderAnswers) === JSON.stringify([{ kind: 'moved', to: 'Work/Team', keep: 'here' }]), 'the place taken is the answer', folderAnswers)
    check(all().length === 2 && button(all()[0], 'It is here now') === undefined && all()[1].textContent?.includes('Team/Log.md') === true, 'then the note left has a card of its own', all().map((card) => card.textContent))
    window.close()
  }

  // Both versions line beside line, what both have folded beyond a few lines, the line that differs marked.
  const compare = new MoveCompareModal({} as never, {
    kind: 'note',
    there: { path: 'Projects/Plan.md', changedAt: at },
    here: { path: 'Archive/Plan.md', changedAt: at, size: 10 },
    alike: 0.873,
    texts: moves.texts,
    bytes: moves.bytes
  })
  compare.open()
  await settled()
  check(compare.contentEl.querySelector('.mycel-compare-fold')?.textContent === '4 lines alike', 'eight lines alike fold to the first and last two', compare.contentEl.querySelector('.mycel-compare-fold')?.textContent)
  const marks = Array.from(compare.contentEl.querySelectorAll('.mycel-compare-line .mycel-merge-changed')).map((el) => el.textContent)
  check(marks.join() === 'here,there', 'the line that differs, paired, with the word that changed marked on each side', marks)
  check(compare.contentEl.querySelector('.mycel-compare-alike')?.textContent === '87 % alike', 'with how alike the two are on top')
  compare.close()

  // The joining window: a row per pair, nothing chosen in advance; undecided counts as different, after asking.
  const plan = {
    kind: 'related',
    notes: { same: ['A.md'], different: [], unknown: [], onlyHere: ['Archive/Plan.md', 'Old/Plan.md', 'Inbox/Idea.md'], onlyThere: ['Projects/Plan.md', 'Notes/Idea.md'] },
    files: { same: [], different: [], unknown: [], onlyHere: [], onlyThere: [] },
    merges: { server: [], here: [], both: [] },
    heldBack: [],
    clashing: [],
    backup: { files: 0, bytes: 0 },
    moves: [questions[0], questions[3]],
    times: {}
  }
  const join = new JoinModal({} as never, { vaultName: 'Vault', backupFolder: 'backups', retentionDays: () => 7, again: () => undefined }, () => undefined)
  const decided = join.ask(plan as never)
  const selects = Array.from(join.contentEl.querySelectorAll<HTMLSelectElement>('.mycel-join-move select'))
  check(selects.length === 2 && selects.every((select) => select.value === ''), 'each pair has its choice, undecided until the person says', selects.map((select) => select.value))
  check(
    Array.from(selects[0].options).map((option) => option.value).join() === ',0:here,0:server,1:here,1:server,different',
    'a pair with two candidates names each, at either place',
    Array.from(selects[0].options).map((option) => option.textContent)
  )
  // The counts follow what is said (1.1.7): a pair said the same is one note, alike or differing, no longer one only here
  // and one only on the server.
  const notesRow = (): string =>
    Array.from(join.contentEl.querySelectorAll('.mycel-join-table tr')[1]?.querySelectorAll('td') ?? [])
      .map((cell) => cell.textContent)
      .join()
  const listed = (): string =>
    Array.from(join.contentEl.querySelectorAll('.mycel-join-list > summary'))
      .map((summary) => summary.textContent)
      .join(' | ')
  check(notesRow() === '1,0,3,2' && listed() === 'Only in this vault (3) | Only on the server (2)', 'before anything is said, every pair counts as two', [notesRow(), listed()])
  check(join.contentEl.querySelector<HTMLDetailsElement>('.mycel-join-moves-pairs')?.open === true, 'a few pairs are shown at once')
  selects[0].value = '0:server'
  selects[0].dispatchEvent(new window.Event('change'))
  check(
    notesRow() === '1,1,2,1' && listed() === 'Only in this vault (2) | Only on the server (1)',
    'a pair said the same but not identical counts as one note that differs',
    [notesRow(), listed()]
  )
  check(join.contentEl.textContent?.includes('1 note said moved differs') === true, 'and merging says what becomes of it')
  check(
    Array.from(join.contentEl.querySelectorAll('[data-desc]')).some((el) => el.getAttribute('data-desc')?.includes('1 note or file that differs takes the server')),
    "and so does taking the server's version"
  )
  selects[1].value = '0:here'
  selects[1].dispatchEvent(new window.Event('change'))
  check(notesRow() === '2,1,1,0' && listed() === 'Only in this vault (1)', 'an identical pair counts as alike on both sides', [notesRow(), listed()])
  selects[1].value = ''
  selects[1].dispatchEvent(new window.Event('change'))
  check(notesRow() === '1,1,2,1', 'undecided again, it counts as two again', notesRow())
  button(join.contentEl, 'Merge')?.click()
  await settled()
  const asked = Modal.open[Modal.open.length - 1]
  check(asked !== join && asked?.contentEl.textContent?.includes('One pair') === true, 'a pair left undecided is asked about before merging')
  if (asked && asked !== join) button(asked.contentEl, 'Go on')?.click()
  const decision = await decided
  check(
    decision.choice === 'merge' && JSON.stringify(decision.moves) === JSON.stringify([{ id: 'n1', answer: { kind: 'moved', to: 'Archive/Plan.md', keep: 'server' } }]),
    "the choice carries the pair said the same, at the server's place; the undecided one is left as two",
    decision
  )
  join.close()
}

/// --- The share windows' people (1.0.14): tiles picked several at once, what the choice means, the access as buttons ---
{
  const { choiceSummary, initials, peopleOf, renderChoice, renderPeople } = await import('../src/share/PeoplePicker.js')
  const { userColor } = await import('@mycel/shared')
  check(
    [initials('Anna Kurz'), initials('anna'), initials('max_mustermann'), initials('  Ö  '), initials('')].join() === 'AK,An,MM,Ö,?',
    'initials: the first letters of two words, the first two of one',
    [initials('Anna Kurz'), initials('anna'), initials('max_mustermann'), initials('  Ö  '), initials('')]
  )
  const contact = (accountId: string, name: string, localName?: string) =>
    ({ accountId, name, localName, publicKey: '', signingKey: '', addedAt: 0 }) as import('../src/sync/AccountSettings.js').Contact
  const contacts = [contact('k', 'kim'), contact('a', 'anna', 'Anna Kurz'), contact('m', 'max'), contact('x', '')]
  const members = new Map<string, 'read' | 'write'>([
    ['a', 'write'],
    ['k', 'read']
  ])
  const people = peopleOf(contacts, members, (account) => account === 'm')
  check(people.map((person) => person.name).join() === 'Anna Kurz,kim,max', "contacts by the names given them, none whose device never answered", people)
  check(people[0]?.color === userColor('anna').color, "a tile's colour is that of their carets: by the name they gave themselves, not the one given them")
  check(people[0]?.has === 'write' && people[1]?.has === 'read' && people[2]?.has === null, 'who has it, with their access')
  check(people[2]?.blocked !== null && people[0]?.blocked === null, 'a contact whose keys changed cannot be picked')

  const chosen = new Set<string>()
  const root = document.createElement('div')
  document.body.appendChild(root)
  const draw = (): void => {
    root.replaceChildren()
    renderPeople(root, people, chosen, (account) => {
      if (!chosen.delete(account)) chosen.add(account)
      draw()
    })
  }
  draw()
  const tile = (account: string): HTMLButtonElement | undefined =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('button.mycel-person')).find((each) => each.getAttribute('data-account') === account)
  check(root.querySelectorAll('button.mycel-person').length === 3 && tile('m')?.disabled === true, 'a tile each, the blocked one disabled')
  check(tile('a')?.querySelector('.mycel-avatar')?.textContent === 'AK' && tile('a')?.querySelector('.mycel-person-access')?.textContent === 'can edit', "a tile shows the initials and the access they have")
  check(choiceSummary(people, chosen, 'note').button === 'Share' && choiceSummary(people, chosen, 'note').text.startsWith('Pick'), 'nothing picked: the button asks for someone')
  tile('a')?.click()
  check(chosen.has('a') && tile('a')?.getAttribute('aria-pressed') === 'true' && tile('a')?.querySelector('.mycel-avatar-check') !== null, 'a click picks a tile and marks it')
  check(document.activeElement === tile('a'), 'the tile clicked keeps the focus, drawn anew')
  check(choiceSummary(people, chosen, 'note').button === 'Share again', 'one picked who has it: sharing again')
  tile('k')?.click()
  const both = choiceSummary(people, chosen, 'note')
  check(both.button === 'Share again with 2' && both.text.includes('Anna Kurz and kim have the note already'), 'two picked who have it, said so', both)
  tile('a')?.click()
  check(!chosen.has('a') && chosen.has('k'), 'a second click lets a tile go')
  chosen.add('a')
  const folder = choiceSummary([...people, { accountId: 'n', name: 'Nina', color: '', has: null, blocked: null }], new Set(['a', 'n']), 'folder')
  check(folder.button === 'Share the folder with 2' && folder.text.startsWith('Anna Kurz has the folder already'), 'one of two who has it: a share for two, the one who has it named', folder)
  tile('m')?.click()
  check(!chosen.has('m'), 'a blocked tile cannot be picked')

  let picked = ''
  const choice = document.createElement('div')
  renderChoice(choice, 'Access', [{ value: 'write', label: 'Can edit' }, { value: 'read', label: 'Can read' }], 'write', (value) => (picked = value))
  const options = Array.from(choice.querySelectorAll<HTMLButtonElement>('button'))
  check(options[0]?.classList.contains('is-active') === true && options[1]?.getAttribute('aria-checked') === 'false', 'the access starts as given, marked')
  options[1]?.click()
  check(picked === 'read' && options[1]?.classList.contains('is-active') === true && !options[0]?.classList.contains('is-active'), 'a click moves the mark and says the choice')
  root.remove()
}

// The link page's live preview and reading view (1.0.17): Obsidian's syntax read, what Markdown draws drawn with the
// DOM's own methods, the text under the cursor shown as written, links only to the web and the share's notes.
{
  const { markdownParser } = await import('../../web/src/view/markdown.js')
  const { livePreview, previewFocus, safeAddress } = await import('../../web/src/view/livePreview.js')
  const { inVariant, renderMath } = await import('../../web/src/view/math.js')
  const { markdownSupport } = await import('../../web/src/view/markdown.js')
  const nodes = (text: string): string[] => {
    const names: string[] = []
    markdownParser.parse(text).iterate({ enter: (node) => void names.push(node.name) })
    return names
  }
  const has = (text: string, name: string): boolean => nodes(text).includes(name)
  check(has('see [[Other note|that one]] here', 'Wikilink') && has('![[pic.png|300]]', 'Embed'), 'wikilinks and embeds are read')
  check(has('a $x^2$ b', 'InlineMath') && !has('costs $5 and $10', 'InlineMath') && !has('a $ x$ b', 'InlineMath'), 'inline formulas as Obsidian reads them: not "$5 and $10"')
  check(has('$$\nx = 1\n$$', 'BlockMath') && has('text\n$$\nx\n$$', 'BlockMath'), 'a formula block, also right below a paragraph')
  check(has('a ==marked== b', 'Highlight') && has('a #tag b', 'Hashtag') && !has('a #123 b', 'Hashtag') && !has('a#b', 'Hashtag'), 'highlights and tags, not numbers or a # inside a word')
  check(has('a %%hidden%% b', 'ObsidianComment'), 'comments are read')
  check(has('---\ntitle: x\ntags: [a]\n---\n# H', 'Frontmatter') && has('---\ntitle: x\n---\n# H', 'ATXHeading1'), 'the properties at the top, the note after them')
  check(!has('---\n\n# H', 'Frontmatter') && has('---\n\n# H', 'HorizontalRule') && !has('a\n---\ntitle: x\n---', 'Frontmatter'), 'a rule at the top, or properties further down, are not properties')
  check(safeAddress('https://a.example/x') !== null && safeAddress('mailto:a@b.c') !== null && safeAddress('javascript:alert(1)') === null && safeAddress('data:text/html,x') === null, 'only web and mail addresses open')

  check(inVariant('R', 'double-struck').codePointAt(0) === 0x211d && inVariant('A', 'double-struck').codePointAt(0) === 0x1d538, 'a double-struck R is the letter Unicode had first, an A from the block')
  const formula = document.createElement('span')
  renderMath('\\mathbb{R}^2 + \\frac{a}{b}', formula, false)
  check(formula.querySelector('math') !== null && formula.textContent?.includes(String.fromCodePoint(0x211d)) === true && formula.querySelector('mfrac') !== null, 'a formula becomes MathML, its letters in their look', formula.innerHTML)
  check(!Array.from(formula.querySelectorAll('[mathvariant]')).some((each) => each.getAttribute('mathvariant') !== 'normal'), 'no look is left to the font, which draws it plain')
  const unsafe = document.createElement('span')
  renderMath('\\href{javascript:alert(1)}{x} \\url{https://a.example}', unsafe, false)
  const attributes = Array.from(unsafe.querySelectorAll('*')).flatMap((each) => Array.from(each.attributes).map((attribute) => attribute.value))
  check(unsafe.querySelector('[href], a') === null && !attributes.some((value) => value.includes('javascript:')), 'a formula opens nothing: its source stays text', unsafe.innerHTML)

  const opened: string[] = []
  const preview = (text: string, mode: 'live' | 'reading', cursor = 0, mayEdit = true): InstanceType<typeof EditorView> =>
    new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: text,
        selection: { anchor: cursor },
        extensions: [markdownSupport(), livePreview(mode, { mayEdit, hasNote: (target) => target === 'Known', openNote: (target) => opened.push(target) })]
      })
    })
  const note = [
    '# Title',
    'Some **bold** and *slanted* and ==marked== and `code` and ~~gone~~.',
    'A [site](https://a.example) and [bad](javascript:alert(1)) and [[Known|known one]] and [[Missing]].',
    '- [ ] to do',
    '- [x] done',
    '- item',
    '> [!warning] Careful',
    '> inside',
    '',
    '| A | B |',
    '| --- | :-: |',
    '| 1 | **2** |',
    '',
    'Inline $a^2$ here %%secret%% end',
    '',
    '---',
    'last'
  ].join('\n')
  const opening = preview('---\ntitle: x\n---\n# Title', 'live', 0)
  check(opening.contentDOM.querySelector('.mycel-properties') !== null && !(opening.contentDOM.textContent ?? '').includes('# '), 'a note just opened shows drawn, its cursor at the start: the editor has no focus yet')
  opening.destroy()
  // The cursor on the rule near the end, the editor focused.
  const live = preview(note, 'live', note.indexOf('\n---\n') + 2)
  live.dispatch({ effects: previewFocus.of(true) })
  const shown = live.contentDOM.textContent ?? ''
  check(!shown.includes('# Title') && shown.includes('Title') && !shown.includes('**') && !shown.includes('==') && !shown.includes('`'), 'the marks of lines the cursor is not on are hidden', shown)
  check(!shown.includes('](') && !shown.includes('[[') && shown.includes('known one') && !shown.includes('Known|'), 'links show their text alone')
  const external = live.contentDOM.querySelector<HTMLElement>('[data-mycel-href]')
  check(external?.textContent === 'site' && external.dataset.mycelHref === 'https://a.example' && live.contentDOM.querySelectorAll('[data-mycel-href]').length === 1, 'a web link opens its address, one to javascript: nothing')
  const known = Array.from(live.contentDOM.querySelectorAll<HTMLElement>('[data-mycel-note]'))
  check(known.length === 2 && !known[0].classList.contains('mycel-unresolved') && known[1].classList.contains('mycel-unresolved'), "a note of the share is a link, one it lacks leads nowhere")
  known[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  check(opened.join() === 'Known', 'a click on a note link opens that note', opened)
  const boxes = live.contentDOM.querySelectorAll<HTMLInputElement>('input.mycel-task')
  check(boxes.length === 2 && !boxes[0].checked && boxes[1].checked, 'tasks are checkboxes')
  check(live.contentDOM.querySelectorAll('.mycel-bullet').length === 1 && live.contentDOM.querySelector('.mycel-task-done') !== null, 'a bullet is a dot, a done task struck through')
  check(live.contentDOM.querySelector('.mycel-callout-title[data-callout="warning"]') !== null && !shown.includes('[!warning]'), 'a callout is a box with its title')
  const table = live.contentDOM.querySelector('table.mycel-table')
  check(table?.querySelectorAll('th').length === 2 && table.querySelector('td strong')?.textContent === '2' && table.querySelector('th.mycel-align-center') !== null, 'a table is drawn, its cells read as Markdown')
  check(live.contentDOM.querySelector('.mycel-math math') !== null && !shown.includes('$a^2$'), 'a formula is drawn')
  check(shown.includes('%%secret%%'), 'a comment shows in the live preview')
  check(live.contentDOM.querySelector('.mycel-hr') === null, "the rule the cursor is on shows as written")
  boxes[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  check(live.state.doc.line(4).text === '- [x] to do', 'ticking a box changes the text', live.state.doc.line(4).text)
  live.dispatch({ selection: { anchor: live.state.doc.line(1).from + 3 } })
  check((live.contentDOM.textContent ?? '').includes('# Title') && live.contentDOM.querySelector('.mycel-hr') !== null, 'the line the cursor moves to shows as written, the one it left drawn')
  live.dispatch({ selection: { anchor: live.state.doc.line(2).from + 8 } })
  check((live.contentDOM.textContent ?? '').includes('**bold**') && !(live.contentDOM.textContent ?? '').includes('*slanted*'), 'only the marks of what the cursor is in show')
  live.dispatch({ effects: previewFocus.of(false) })
  check(!(live.contentDOM.textContent ?? '').includes('**bold**'), 'the editor left, its marks are hidden again')
  live.destroy()

  const reading = preview(note, 'reading', 3)
  const read = reading.contentDOM.textContent ?? ''
  check(!read.includes('# Title') && !read.includes('secret') && !read.includes('**'), 'reading: everything drawn, wherever the selection is, comments left out', read)
  reading.destroy()
  const readOnly = preview('- [ ] to do', 'reading', 0, false)
  const locked = readOnly.contentDOM.querySelector<HTMLInputElement>('input.mycel-task')
  locked?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  check(locked?.disabled === true && readOnly.state.doc.toString() === '- [ ] to do', 'a link that may only read ticks nothing')
  readOnly.destroy()
  const front = preview('---\ntitle: A note\ntags:\n  - one\n  - two\n---\nText', 'reading')
  const props = front.contentDOM.querySelector('.mycel-properties')
  check(props?.querySelectorAll('.mycel-property-key').length === 2 && props.textContent?.includes('one, two') === true && !(front.contentDOM.textContent ?? '').includes('---'), 'the properties are a box of keys', props?.textContent)
  front.destroy()
}

// Brackets close themselves on the link page, as Obsidian's "Auto pair brackets" does (1.0.19): typed through the
// page's own editor, as CodeMirror hands it what is typed - its input handlers first.
{
  const { NoteView } = await import('../../web/src/view/noteView.js')
  const doc = new Y.Doc()
  const text = doc.getText('note')
  const host = document.createElement('div')
  document.body.append(host)
  const page = new NoteView(host, text, { awareness: null, readOnly: false, mode: 'source' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const view = page.view
  const type = (typed: string): void => {
    const { from, to } = view.state.selection.main
    const plain = () => view.state.update({ changes: { from, to, insert: typed }, selection: { anchor: from + typed.length }, userEvent: 'input.type' })
    if (!view.state.facet(EditorView.inputHandler).some((handler) => handler(view, from, to, typed, plain))) view.dispatch(plain())
  }
  const at = (): number => view.state.selection.main.head
  type('(')
  type('[')
  type('{')
  check(view.state.doc.toString() === '([{}])' && at() === 3, 'an opening bracket brings its closing one, the cursor between', view.state.doc.toString())
  type('}')
  check(view.state.doc.toString() === '([{}])' && at() === 4, 'a closing bracket typed where it stands is typed over')
  view.dispatch({ selection: { anchor: 3 } })
  view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))
  check(view.state.doc.toString() === '([])', 'a Backspace between a pair takes both', view.state.doc.toString())
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'say ' }, selection: { anchor: 4 } })
  type('"')
  type("'")
  check(view.state.doc.toString() === `say "'`, 'quotes stay single: in prose they are apostrophes as often as not', view.state.doc.toString())
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'a word' }, selection: { anchor: 2, head: 6 } })
  type('[')
  check(view.state.doc.toString() === 'a [word]', 'a bracket typed over a selection wraps it', view.state.doc.toString())
  check(text.toString() === view.state.doc.toString(), 'what the brackets typed reaches the note', text.toString())
  view.destroy()
  host.remove()
}

// The settings' Shared tab, drawn by its own code (1.0.19). Every component of Obsidian's chains through a `then` of
// its own, so a promise resolved with one resolves it with itself, in a microtask, forever: the tab's rows waited on
// the server's answer and returned the row from it, and Obsidian froze whole (1.0.18).
{
  const { Setting } = await import('obsidian')
  const { MycelSettingTab } = await import('../src/settings.js')
  type Chain = (this: unknown, run: (setting: unknown) => unknown) => unknown
  const proto = Setting.prototype as unknown as { then: Chain }
  const chained = proto.then
  let resolvedWith = 0
  proto.then = function (run) {
    resolvedWith += 1
    // A promise spinning on it would hold this test for good: a few rounds, then it is stopped and counted.
    if (resolvedWith > 20) throw new Error('a promise resolves itself with a setting, forever')
    return chained.call(this, run)
  }
  const note = { kind: 'note' as const, id: 'doc-plan', path: 'Plan.md', owner: null, role: null }
  const folder = { kind: 'folder' as const, id: 'fld-x', path: 'Projects/X', owner: null, role: null }
  const theirs = { kind: 'note' as const, id: 'doc-ref', path: 'Shared/Ref.md', owner: 'acc-pia', role: 'write' as const }
  const plugin = {
    settings: { username: 'olga' },
    manifest: { version: 'test' },
    refreshAccount: async () => undefined,
    checkDeleted: async () => undefined,
    sharedOverview: () => ({ mine: [folder, note], theirs: [theirs] }),
    accessOf: async (item: { id: string }) =>
      item.id === note.id
        ? { members: [{ account: 'acc-pia', role: 'write' }], links: [{ linkId: 'l1', role: 'read', made: 1, expires: null, lastUsed: null }] }
        : { members: [{ account: 'acc-quinn', role: 'read' }], links: [] },
    contactName: (account: string) => ({ 'acc-pia': 'Pia', 'acc-quinn': 'Quinn' })[account] ?? account,
    backupsOf: () => null,
    openIncoming: () => undefined,
    manageShare: () => undefined,
    openSharedNote: () => undefined,
    statusLine: () => 'Connected',
    contactsOpen: () => true,
    contactList: () => [{ accountId: 'acc-pia' }],
    contactUnconfirmed: () => 'theirs',
    vaultLockState: () => null,
    filesKeptHere: () => [{ path: 'Film.mp4', size: 200 * 1024 * 1024 }],
    fileLimit: () => 100 * 1024 * 1024,
    filesExcluded: () => [],
    sharedSettings: () => ({ excludeGlobs: [], sharedFolder: '', historyRetentionDays: 30, backupRetentionDays: 7 }),
    ids: () => ({ account: 'acc-olga', vault: 'v1' })
  }
  const settingsTab = new MycelSettingTab({} as never, plugin as never)
  // As Obsidian asks for them: the overview's entries, and a page made anew each time one is opened.
  type Entry = { type?: string; name?: string; items?: Entry[]; page?: () => { containerEl: HTMLElement; display(): void; hide(): void }; status?: string }
  const entries = (): Entry[] => (settingsTab.getSettingDefinitions() as Entry[]).flatMap((entry) => (entry.type === 'group' ? (entry.items ?? []) : [entry]))
  const names = entries().map((entry) => entry.name)
  check(names.join() === 'Signed in as olga,Account,Contacts,Shared,Backups,This device,All devices', 'the settings open on an entry per page', names)
  check(entries().find((entry) => entry.name === 'Contacts')?.status === 'warning', 'a page where something needs a look says so on its entry')
  for (const page of ['This device', 'All devices']) {
    const inside = (entries().find((entry) => entry.name === page)?.items ?? []).flatMap((entry) => (entry.type === 'group' ? (entry.items ?? []) : [entry]))
    const all = inside.map((entry) => entry.name)
    check(all.length > 5 && new Set(all).size === all.length, `the rows of ${page} have names of their own: Obsidian tells them apart by those when it draws again`, all)
  }
  const page = entries().find((entry) => entry.name === 'Shared')?.page?.()
  if (!page) throw new Error('no page for what is shared')
  page.display()
  for (let round = 0; round < 5; round += 1) await new Promise((resolve) => setTimeout(resolve, 0))
  const rows = Array.from(page.containerEl.querySelectorAll<HTMLElement>('.setting-item'))
  const desc = (name: string): string | undefined => rows.find((row) => row.dataset.name === name)?.dataset.desc
  check(resolvedWith === 0, 'no row of the Shared tab reaches a promise: Obsidian would spin on it for good', resolvedWith)
  check(desc('Plan') === 'Pia can edit. A link to read, never ends.' && desc('Projects/X/') === 'Quinn can read.', 'each share says who has it once the server answered', rows.map((row) => row.dataset.desc))
  check(desc('Shared/Ref') === "Pia's - you can edit.", "someone else's share says whose it is")
  const drawn = rows.length
  ;(settingsTab as unknown as { shown: boolean }).shown = true
  settingsTab.refresh()
  const again = page.containerEl.querySelectorAll('.setting-item').length
  check(again === drawn && drawn > 0, 'a change drawn into the open page replaces its rows, never adds to them', [drawn, again])
  page.hide()
  page.containerEl.replaceChildren()
  settingsTab.refresh()
  check(page.containerEl.childElementCount === 0, 'a page left is not drawn into any more')
  proto.then = chained
}

// The checks card in the Backups tab (1.1.3): what the backup server's last runs found, in words, and the share.
{
  const { checksCard } = await import('../src/backup/ChecksCard.js')
  const at = (day: number): number => Date.UTC(2026, 11, day, 3, 0)
  const said = (ms: number): string => `day ${new Date(ms).getUTCDate()}`
  const task = { server: 'r', where: 'local' as const, password: 'p', keep: { daily: 7 }, everyHours: 24, decrypted: true, createdAt: 0, checkPercent: 25 }
  const draw = (checks: Parameters<typeof checksCard>[1]): { card: HTMLElement; rows: Map<string, string>; set: number[] } => {
    const host = document.createElement('div')
    const set: number[] = []
    checksCard(host, checks, task, said, (percent) => set.push(percent))
    const card = host.querySelector<HTMLElement>('.mycel-checks-card') as HTMLElement
    const rows = new Map(Array.from(card.querySelectorAll<HTMLElement>('.setting-item')).map((row) => [row.dataset.name ?? '', row.dataset.desc ?? '']))
    return { card, rows, set }
  }
  const good = draw({
    percent: 25,
    repositories: [
      {
        id: 'local',
        upToDateAt: at(19),
        snapshotAt: at(17),
        structure: { at: at(19), ok: true },
        data: { at: at(15), ok: true, part: 4, parts: 4, roundFrom: at(1), lastRound: { from: at(1), to: at(15) } }
      }
    ],
    copy: {
      written: { at: at(19), ok: true, files: 120, wrote: 3 },
      levelAt: at(19),
      read: { at: at(15), ok: true, part: 2, parts: 4, roundFrom: at(8), files: 30, damaged: 0, missing: 0 }
    }
  })
  check(
    good.rows.get('Backed up') === 'The repository holds the vault as it was day 19 - nothing changed since its newest backup, day 17.' &&
      good.rows.get('Repository checked')?.startsWith('day 19: no error.') === true &&
      good.rows.get('Repository read in full')?.startsWith('Part 4 of 4, day 15: no error. All of it was read from day 1 to day 15.') === true,
    'the checks card says when the repository held the vault, was checked, and was read in full, all of it from when to when',
    Array.from(good.rows)
  )
  check(
    good.rows.get('Decrypted copy') === 'Level with the vault since day 19: 120 files. 3 written then, each compared with the hash the vault names for it while written.' &&
      good.rows.get('Decrypted copy read again')?.startsWith('Part 2 of 4, day 15: no error. 1 of 4 parts read so far') === false &&
      good.rows.get('Decrypted copy read again')?.includes('30 file(s) read from the disk and compared with the hash each was written with') === true &&
      !good.rows.has('Older backups') &&
      !good.card.classList.contains('is-failed'),
    'and when the decrypted copy was written and read again from the disk',
    Array.from(good.rows)
  )
  const select = good.card.querySelector<HTMLSelectElement>('select') as HTMLSelectElement
  check(select.value === '25' && good.rows.get('Read in full each week') === 'All of it in turn, every 4 weeks: each week the next part, what came in since included.', 'with the share each check reads, as the task says')
  select.value = '50'
  // jsdom takes only its own window's events.
  select.dispatchEvent(new (select.ownerDocument.defaultView as unknown as typeof globalThis).Event('change'))
  check(good.set.join() === '50', 'and a share picked there is saved', good.set)
  const bad = draw({
    percent: 25,
    repositories: [{ id: 'local', structure: { at: at(19), ok: false, error: 'repository contains errors' }, data: { at: at(19), ok: false, error: 'repository contains errors', part: 3, parts: 4, roundFrom: at(5) } }],
    copy: { read: { at: at(19), ok: false, error: '2 file(s) were damaged or gone on the disk, and were written anew', part: 1, parts: 4, roundFrom: at(19), files: 30, damaged: 1, missing: 1 } }
  })
  check(
    bad.card.classList.contains('is-failed') &&
      bad.rows.get('Repository read in full')?.startsWith('Part 3 of 4, day 19: FAILED - repository contains errors. 2 of 4 parts read so far') === true &&
      bad.rows.get('Decrypted copy read again')?.includes("1 damaged and 1 gone, written anew from the backup - the backup server's disk may be failing") === true &&
      bad.rows.get('Older backups')?.startsWith('All kept, whatever the retention says, until the check that failed passes') === true &&
      bad.card.querySelectorAll('.mycel-check-failed').length === 4,
    'a failed check is marked in the card, and says what failed, and that no older backup goes meanwhile',
    Array.from(bad.rows)
  )
  const none = draw(undefined)
  check(none.rows.size === 1 && /older than 1\.1\.3 reports none/.test(none.card.textContent ?? ''), 'a backup server that reports no checks yet is said so, the share still offered')
}

console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exit(failures.length === 0 ? 0 : 1)
