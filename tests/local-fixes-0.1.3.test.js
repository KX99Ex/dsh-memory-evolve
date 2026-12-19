/** Regression tests for local fixes 0.1.3 (#106 effective cwd, #108 skill adoption merge, #75 git locale). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { resolveEffectiveCwd } from '../lib/cwd.js'
import { MemoryStore, projectHash } from '../lib/store.js'
import { approvePendingSkill } from '../lib/skills.js'
import { runGit, GIT_LOCALE_ENV } from '../lib/sync/repo.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'me-fix-'))

test('#106 effectiveCwd: working-directory service beats session.header.cwd (subagent request.cwd)', () => {
  const agent = { session: { header: { cwd: 'C:/project-A' } } }
  const hostCtx = { get: (name) => name === 'workingDirectory' ? { get: () => 'C:/project-B' } : undefined }
  assert.equal(resolveEffectiveCwd(agent, hostCtx), 'C:/project-B')
})

test('#106 effectiveCwd: strict ctx getter throwing and agent-scoped service', () => {
  const agent = { session: { header: { cwd: 'C:/A' } }, ctx: { workingDirectory: { get: () => 'C:/B' } } }
  const hostileHost = { get() { throw new Error('cannot get property without inject') }, get workingDirectory() { throw new Error('strict') } }
  assert.equal(resolveEffectiveCwd(agent, hostileHost), 'C:/B')
})

test('#106 effectiveCwd: last workspace-root/change event, then header.cwd fallback', () => {
  const events = [
    { type: 'workspace-root/change', data: { cwd: 'C:/old' } },
    { type: 'assistant/message', data: {} },
    { type: 'workspace-root/change', data: { cwd: 'C:/new' } },
  ]
  const session = { header: { cwd: 'C:/A' }, ownEvents: () => events }
  assert.equal(resolveEffectiveCwd({ session }), 'C:/new')
  assert.equal(resolveEffectiveCwd({ session: { header: { cwd: 'C:/A' } } }), 'C:/A')
  assert.equal(resolveEffectiveCwd(undefined), undefined)
})

test('#106 MemoryStore cwdResolver selects the effective project bucket (and branch labels)', () => {
  const dir = tmp()
  try {
    let effective = 'C:/project-B'
    const store = new MemoryStore(dir, { cwdResolver: (agent) => resolveEffectiveCwd(agent, { workingDirectory: { get: () => effective } }) })
    const agent = { session: { header: { cwd: 'C:/project-A' } } }
    const loc = store.locate('project', agent)
    assert.ok(loc.dir.endsWith(join('projects', projectHash('C:/project-B'))))
    assert.ok(!loc.dir.endsWith(projectHash('C:/project-A')))
    effective = 'C:/project-C'
    assert.ok(store.locate('key', agent).dir.endsWith(join('projects', projectHash('C:/project-C'))))
    const stamped = store.stampEntry('project', 'hello', agent)
    assert.ok(/^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\] /.test(stamped))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('#108 approvePendingSkill merges into existing target without SKILL.md and preserves data', () => {
  const root = tmp()
  try {
    const pending = join(root, 'pending'), skills = join(root, 'skills')
    mkdirSync(join(pending, 'style-library'), { recursive: true })
    writeFileSync(join(pending, 'style-library', 'SKILL.md'), '---\nname: style-library\n---\nbody\n')
    writeFileSync(join(pending, 'style-library', 'helper.txt'), 'new helper')
    mkdirSync(join(skills, 'style-library', 'index'), { recursive: true })
    writeFileSync(join(skills, 'style-library', 'styles.jsonl'), 'existing data')
    writeFileSync(join(skills, 'style-library', 'index', 'a.json'), '{}')
    const r = approvePendingSkill(pending, skills, 'style-library')
    assert.equal(r.ok, true, r.message)
    assert.equal(readFileSync(join(skills, 'style-library', 'SKILL.md'), 'utf8').includes('name: style-library'), true)
    assert.equal(readFileSync(join(skills, 'style-library', 'helper.txt'), 'utf8'), 'new helper')
    assert.equal(readFileSync(join(skills, 'style-library', 'styles.jsonl'), 'utf8'), 'existing data')
    assert.equal(readFileSync(join(skills, 'style-library', 'index', 'a.json'), 'utf8'), '{}')
    assert.equal(existsSync(join(pending, 'style-library')), false, 'pending removed after merge')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('#108 approvePendingSkill refuses conflicts without changing target or pending', () => {
  const root = tmp()
  try {
    const pending = join(root, 'pending'), skills = join(root, 'skills')
    mkdirSync(join(pending, 'x-skill'), { recursive: true })
    writeFileSync(join(pending, 'x-skill', 'SKILL.md'), 'pending skill')
    writeFileSync(join(pending, 'x-skill', 'data.txt'), 'new data')
    mkdirSync(join(skills, 'x-skill'), { recursive: true })
    writeFileSync(join(skills, 'x-skill', 'data.txt'), 'OLD DATA')
    const r = approvePendingSkill(pending, skills, 'x-skill')
    assert.equal(r.ok, false)
    assert.match(r.message, /冲突/)
    assert.equal(existsSync(join(skills, 'x-skill', 'SKILL.md')), false, 'target untouched')
    assert.equal(readFileSync(join(skills, 'x-skill', 'data.txt'), 'utf8'), 'OLD DATA')
    assert.equal(existsSync(join(pending, 'x-skill', 'SKILL.md')), true, 'pending kept')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('#108 approvePendingSkill normal move still works', () => {
  const root = tmp()
  try {
    const pending = join(root, 'pending'), skills = join(root, 'skills')
    mkdirSync(join(pending, 'fresh-skill'), { recursive: true })
    writeFileSync(join(pending, 'fresh-skill', 'SKILL.md'), 'fresh')
    const r = approvePendingSkill(pending, skills, 'fresh-skill')
    assert.equal(r.ok, true)
    assert.equal(readFileSync(join(skills, 'fresh-skill', 'SKILL.md'), 'utf8'), 'fresh')
    assert.equal(existsSync(join(pending, 'fresh-skill')), false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('#75 runGit forces LC_ALL=C / LANG=C (and keeps GIT_TERMINAL_PROMPT=0 for network)', async () => {
  const fakeSpawn = (captured) => (cmd, args, opts) => {
    captured.push({ cmd, args, env: opts.env })
    const child = new EventEmitter()
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter()
    child.stdout.setEncoding = () => {}; child.stderr.setEncoding = () => {}
    setTimeout(() => child.emit('close', 0), 0)
    return child
  }
  const captured = []
  await runGit(process.cwd(), ['status'], { spawnFn: fakeSpawn(captured) })
  await runGit(process.cwd(), ['ls-remote'], { network: true, spawnFn: fakeSpawn(captured) })
  assert.equal(captured.length, 2)
  for (const c of captured) { assert.equal(c.env.LC_ALL, 'C'); assert.equal(c.env.LANG, 'C') }
  assert.equal(captured[1].env.GIT_TERMINAL_PROMPT, '0')
  assert.equal(GIT_LOCALE_ENV.LC_ALL, 'C')
})
