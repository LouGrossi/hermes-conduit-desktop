/**
 * A bot's reply in its pet's bubble (Eric, 2026-12-18): when a bot whose pet is out on the desktop finishes a
 * reply, the pet says its first words for a while, and a click on them opens the chat. Read from the chat's newest
 * stored rows once the gateway's registry says the bot stopped answering there (useAnsweringBots' `onEnded`), so it
 * works for every chat of the bot's, the one on screen or not, while Conduit's window is hidden too.
 */
import { atom } from 'nanostores'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PetSaid } from '../../../shared/petWindows'
import { petOutKey } from '../../../shared/petWindows'
import { lastLineOf } from './bots'
import { firstCharacters } from './petSaid'
import { storedRow } from './longChat'
import { fromHistory } from './transcript'
import type { HistoryRow } from './transcript'
import { lastReplyOf } from './transcriptReads'

/** How long a reply shows in the bubble. */
export const PET_REPLY_MS = 15_000
/** The most of a reply the bubble says. */
export const PET_REPLY_CHARS = 140
/** The newest rows read for the reply (a turn's last tool rows come before its words). */
const REPLY_ROWS = 12

const REPLIES_KEY = 'conduit.pets.replies'

/** Whether pets out on the desktop say their bots' replies: on unless turned off (the person who asked for it wants it). */
export const $petReplies = atom<boolean>(
  (() => {
    try {
      return localStorage.getItem(REPLIES_KEY) !== 'off'
    } catch {
      return true
    }
  })()
)

export function letPetsSayReplies(on: boolean) {
  $petReplies.set(on)
  try {
    if (on) localStorage.removeItem(REPLIES_KEY)
    else localStorage.setItem(REPLIES_KEY, 'off')
  } catch {
    // Kept for this run only.
  }
}

type Http = (method: 'GET', path: string) => Promise<unknown>

export const replyRowsPath = (chatId: string, profile: string) =>
  `/api/sessions/${encodeURIComponent(chatId)}/messages?order=latest&limit=${REPLY_ROWS}&inline_images=false${
    profile && profile.toLowerCase() !== 'default' ? `&profile=${encodeURIComponent(profile)}` : ''
  }`

/**
 * A chat's newest stored rows as its reply's line, or null when the turn ended on no words of the bot's (an error,
 * a silence, a scheduled job's note). The id is the row's, so the same reply read twice is one line.
 */
export function replyLine(answer: unknown, chatId: string, profile: string, now: number): PetSaid | null {
  const rows = (answer as { messages?: unknown } | null)?.messages
  if (!Array.isArray(rows) || !rows.length) return null
  const stored = (rows as HistoryRow[]).map(storedRow)
  const reply = lastReplyOf(fromHistory(stored))
  const text = reply ? lastLineOf(reply) : undefined
  if (!text) return null
  let tip = -1
  for (const row of stored) if (typeof row.row_id === 'number' && row.row_id > tip) tip = row.row_id
  const line: PetSaid = {
    id: `reply\n${chatId}\n${tip >= 0 ? tip : text}`,
    text: firstCharacters(text, PET_REPLY_CHARS) === text ? text : `${firstCharacters(text, PET_REPLY_CHARS - 1).trimEnd()}…`,
    until: now + PET_REPLY_MS,
    chat: { id: chatId, profile }
  }
  return line
}

/**
 * The replies the pets out are saying now, by petOutKey, and `ended`, to give useAnsweringBots: a bot whose pet is
 * out (`out`, by petOutKey) and that stopped answering has its chat read for the reply. A chat's ids are the
 * registry's (runtime and stored): the first one the store answers for is the chat's.
 */
export function usePetReplies(
  http: Http,
  out: readonly string[],
  on: boolean
): { replies: ReadonlyMap<string, PetSaid>; ended: (name: string, ids: readonly string[]) => void } {
  const [replies, setReplies] = useState<ReadonlyMap<string, PetSaid>>(() => new Map())
  const wanted = useRef({ http, out: new Set(out.map(petOutKey)), on })
  wanted.current = { http, out: new Set(out.map(petOutKey)), on }

  // A pet put back in, or the replies turned off: its line goes.
  const outKey = [...wanted.current.out].sort().join('\n')
  useEffect(() => {
    setReplies(current => {
      if (!current.size) return current
      const kept = new Map([...current].filter(([key]) => on && wanted.current.out.has(key)))
      return kept.size === current.size ? current : kept
    })
  }, [outKey, on])

  // Each line goes when its time is up.
  useEffect(() => {
    if (!replies.size) return
    const next = Math.min(...[...replies.values()].map(line => line.until))
    const timer = window.setTimeout(
      () => setReplies(current => new Map([...current].filter(([, line]) => line.until > Date.now()))),
      Math.max(0, next - Date.now()) + 20
    )
    return () => window.clearTimeout(timer)
  }, [replies])

  const ended = useCallback((name: string, ids: readonly string[]) => {
    const key = petOutKey(name)
    if (!wanted.current.on || !wanted.current.out.has(key)) return
    const read = wanted.current.http
    void (async () => {
      for (const id of ids) {
        const answer = await read('GET', replyRowsPath(id, name)).catch(() => null)
        const rows = (answer as { messages?: unknown } | null)?.messages
        if (!Array.isArray(rows) || !rows.length) continue
        const line = replyLine(answer, id, name, Date.now())
        if (!line || !wanted.current.on || !wanted.current.out.has(key)) return
        setReplies(current => (current.get(key)?.id === line.id ? current : new Map(current).set(key, line)))
        return
      }
    })()
  }, [])

  return { replies, ended }
}

/** What each pet says: its bot's own line through its pet (conduit_pet_say) first, else its newest reply. */
export function petLines(said: ReadonlyMap<string, PetSaid>, replies: ReadonlyMap<string, PetSaid>): ReadonlyMap<string, PetSaid> {
  if (!replies.size) return said
  const lines = new Map(replies)
  for (const [key, line] of said) lines.set(key, line)
  return lines
}
