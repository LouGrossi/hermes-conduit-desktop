/**
 * The bots list's unread dots, after the phone's Bots Home (hermes-conduit
 * issue 4349): a bot whose Bot Chat moved on since it was last open here, and
 * a group chat with messages since it was last on screen, wear a gold dot on
 * the face, and the app icon's number counts them.
 *
 * Kept on this computer, as the chat list's read state is (state/chatMarks):
 * a Bot Chat by the activity time the roster gives (`lastActive`, ms) it was
 * last seen at, a room by the newest event of its log (`latestSeq`) shown.
 * Activity from before the first look counts as read, so this update doesn't
 * light every bot up; a room is read up to what it held when first listed.
 */
import { useCallback, useEffect, useState } from 'react'

export interface BotsSeen {
  /** Bot Chat activity at or before this (ms) counts as read. */
  baseline: number
  /** "host\tprofile" → the Bot Chat's activity time last seen, in ms. */
  bots: Record<string, number>
  /** "host\troom id" → the newest event of the room's log seen. */
  rooms: Record<string, number>
}

const STORAGE_KEY = 'conduit.botsSeen'
/** How far this computer's clock may trail the host's when a chat window marks its Bot Chat read now (the phone's activityClockSlack). */
export const BOT_SEEN_SLACK_MS = 5000
/** At most this many of each are kept; the oldest go first. */
const LIMIT = 2000

export const botSeenKey = (host: string, profile: string) => `${host}\t${profile.toLowerCase()}`
export const roomSeenKey = (host: string, roomId: string) => `${host}\t${roomId}`

export function loadBotsSeen(now = Date.now()): BotsSeen {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<BotsSeen> | null
    if (raw && typeof raw.baseline === 'number') {
      const record = (value: unknown) => (value && typeof value === 'object' ? (value as Record<string, number>) : {})
      return { baseline: raw.baseline, bots: record(raw.bots), rooms: record(raw.rooms) }
    }
  } catch {
    // A fresh start.
  }
  return { baseline: now, bots: {}, rooms: {} }
}

const newest = (record: Record<string, number>) => {
  const entries = Object.entries(record)
  return entries.length > LIMIT ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, LIMIT)) : record
}

export function saveBotsSeen(seen: BotsSeen): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...seen, bots: newest(seen.bots), rooms: newest(seen.rooms) }))
  } catch {
    // Kept for this window only.
  }
}

/** Whether the bot's Bot Chat moved on since it was last seen here; never while it's open, nor for a bot with no Bot Chat (its activity is another chat's). */
export function botUnread(seen: BotsSeen, host: string, bot: { name: string; lastActive?: number; botChatId?: string }, open = false): boolean {
  if (open || !bot.lastActive || !bot.botChatId) return false
  return bot.lastActive > Math.max(seen.baseline, seen.bots[botSeenKey(host, bot.name)] ?? 0)
}

/** The Bot Chat as read up to `at`; the same object when that's no news. */
export function seeBot(seen: BotsSeen, host: string, profile: string, at: number | undefined): BotsSeen {
  const key = botSeenKey(host, profile)
  if (!at || at <= (seen.bots[key] ?? 0)) return seen
  return { ...seen, bots: { ...seen.bots, [key]: at } }
}

/** Whether the room got messages since it was last on screen; never while it's open, nor one never seen (seedRooms). */
export function roomUnread(seen: BotsSeen, host: string, room: { roomId: string; latestSeq?: number }, open = false): boolean {
  if (open || room.latestSeq === undefined) return false
  const at = seen.rooms[roomSeenKey(host, room.roomId)]
  return at !== undefined && room.latestSeq > at
}

/** The room as read up to event `seq`; the same object when that's no news. */
export function seeRoom(seen: BotsSeen, host: string, roomId: string, seq: number | undefined): BotsSeen {
  const key = roomSeenKey(host, roomId)
  if (seq === undefined || seq <= (seen.rooms[key] ?? -1)) return seen
  return { ...seen, rooms: { ...seen.rooms, [key]: seq } }
}

/** Each room listed for the first time read up to what it holds; the same object when none is new. */
export function seedRooms(seen: BotsSeen, host: string, rooms: readonly { roomId: string; latestSeq?: number }[]): BotsSeen {
  let next = seen
  for (const room of rooms) {
    if (room.latestSeq !== undefined && next.rooms[roomSeenKey(host, room.roomId)] === undefined) next = seeRoom(next, host, room.roomId, room.latestSeq)
  }
  return next
}

/** Two copies as one: each bot and room at the later of the two, so no window's mark is lost. */
export function mergeBotsSeen(a: BotsSeen, b: BotsSeen): BotsSeen {
  const later = (x: Record<string, number>, y: Record<string, number>) => {
    const out = { ...x }
    for (const [key, value] of Object.entries(y)) if (!(key in out) || value > out[key]) out[key] = value
    return out
  }
  return { baseline: Math.min(a.baseline, b.baseline), bots: later(a.bots, b.bots), rooms: later(a.rooms, b.rooms) }
}

/** The window's bots' and rooms' read state, saved as it changes; `storage` events keep windows in step. */
export function useBotsSeen(): [BotsSeen, (change: (current: BotsSeen) => BotsSeen) => void] {
  const [seen, setSeen] = useState<BotsSeen>(() => {
    const loaded = loadBotsSeen()
    // The first look sets the baseline, kept so a relaunch doesn't move it.
    if (localStorage.getItem(STORAGE_KEY) === null) saveBotsSeen(loaded)
    return loaded
  })
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) setSeen(loadBotsSeen())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const update = useCallback((change: (current: BotsSeen) => BotsSeen) => {
    setSeen(current => {
      const next = change(current)
      if (next === current) return current
      // Every window writes this one key: what another saved since this window last heard stays (GLM, desktop#2005).
      const merged = mergeBotsSeen(loadBotsSeen(next.baseline), next)
      saveBotsSeen(merged)
      return merged
    })
  }, [])
  return [seen, update]
}
