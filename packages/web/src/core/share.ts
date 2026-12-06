import * as Y from 'yjs'
import { CONTENT_FIELD, roomKind } from '@mycel/shared'
import { VaultSocket, memoryCursor, type SocketStatus } from '../../../plugin/src/sync/VaultSocket.js'
import { LinkRoomCrypto } from './roomCrypto.js'
import type { LinkSession } from './session.js'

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
 * `VaultSocket` on the link's socket (`/link/<linkId>`). Nothing goes out from a link that may only read - and in this
 * version from none: editing through a link comes with its second stage.
 */
export class OpenShare {
  readonly doc = new Y.Doc()
  readonly text: Y.Text
  readonly socket: VaultSocket
  readonly crypto: LinkRoomCrypto
  private syncedOnce: Promise<void> = Promise.resolve()

  private constructor(
    readonly session: LinkSession,
    socketBase: string,
    events: ShareEvents
  ) {
    this.text = this.doc.getText(CONTENT_FIELD)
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
      cursor: memoryCursor(),
      readOnly: true,
      awareness: null
    })
    return share
  }

  close(): void {
    this.socket.destroy()
    this.doc.destroy()
  }
}
