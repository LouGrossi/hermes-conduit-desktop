// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderHook, settle } from './hookHarness'
import { PET_REPLY_POLL_MS, usePetReplies } from '../src/renderer/src/state/petReplies'

afterEach(() => vi.useRealTimers())

describe("a desktop pet's reply", () => {
  it("says its bot's reply once the chat it answered in stops, whichever chat that is", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let working = true
    const rpc = vi.fn(() => Promise.resolve({ sessions: working ? [{ id: 'rt-1', session_key: 'stored-1', status: 'working', source: 'tui' }] : [] }))
    const http = vi.fn((_method: string, path: string) =>
      Promise.resolve(path.startsWith('/api/sessions/stored-1/') ? { messages: [{ role: 'assistant', content: 'All done.', row_id: 4 }] } : { messages: [] })
    )
    const h = renderHook((on: boolean) => usePetReplies(rpc, http, ['Furina'], true, on), true)
    await settle()
    expect(rpc).toHaveBeenCalledWith('session.active_list', { profile: 'Furina' })
    expect(h.result().replies.size).toBe(0)
    // Its pet stands still while its bot works.
    expect([...h.result().working]).toEqual(['furina'])
    working = false
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    await settle()
    await settle()
    expect(h.result().replies.get('furina')).toMatchObject({ text: 'All done.', chat: { id: 'stored-1', profile: 'Furina' } })
    expect(h.result().working.size).toBe(0)
    // Replies turned off: the line goes, while the bot is still read for its work.
    h.rerender(false)
    await settle()
    expect(h.result().replies.size).toBe(0)
    working = true
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    await settle()
    expect([...h.result().working]).toEqual(['furina'])
    h.unmount()
  })

  it("reads the bot's next chat when the first one's turn ended on no words", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let working = true
    const rpc = vi.fn(() =>
      Promise.resolve({
        sessions: working
          ? [
              { id: 'rt-1', session_key: 'stored-1', status: 'working', source: 'tui' },
              { id: 'rt-2', session_key: 'stored-2', status: 'working', source: 'tui' }
            ]
          : []
      })
    )
    const http = vi.fn((_method: string, path: string) =>
      Promise.resolve(
        path.startsWith('/api/sessions/rt-1/')
          ? { messages: [{ role: 'user', content: 'Hi', row_id: 2 }] }
          : path.startsWith('/api/sessions/stored-2/')
            ? { messages: [{ role: 'assistant', content: 'Second chat done.', row_id: 8 }] }
            : { messages: [] }
      )
    )
    const h = renderHook(() => usePetReplies(rpc, http, ['Furina'], true, true), undefined)
    await settle()
    working = false
    await act(async () => {
      vi.advanceTimersByTime(PET_REPLY_POLL_MS)
    })
    for (let i = 0; i < 6; i++) await settle()
    expect(h.result().replies.get('furina')).toMatchObject({ text: 'Second chat done.', chat: { id: 'stored-2' } })
    h.unmount()
  })
})
