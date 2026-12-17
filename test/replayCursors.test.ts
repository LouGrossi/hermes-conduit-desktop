import { describe, expect, it } from 'vitest'
import { REPLAY_CURSOR_CAPACITY, ReplayCursors } from '../src/main/replayCursors'

describe('replay cursors', () => {
  it('move forward only, need a resume to start, and drop the oldest past the capacity', () => {
    const cursors = new ReplayCursors()
    cursors.note('d', 's', { epoch: 'e', sequence: 5 })
    cursors.advance('d', 's', 3)
    expect(cursors.cursor('d', 's')).toEqual({ epoch: 'e', sequence: 5 })
    cursors.advance('d', 's', 9)
    expect(cursors.cursor('d', 's')?.sequence).toBe(9)
    cursors.advance('d', 'unseen', 4)
    expect(cursors.cursor('d', 'unseen')).toBeUndefined()
    expect(cursors.cursor('other', 's')).toBeUndefined()
    for (let index = 0; index < REPLAY_CURSOR_CAPACITY; index++) cursors.note('d', `other-${index}`, { epoch: 'e', sequence: 1 })
    expect(cursors.cursor('d', 's')).toBeUndefined()
    expect(cursors.cursor('d', 'other-0')).toBeDefined()
  })
})
