/** 回归测试（本地补丁，对应上游 PR #98 的 Session.events 兼容修复）：只有 ownEvents() 的新宿主 Session 上，技能读痕判断必须工作。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasReadSkill } from '../lib/skills.js'
const readEvents = () => [{ type: 'tool/call', seq: 0, time: 1, data: { name: 'skill_manage', arguments: JSON.stringify({ action: 'read', name: 'grill-me' }) } }]
test('hasReadSkill: 新宿主仅 ownEvents() 可判定已读（issue #90 回归）', () => {
  assert.equal(hasReadSkill({ session: { ownEvents: () => readEvents() } }, 'skill_manage', 'grill-me'), true)
})
test('hasReadSkill: 老宿主回退 .events；两者都无时保守 false', () => {
  assert.equal(hasReadSkill({ session: { events: readEvents() } }, 'skill_manage', 'grill-me'), true)
  assert.equal(hasReadSkill({ session: {} }, 'skill_manage', 'grill-me'), false)
})