/**
 * Where each chat's events stood when this app last saw them on a dashboard: Hermes' event epoch (one per gateway
 * process, from the chat's `session.resume`) and the newest `seq`, for the next socket's reconnect replay
 * (`Connection.sendReconnectReplay`). In memory: a relaunch opens its chats as new, and a gateway restart's new epoch
 * is answered with a plain open.
 */
export interface ReplayCursor {
  epoch: string
  sequence: number
}

/** Enough for every chat a person opens in a day; past it the oldest go. */
export const REPLAY_CURSOR_CAPACITY = 256

/** The replay request is never waited for; this only bounds its pending entry. */
export const REPLAY_TIMEOUT_MS = 15_000

export class ReplayCursors {
  private cursors = new Map<string, ReplayCursor>()

  private static key(dashboard: string, session: string): string {
    return `${dashboard}\n${session}`
  }

  cursor(dashboard: string, session: string): ReplayCursor | undefined {
    return this.cursors.get(ReplayCursors.key(dashboard, session))
  }

  /** A resume's cursor replaces what was kept: it is the server's own word. */
  note(dashboard: string, session: string, cursor: ReplayCursor): void {
    const key = ReplayCursors.key(dashboard, session)
    const fresh = !this.cursors.has(key)
    this.cursors.set(key, { ...cursor })
    if (!fresh) return
    for (const oldest of this.cursors.keys()) {
      if (this.cursors.size <= REPLAY_CURSOR_CAPACITY) break
      this.cursors.delete(oldest)
    }
  }

  /** An event moves a kept cursor forward, never back; an event alone names no epoch. */
  advance(dashboard: string, session: string, sequence: number): void {
    const cursor = this.cursors.get(ReplayCursors.key(dashboard, session))
    if (cursor && Number.isInteger(sequence) && sequence > cursor.sequence) cursor.sequence = sequence
  }
}
