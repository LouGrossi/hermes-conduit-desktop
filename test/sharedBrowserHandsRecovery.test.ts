import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  WebContentsView: class {},
  app: { getPath: () => '/tmp/conduit-recovery', getName: () => 'Conduit' },
  clipboard: {},
  session: { fromPartition: () => ({}) },
  shell: {},
  webContents: { fromId: () => null }
}))

import { SharedBrowser } from '../src/main/sharedBrowser'

const key = 'https://hermes.example.com\u001fdefault'

function contents(id: number) {
  return {
    id,
    on: vi.fn(),
    once: vi.fn(),
    isDestroyed: () => false,
    executeJavaScript: vi.fn(async () => ''),
    sendInputEvent: vi.fn(),
    getZoomFactor: () => 1,
    getUserAgent: () => 'Fixture',
    setUserAgent: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    ipc: { on: vi.fn() },
    session: { getUserAgent: () => 'Fixture' },
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    isLoadingMainFrame: () => false,
    isFocused: () => false,
    stop: vi.fn(),
    reload: vi.fn(),
    reloadIgnoringCache: vi.fn(),
    loadURL: vi.fn(async (): Promise<void> => undefined)
  }
}

/** A browser whose only tab is the bot's page on screen. */
function ready(document = 4, loads = 2) {
  const browser = new SharedBrowser({ onState: vi.fn(), onHere: vi.fn(), onStill: vi.fn() })
  const page = contents(1)
  const view = { webContents: page, getBounds: () => ({ x: 0, y: 0, width: 640, height: 480 }) }
  const tab = {
    id: 't1',
    view,
    url: 'https://example.com/a',
    title: 'A',
    loading: false,
    byBot: true,
    ready: true,
    document,
    loads
  }
  const window = {
    isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    webContents: { id: 99, isFocused: () => false, isDestroyed: () => false }
  }
  const space = {
    key,
    tabs: [tab],
    activeId: 't1',
    botTabId: 't1',
    presenters: new Map(),
    windowContents: null,
    attached: { window, tabId: 't1' },
    working: false,
    paused: false,
    still: null,
    holder: null
  }
  ;(browser as unknown as { spaces: Map<string, unknown> }).spaces.set(key, space)
  const emit = (event: string, ...args: unknown[]) => {
    for (const [name, listener] of page.on.mock.calls as unknown as [string, (...args: unknown[]) => void][]) {
      if (name === event) listener(...args)
    }
  }
  ;(browser as unknown as { wire(space: unknown, tab: unknown, contents: unknown): void }).wire(space, tab, page)
  const start = () => emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: tab.url })
  const requests: { resolve: () => void; reject: (error?: unknown) => void }[] = []
  page.loadURL.mockImplementation(() => new Promise<void>((resolve, reject) => {
    requests.push({ resolve, reject })
  }))
  return { browser, space, tab, page, emit, start, requests }
}

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('the navigation an explicit hard reload requested', () => {
  it('records the ready document only when its own load resolves', async () => {
    const { browser, page, tab, emit, start, requests } = ready()
    const reload = browser.hands(key)!.page.reload!()
    expect(page.loadURL).toHaveBeenCalledWith(tab.url, { extraHeaders: 'Cache-Control: no-cache, no-store\nPragma: no-cache' })
    expect(page.reloadIgnoringCache).not.toHaveBeenCalled()
    expect(reload.failed()).toBe(false)
    expect(reload.document()).toBeUndefined()
    start()
    emit('dom-ready')
    expect(reload.document()).toBeUndefined()
    requests[0].resolve()
    await flush()
    expect(reload.document()).toBe(tab.document)
    expect(reload.failed()).toBe(false)
  })

  it('fails when its load is aborted or replaced before finishing', async () => {
    const { browser, emit, start, requests } = ready()
    const reload = browser.hands(key)!.page.reload!()
    start()
    emit('dom-ready')
    requests[0].reject(new Error('ERR_ABORTED'))
    await flush()
    expect(reload.failed()).toBe(true)
    expect(reload.document()).toBeUndefined()
  })

  it('fails when the load request throws', () => {
    const { browser, page } = ready()
    page.loadURL.mockImplementationOnce(() => { throw new Error('destroyed') })
    expect(browser.hands(key)!.page.reload!().failed()).toBe(true)
  })

  it('fails when the load finishes without a ready document', async () => {
    const { browser, tab, requests } = ready()
    const reload = browser.hands(key)!.page.reload!()
    tab.ready = false
    requests[0].resolve()
    await flush()
    expect(reload.failed()).toBe(true)
    expect(reload.document()).toBeUndefined()
  })

  it('refuses a user stop', async () => {
    const { browser, page, requests } = ready()
    const reload = browser.hands(key)!.page.reload!()
    browser.command(key, { kind: 'stop', tabId: 't1' })
    requests[0].reject(new Error('ERR_ABORTED'))
    await flush()
    expect(page.stop).toHaveBeenCalledTimes(1)
    expect(reload.failed()).toBe(true)
  })

  it('refuses a replaced guest and a newer reload token', async () => {
    const { browser, tab, page } = ready()
    const hands = browser.hands(key)!.page
    const first = hands.reload!()
    const second = hands.reload!()
    expect(first.failed()).toBe(true)
    expect(second.failed()).toBe(false)
    tab.view = { ...tab.view, webContents: contents(2) }
    expect(second.failed()).toBe(true)
    expect(browser.hands(key)!.page.reload!().failed()).toBe(false)
    expect(page.loadURL).toHaveBeenCalledTimes(2)
  })
})

describe('one pre-input recovery reload per tab', () => {
  it('reloads the guest ignoring cache once, then refuses another automatic recovery', () => {
    const { browser, page } = ready()
    const hands = browser.hands(key)!
    expect(hands.page.recoverUnanswered?.()).toBe(true)
    expect(page.reloadIgnoringCache).toHaveBeenCalledTimes(1)
    expect(hands.page.recoverUnanswered?.()).toBe(false)
    expect(page.reloadIgnoringCache).toHaveBeenCalledTimes(1)
  })

  it('does not reload after the tab has already navigated since the page was pinned', () => {
    const { browser, tab, page } = ready()
    const hands = browser.hands(key)!
    tab.document = 5
    expect(hands.page.recoverUnanswered?.()).toBe(false)
    expect(page.reloadIgnoringCache).not.toHaveBeenCalled()
  })

  it('refuses recovery when only the load count moved without a new pinned document', () => {
    const { browser, tab, page } = ready()
    const hands = browser.hands(key)!
    tab.loads = 3
    expect(hands.page.recoverUnanswered?.()).toBe(false)
    expect(page.reloadIgnoringCache).not.toHaveBeenCalled()
  })

  it('does not reload a replaced guest in the same tab', () => {
    const { browser, tab, page } = ready()
    const hands = browser.hands(key)!
    tab.view = { ...(tab.view as object), webContents: contents(2), getBounds: () => ({ x: 0, y: 0, width: 640, height: 480 }) }
    expect(hands.page.recoverUnanswered?.()).toBe(false)
    expect(page.reloadIgnoringCache).not.toHaveBeenCalled()
  })

  it('makes the bot reload cache-bypassing while the bar Reload stays ordinary', () => {
    const { browser, page } = ready()
    browser.command(key, { kind: 'reload', tabId: 't1', ignoreCache: true })
    expect(page.loadURL).toHaveBeenCalledTimes(1)
    expect(page.reloadIgnoringCache).not.toHaveBeenCalled()
    expect(page.reload).not.toHaveBeenCalled()
    browser.command(key, { kind: 'reload', tabId: 't1' })
    expect(page.reload).toHaveBeenCalledTimes(1)
  })
})