import { gateway } from '../gateway'
import { useCallback, useEffect, useRef, useState } from 'react'
import { avatarUrl, keptRosters, rosterFromProfiles, type Bot } from './bots'
import { keepsFor } from './savedHosts'

/** The bots roster, read when the connection opens, when profiles change and when a turn ends. */

/**
 * `host`: the dashboard this window shows. `withSessions: false` reads the bots
 * without their chats and again only when profiles change, for a window that
 * draws one bot's name and face (a pop-out chat, desktop#292); that roster
 * isn't kept for the dashboard, whose windows need the chats.
 */
export function useBots(connected: boolean, host = '', { withSessions = true }: { withSessions?: boolean } = {}) {
  const kept = keptRosters.get(host)
  const [bots, setBots] = useState<Bot[] | null>(kept?.bots ?? null)
  const [hidden, setHidden] = useState<Bot[]>(kept?.hidden ?? [])
  const [protocol, setProtocol] = useState(kept?.protocol ?? false)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const names = useRef<string[]>([])

  const load = useCallback(async () => {
    try {
      const body = await gateway.rpc('profiles.list', withSessions ? { include_sessions: true } : {})
      const roster = rosterFromProfiles(body)
      names.current = [...roster.bots, ...roster.hidden].map(bot => bot.name)
      void recheckAvatars(host, names.current, { force: true })
        .then(moved => {
          // A picture added or taken away on the host: the roster's has_avatar is read again.
          if (moved) void load()
        })
        .catch(() => {})
      if (withSessions && keepsFor(host)) keptRosters.set(host, { bots: roster.bots, hidden: roster.hidden, protocol: roster.protocol, at: Date.now() })
      setBots(roster.bots)
      setHidden(roster.hidden)
      setProtocol(roster.protocol)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [host, withSessions])

  useEffect(() => {
    if (!connected) return
    void load()
    const off = window.conduit.onEvent(event => {
      if (event.type === 'profiles.changed' || (withSessions && (event.type === 'message.complete' || event.type === 'sessions.changed'))) {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => void load(), 1200)
      }
    })
    // Hermes says nothing when a picture's file changes, so its revision is asked on a round while the window shows.
    const round = setInterval(() => {
      if (document.visibilityState !== 'visible' || names.current.length === 0) return
      void recheckAvatars(host, names.current)
        .then(moved => {
          if (moved) void load()
        })
        .catch(() => {})
    }, AVATAR_RECHECK_MS)
    return () => {
      off()
      clearInterval(round)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [connected, load, withSessions, host])

  return { bots, hidden, protocol, error, refresh: load }
}

const avatarCache = new Map<string, Promise<string | null>>()
/** What each read gave, so a picture read before draws on the first frame (a dashboard switch remounts every face). */
const avatarValues = new Map<string, string | null>()
/** The dashboard this window shows: its pictures are kept under it, beside other dashboards' (desktop: combined dashboards). */
let avatarHost = ''

/** The faces read for dashboards no longer saved go. */
export function forgetAvatarHosts(hosts: readonly string[]): void {
  for (const host of [...revisionsAskedAt.keys(), ...revisionsMissing]) {
    if (!hosts.includes(host)) {
      revisionsAskedAt.delete(host)
      revisionsMissing.delete(host)
    }
  }
  for (const key of [...avatarCache.keys(), ...avatarValues.keys()]) {
    if (!hosts.includes(key.slice(0, key.indexOf('\u0000')))) {
      avatarCache.delete(key)
      avatarValues.delete(key)
      avatarRevisions.delete(key)
    }
  }
}

const avatarKey = (name: string, host?: string) => `${host ?? avatarHost}\u0000${name}`

/** The dashboard whose bots this window's own pictures are, set as its window opens. */
export function setAvatarHost(host: string): void {
  avatarHost = host
}

/** This dashboard's pictures are read again (a bot deleted here). */
export function forgetAvatars(): void {
  for (const key of [...avatarCache.keys()]) {
    if (key.startsWith(`${avatarHost}\u0000`)) {
      avatarCache.delete(key)
      avatarValues.delete(key)
      avatarRevisions.delete(key)
    }
  }
}

export const AVATAR_CHANGED = 'conduit-avatar-changed'

/**
 * Each bot's picture revision, from the plugin (its bot-picture-revisions, desktop issue 2086): Hermes' roster says only
 * whether a bot has a picture, and nothing is broadcast when its file changes, so a picture a host-side script
 * swapped showed only after a restart. Asked on each roster read and every AVATAR_RECHECK_MS while a window shows;
 * a picture is read again only when its revision moves.
 */
export const AVATAR_REVISIONS_PATH = '/api/plugins/conduit_push/profiles/avatars'
export const AVATAR_RECHECK_MS = 15_000
/** The revision each picture was last seen at, keyed as the pictures are. */
const avatarRevisions = new Map<string, string | null>()
/** When each dashboard was last asked, so a window's several rosters ask once between them. */
const revisionsAskedAt = new Map<string, number>()
/** Dashboards whose plugin has no revisions route (an older one, or none): not asked again this launch. */
const revisionsMissing = new Set<string>()

/**
 * Asks `host` (the window's dashboard) for the named bots' picture revisions and reads again each picture whose
 * file moved. True when a picture came or went, so the caller reads the roster's has_avatar again.
 * `force`: a roster read asks even just after a round did.
 */
export async function recheckAvatars(host: string, names: readonly string[], { force = false } = {}): Promise<boolean> {
  // A window that never names its dashboard (a chat window, Quick Ask, a docked chat or Pulse) keeps its pictures
  // under '', and asks its own connection, which is `host`'s.
  if (names.length === 0 || (avatarHost && host !== avatarHost) || revisionsMissing.has(host)) return false
  const now = Date.now()
  if (!force && now - (revisionsAskedAt.get(host) ?? -Infinity) < AVATAR_RECHECK_MS / 2) return false
  revisionsAskedAt.set(host, now)
  let body: unknown
  try {
    body = await gateway.http('GET', `${AVATAR_REVISIONS_PATH}?names=${encodeURIComponent(names.join(','))}`, undefined, 10_000)
  } catch (e) {
    if ((e as { code?: unknown })?.code === 404) revisionsMissing.add(host)
    return false
  }
  // Another dashboard shown meanwhile: its pictures aren't these.
  if (avatarHost && host !== avatarHost) return false
  return avatarRevisionsMoved(avatarHost, body)
}

/** Takes an answer's revisions; a picture whose revision moved is read again. True when one came or went. */
export function avatarRevisionsMoved(host: string, body: unknown): boolean {
  const revisions = body && typeof body === 'object' ? (body as { revisions?: unknown }).revisions : undefined
  if (!revisions || typeof revisions !== 'object') return false
  let cameOrWent = false
  for (const [name, value] of Object.entries(revisions as Record<string, unknown>)) {
    const revision = typeof value === 'string' ? value : null
    const key = avatarKey(name, host)
    const seen = avatarRevisions.get(key)
    avatarRevisions.set(key, revision)
    // First sighting: the picture read this launch is the one it names, or is read from it.
    if (seen === undefined || seen === revision) continue
    if ((seen === null) !== (revision === null)) cameOrWent = true
    avatarCache.delete(key)
    avatarValues.delete(key)
    window.dispatchEvent(new CustomEvent(AVATAR_CHANGED, { detail: name }))
  }
  return cameOrWent
}

/** A bot's picture changed here: read it again wherever it shows. */
export function avatarChanged(name: string): void {
  avatarCache.delete(avatarKey(name))
  avatarValues.delete(avatarKey(name))
  window.dispatchEvent(new CustomEvent(AVATAR_CHANGED, { detail: name }))
}

/** A bot's picture as an image URL, read once per launch and again after avatarChanged. */
export function readAvatar(name: string, host?: string): Promise<string | null> {
  const key = avatarKey(name, host)
  let pending = avatarCache.get(key)
  if (!pending) {
    pending = host && host !== avatarHost
      ? // Another combined dashboard's bot, through its kept connection; a failed read is tried again next time.
        window.conduit.keptRpc(host, 'profiles.get_asset', { name, asset: 'avatar' }).then(outcome => {
          if (!outcome.ok) avatarCache.delete(key)
          return outcome.ok ? avatarUrl(outcome.result) : null
        })
      : gateway
          .rpc('profiles.get_asset', { name, asset: 'avatar' })
          .then(avatarUrl)
          .catch(() => {
            // Tried again next time, as another dashboard's is.
            avatarCache.delete(key)
            return null
          })
    avatarCache.set(key, pending)
    void pending.then(value => {
      if (avatarCache.get(key) === pending) avatarValues.set(key, value)
    })
  }
  return pending
}

/** A bot's picture from its profile's asset store, read once per launch and again when Edit Bot changes it. */
/** `host`: another combined dashboard's bot, read through that host's kept connection. */
export function useAvatar(name: string, hasAvatar: boolean, host?: string): string | null {
  const [url, setUrl] = useState<string | null>(() => (hasAvatar ? (avatarValues.get(avatarKey(name, host)) ?? null) : null))
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail === name) setVersion(v => v + 1)
    }
    window.addEventListener(AVATAR_CHANGED, changed)
    return () => window.removeEventListener(AVATAR_CHANGED, changed)
  }, [name])
  useEffect(() => {
    if (!hasAvatar) {
      setUrl(null)
      return
    }
    let live = true
    void readAvatar(name, host).then(value => {
      if (live) setUrl(value)
    })
    return () => {
      live = false
    }
  }, [name, hasAvatar, host, version])
  return url
}

export { useFace } from './useFace'
