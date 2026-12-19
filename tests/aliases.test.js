/**
 * 会话别名（aliases.json）测试：AliasStore + 快照「你的会话」段 + 主 API。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AliasStore, readAliases } from '../lib/aliases.js'
import { resolveConfig, renderSnapshot } from '../lib/index.js'
import { MemoryStore } from '../lib/store.js'

// This suite pins the legacy Chinese output contract; i18n.test.js covers English.
import { setLocale } from '../lib/i18n.js'
setLocale('zh')

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'dsh-alias-test-'))
}

test('aliases store: set/get/remove/10 字上限/清空', () => {
  const dir = tempDir()
  const store = new AliasStore(dir)
  assert.equal(store.get('sA'), undefined, '初始无别名')
  // 设置
  assert.equal(store.set('sA', '小明').ok, true)
  assert.equal(store.get('sA'), '小明')
  // 覆盖
  store.set('sA', '小明2')
  assert.equal(store.get('sA'), '小明2')
  // 10 字上限
  assert.equal(store.set('sA', '一二三四五六七八九十一').ok, false, '超过 10 字拒绝')
  // 清空（空串 = 移除）
  assert.equal(store.set('sA', '  ').ok, true)
  assert.equal(store.get('sA'), undefined, '清空后无别名')
  // 全部
  store.set('sA', '甲')
  store.set('sB', '乙')
  assert.deepEqual(store.all(), { sA: '甲', sB: '乙' })
  // readAliases 文件直读（live-read：API 写入即时可见）
  assert.deepEqual(readAliases(dir), { sA: '甲', sB: '乙' })
  // 文件缺失/损坏 → 空表
  const dir2 = tempDir()
  writeFileSync(join(dir2, 'aliases.json'), 'not-json{')
  assert.deepEqual(readAliases(dir2), {})
  rmSync(dir2, { recursive: true, force: true })
  rmSync(dir, { recursive: true, force: true })
})

test('snapshot: 有别名注入「你的会话别名」行，无别名不注入', () => {
  const dir = tempDir()
  const config = resolveConfig({ memoryDir: dir })
  const store = new MemoryStore(dir, config)
  const agent = { session: { id: 'sessA', header: { cwd: '/p' } } }
  // 无别名：只有 ID 行
  const snap1 = renderSnapshot(config, store, agent)
  assert.ok(snap1.includes('你的会话 ID：sessA'))
  assert.ok(!snap1.includes('你的会话别名'), '无别名不注入别名行')
  // 设别名后：别名 + ID 都注入（AI 知道自己的友好名称）
  new AliasStore(dir).set('sessA', '小明')
  const snap2 = renderSnapshot(config, store, agent)
  assert.ok(snap2.includes('你的会话别名：小明'), '注入别名行（拟人化）')
  assert.ok(snap2.includes('你的会话 ID：sessA'), 'ID 仍注入（发消息要用）')
  // 2026-12-19 local patch (issue #109): 自动会话标题是异步落盘的，写进快照段会让第二个 step
  // 的 sections 与第一个不等 → DSH 再追加一条 runtime-context。快照只保留手动别名 + ID；
  // 无论 sessionTitleService 返回什么（包括之后标题变化），同一会话的 renderSnapshot 输出必须稳定。
  const fakeTitle = { get: (session) => (session.id === 'sessA' ? { title: '登录页开发' } : undefined) }
  const snap3 = renderSnapshot(config, store, agent, undefined, fakeTitle)
  assert.equal(snap3, snap2, '标题不进快照：有标题与无标题输出必须一致')
  assert.ok(!snap3.includes('你的会话名称'), '不再注入会异步变化的名称行')
  assert.ok(snap3.includes('你的会话别名：小明'), '别名仍注入')
  const renamedTitle = { get: () => ({ title: '后来改过的标题' }) }
  const snap4 = renderSnapshot(config, store, agent, undefined, renamedTitle)
  assert.equal(snap4, snap2, '标题后续变化不影响快照（不触发额外 runtime-context）')
  const emptyTitle = { get: () => undefined }
  const snap5 = renderSnapshot(config, store, agent, undefined, emptyTitle)
  assert.equal(snap5, snap2, '标题服务为空/无标题时输出不变')
  assert.ok(snap5.includes('你的会话别名：小明'), '别名不受影响')
  rmSync(dir, { recursive: true, force: true })
})

test('aliases api: GET 全量 / PUT 设置（校验）/ DELETE 清除', async () => {
  const dir = tempDir()
  const store = new MemoryStore(dir)
  const archive = new (await import('../lib/store.js')).ArchiveStore(dir)
  const queue = new (await import('../lib/store.js')).SuggestionQueue(join(dir, 'SUGGESTIONS.jsonl'))
  const todoStore = new (await import('../lib/todo.js')).TodoStore(dir)
  const state = { reviewEnabled: true }
  const { installApi } = await import('../lib/api.js')
  const ctx = { webServer: { register: ({ handler }) => { ctx.handler = handler; return () => {} } } }
  installApi(ctx, {
    store, archive, queue, todoStore,
    config: { memoryDir: dir },
    getRuntime: () => ({ ...state }),
    updateRuntime: (patch) => Object.assign(state, patch),
    resolveRevealTarget: () => undefined,
    revealPath: () => {},
  })
  const server = createServer((req, res) => ctx.handler(req, res))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const request = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const data = await res.json().catch(() => ({}))
    return { status: res.status, data }
  }
  try {
    // PUT 设置
    const put = await request('PUT', '/memory-evolve/api/aliases/sessA', { name: '小明' })
    assert.equal(put.status, 200)
    assert.equal(put.data.ok, true)
    // GET 全量
    const get = await request('GET', '/memory-evolve/api/aliases')
    assert.deepEqual(get.data.aliases, { sessA: '小明' })
    // PUT 超长拒绝
    const bad = await request('PUT', '/memory-evolve/api/aliases/sessA', { name: '一二三四五六七八九十一' })
    assert.equal(bad.status, 400)
    assert.match(bad.data.message, /最多/)
    // DELETE 清除
    const del = await request('DELETE', '/memory-evolve/api/aliases/sessA')
    assert.equal(del.data.ok, true)
    assert.deepEqual((await request('GET', '/memory-evolve/api/aliases')).data.aliases, {})
  } finally {
    await new Promise((resolve) => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  }
})
