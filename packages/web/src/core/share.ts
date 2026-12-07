import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { CONTENT_FIELD, roomKind } from '@mycel/shared'
import { VaultSocket, memoryCursor, type RoomCursor, type SocketStatus } from '../../../plugin/src/sync/VaultSocket.js'
import { LinkRoomCrypto } from './roomCrypto.js'
import type { LinkSession } from './session.js'

/** Who the guest is to the others: the name they typed and a colour, both kept in this browser. */
export interface GuestIdentity {
  name: string
  color: string
}

/** What a guest's page needs to know of its connection. */
export interface ShareEvents {
  status?(status: SocketStatus): void
  /** The link was revoked or ran out: the socket stays closed. */
  ended?(): void
  /** The server took the room's keys away from the link - the same for the guest. */
  revoked?(): void
}

/**
 * A note shared through a link, live: its document as the room's log builds it, through the plugin's own
 * `VaultSocket` on the link's socket (`/link/<linkId>`). A link that may edit sends the guest's changes and caret,
 * signed with the link's key under the owner's certificate; one that may only read sends nothing, and sees the carets
 * of those who write.
 */
export class OpenShare {
  readonly doc = new Y.Doc()
  readonly text: Y.Text
  readonly socket: VaultSocket
  readonly crypto: LinkRoomCrypto
  /** The carets of everyone in the note the page can tell (`LinkRoomCrypto.checkPresence`), and the guest's own. */
  readonly awareness: Awareness
  private readonly cursor: RoomCursor = memoryCursor()
  private syncedOnce: Promise<void> = Promise.resolve()

  private constructor(
    readonly session: LinkSession,
    socketBase: string,
    events: ShareEvents
  ) {
    this.text = this.doc.getText(CONTENT_FIELD)
    this.awareness = new Awareness(this.doc)
    this.crypto = new LinkRoomCrypto(session, session.room)
    this.socket = new VaultSocket(
      socketBase,
      session.linkId,
      () => session.token(),
      {
        signedOut: () => {
          // The token ran out while the page was away: signed in anew with the link's key, then connected again.
          void session.renew().then(
            () => this.socket.reconnect(true),
            () => events.ended?.()
          )
        },
        linkEnded: () => events.ended?.(),
        revoked: () => events.revoked?.()
      },
      undefined,
      'link'
    )
    if (events.status) this.socket.onStatus(events.status)
  }

  /** Resolved once the room caught up with the server for the first time. */
  get synced(): Promise<void> {
    return this.syncedOnce
  }

  get mayEdit(): boolean {
    return this.session.role === 'write'
  }

  /**
   * Whether anything the guest wrote has not reached the server yet. Kept in memory only in this version: a page closed
   * meanwhile loses it, so the page asks before it is left (offline, with the changes kept in the browser, is stage 4).
   */
  get unsent(): boolean {
    return this.cursor.hasOutbox || this.cursor.sending !== null
  }

  /** Who the guest is to the others in the note - shown on their carets, marked as a guest wherever that is known. */
  introduce(identity: GuestIdentity): void {
    this.awareness.setLocalStateField('user', {
      id: this.session.linkId,
      name: identity.name,
      color: identity.color,
      colorLight: `${identity.color}33`,
      guest: true
    })
  }

  /**
   * Opens the link's note: its keys read first - a frame under an epoch without one waits -, then the room subscribed.
   * `socketBase` is the server's WebSocket address, `wss://host`.
   */
  static async open(session: LinkSession, socketBase: string, events: ShareEvents = {}): Promise<OpenShare> {
    if (roomKind(session.room) !== 'doc') throw new Error('Folders shared through a link open in a later version.')
    const share = new OpenShare(session, socketBase, events)
    await share.crypto.load()
    share.syncedOnce = share.socket.register(session.room, share.doc, {
      crypto: share.crypto,
      cursor: share.cursor,
      readOnly: !share.mayEdit,
      awareness: share.awareness
    })
    return share
  }

  close(): void {
    this.awareness.destroy()
    this.socket.destroy()
    this.doc.destroy()
  }
}
