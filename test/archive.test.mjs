import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createBlankArchive, loadArchive, writeArchive, sealArchive, verifySeal,
  judgeAndApply, decayDynamics, renderCard, archiveDir, loadArchive as load,
  topicsOf, decideBelief, closeExpectation,
} from '../lib/archive-core.mjs'

let pass = 0
const t = (name, fn) => { fn(); pass += 1; console.log('ok', pass, '-', name) }

function withBase(fn) {
  const base = mkdtempSync(join(tmpdir(), 'her-archive-'))
  try { return fn(base) } finally { rmSync(base, { recursive: true, force: true }) }
}

t('建空白档案 + 迁移指引', () => withBase((base) => {
  const a = createBlankArchive(base, 'xiaoyu', { name: '小鱼', now: Date.UTC(2026, 11, 23) })
  assert.equal(a.blank, true)
  assert.equal(a.sealed, null)
  assert.equal(load(base, 'xiaoyu').name, '小鱼')
  assert.ok(existsSync(join(archiveDir(base, 'xiaoyu'), 'MIGRATION.md')))
}))

t('角色能写日记，不能写身份（被拒并留痕）', () => withBase((base) => {
  createBlankArchive(base, 'xiaoyu', { now: 1 })
  const ok = writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'journal', data: { text: '今天把插件合在一起' }, now: 2 })
  assert.equal(ok.ok, true)
  const bad = writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'identity', data: { text: '篡改' }, now: 3 })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /没有权限/)
  const denials = readFileSync(join(archiveDir(base, 'xiaoyu'), 'denials.jsonl'), 'utf8').trim().split('\n')
  assert.equal(denials.length, 1)
}))

t('信念：角色默认只到候选（假设），有证据才降级不自动注入', () => withBase((base) => {
  createBlankArchive(base, 'xiaoyu', { now: 1 })
  const r = writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'belief', data: { text: '主人说话直接' }, now: 2 })
  assert.equal(r.ok, true)
  assert.equal(r.reality, 'hypothesis')
  const a = load(base, 'xiaoyu')
  assert.equal(a.beliefs.length, 1)
  assert.equal(a.beliefs[0].status, 'candidate')
  // 角色要写 fact 却没证据 → 降成假设
  const f = writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'belief', data: { text: '他昨天没回消息', reality: 'fact' }, now: 3 })
  assert.equal(f.reality, 'hypothesis')
  // 带证据的 fact 允许
  const ev = writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'belief', data: { text: '他今天说过累', reality: 'fact', evidence: '聊天记录 12-23 21:00' }, now: 4 })
  assert.equal(ev.reality, 'fact')
  assert.equal(ev.status, 'proposed')
  // 更新 + 改判留痕
  const id = a.beliefs[0].id
  assert.equal(writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'belief', data: { id, text: '主人说话直接但会听解释', confidence: 0.8, reality: 'fact', evidence: '多次对话' }, now: 5 }).ok, true)
  const b = load(base, 'xiaoyu').beliefs[0]
  assert.equal(b.text, '主人说话直接但会听解释')
  assert.equal(b.reality, 'fact')
  const revs = readFileSync(join(archiveDir(base, 'xiaoyu'), 'revisions.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(revs.length, 1)
  assert.ok(revs[0].beforeHash && revs[0].afterHash)
}))

t('主人确认/否定信念；期待可关闭', () => withBase((base) => {
  createBlankArchive(base, 'xiaoyu', { now: 1 })
  writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'belief', data: { text: '他其实想让我主动' }, now: 2 })
  const id = load(base, 'xiaoyu').beliefs[0].id
  assert.equal(decideBelief(base, 'xiaoyu', { beliefId: id, decision: 'confirm', actor: 'role', now: 3 }).ok, false)
  assert.equal(decideBelief(base, 'xiaoyu', { beliefId: id, decision: 'confirm', actor: 'owner', now: 4 }).ok, true)
  assert.equal(load(base, 'xiaoyu').beliefs[0].status, 'confirmed')
  writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'expectation', data: { text: '下次一起看视频' }, now: 5 })
  const eid = load(base, 'xiaoyu').expectations[0].id
  assert.equal(closeExpectation(base, 'xiaoyu', { expectationId: eid, actor: 'role', now: 6 }).ok, true)
  assert.equal(load(base, 'xiaoyu').expectations[0].status, 'done')
}))

t('话题坐标与主题闸：找不到话题就说不知道；假设/虚构不自动注入', () => withBase((base) => {
  createBlankArchive(base, 'xiaoyu', { now: 1 })
  assert.deepEqual(topicsOf('今天看视频学做菜'), ['日常', '学习', '兴趣'])
  writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'journal', data: { text: '今天去超市买了饭' }, now: 2 })
  writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'journal', data: { text: '昨晚梦见自己飞起来了', reality: 'fiction' }, now: 3 })
  writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'belief', data: { text: '他喜欢我猜的' }, now: 4 })
  const all = renderCard(base, 'xiaoyu', { now: 5 })
  assert.match(all, /今天去超市买了饭/)
  assert.ok(!all.includes('昨晚梦见'), '虚构不自动注入')
  assert.ok(!all.includes('他喜欢我猜的'), '假设不当事实注入')
  assert.match(all, /另有 1 条拿不准/)
  const off = renderCard(base, 'xiaoyu', { now: 5, cue: '股票涨了没' })
  assert.match(off, /没有对应记录/)
  const hit = renderCard(base, 'xiaoyu', { now: 5, cue: '今天买菜了吗' })
  assert.match(hit, /今天去超市买了饭/)
}))

t('只有主人能封存；封存后身份不可改；校验能发现偷改', () => withBase((base) => {
  createBlankArchive(base, 'xiaoyu', { now: 1 })
  assert.equal(writeArchive(base, 'xiaoyu', { actor: 'owner', layer: 'identity', data: { text: '我是小鱼' }, now: 2 }).ok, true)
  assert.equal(writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'value', data: { text: '不骗主人' }, now: 3 }).ok, false)
  assert.equal(writeArchive(base, 'xiaoyu', { actor: 'owner', layer: 'value', data: { text: '不骗主人' }, now: 3 }).ok, true)
  assert.equal(sealArchive(base, 'xiaoyu', { actor: 'role', now: 4 }).ok, false)
  const s = sealArchive(base, 'xiaoyu', { actor: 'owner', now: 5 })
  assert.equal(s.ok, true)
  assert.equal(load(base, 'xiaoyu').blank, false)
  assert.equal(writeArchive(base, 'xiaoyu', { actor: 'owner', layer: 'identity', data: { text: '封存后偷改' }, now: 6 }).ok, false)
  assert.equal(writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'journal', data: { text: '日记照常写' }, now: 7 }).ok, true)
  assert.equal(verifySeal(base, 'xiaoyu').intact, true)
  const f = join(archiveDir(base, 'xiaoyu'), 'archive.json')
  const a = JSON.parse(readFileSync(f, 'utf8'))
  a.identity.text = '被偷改'
  writeFileSync(f, JSON.stringify(a))
  assert.equal(verifySeal(base, 'xiaoyu').intact, false)
}))

t('判断成功只落推力；判断失败只衰减并留痕，不编情绪', () => withBase((base) => {
  createBlankArchive(base, 'xiaoyu', { now: 1_000_000 })
  const ok = judgeAndApply(base, 'xiaoyu', { input: '主人夸我', result: { pushes: { mood: 12, anger: -5 } }, now: 1_000_000 })
  assert.equal(ok.ok, true)
  assert.equal(ok.applied.mood, 12)
  assert.equal(load(base, 'xiaoyu').dynamics.axes.mood.value, 12)

  const before = load(base, 'xiaoyu').dynamics.axes.mood.value
  const fail = judgeAndApply(base, 'xiaoyu', { input: '超时了', error: 'timeout', durationMs: 3000, now: 1_000_000 + 60_000 })
  assert.equal(fail.ok, false)
  assert.equal(fail.fallback, 'decay-only')
  const after = load(base, 'xiaoyu').dynamics.axes.mood.value
  assert.ok(after < before, '失败时只回落，不加不减')
  assert.ok(after > 0, '回落不是清零')
  const log = readFileSync(join(archiveDir(base, 'xiaoyu'), 'judgments.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(log.length, 2)
  assert.equal(log[1].ok, false)
  assert.equal(log[1].fallback, 'decay-only')
}))

t('衰减：半小时到半衰点', () => {
  const d = { updatedAt: 0, axes: { mood: { value: 100, baseline: 0, halfLifeMin: 60 } } }
  decayDynamics(d, 30 * 60_000)
  assert.ok(Math.abs(d.axes.mood.value - Math.SQRT2 * 50) < 1e-6)
})

t('档案卡带封存状态、信念、日记与状态', () => withBase((base) => {
  createBlankArchive(base, 'xiaoyu', { now: 1 })
  writeArchive(base, 'xiaoyu', { actor: 'owner', layer: 'identity', data: { text: '我是小鱼' }, now: 2 })
  writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'journal', data: { text: '合插件的一天' }, now: 3 })
  sealArchive(base, 'xiaoyu', { actor: 'owner', now: 4 })
  const card = renderCard(base, 'xiaoyu', { now: 5 })
  assert.match(card, /已封存/)
  assert.match(card, /我是小鱼/)
  assert.match(card, /合插件的一天/)
  assert.match(card, /心情/)
}))

t('空 id / 非法 id 被拒', () => withBase((base) => {
  assert.throws(() => createBlankArchive(base, '../evil'))
}))

console.log(`\n全部通过：${pass}/${pass}`)
