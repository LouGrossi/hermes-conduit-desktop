import { describe, expect, it } from 'vitest'
import { REPLAY_CURSOR_CAPACITY, ReplayCursors } from '../src/main/replayCursors'

describe('replay cursors', () => {
  it('move forward only, need a resume to start, and drop the oldest past the capacity', () => {
    const cursors = new ReplayCursors()
    cursors.note('d', ['s'], { epoch: 'e', sequence: 5 })
    cursors.advance('d', 's', 3)
    expect(cursors.cursor('d', 's')).toEqual({ epoch: 'e', sequence: 5 })
    cursors.advance('d', 's', 9)
    expect(cursors.cursor('d', 's')?.sequence).toBe(9)
    cursors.advance('d', 'unseen', 4)
    expect(cursors.cursor('d', 'unseen')).toBeUndefined()
    expect(cursors.cursor('other', 's')).toBeUndefined()
    for (let index = 0; index < REPLAY_CURSOR_CAPACITY; index++) cursors.note('d', [`other-${index}`], { epoch: 'e', sequence: 1 })
    expect(cursors.cursor('d', 's')).toBeUndefined()
    expect(cursors.cursor('d', 'other-0')).toBeDefined()
  })

  it("share one cursor across a chat's ids, so an event under the runtime id moves the one a return resumes by", () => {
    const cursors = new ReplayCursors()
    cursors.note('d', ['asked', 'runtime', 'stored'], { epoch: 'e', sequence: 5 })
    cursors.advance('d', 'runtime', 12)
    expect(cursors.cursor('d', 'stored')).toEqual({ epoch: 'e', sequence: 12 })
    expect(cursors.cursor('d', 'asked')?.sequence).toBe(12)
    cursors.note('d', ['stored'], { epoch: 'f', sequence: 2 })
    expect(cursors.cursor('d', 'runtime')).toEqual({ epoch: 'f', sequence: 2 })
    expect(cursors.cursor('elsewhere', 'stored')).toBeUndefined()
    cursors.advance('d', 'runtime', 9)
    cursors.note('d', ['runtime'], { epoch: 'f', sequence: 4 })
    expect(cursors.cursor('d', 'stored')?.sequence).toBe(9)
    cursors.note('d', ['runtime'], { epoch: 'g', sequence: 1 })
    expect(cursors.cursor('d', 'stored')).toEqual({ epoch: 'g', sequence: 1 })
    cursors.forget('d', 'asked')
    expect(cursors.cursor('d', 'runtime')).toBeUndefined()
    expect(cursors.cursor('d', 'stored')).toBeUndefined()
  })
})
