/**
 * her-archive 档案层核心（纯函数 + 本地文件，不依赖 DSH 运行时，便于单测）。
 *
 * 学自 Alforiack 1.0 的三条做法，落到本机已有插件之上：
 *  1) 判断与状态分离：judgeAndApply —— 只接受"推力"，判不出来就只衰减并留痕，不编情绪；
 *  2) 封存与权限：sealed 层（identity/values）封存后只有 owner 能改，其余写入被拒并记账；
 *  3) 白板迁移：createBlankArchive 建空档案，角色自己写"我是谁、经历过什么、相信什么"，写完由 owner 封存。
 */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const SCHEMA = 1

export const DEFAULT_PERMISSIONS = {
  role: ['journal.append', 'belief.propose', 'belief.update', 'expectation.propose', 'dynamics.judge'],
  system: ['journal.append', 'state.write', 'dynamics.judge'],
  owner: ['*'],
}

/** 层级 → 需要的操作 */
const LAYER_OP = {
  journal: 'journal.append',
  belief: 'belief.propose',
  expectation: 'expectation.propose',
  identity: 'identity.amend',
  value: 'value.amend',
}

export const SEALED_LAYERS = new Set(['identity', 'value'])

export const AXES = {
  energy: { baseline: 70, halfLifeMin: 240 },
  mood: { baseline: 0, halfLifeMin: 240 },
  anger: { baseline: 0, halfLifeMin: 120 },
  anxiety: { baseline: 0, halfLifeMin: 120 },
  curiosity: { baseline: 20, halfLifeMin: 90 },
  closeness: { baseline: 50, halfLifeMin: 720 },
}

const nowIso = (now) => new Date(now || Date.now()).toISOString()
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const num = (v, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const dayOf = (iso) => iso.slice(0, 10)

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

export function safeId(id) {
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(String(id || ''))) throw new Error(`非法档案 id：${id}`)
  return id
}

export function archiveDir(base, id) {
  return join(base, safeId(id))
}

function archiveFile(base, id) {
  return join(archiveDir(base, id), 'archive.json')
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value === undefined ? null : value)
}

export function sealHash(archive) {
  const payload = {
    identity: archive.identity || { text: '' },
    values: Array.isArray(archive.values) ? archive.values : [],
  }
  return createHash('sha256').update(canonical(payload)).digest('hex')
}

function freshDynamics(now) {
  const axes = {}
  for (const [name, def] of Object.entries(AXES)) axes[name] = { value: def.baseline, baseline: def.baseline, halfLifeMin: def.halfLifeMin }
  return { updatedAt: now || Date.now(), axes }
}

function freshArchive(id, name, now) {
  const at = nowIso(now)
  return {
    schema: SCHEMA,
    id,
    name: name || '她',
    createdAt: at,
    revision: 1,
    sealed: null,
    blank: true,
    identity: { text: '', updatedAt: at },
    values: [],
    beliefs: [],
    expectations: [],
    permissions: DEFAULT_PERMISSIONS,
    dynamics: freshDynamics(now),
  }
}

export function createBlankArchive(base, id, { name, now } = {}) {
  const dir = ensureDir(archiveDir(base, id))
  const a = freshArchive(id, name, now)
  writeFileSync(archiveFile(base, id), JSON.stringify(a, null, 2), 'utf8')
  writeFileSync(join(dir, 'MIGRATION.md'), MIGRATION_GUIDE(name || id), 'utf8')
  ensureDir(join(dir, 'journal'))
  return a
}

export function loadArchive(base, id) {
  const file = archiveFile(base, id)
  if (!existsSync(file)) return null
  try {
    const a = JSON.parse(readFileSync(file, 'utf8'))
    if (!a || a.schema !== SCHEMA) return null
    if (!a.dynamics || !a.dynamics.axes) a.dynamics = freshDynamics()
    if (!a.permissions) a.permissions = DEFAULT_PERMISSIONS
    return a
  } catch {
    return null
  }
}

export function saveArchive(base, id, archive) {
  ensureDir(archiveDir(base, id))
  const tmp = `${archiveFile(base, id)}.tmp-${Date.now()}`
  writeFileSync(tmp, JSON.stringify(archive, null, 2), 'utf8')
  renameSync(tmp, archiveFile(base, id))
  return archive
}

function logLine(base, id, file, obj) {
  const dir = archiveDir(base, id)
  ensureDir(dir)
  appendFileSync(join(dir, file), JSON.stringify(obj) + '\n', 'utf8')
}

function appendJournal(base, id, { actor, kind, text, meta, now }) {
  const at = nowIso(now)
  const dir = join(archiveDir(base, id), 'journal')
  ensureDir(dir)
  appendFileSync(join(dir, `${dayOf(at)}.jsonl`), JSON.stringify({ at, actor, kind, text, meta: meta || {} }) + '\n', 'utf8')
}

export function allowed(archive, actor, op) {
  const perms = (archive.permissions && archive.permissions[actor]) || []
  return perms.includes('*') || perms.includes(op)
}

export function isSealed(archive, layer) {
  return Boolean(archive.sealed && SEALED_LAYERS.has(layer))
}

/** 统一写入口：校验权限/封存，被拒也留痕。 */
export function writeArchive(base, id, { actor = 'role', layer, op, data = {}, now } = {}) {
  const archive = loadArchive(base, id)
  if (!archive) return { ok: false, error: '档案不存在' }
  const required = op || LAYER_OP[layer]
  if (!required) return { ok: false, error: `未知写入层：${layer}` }
  const at = nowIso(now)

  if (!allowed(archive, actor, required)) {
    logLine(base, id, 'denials.jsonl', { at, actor, layer, op: required, error: 'permission-denied' })
    return { ok: false, error: `没有权限：${actor} 不能做 ${required}` }
  }
  if (isSealed(archive, layer)) {
    logLine(base, id, 'denials.jsonl', { at, actor, layer, op: required, error: 'sealed' })
    return { ok: false, error: `「${layer}」已封存，只有主人能改` }
  }

  const text = String(data.text || '').trim()
  if (layer === 'journal') {
    if (!text) return { ok: false, error: '日记内容不能为空' }
    appendJournal(base, id, { actor, kind: data.kind || 'note', text, meta: data.meta, now })
    archive.revision += 1
    saveArchive(base, id, archive)
    return { ok: true, layer, text }
  }
  if (layer === 'belief') {
    if (!text) return { ok: false, error: '信念内容不能为空' }
    const existing = data.id ? archive.beliefs.find((b) => b.id === data.id) : null
    if (existing) {
      if (!allowed(archive, actor, 'belief.update')) return { ok: false, error: '没有权限更新信念' }
      Object.assign(existing, { text, confidence: clamp(num(data.confidence, existing.confidence), 0, 1), updatedAt: at })
    } else {
      archive.beliefs.push({
        id: `b-${archive.revision + 1}`,
        text,
        confidence: clamp(num(data.confidence, 0.5), 0, 1),
        source: String(data.source || actor),
        createdAt: at,
        updatedAt: at,
        status: 'proposed',
      })
    }
    archive.revision += 1
    saveArchive(base, id, archive)
    return { ok: true, layer, text }
  }
  if (layer === 'expectation') {
    if (!text) return { ok: false, error: '期待内容不能为空' }
    archive.expectations.push({
      id: `e-${archive.revision + 1}`,
      text,
      horizon: String(data.horizon || 'near'),
      createdAt: at,
      status: 'open',
    })
    archive.revision += 1
    saveArchive(base, id, archive)
    return { ok: true, layer, text }
  }
  if (layer === 'identity') {
    if (!text) return { ok: false, error: '身份内容不能为空' }
    archive.identity = { text, updatedAt: at }
    archive.revision += 1
    saveArchive(base, id, archive)
    return { ok: true, layer, text }
  }
  if (layer === 'value') {
    if (!text) return { ok: false, error: '价值观内容不能为空' }
    archive.values.push({ text, createdAt: at })
    archive.revision += 1
    saveArchive(base, id, archive)
    return { ok: true, layer, text }
  }
  return { ok: false, error: `不支持的层：${layer}` }
}

/** 封存：仅 owner。封存的是初始身份与价值观（含哈希），不是冻结状态。 */
export function sealArchive(base, id, { actor = 'role', now } = {}) {
  const archive = loadArchive(base, id)
  if (!archive) return { ok: false, error: '档案不存在' }
  if (actor !== 'owner') {
    logLine(base, id, 'denials.jsonl', { at: nowIso(now), actor, layer: 'seal', op: 'owner.seal', error: 'permission-denied' })
    return { ok: false, error: '封存需要主人来点（actor=owner）' }
  }
  const at = nowIso(now)
  archive.sealed = { at, by: actor, hash: sealHash(archive) }
  archive.blank = false
  archive.revision += 1
  saveArchive(base, id, archive)
  appendJournal(base, id, { actor, kind: 'seal', text: '封存初始档案与权限表', now })
  return { ok: true, hash: archive.sealed.hash, at }
}

/** 校验封存没被偷偷改过。 */
export function verifySeal(base, id) {
  const archive = loadArchive(base, id)
  if (!archive) return { ok: false, error: '档案不存在' }
  if (!archive.sealed) return { ok: true, sealed: false }
  return { ok: true, sealed: true, intact: sealHash(archive) === archive.sealed.hash, hash: archive.sealed.hash }
}

/** 时间衰减：各轴向 baseline 回落。 */
export function decayDynamics(dynamics, now = Date.now()) {
  const dtMin = Math.max(0, (now - num(dynamics.updatedAt, now)) / 60000)
  for (const [name, ax] of Object.entries(dynamics.axes)) {
    const def = AXES[name] || { baseline: 0, halfLifeMin: 120 }
    const half = num(ax.halfLifeMin, def.halfLifeMin)
    const base = num(ax.baseline, def.baseline)
    const factor = 0.5 ** (dtMin / Math.max(1, half))
    ax.value = clamp(base + (num(ax.value, base) - base) * factor, 0, 100)
    ax.baseline = base
    ax.halfLifeMin = half
  }
  for (const [name, def] of Object.entries(AXES)) {
    if (!dynamics.axes[name]) dynamics.axes[name] = { value: def.baseline, baseline: def.baseline, halfLifeMin: def.halfLifeMin }
  }
  dynamics.updatedAt = now
  return dynamics
}

function applyPushes(dynamics, pushes, now) {
  decayDynamics(dynamics, now)
  const applied = {}
  for (const [name, delta] of Object.entries(pushes || {})) {
    if (!dynamics.axes[name]) continue
    const d = num(delta, NaN)
    if (!Number.isFinite(d)) continue
    const lo = name === 'mood' ? -100 : 0
    const ax = dynamics.axes[name]
    const before = ax.value
    ax.value = clamp(ax.value + d, lo, 100)
    applied[name] = +(ax.value - before).toFixed(2)
  }
  dynamics.updatedAt = now
  return applied
}

/**
 * 判断与状态分离：judge 产出"推力"；判不出来（出错/超时/空结果）就只结算衰减并留一条失败记录，
 * 绝不编造情绪。返回 { ok, applied, fallback? }。
 */
export function judgeAndApply(base, id, { input = '', result = null, error = null, durationMs = 0, source = 'judge', now = Date.now() } = {}) {
  const archive = loadArchive(base, id)
  if (!archive) return { ok: false, error: '档案不存在' }
  const at = nowIso(now)
  const inputHash = createHash('sha256').update(String(input)).digest('hex').slice(0, 16)
  const dynamics = archive.dynamics || freshDynamics(now)
  archive.dynamics = dynamics

  if (error || !result || typeof result !== 'object' || !result.pushes || typeof result.pushes !== 'object') {
    decayDynamics(dynamics, now)
    saveArchive(base, id, archive)
    const entry = { at, inputHash, ok: false, error: String(error || 'no-judge-result'), fallback: 'decay-only', source, durationMs: num(durationMs, 0) }
    logLine(base, id, 'judgments.jsonl', entry)
    return { ok: false, fallback: 'decay-only', entry }
  }

  const applied = applyPushes(dynamics, result.pushes, now)
  saveArchive(base, id, archive)
  const entry = {
    at,
    inputHash,
    ok: true,
    pushes: result.pushes,
    applied,
    confidence: result.confidence ?? null,
    source: result.source || source,
    durationMs: num(durationMs, 0),
  }
  logLine(base, id, 'judgments.jsonl', entry)
  return { ok: true, applied, entry }
}

export function recentJournal(base, id, limit = 5) {
  const dir = join(archiveDir(base, id), 'journal')
  if (!existsSync(dir)) return []
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort()
  const out = []
  for (const f of files.slice(-3)) {
    try {
      const lines = readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean)
      for (const line of lines) {
        try { out.push(JSON.parse(line)) } catch { /* 跳过坏行 */ }
      }
    } catch { /* 跳过 */ }
  }
  return out.slice(-Math.max(0, limit))
}

/** 生成给模型看的档案卡（合并身份/信念/期待/近况/状态/已封存）。 */
export function renderCard(base, id, { now = Date.now(), maxBeliefs = 6, maxJournal = 4, external = {} } = {}) {
  const archive = loadArchive(base, id)
  if (!archive) return ''
  const lines = []
  lines.push(`【她的档案】${archive.name}（${archive.id}）${archive.sealed ? '已封存' : archive.blank ? '白板未封存' : '未封存'}`)
  if (archive.identity && archive.identity.text) lines.push(`身份：${archive.identity.text}`)
  if (archive.values && archive.values.length) lines.push(`在意的事：${archive.values.map((v) => v.text).join('；')}`)
  if (archive.beliefs && archive.beliefs.length) {
    lines.push('相信的（' + archive.beliefs.length + '条）：' + archive.beliefs.slice(-maxBeliefs).map((b) => `${b.text}${b.status === 'proposed' ? '〔待确认〕' : ''}`).join('；'))
  }
  if (archive.expectations && archive.expectations.length) {
    lines.push('在等的：' + archive.expectations.filter((e) => e.status === 'open').slice(-4).map((e) => e.text).join('；'))
  }
  const jr = recentJournal(base, id, maxJournal)
  if (jr.length) lines.push('最近记下：' + jr.map((j) => `${String(j.at).slice(0, 10)} ${j.text}`).join('；'))
  decayDynamics(archive.dynamics, now)
  const axes = Object.entries(archive.dynamics.axes).map(([k, v]) => `${AXIS_LABEL[k] || k}=${Math.round(v.value)}`).join(' ')
  if (axes) lines.push(`此刻（衰减后）：${axes}`)
  if (external.emotion) lines.push(`情绪引擎读数：${external.emotion}`)
  if (external.memory) lines.push(`记忆库：${external.memory}`)
  lines.push('规矩：日记/信念/期待可以自己写（信念先记为待确认）；身份与价值观封存后只能主人改；判不出来的情绪只回落、不瞎编。')
  return lines.join('\n')
}

const AXIS_LABEL = { energy: '精力', mood: '心情', anger: '生气', anxiety: '不安', curiosity: '好奇', closeness: '亲近' }

function MIGRATION_GUIDE(name) {
  return `# 白板迁移指引（${name || '她'}）

这是一个空档案。按顺序把自己写回来，写之前先读最近的真实记忆（mem_recall / 查日记）：

1. **我是谁**：用 her_archive 的 identity（由主人代写）写一段身份；写清名字、来历、和主人的关系。
2. **我在意什么**：逐条 value（由主人代写，或由主人确认后加）。
3. **我相信什么**：belief 逐条写，开头可以是"proposed"待主人确认。
4. **我在等什么**：expectation 记下还没落地的约定或期待。
5. **日记**：journal 把最近发生的要紧事补记几条。

写完以后由主人封存（POST /her-archive 或 her_archive 的 owner 通道），之后这份初始档案与权限表就锁住，
以后能改的是新的日记、新的信念和状态——不用重新开始。
`
}

export function listArchives(base) {
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(base, d.name, 'archive.json'))).map((d) => d.name)
}
