import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { handOver } from './privileges.ts'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'makerbench-'))
  mkdirSync(join(dir, 'sub'))
  writeFileSync(join(dir, 'sub', 'a.json'), '{}')
  symlinkSync(tmpdir(), join(dir, 'link'))
})
afterEach(() => rmSync(dir, { recursive: true }))

it('übergibt den Ordner samt Inhalt, ohne Links zu folgen', () => {
  const chown = vi.fn()
  handOver(dir, 12345, 12346, chown)
  expect(chown.mock.calls.map(([p]) => p).sort()).toEqual([dir, join(dir, 'link'), join(dir, 'sub'), join(dir, 'sub', 'a.json')].sort())
  expect(chown).toHaveBeenCalledWith(dir, 12345, 12346)
})

it('lässt passende Besitzer unverändert', () => {
  const chown = vi.fn()
  const { uid, gid } = statSync(dir)
  handOver(dir, uid, gid, chown)
  expect(chown).not.toHaveBeenCalled()
})
