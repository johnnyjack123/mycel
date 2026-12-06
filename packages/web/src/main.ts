import { LINK_PAGE } from '@mycel/shared'
import { GuestVault, type GuestLink } from './core/guestVault.js'
import { LinkRefusedError, LinkSession, linkFromAddress, type AddressedLink, type Http } from './core/session.js'
import { OpenShare } from './core/share.js'
import { NoteView } from './view/noteView.js'

// The page a link opens (1.1, docs/PHASE9.md). Everything on it is made with the DOM's own methods: nothing of a note,
// a title or a server's answer is ever read as HTML.

type Children = Array<Node | string | null | false>

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { cls?: string; text?: string; attrs?: Record<string, string> } = {}, children: Children = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (props.cls) node.className = props.cls
  if (props.text !== undefined) node.textContent = props.text
  for (const [name, value] of Object.entries(props.attrs ?? {})) node.setAttribute(name, value)
  for (const child of children) if (child) node.append(child)
  return node
}

const http: Http = (url, init) => fetch(url, { ...init, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })

function socketBase(): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`
}

function when(time: number): string {
  return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function message(root: HTMLElement, title: string, text: string, actions: Children = []): void {
  root.replaceChildren(
    el('main', { cls: 'mycel-message' }, [el('h1', { text: title }), el('p', { text }), el('div', { cls: 'mycel-actions' }, actions), vaultLink()])
  )
}

function vaultLink(): HTMLElement {
  return el('a', { cls: 'mycel-vault-link', text: 'Your shares in this browser', attrs: { href: LINK_PAGE } })
}

/** `/s/`: every share opened in this browser. */
async function showVault(root: HTMLElement, vault: GuestVault | null): Promise<void> {
  document.title = 'Your shares - Mycel'
  const links = vault ? await vault.list() : []
  const list = el('ul', { cls: 'mycel-shares' })
  for (const link of links) {
    const remove = el('button', { cls: 'mycel-button', text: 'Remove from this browser' })
    const item = el('li', {}, [
      el('a', { text: link.title || 'Shared note', attrs: { href: `${LINK_PAGE}${link.linkId}#${link.secret}` } }),
      el('span', {
        cls: 'mycel-muted',
        text: ` ${link.role === 'write' ? 'to edit' : 'to read'} · opened ${when(link.openedAt)}${link.endedAt ? ' · ended' : ''}`
      }),
      remove
    ])
    remove.addEventListener('click', () => {
      void vault?.remove(link.linkId).then(() => item.remove())
    })
    list.append(item)
  }
  root.replaceChildren(
    el('main', { cls: 'mycel-message' }, [
      el('h1', { text: 'Your shares' }),
      el('p', {
        text: links.length
          ? 'Notes shared with you through a link, kept in this browser only. Removing one here does not end the link.'
          : 'No shares in this browser yet. Open a link someone sent you.'
      }),
      links.length ? list : null
    ])
  )
}

/** A note shared through a link, live. */
async function showShare(root: HTMLElement, vault: GuestVault | null, keys: AddressedLink, secret: string): Promise<void> {
  message(root, 'Opening…', 'Signing in with the link and decrypting the note in your browser.')
  const kept = vault ? await vault.get(keys.linkId) : null
  let session: LinkSession
  try {
    session = await LinkSession.open(location.origin, keys.keys, http)
  } catch (error) {
    if (error instanceof LinkRefusedError && kept && vault) await vault.put({ ...kept, endedAt: kept.endedAt ?? Date.now() })
    message(root, 'The link does not open', error instanceof Error ? error.message : String(error))
    return
  }
  const title = session.bundle.title || 'Shared note'
  document.title = `${title} - Mycel`
  const now = Date.now()
  const entry: GuestLink = {
    linkId: session.linkId,
    secret,
    title,
    room: session.room,
    role: session.role,
    addedAt: kept?.addedAt ?? now,
    openedAt: now
  }
  await vault?.put(entry).catch(() => undefined)

  const status = el('span', { cls: 'mycel-status', text: 'Connecting…' })
  const banner = el('div', { cls: 'mycel-banner', attrs: { hidden: '' } })
  const editor = el('div', { cls: 'mycel-editor' })
  const bar = el('header', { cls: 'mycel-bar' }, [
    el('h1', { cls: 'mycel-title', text: title }),
    el('span', { cls: 'mycel-badge', text: session.role === 'write' ? 'Editing follows soon - read only' : 'Read only' }),
    status,
    vaultLink()
  ])
  root.replaceChildren(bar, banner, el('main', { cls: 'mycel-note' }, [editor]))

  const ended = (why: string): void => {
    status.textContent = 'Ended'
    status.dataset.state = 'ended'
    banner.textContent = why
    banner.hidden = false
    void vault?.put({ ...entry, endedAt: Date.now() }).catch(() => undefined)
  }
  let share: OpenShare
  try {
    share = await OpenShare.open(session, socketBase(), {
      status: (state) => {
        if (status.dataset.state === 'ended') return
        status.dataset.state = state
        status.textContent = state === 'connected' ? 'Live' : state === 'connecting' ? 'Connecting…' : 'Offline - reconnecting'
      },
      ended: () => ended('This link ended: its owner revoked it, or its time ran out. What you see is the note as it was then.'),
      revoked: () => ended('This link no longer reaches the note. What you see is the note as it was then.')
    })
  } catch (error) {
    if (error instanceof LinkRefusedError) ended(error.message)
    else message(root, 'The note does not open', error instanceof Error ? error.message : String(error))
    return
  }
  editor.append(el('p', { cls: 'mycel-muted mycel-loading', text: 'Loading the note…' }))
  await share.synced
  editor.replaceChildren()
  new NoteView(editor, share.text)
}

async function start(): Promise<void> {
  const root = document.getElementById('app')
  if (!root) return
  const vault = await GuestVault.open().catch(() => null)
  const { pathname, hash } = location
  if (pathname === LINK_PAGE || pathname === LINK_PAGE.slice(0, -1)) {
    await showVault(root, vault)
    return
  }
  let secret = hash.replace(/^#/, '')
  let keys = await linkFromAddress(pathname, hash)
  if (!keys) {
    // `/s/<id>` without its key - a reload of a page whose address lost it: the guest vault may hold it.
    const id = new RegExp(`^${LINK_PAGE}([0-9a-f]{32})/?$`).exec(pathname)?.[1]
    const kept = id && vault ? await vault.get(id) : null
    if (kept) {
      secret = kept.secret
      keys = await linkFromAddress(pathname, `#${kept.secret}`)
    }
  }
  if (!keys) {
    message(root, 'This link is incomplete', 'The address lacks its key - the part after the "#". Open the whole link you were sent.')
    return
  }
  await showShare(root, vault, keys, secret)
}

void start().catch((error: unknown) => {
  const root = document.getElementById('app')
  if (root) message(root, 'Something went wrong', error instanceof Error ? error.message : String(error))
})
