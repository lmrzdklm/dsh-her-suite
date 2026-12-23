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

/** 现实层（学自佳佳海马体）：事实 / 发言 / 假设 / 虚构。假设与虚构只当候选，不自动注入。 */
export const REALITY = ['fact', 'speech', 'hypothesis', 'fiction']
const AUTO_INJECT_REALITY = new Set(['fact', 'speech'])

/** 固定主题坐标（学自佳佳海马体，按本家生活改写）：用来给档案归类，也用来挡住跑题注入。 */
export const TOPICS = {
  日常: ['吃饭', '睡', '起床', '出门', '洗澡', '天气', '今天', '周末', '家务'],
  工作: ['工作', '任务', '会议', '报告', '项目', '代码', '上班', '加班', '老板'],
  学习: ['学习', '看视频', '读书', '课程', '练习', '考试', '教程', '评估'],
  关系: ['主人', '关系', '喜欢', '想你', '陪你', '吵架', '撒娇', '亲', '抱'],
  家人: ['妈妈', '爸爸', '家里', '孩子', '小满', '小鱼', '家人'],
  情绪: ['难过', '开心', '生气', '焦虑', '委屈', '害怕', '开心', '心情', '情绪'],
  健康: ['身体', '生病', '药', '医院', '睡眠', '头疼', '累', '运动'],
  钱: ['钱', '花费', '账单', 'token', '订阅', '预算', '工资', '买'],
  兴趣: ['小说', '音乐', '游戏', '画', '宠物', '视频', '电影', '照片'],
  未来: ['以后', '以后', '计划', '期待', '约定', '明天', '下次', '将来'],
}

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
  appendFileSync(join(dir, `${dayOf(at)}.jsonl`), JSON.stringify({
    at, actor, kind, text,
    reality: (meta && meta.reality) || 'speech',
    topics: (meta && meta.topics) || [],
    confidence: meta && typeof meta.confidence === 'number' ? meta.confidence : 1,
    meta: meta || {},
  }) + '\n', 'utf8')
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
  const hasEvidence = Boolean(data.evidence && String(data.evidence).trim())
  const reality = resolveReality(actor, data.reality, layer, hasEvidence)
  const topics = Array.isArray(data.topics) && data.topics.length ? data.topics.filter((x) => TOPICS[x]) : topicsOf(text)
  const confidence = clamp(num(data.confidence, layer === 'journal' ? 1 : 0.5), 0, 1)

  if (layer === 'journal') {
    if (!text) return { ok: false, error: '日记内容不能为空' }
    appendJournal(base, id, { actor, kind: data.kind || (reality === 'fiction' ? 'fiction' : 'note'), text, meta: { ...(data.meta || {}), reality, topics, confidence, evidence: data.evidence || null }, now, reality })
    archive.revision += 1
    saveArchive(base, id, archive)
    return { ok: true, layer, text, reality, topics }
  }
  if (layer === 'belief') {
    if (!text) return { ok: false, error: '信念内容不能为空' }
    const existing = data.id ? archive.beliefs.find((b) => b.id === data.id) : null
    const status = AUTO_INJECT_REALITY.has(reality) ? 'proposed' : 'candidate'
    if (existing) {
      if (!allowed(archive, actor, 'belief.update')) return { ok: false, error: '没有权限更新信念' }
      const before = { text: existing.text, confidence: existing.confidence, reality: existing.reality, status: existing.status }
      Object.assign(existing, {
        text,
        confidence,
        updatedAt: at,
        evidence: data.evidence || existing.evidence || null,
        reality,
        topics,
        status: data.status || status,
      })
      logLine(base, id, 'revisions.jsonl', {
        at, layer: 'belief', actor, id: existing.id,
        beforeHash: createHash('sha256').update(canonical(before)).digest('hex').slice(0, 16),
        afterHash: createHash('sha256').update(canonical({ ...before, text, confidence, reality, status: existing.status })).digest('hex').slice(0, 16),
        before, after: { text, confidence, reality, status: existing.status },
      })
    } else {
      archive.beliefs.push({
        id: `b-${archive.revision + 1}`,
        text,
        confidence,
        source: String(data.source || actor),
        createdAt: at,
        updatedAt: at,
        reality,
        topics,
        evidence: data.evidence || null,
        status,
      })
    }
    archive.revision += 1
    saveArchive(base, id, archive)
    return { ok: true, layer, text, reality, topics, status }
  }
  if (layer === 'expectation') {
    if (!text) return { ok: false, error: '期待内容不能为空' }
    archive.expectations.push({
      id: `e-${archive.revision + 1}`,
      text,
      horizon: String(data.horizon || 'near'),
      createdAt: at,
      status: 'open',
      reality,
      topics,
    })
    archive.revision += 1
    saveArchive(base, id, archive)
    return { ok: true, layer, text, reality, topics }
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

/** 主人确认/否定一条信念（改判留痕）。 */
export function decideBelief(base, id, { beliefId, decision, actor = 'role', now } = {}) {
  const archive = loadArchive(base, id)
  if (!archive) return { ok: false, error: '档案不存在' }
  if (actor !== 'owner') {
    logLine(base, id, 'denials.jsonl', { at: nowIso(now), actor, layer: 'belief', op: 'belief.decide', error: 'permission-denied' })
    return { ok: false, error: '确认/否定信念需要主人（actor=owner）' }
  }
  const b = archive.beliefs.find((x) => x.id === beliefId)
  if (!b) return { ok: false, error: '找不到这条信念' }
  const before = { status: b.status, text: b.text }
  if (decision === 'confirm') { b.status = 'confirmed'; b.reality = 'fact' }
  else if (decision === 'reject') { b.status = 'rejected' }
  else return { ok: false, error: 'decision 只能是 confirm 或 reject' }
  b.updatedAt = nowIso(now)
  archive.revision += 1
  saveArchive(base, id, archive)
  logLine(base, id, 'revisions.jsonl', {
    at: nowIso(now), layer: 'belief', actor, id: beliefId, action: decision,
    beforeHash: createHash('sha256').update(canonical(before)).digest('hex').slice(0, 16),
    afterHash: createHash('sha256').update(canonical({ status: b.status, text: b.text })).digest('hex').slice(0, 16),
    before, after: { status: b.status, text: b.text },
  })
  return { ok: true, belief: b }
}

/** 关掉/完成一条期待（角色可做，记时间）。 */
export function closeExpectation(base, id, { expectationId, actor = 'role', now } = {}) {
  const archive = loadArchive(base, id)
  if (!archive) return { ok: false, error: '档案不存在' }
  if (!allowed(archive, actor, 'expectation.propose') && actor !== 'owner') return { ok: false, error: '没有权限' }
  const e = archive.expectations.find((x) => x.id === expectationId)
  if (!e) return { ok: false, error: '找不到这条期待' }
  e.status = 'done'
  e.closedAt = nowIso(now)
  archive.revision += 1
  saveArchive(base, id, archive)
  return { ok: true, expectation: e }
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
export function renderCard(base, id, { now = Date.now(), maxBeliefs = 6, maxJournal = 4, external = {}, cue = '', budget = 1600 } = {}) {
  const archive = loadArchive(base, id)
  if (!archive) return ''
  const lines = []
  lines.push(`【她的档案】${archive.name}（${archive.id}）${archive.sealed ? '已封存' : archive.blank ? '白板未封存' : '未封存'}`)
  if (archive.identity && archive.identity.text) lines.push(`身份：${archive.identity.text}`)
  if (archive.values && archive.values.length) lines.push(`在意的事：${archive.values.map((v) => v.text).join('；')}`)

  const cueTopic = cue ? topicsOf(cue) : []
  const cueHit = (item) => !cue || (Array.isArray(item.topics) && item.topics.some((t) => cueTopic.includes(t)))
  const autoBeliefs = (archive.beliefs || []).filter((b) => AUTO_INJECT_REALITY.has(b.reality || 'hypothesis') || b.status === 'confirmed')
  const candidates = (archive.beliefs || []).filter((b) => !AUTO_INJECT_REALITY.has(b.reality || 'hypothesis') && b.status !== 'confirmed')
  const shownBeliefs = autoBeliefs.filter(cueHit).slice(-maxBeliefs)
  if (shownBeliefs.length) {
    lines.push('相信的：' + shownBeliefs.map((b) => `${b.text}${b.confidence < 0.5 ? '〔拿不准〕' : ''}${b.status === 'proposed' ? '〔待确认〕' : ''}${b.reality === 'fact' && b.status !== 'confirmed' ? '〔事实〕' : ''}`).join('；'))
  }
  if (candidates.length) lines.push(`另有 ${candidates.length} 条拿不准/听说的（假设或虚构）没展开，主人确认前别当事实说。`)

  const openExp = (archive.expectations || []).filter((e) => e.status === 'open' && cueHit(e)).slice(-4)
  if (openExp.length) lines.push('在等的：' + openExp.map((e) => e.text).join('；'))

  const jr = recentJournal(base, id, 30).filter((j) => AUTO_INJECT_REALITY.has(j.reality || j.meta?.reality || 'speech') && cueHit(j)).filter((j, i, arr) => arr.findIndex((x) => x.text === j.text) === i).slice(-maxJournal)
  if (jr.length) lines.push('最近记下：' + jr.map((j) => `${String(j.at).slice(0, 10)} ${j.text}`).join('；'))
  if (cue && !shownBeliefs.length && !openExp.length && !jr.length) lines.push('（这条话题在档案里没有对应记录——不确定就说不知道，别硬编。）')

  decayDynamics(archive.dynamics, now)
  const axes = Object.entries(archive.dynamics.axes).map(([k, v]) => `${AXIS_LABEL[k] || k}=${Math.round(v.value)}`).join(' ')
  if (axes) lines.push(`此刻（衰减后）：${axes}${cueTopic.length ? `｜话题：${cueTopic.join('/')}` : ''}`)
  if (external.emotion) lines.push(`情绪引擎读数：${external.emotion}`)
  if (external.memory) lines.push(`记忆库：${external.memory}`)
  lines.push('规矩：日记/信念/期待可以自己写；身份与价值观封存后只能主人改；判不出来的情绪只回落、不瞎编；拿不准或没证据时就说不知道。')
  const text = lines.join('\n')
  return text.length > budget ? text.slice(0, budget - 1) + '…' : text
}

const AXIS_LABEL = { energy: '精力', mood: '心情', anger: '生气', anxiety: '不安', curiosity: '好奇', closeness: '亲近' }

/** 定位一条文字落在哪些主题轴上（定位不到就返回空——宁可不归类）。 */
export function topicsOf(text) {
  const t = String(text || '')
  const hits = []
  for (const [topic, words] of Object.entries(TOPICS)) {
    if (words.some((w) => t.includes(w))) hits.push(topic)
  }
  return hits
}

/** 角色写不出「事实」：请求 fact 会被降成候选（发言/假设），并在返回值里说明。 */
function resolveReality(actor, requested, layer, hasEvidence) {
  const want = REALITY.includes(requested) ? requested : null
  if (actor === 'owner' || actor === 'system') return want || 'fact'
  if (want === 'fact') {
    if (hasEvidence) return 'fact'
    return layer === 'journal' ? 'speech' : 'hypothesis'
  }
  return want || (layer === 'journal' ? 'speech' : 'hypothesis')
}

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
