// Stands in for the `obsidian` module when the sync layer runs outside the
// app (see scripts/tsconfig.json). Only what `src/sync` and `src/editor`
// import at runtime; behaviour lives in `fake-vault.ts`.

export class TAbstractFile {
  path = ''
  name = ''
}

export class TFile extends TAbstractFile {
  basename = ''
  extension = ''
  stat = { ctime: 0, mtime: 0, size: 0 }
}

export class TFolder extends TAbstractFile {
  /** What lies directly in it; the fake vault keeps it current. */
  children: TAbstractFile[] = []
}

export class Notice {
  /** Every notice shown so far, for tests to assert on. */
  static readonly shown: string[] = []

  constructor(message: string | DocumentFragment, _duration?: number) {
    if (typeof message === 'string') {
      Notice.shown.push(message)
      return
    }
    // As Obsidian does: the fragment's nodes move into the notice, and the fragment is left empty.
    const el = document.createElement('div')
    el.appendChild(message)
    Notice.shown.push(el.textContent ?? '')
  }

  hide(): void {}
}

// --- windows, for a test that opens one in jsdom (`installDomHelpers` first) -----------------

interface ElementOptions {
  cls?: string
  text?: string
  attr?: Record<string, string>
}

/** What Obsidian adds to every element, as far as the plugin's windows use it. */
export function installDomHelpers(): void {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>
  if (proto.createEl) return
  proto.createEl = function (this: HTMLElement, tag: string, options: ElementOptions = {}): HTMLElement {
    const el = document.createElement(tag)
    if (options.cls) el.className = options.cls
    if (options.text !== undefined) el.textContent = options.text
    for (const [key, value] of Object.entries(options.attr ?? {})) el.setAttribute(key, value)
    this.appendChild(el)
    return el
  }
  proto.createDiv = function (this: HTMLElement & { createEl: (tag: string, o?: ElementOptions) => HTMLElement }, options?: ElementOptions) {
    return this.createEl('div', options)
  }
  proto.createSpan = function (this: HTMLElement & { createEl: (tag: string, o?: ElementOptions) => HTMLElement }, options?: ElementOptions) {
    return this.createEl('span', options)
  }
  // A fragment has them too: a notice with a button is built in one (`noticeWithAction`).
  const fragment = DocumentFragment.prototype as unknown as Record<string, unknown>
  for (const name of ['createEl', 'createDiv', 'createSpan']) fragment[name] = proto[name]
  // And Obsidian's globals, which make an element without a parent (carets, the Time Machine's widgets).
  const globals = globalThis as Record<string, unknown>
  const make = (tag: string, options: ElementOptions = {}): HTMLElement => {
    const el = document.createElement(tag)
    if (options.cls) el.className = options.cls
    if (options.text !== undefined) el.textContent = options.text
    for (const [key, value] of Object.entries(options.attr ?? {})) el.setAttribute(key, value)
    return el
  }
  globals.createEl = make
  globals.createDiv = (options?: ElementOptions) => make('div', options)
  globals.createSpan = (options?: ElementOptions) => make('span', options)
  globals.createFragment = () => document.createDocumentFragment()
  proto.setText = function (this: HTMLElement, text: string) {
    this.textContent = text
  }
  proto.appendText = function (this: HTMLElement, text: string) {
    this.appendChild(document.createTextNode(text))
  }
  proto.empty = function (this: HTMLElement) {
    this.replaceChildren()
  }
  proto.addClass = function (this: HTMLElement, ...classes: string[]) {
    this.classList.add(...classes)
  }
  proto.removeClass = function (this: HTMLElement, ...classes: string[]) {
    this.classList.remove(...classes)
  }
  proto.toggleClass = function (this: HTMLElement, cls: string, on: boolean) {
    this.classList.toggle(cls, on)
  }
  proto.setAttr = function (this: HTMLElement, key: string, value: string) {
    this.setAttribute(key, value)
  }
  proto.setCssStyles = function (this: HTMLElement, styles: Record<string, string>) {
    Object.assign(this.style, styles)
  }
  proto.setCssProps = function (this: HTMLElement, props: Record<string, string>) {
    for (const [name, value] of Object.entries(props)) this.style.setProperty(name, value)
  }
  const node = Node.prototype as unknown as Record<string, unknown>
  node.instanceOf = function (this: Node, type: abstract new () => unknown) {
    return this instanceof type
  }
}

/** Every Obsidian the tests stand for is current. */
export function requireApiVersion(_version: string): boolean {
  return true
}

/** A desktop, as the tests run. */
export const Platform = { isMobile: false, isDesktop: true, isAndroidApp: false }

export function setIcon(el: HTMLElement, icon: string): void {
  el.setAttribute('data-icon', icon)
}

/** Only for the import: the Time Machine's bar builds one on a click no test makes. */
export class Menu {
  addItem(_build: (item: unknown) => unknown): this {
    return this
  }

  addSeparator(): this {
    return this
  }

  showAtMouseEvent(_event: MouseEvent): void {}
}

export class Modal {
  readonly modalEl: HTMLElement
  readonly titleEl: HTMLElement
  readonly contentEl: HTMLElement
  /** Every window open now, the newest last: a test answers the one in front. */
  static readonly open: Modal[] = []

  constructor(readonly app: unknown) {
    this.modalEl = document.createElement('div')
    this.titleEl = document.createElement('div')
    this.contentEl = document.createElement('div')
    this.modalEl.append(this.titleEl, this.contentEl)
  }

  open(): void {
    document.body.appendChild(this.modalEl)
    Modal.open.push(this)
    this.onOpen()
  }

  close(): void {
    const at = Modal.open.indexOf(this)
    if (at < 0) return
    Modal.open.splice(at, 1)
    this.modalEl.remove()
    this.onClose()
  }

  onOpen(): void {}
  onClose(): void {}
}

export class DropdownComponent {
  readonly selectEl: HTMLSelectElement

  constructor(parent: HTMLElement) {
    this.selectEl = document.createElement('select')
    this.selectEl.className = 'dropdown'
    parent.appendChild(this.selectEl)
  }

  /** As Obsidian's components chain - which makes each a thenable (`scripts/thenable-check.mjs`). */
  then(run: (component: this) => unknown): this {
    run(this)
    return this
  }

  addOption(value: string, display: string): this {
    const option = document.createElement('option')
    option.value = value
    option.textContent = display
    this.selectEl.appendChild(option)
    return this
  }

  getValue(): string {
    return this.selectEl.value
  }

  setValue(value: string): this {
    this.selectEl.value = value
    return this
  }

  onChange(run: (value: string) => unknown): this {
    this.selectEl.addEventListener('change', () => void run(this.selectEl.value))
    return this
  }
}

export class ButtonComponent {
  readonly buttonEl: HTMLButtonElement

  constructor(parent: HTMLElement) {
    this.buttonEl = document.createElement('button')
    parent.appendChild(this.buttonEl)
  }

  then(run: (component: this) => unknown): this {
    run(this)
    return this
  }

  setButtonText(text: string): this {
    this.buttonEl.textContent = text
    return this
  }

  setCta(): this {
    this.buttonEl.classList.add('mod-cta')
    return this
  }

  setDestructive(): this {
    this.buttonEl.classList.add('mod-destructive')
    return this
  }

  setTooltip(text: string): this {
    this.buttonEl.setAttribute('aria-label', text)
    return this
  }

  setDisabled(disabled: boolean): this {
    this.buttonEl.disabled = disabled
    return this
  }

  onClick(run: () => unknown): this {
    this.buttonEl.addEventListener('click', () => void run())
    return this
  }
}

export class Setting {
  readonly settingEl: HTMLElement

  constructor(parent: HTMLElement) {
    this.settingEl = document.createElement('div')
    this.settingEl.className = 'setting-item'
    parent.appendChild(this.settingEl)
  }

  then(run: (setting: this) => unknown): this {
    run(this)
    return this
  }

  setName(name: string): this {
    this.settingEl.setAttribute('data-name', name)
    return this
  }

  setDesc(desc: string): this {
    this.settingEl.setAttribute('data-desc', desc)
    return this
  }

  setHeading(): this {
    this.settingEl.classList.add('setting-item-heading')
    return this
  }

  addButton(build: (button: ButtonComponent) => unknown): this {
    build(new ButtonComponent(this.settingEl))
    return this
  }

  addDropdown(build: (dropdown: DropdownComponent) => unknown): this {
    build(new DropdownComponent(this.settingEl))
    return this
  }
}

// --- the settings tab, for a test that draws one in jsdom (`installDomHelpers` first) -------------

export class TextComponent {
  readonly inputEl: HTMLInputElement

  constructor(parent: HTMLElement) {
    this.inputEl = document.createElement('input')
    parent.appendChild(this.inputEl)
  }

  then(run: (component: this) => unknown): this {
    run(this)
    return this
  }
}

export class TextAreaComponent {
  readonly inputEl: HTMLTextAreaElement

  constructor(parent: HTMLElement) {
    this.inputEl = document.createElement('textarea')
    parent.appendChild(this.inputEl)
  }

  then(run: (component: this) => unknown): this {
    run(this)
    return this
  }
}

export class PluginSettingTab {
  readonly containerEl: HTMLElement

  constructor(
    readonly app: unknown,
    readonly plugin: unknown
  ) {
    this.containerEl = document.createElement('div')
  }

  /** What Obsidian asked for again since the settings opened: the overview's entries. */
  update(): void {}
}

/** A page of the settings: its test draws it by calling `display`, as Obsidian does when its entry is opened. */
export abstract class SettingPage {
  readonly rootEl: HTMLElement = document.createElement('div')
  readonly containerEl: HTMLElement = this.rootEl.appendChild(document.createElement('div'))
  title = ''
  abstract display(): void
  hide(): void {}
}

export class SettingGroup {
  readonly listEl: HTMLElement = document.createElement('div')

  constructor(parent: HTMLElement) {
    parent.appendChild(this.listEl)
  }

  setHeading(text: string): this {
    this.listEl.setAttribute('data-heading', text)
    return this
  }
}

export function normalizePath(path: string): string {
  return path
}

/** A link's target without its heading or block reference. */
export function getLinkpath(linktext: string): string {
  const cut = linktext.search(/[#^]/)
  return cut < 0 ? linktext : linktext.slice(0, cut)
}
