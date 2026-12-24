// Loads the built bundle with `obsidian` and `@codemirror/*` stubbed, the way
// Obsidian supplies them at runtime. Catches anything that breaks at import
// time - a missing export, a bad top-level call - which in Obsidian shows up
// only as a plugin that silently refuses to start.
//
//   npm run build:plugin && npm run test:load -w @mycel/plugin
import Module from 'node:module'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
// The bundle is CommonJS, but the package is `"type": "module"`, so Node would
// parse main.js as ESM. Obsidian evaluates it as CommonJS itself; the .cjs copy
// reproduces that.
const source = join(here, '..', 'main.js')
const bundle = join(mkdtempSync(join(tmpdir(), 'mycel-load-')), 'main.cjs')
copyFileSync(source, bundle)

class Stub {
  constructor() {}
}
const fn = () => undefined
const chainable = () => {
  const api = new Proxy(fn, {
    get: () => chainable(),
    apply: () => api
  })
  return api
}

// What onload registered, so the test can check it without Obsidian.
const registered = { commands: [], editorExtensions: [], layoutReady: [], views: [], documentListeners: [], settings: [] }
const localStorageStub = new Map()

const adapterFiles = new Map()
const adapter = {
  exists: async (path) => adapterFiles.has(path),
  mkdir: async (path) => void adapterFiles.set(path, ''),
  read: async (path) => adapterFiles.get(path) ?? '',
  write: async (path, data) => void adapterFiles.set(path, data),
  append: async (path, data) => void adapterFiles.set(path, (adapterFiles.get(path) ?? '') + data),
  remove: async (path) => void adapterFiles.delete(path),
  list: async () => ({ files: [], folders: [] }),
  rmdir: async () => undefined
}

const obsidian = {
  Plugin: class extends Stub {
    constructor() {
      super()
      this.app = {
        vault: { on: () => ({}), configDir: '.obsidian', adapter, getMarkdownFiles: () => [], getName: () => 'Test vault' },
        workspace: {
          on: () => ({}),
          onLayoutReady: (callback) => registered.layoutReady.push(callback),
          getActiveFile: () => null,
          // The note's status is drawn every second, and walks the open views.
          iterateAllLeaves: fn,
          // The explorer's guard listens on the document and greys with a style of its own.
          containerEl: {
            doc: {
              head: { createEl: () => ({ remove: fn, textContent: '' }) },
              addEventListener: (type) => registered.documentListeners.push(type),
              removeEventListener: fn
            }
          }
        },
        metadataCache: { on: () => ({}) },
        loadLocalStorage: (key) => localStorageStub.get(key) ?? null,
        saveLocalStorage: (key, value) => {
          if (value === null) localStorageStub.delete(key)
          else localStorageStub.set(key, value)
        }
      }
      this.manifest = { id: 'mycel', dir: '.obsidian/plugins/mycel' }
    }
    addStatusBarItem() {
      return { setText: fn, addClass: fn, removeClass: fn, toggleClass: fn, addEventListener: fn, empty: fn, hide: fn, show: fn, setAttribute: fn, removeAttribute: fn }
    }
    registerView = (type) => registered.views.push(type)
    // Obsidian asks a tab for its definitions the moment it is added, for its search: signed out, nothing synced yet.
    addSettingTab = (tab) => registered.settings.push(tab.getSettingDefinitions())
    // Obsidian hands back the icon's element; the notification center puts its count on it.
    addRibbonIcon = () => ({ addClass: fn, createSpan: () => ({ setText: fn, toggleClass: fn }) })
    addCommand = (command) => registered.commands.push(command.id)
    registerEvent = fn
    registerDomEvent = fn
    register = fn
    registerEditorExtension = (extension) => registered.editorExtensions.push(extension)
    registerMarkdownPostProcessor = fn
    registerInterval = (id) => id
    // Signed out, the way a fresh install starts: the start must stop short
    // without touching the network.
    loadData = async () => ({ serverUrl: 'ws://127.0.0.1:9', syncTimeoutMs: 200 })
    saveData = async () => undefined
  },
  PluginSettingTab: class extends Stub {
    constructor(app, plugin) {
      super()
      this.app = app
      this.plugin = plugin
    }
  },
  SettingPage: Stub,
  SettingGroup: Stub,
  Modal: class extends Stub {
    constructor() {
      super()
      this.titleEl = { setText: fn }
      this.contentEl = { empty: fn, createEl: () => ({ setText: fn }), createDiv: () => ({}) }
    }
  },
  ItemView: class extends Stub {
    constructor() {
      super()
      this.contentEl = {}
    }
  },
  Notice: Stub,
  Setting: class extends Stub {
    setName = () => this
    setDesc = () => this
    setHeading = () => this
    addText = () => this
    addTextArea = () => this
    addToggle = () => this
    addDropdown = () => this
    addButton = () => this
  },
  TFile: Stub,
  TFolder: Stub,
  TAbstractFile: Stub,
  Platform: { isMobile: false },
  setIcon: fn,
  Menu: Stub,
  editorInfoField: {},
  MarkdownView: Stub,
  MarkdownRenderer: { render: async () => undefined },
  Component: class extends Stub {
    load = fn
    unload = fn
  },
  getLinkpath: (value) => value,
  normalizePath: (value) => value,
  requestUrl: async () => ({ status: 503, json: {} })
}

/**
 * Unknown members answer with a callable that keeps answering. CodeMirror's
 * real surface is large and libraries poke at it during import; the test cares
 * that our own module bodies run, not that the stub is faithful.
 */
function permissive(base) {
  return new Proxy(base, {
    get(target, key) {
      if (key in target) return target[key]
      if (typeof key === 'symbol') return undefined
      return chainable()
    }
  })
}

const cmState = permissive({
  Annotation: { define: () => ({ of: fn }) },
  Facet: { define: () => ({ of: fn }) },
  StateEffect: { define: () => ({ of: fn, is: () => false }), appendConfig: { of: fn } },
  StateField: { define: () => ({}) },
  Compartment: class {
    of = (value) => value
    reconfigure = fn
  },
  EditorState: { create: () => ({}), readOnly: { of: fn, from: fn }, transactionFilter: { of: fn } },
  Prec: { highest: (extension) => extension },
  EditorSelection: {}
})

const EditorViewStub = permissive(
  Object.assign(
    class {
      constructor() {}
      dispatch() {}
      destroy() {}
    },
    { decorations: { from: () => ({}) } }
  )
)

const cmView = permissive({
  EditorView: EditorViewStub,
  ViewPlugin: { fromClass: (cls) => ({ cls }), define: (cls) => ({ cls }) },
  Decoration: {
    none: {},
    set: () => ({}),
    mark: () => ({ range: fn }),
    widget: () => ({ range: fn }),
    line: () => ({ range: fn })
  },
  WidgetType: Stub,
  keymap: { of: fn },
  lineNumbers: fn,
  highlightActiveLine: fn
})

const stubs = new Map([
  ['obsidian', obsidian],
  ['@codemirror/state', cmState],
  ['@codemirror/view', cmView],
  ['@codemirror/commands', { defaultKeymap: [], history: fn, historyKeymap: [] }],
  ['@codemirror/language', chainable()],
  ['@codemirror/search', chainable()],
  ['@codemirror/autocomplete', chainable()],
  ['@codemirror/lint', chainable()],
  ['@codemirror/collab', chainable()],
  ['@lezer/common', chainable()],
  ['@lezer/highlight', chainable()],
  ['@lezer/lr', chainable()],
  ['electron', {}]
])

const originalResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (stubs.has(request)) return request
  return originalResolve.call(this, request, ...rest)
}
const originalLoad = Module._load
Module._load = function (request, ...rest) {
  if (stubs.has(request)) return stubs.get(request)
  return originalLoad.call(this, request, ...rest)
}

// The bundle expects a browser-ish global surface.
globalThis.window ??= { setTimeout, clearTimeout, setInterval, clearInterval }
globalThis.WebSocket ??= class {
  static OPEN = 1
  constructor() {
    this.readyState = 0
  }
  close() {}
  send() {}
}
globalThis.indexedDB ??= { open: () => ({}) }
// Its events are registered through `registerDomEvent`, stubbed below: only the name has to exist.
globalThis.document ??= { visibilityState: 'visible' }
globalThis.activeDocument ??= globalThis.document

const failures = []
function check(ok, label, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`)
  if (!ok) {
    failures.push(label)
    if (detail) console.log('      ', detail)
  }
}

let exported
try {
  exported = createRequire(import.meta.url)(bundle)
  check(true, 'the bundle loads with Obsidian stubbed')
} catch (error) {
  check(false, 'the bundle loads with Obsidian stubbed', error?.stack ?? String(error))
}

if (exported) {
  const PluginClass = exported.default ?? exported
  check(typeof PluginClass === 'function', 'it exports a plugin class')
  try {
    const instance = new PluginClass()
    check(typeof instance.onload === 'function', 'the plugin exposes onload')
    check(typeof instance.onunload === 'function', 'the plugin exposes onunload')

    // In Obsidian a throw from here shows as "failed to load plugin" and
    // nothing else, so run the whole of it.
    try {
      await instance.onload()
      check(true, 'onload runs')
    } catch (error) {
      check(false, 'onload runs', error?.stack ?? String(error))
    }
    check(
      registered.editorExtensions.length === 3,
      "it registers its three editor extensions: the binding, the one that marks someone else's links, and the one that shows a note its past read-only",
      registered.editorExtensions.length
    )
    check(
      ['share-note', 'note-access', 'shared-with-me', 'detach-note'].every((id) => registered.commands.includes(id)),
      'it registers the sharing commands',
      registered.commands
    )
    check(
      registered.views.includes('mycel-time-machine') && ['time-machine', 'time-machine-note', 'time-machine-close'].every((id) => registered.commands.includes(id)),
      "it registers the Time Machine's overview and its commands",
      { views: registered.views, commands: registered.commands }
    )
    check(
      registered.views.includes('mycel-notifications') && registered.commands.includes('notifications'),
      'and the notification center, with its command',
      { views: registered.views, commands: registered.commands }
    )
    check(
      registered.settings.length === 1 && registered.settings[0].length > 1,
      'the settings name their pages the moment the plugin loads, signed out and before anything syncs',
      registered.settings
    )
    check(registered.commands.includes('setup'), "and the setup wizard's command", registered.commands)
    // By itself only on a device never connected, and once: a device set up, or
    // signed out later with its address kept, is never interrupted by it.
    {
      const kept = instance.settings
      const base = { ...kept, serverUrl: 'ws://localhost:1234', username: '', token: '', setupShown: false }
      const offers = (patch) => {
        instance.settings = { ...base, ...patch }
        return instance.offersSetup()
      }
      const fresh = offers({})
      const seen = offers({ setupShown: true })
      const signedIn = offers({ username: 'someone', token: 'token' })
      const addressed = offers({ serverUrl: 'wss://notes.example.com' })
      instance.settings = kept
      check(
        fresh && !seen && !signedIn && !addressed,
        'the setup wizard opens by itself on a device never connected, once - never on one signed in or given an address',
        { fresh, seen, signedIn, addressed }
      )
    }

    try {
      for (const callback of registered.layoutReady) await callback()
      await new Promise((resolve) => setTimeout(resolve, 300))
      check(true, 'starting while signed out does not throw')
    } catch (error) {
      check(false, 'starting while signed out does not throw', error?.stack ?? String(error))
    }
    check(
      ['click', 'contextmenu', 'dragstart'].every((type) => registered.documentListeners.includes(type)),
      'once the layout is ready, the explorer is guarded: clicks, its menu and dragging are caught first',
      registered.documentListeners
    )
    try {
      await instance.onunload(); await instance.unloading
      check(true, 'onunload runs')
    } catch (error) {
      check(false, 'onunload runs', error?.stack ?? String(error))
    }
  } catch (error) {
    check(false, 'the plugin can be constructed', error?.stack ?? String(error))
  }

  // Unloaded while its start still waits for the server - the plugin turned off
  // and on again. A start that went on afterwards left a second copy running
  // unseen, with a connection of its own, which merged the note open in the
  // new copy with conflict markers.
  try {
    registered.layoutReady.length = 0
    const instance = new PluginClass()
    await instance.onload()
    let answer
    const session = instance.session
    session.unlock = () => new Promise((resolve) => (answer = resolve))
    session.openVault = async () => ({ vaultId: 'vault', name: 'Test vault', key: new Uint8Array(32) })
    const starting = Promise.all(registered.layoutReady.map((callback) => callback()))
    await new Promise((resolve) => setTimeout(resolve, 20))
    await instance.onunload(); await instance.unloading
    answer({ accountId: 'account', username: 'someone', accountSecret: new Uint8Array(32), bundle: { vaults: [] } })
    await starting
    await new Promise((resolve) => setTimeout(resolve, 50))
    check(
      instance.socket === null && instance.store === null && instance.unlocked === null,
      'a start the plugin was unloaded during builds nothing afterwards',
      { socket: Boolean(instance.socket), store: Boolean(instance.store), unlocked: Boolean(instance.unlocked) }
    )
    for (const callback of registered.layoutReady) await callback()
    check(instance.socket === null && instance.opening === false, 'and an unloaded plugin does not start again when called back')
  } catch (error) {
    check(false, 'a start the plugin was unloaded during builds nothing afterwards', error?.stack ?? String(error))
  }

  // *Disconnect this vault* stopped half way - Obsidian closed meanwhile -: the next start carries it on before
  // anything syncs (0.9.30). Obsidian keeps a vault's entries in the local storage every vault shares, under a
  // name of its own; the databases are shared too, and only this vault's go.
  const savedWindow = { localStorage: globalThis.window.localStorage, indexedDB: globalThis.window.indexedDB }
  try {
    registered.layoutReady.length = 0
    const raw = new Map()
    globalThis.window.localStorage = {
      get length() {
        return raw.size
      },
      key: (index) => Array.from(raw.keys())[index] ?? null,
      getItem: (key) => raw.get(key) ?? null,
      setItem: (key, value) => void raw.set(key, String(value)),
      removeItem: (key) => void raw.delete(key)
    }
    const databases = ['mycel/vault-x/idx', 'mycel/vault-x/doc-1', 'mycel-history/vault-x', 'mycel/vault-y/idx']
    const deleted = []
    globalThis.window.indexedDB = {
      databases: async () => databases.map((name) => ({ name })),
      deleteDatabase: (name) => {
        const request = {}
        setTimeout(() => {
          deleted.push(name)
          request.onsuccess?.()
        }, 0)
        return request
      }
    }
    raw.set('this-mycel:master', '"secret"')
    raw.set('this-mycel:sealed:doc:1', '{}')
    raw.set('other-mycel:master', '"theirs"')
    raw.set('mycel-claim:vault-x', JSON.stringify({ id: 'this', name: 'Test vault', at: 1 }))
    raw.set('mycel-claim:vault-y', JSON.stringify({ id: 'other', name: 'Other vault', at: 1 }))
    adapterFiles.set('.obsidian/plugins/mycel/state.json', '{}')
    adapterFiles.set('.obsidian/plugins/mycel/joined.json', '{}')
    let stored = {
      serverUrl: 'wss://notes.example.com',
      username: 'someone',
      token: 'token',
      deviceName: 'PC',
      verboseLog: true,
      setupShown: true,
      disconnecting: { keepCopies: false, vaultIds: ['vault-x'] }
    }
    const instance = new PluginClass()
    instance.app.appId = 'this'
    instance.app.loadLocalStorage = (key) => (raw.has(`this-${key}`) ? JSON.parse(raw.get(`this-${key}`)) : null)
    instance.app.saveLocalStorage = (key, value) => {
      if (value === null) raw.delete(`this-${key}`)
      else raw.set(`this-${key}`, JSON.stringify(value))
    }
    instance.loadData = async () => stored
    instance.saveData = async (data) => {
      stored = JSON.parse(JSON.stringify(data))
    }
    let started = false
    instance.startSync = async () => {
      started = true
    }
    await instance.onload()
    for (const callback of registered.layoutReady) await callback()
    for (let waited = 0; stored.disconnecting && waited < 3_000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50))
    check(
      stored.disconnecting === null && stored.token === '' && stored.username === '',
      'a disconnect stopped half way is carried on at the next start, and signs out',
      stored
    )
    check(
      stored.serverUrl === 'wss://notes.example.com' && stored.deviceName === '' && stored.verboseLog === false && stored.setupShown === true,
      "this device's settings as new - the server's address kept, and the setup guide not opening by itself again",
      stored
    )
    check(
      deleted.sort().join() === 'mycel-history/vault-x,mycel/vault-x/doc-1,mycel/vault-x/idx',
      "the databases of the vault this Obsidian vault held go, another's stay",
      deleted
    )
    check(
      !raw.has('this-mycel:master') && !raw.has('this-mycel:sealed:doc:1') && raw.has('other-mycel:master'),
      "this vault's keys leave the local storage, another vault's stay",
      Array.from(raw.keys())
    )
    check(!raw.has('mycel-claim:vault-x') && raw.has('mycel-claim:vault-y'), 'its claim is let go, the other vault keeps its own')
    check(
      !adapterFiles.has('.obsidian/plugins/mycel/state.json') && !adapterFiles.has('.obsidian/plugins/mycel/joined.json'),
      'what it agreed on and how it met the vault are gone'
    )
    check(!started, 'and nothing started to sync meanwhile')
    await instance.onunload(); await instance.unloading
  } catch (error) {
    check(false, 'a disconnect stopped half way is carried on at the next start', error?.stack ?? String(error))
  } finally {
    globalThis.window.localStorage = savedWindow.localStorage
    globalThis.window.indexedDB = savedWindow.indexedDB
  }

  // What a phone starts from (1.1.8): fewer notes held open, as fewer files downloaded. Every phone stored the old 500
  // with the rest of its settings without anyone choosing it; a number someone typed stays, and a desktop keeps 500.
  try {
    const settingsOf = async (stored, mobile) => {
      obsidian.Platform.isMobile = mobile
      const instance = new PluginClass()
      instance.loadData = async () => ({ deviceId: 'device', ...stored })
      await instance.loadSettings()
      return instance.settings
    }
    const phone = await settingsOf({ maxLoadedDocuments: 500 }, true)
    const fresh = await settingsOf({}, true)
    const typed = await settingsOf({ maxLoadedDocuments: 120, attachmentDownloadLimitMb: 25 }, true)
    const desktop = await settingsOf({ maxLoadedDocuments: 500 }, false)
    check(
      phone.maxLoadedDocuments === 50 && fresh.maxLoadedDocuments === 50 && fresh.attachmentDownloadLimitMb === 10,
      'a phone holds 50 notes open, also one that stored the old 500, and downloads files up to 10 MB',
      { phone: phone.maxLoadedDocuments, fresh: fresh.maxLoadedDocuments, files: fresh.attachmentDownloadLimitMb }
    )
    check(
      typed.maxLoadedDocuments === 120 && typed.attachmentDownloadLimitMb === 25 && desktop.maxLoadedDocuments === 500,
      'what someone typed on a phone stays, and a desktop keeps 500',
      { typed: typed.maxLoadedDocuments, files: typed.attachmentDownloadLimitMb, desktop: desktop.maxLoadedDocuments }
    )
  } catch (error) {
    check(false, "a phone's settings", error?.stack ?? String(error))
  } finally {
    obsidian.Platform.isMobile = false
  }

  // A vault deleted on the server (0.9.40): the device looks signed out while it keeps that account's session, keys
  // and all, for the card's "Take it back". A start must not unlock it: with no token in the settings the server
  // refuses, and the refusal forgets the keys. Told the vault is back, the kept session syncs again; its time over,
  // the kept session goes; a sign-in of anyone meanwhile replaced its keys.
  const savedRequest = obsidian.requestUrl
  try {
    registered.layoutReady.length = 0
    const raw = new Map()
    globalThis.window.localStorage = {
      get length() {
        return raw.size
      },
      key: (index) => Array.from(raw.keys())[index] ?? null,
      getItem: (key) => raw.get(key) ?? null,
      setItem: (key, value) => void raw.set(key, String(value)),
      removeItem: (key) => void raw.delete(key)
    }
    globalThis.window.indexedDB = { databases: async () => [], deleteDatabase: () => ({}) }
    const day = 24 * 60 * 60 * 1000
    const deletedVault = (patch = {}) => ({
      vaultId: 'vault-d',
      name: 'Notes',
      deletedAt: Date.now() - day,
      purgeAt: Date.now() + 6 * day,
      purgedAt: null,
      by: 'owner',
      device: 'PC',
      replacedBy: null,
      restorable: true,
      serverUrl: 'wss://notes.example.com',
      username: 'someone',
      accountId: 'acc',
      token: 'kept',
      dormant: true,
      vaultSetting: 'Notes',
      ...patch
    })
    const answers = { account: 503, bundle: null }
    const asked = []
    obsidian.requestUrl = async ({ url, headers }) => {
      const path = url.replace(/^\w+:\/\/[^/]+/, '')
      asked.push(`${path} ${headers?.Authorization ?? ''}`.trim())
      if (path.endsWith('/auth/refresh')) return { status: 401, json: { error: 'no token' } }
      if (path.endsWith('/account')) return { status: answers.account, json: answers.bundle }
      return { status: 503, json: {} }
    }
    const make = async (deleted) => {
      let stored = { serverUrl: 'wss://notes.example.com', username: '', token: '', setupShown: true, deletedVault: deleted }
      const instance = new PluginClass()
      instance.app.appId = 'this'
      instance.app.loadLocalStorage = (key) => (raw.has(`this-${key}`) ? JSON.parse(raw.get(`this-${key}`)) : null)
      instance.app.saveLocalStorage = (key, value) => {
        if (value === null) raw.delete(`this-${key}`)
        else raw.set(`this-${key}`, JSON.stringify(value))
      }
      instance.loadData = async () => stored
      instance.saveData = async (data) => {
        stored = JSON.parse(JSON.stringify(data))
      }
      await instance.onload()
      return { instance, stored: () => stored }
    }
    raw.set('this-mycel:master', '"AAAA"')

    const first = await make(deletedVault())
    for (const callback of registered.layoutReady) await callback()
    await new Promise((resolve) => setTimeout(resolve, 300))
    check(
      raw.has('this-mycel:master') && !asked.some((line) => line.startsWith('/auth/refresh')),
      'a start with a deleted vault\'s session kept unlocks nothing: its keys stay for taking the vault back',
      asked
    )
    check(
      first.instance.store === null && first.stored().token === '' && first.stored().deletedVault?.dormant === true,
      'nothing syncs, the device looks signed out, and the card keeps its session',
      first.stored()
    )
    check(asked.includes('/account Bearer kept'), 'and what became of the vault is asked through the kept session', asked)

    answers.account = 200
    answers.bundle = { accountId: 'acc', vaults: [{ vaultId: 'vault-d' }], deletedVaults: [] }
    let started = 0
    first.instance.startSync = async () => {
      started += 1
    }
    await first.instance.checkDeleted()
    const back = first.stored()
    check(
      back.deletedVault === null && back.username === 'someone' && back.token === 'kept' && back.vaultName === 'Notes' && started === 1 && raw.has('this-mycel:master'),
      'taken back on another device: the kept session is signed in again, and syncs',
      back
    )
    await first.instance.onunload(); await first.instance.unloading

    registered.layoutReady.length = 0
    const signedIn = await make(deletedVault())
    await signedIn.instance.storeToken('fresh', 'someone else')
    check(
      signedIn.stored().deletedVault?.dormant === false && signedIn.stored().deletedVault?.token === 'kept' && signedIn.stored().token === 'fresh',
      'a sign-in meanwhile - its keys replace the kept ones - keeps the card, and its session to take the vault back',
      signedIn.stored()
    )
    await signedIn.instance.onunload(); await signedIn.instance.unloading

    registered.layoutReady.length = 0
    answers.bundle = {
      accountId: 'acc',
      vaults: [],
      deletedVaults: [
        { vaultId: 'vault-d', sealedName: '', deletedAt: 0, purgeAt: Date.now() - 1, purgedAt: Date.now() - 1, by: 'owner', sealedBy: null, replacedBy: null, restorable: false }
      ]
    }
    const gone = await make(deletedVault())
    gone.instance.startSync = async () => {
      started += 1
    }
    await gone.instance.checkDeleted()
    check(
      gone.stored().deletedVault === null && gone.stored().token === '' && gone.stored().username === '' && !raw.has('this-mycel:master') && started === 1,
      'its data gone from the server: the card and the kept session go, and nothing syncs',
      { stored: gone.stored(), keys: Array.from(raw.keys()) }
    )
    await gone.instance.onunload(); await gone.instance.unloading
  } catch (error) {
    check(false, "a deleted vault's session kept while the device looks signed out", error?.stack ?? String(error))
  } finally {
    obsidian.requestUrl = savedRequest
    globalThis.window.localStorage = savedWindow.localStorage
    globalThis.window.indexedDB = savedWindow.indexedDB
  }
}

// A bundle built from other sources than the ones here - once from a stash that
// held an older state - passes every other check and ships the old plugin.
{
  const bundleTime = statSync(source).mtimeMs
  const newer = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (statSync(path).mtimeMs > bundleTime) newer.push(path.slice(join(here, '..').length + 1))
    }
  }
  walk(join(here, '..', 'src'))
  for (const file of ['styles.css', 'manifest.json']) {
    if (statSync(join(here, '..', file)).mtimeMs > bundleTime) newer.push(file)
  }
  check(newer.length === 0, 'main.js is built from the sources as they are now', `rebuild; newer: ${newer.join(', ')}`)
}

// The version Obsidian shows is the manifest's; everything else must say the same.
{
  const read = (path) => JSON.parse(readFileSync(join(here, '..', path), 'utf8'))
  const manifest = read('manifest.json')
  const versions = read('versions.json')
  const root = JSON.parse(readFileSync(join(here, '..', '..', '..', 'package.json'), 'utf8'))
  const packages = join(here, '..', '..')
  const others = readdirSync(packages)
    .filter((name) => existsSync(join(packages, name, 'package.json')))
    .map((name) => `${name} ${JSON.parse(readFileSync(join(packages, name, 'package.json'), 'utf8')).version}`)
  check(
    manifest.version === root.version && others.every((entry) => entry.endsWith(` ${manifest.version}`)),
    'manifest and every package carry the same version',
    `${manifest.version} / root ${root.version} / ${others.join(', ')}`
  )
  check(versions[manifest.version] === manifest.minAppVersion, 'and versions.json knows it', manifest.version)
  // Obsidian reads the repository's root to know what to install, and fetches that version's release. A release is
  // made from a minor version alone (the user, 2026-12-06), so the root names the last one, while the plugin's own
  // manifest goes on from there; the root's versions.json lists the releases only, each as the plugin's does.
  const rootPath = (name) => join(here, '..', '..', '..', name)
  const present = ['manifest.json', 'versions.json'].every((name) => existsSync(rootPath(name)))
  const rootManifest = present ? JSON.parse(readFileSync(rootPath('manifest.json'), 'utf8')) : {}
  const rootVersions = present ? JSON.parse(readFileSync(rootPath('versions.json'), 'utf8')) : {}
  const parts = (version) => String(version).split('.').map(Number)
  const notNewer = (a, b) => {
    const [x, y] = [parts(a), parts(b)]
    for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] < y[i]
    return true
  }
  check(
    present &&
      rootManifest.id === manifest.id &&
      notNewer(rootManifest.version, manifest.version) &&
      rootVersions[rootManifest.version] === rootManifest.minAppVersion &&
      Object.entries(rootVersions).every(([version, min]) => versions[version] === min && notNewer(version, rootManifest.version)),
    "the repository's root names the last release: no newer than this version, and its versions.json lists only releases",
    `root ${rootManifest.version}, plugin ${manifest.version}`
  )
}

console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED: ${failures.join(', ')}`)
process.exit(failures.length === 0 ? 0 : 1)
