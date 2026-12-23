import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createBlankArchive, loadArchive, writeArchive, sealArchive, verifySeal,
  judgeAndApply, decayDynamics, renderCard, archiveDir, loadArchive as load,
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

t('信念可提议、可更新，状态为 proposed', () => withBase((base) => {
  createBlankArchive(base, 'xiaoyu', { now: 1 })
  assert.equal(writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'belief', data: { text: '主人说话直接' }, now: 2 }).ok, true)
  const a = load(base, 'xiaoyu')
  assert.equal(a.beliefs.length, 1)
  assert.equal(a.beliefs[0].status, 'proposed')
  assert.equal(writeArchive(base, 'xiaoyu', { actor: 'role', layer: 'belief', data: { id: a.beliefs[0].id, text: '主人说话直接但会听解释', confidence: 0.8 }, now: 3 }).ok, true)
  assert.equal(load(base, 'xiaoyu').beliefs[0].text, '主人说话直接但会听解释')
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
