/** personaScope opt-in tests (local patch 0.1.4). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStore } from '../lib/store.js'
import { resolveConfig } from '../lib/index.js'

function setupPersona(root) {
  const mem = join(root, 'memories')
  mkdirSync(mem, { recursive: true })
  const dir = join(root, 'storages', 'session-persona-manager')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'personas.json'), JSON.stringify({ personas: [{ id: 'p-lan', name: '蓝漪' }], sessionAssignments: { sessA: 'p-lan' } }))
  return mem
}

test('resolveConfig: personaScope defaults to auto, accepts off/strict, rejects unknown', () => {
  assert.equal(resolveConfig({ memoryDir: join(tmpdir(), 'me-resolve-default') }).personaScope, 'auto')
  assert.equal(resolveConfig({ personaScope: 'off' }).personaScope, 'off')
  assert.equal(resolveConfig({ personaScope: 'strict' }).personaScope, 'strict')
  assert.throws(() => resolveConfig({ personaScope: 'sometimes' }), /personaScope/)
})

test('auto: no persona manager store → upstream behavior (scope off, no owner stamp)', () => {
  const root = mkdtempSync(join(tmpdir(), 'me-pers-'))
  try {
    const mem = join(root, 'memories'); mkdirSync(mem, { recursive: true })
    const store = new MemoryStore(mem, { personaScope: 'auto' })
    assert.equal(store.personaScopeEnabled(), false)
    const agent = { session: { id: 'sessA', header: { cwd: '/p' } } }
    const text = '[2026-12-19] hello'
    assert.equal(store.stampOwner(text, agent), text)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('auto: persona manager store present → owner scoping active (our home behavior preserved)', () => {
  const root = mkdtempSync(join(tmpdir(), 'me-pers-'))
  try {
    const mem = setupPersona(root)
    const store = new MemoryStore(mem, { personaScope: 'auto' })
    const agent = { session: { id: 'sessA', header: { cwd: '/p' } } }
    assert.equal(store.personaScopeEnabled(), true)
    assert.equal(store.personaLabel(agent), '蓝漪')
    assert.equal(store.stampOwner('[2026-12-19] hello', agent), '[2026-12-19] [owner:蓝漪] hello')
    // already-owned entries are not double-stamped
    assert.equal(store.stampOwner('[owner:某人] x', agent), '[owner:某人] x')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('off: even with persona store present, persona scoping and owner stamps are disabled', () => {
  const root = mkdtempSync(join(tmpdir(), 'me-pers-'))
  try {
    const mem = setupPersona(root)
    const store = new MemoryStore(mem, { personaScope: 'off' })
    const agent = { session: { id: 'sessA', header: { cwd: '/p' } } }
    assert.equal(store.personaScopeEnabled(), false)
    assert.equal(store.stampOwner('[2026-12-19] hello', agent), '[2026-12-19] hello')
    // raw label read remains possible for diary filename
    assert.equal(store.personaLabel(agent), '蓝漪')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('strict: forces persona scoping on even without a persona store', () => {
  const root = mkdtempSync(join(tmpdir(), 'me-pers-'))
  try {
    const mem = join(root, 'memories'); mkdirSync(mem, { recursive: true })
    const store = new MemoryStore(mem, { personaScope: 'strict' })
    assert.equal(store.personaScopeEnabled(), true)
    const agent = { session: { id: 'sessA', header: { cwd: '/p' } } }
    assert.equal(store.personaLabel(agent), undefined)
    assert.equal(store.stampOwner('[2026-12-19] hello', agent), '[2026-12-19] hello')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
