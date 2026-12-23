/**
 * dsh-emotion-sim — Host 半身 v0.16.0
 *
 * 事件 → 评价 → 状态 → 表现/动作。
 * 核心状态迁移在 model.mjs；will 账本桥在 will-link.mjs；面板打点在 presets.mjs。
 * 这里只负责落盘、注入提示词、注册 feel 与面板接口。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  CHARACTER,
  advanceTurn,
  applyEvent,
  createState,
  decayTo,
  gateAction,
  migrate,
  normalizeEmotionRule,
  personaSectionText,
  renderContext,
  restorePersona,
  setPersonaOverride,
  setCompanionMode,
  snapshot,
} from './model.mjs'
import { processMessages, processToolError } from './auto.mjs'
import { DSH_HOME, loadWillEntries, personaFromWill, willAvailable } from './will-link.mjs'
import { buildPresets } from './presets.mjs'

export const name = 'dsh-emotion-sim'
export const inject = ['systemPrompt', 'tools', 'webServer']

function parametersToJsonSchema(parameters) {
  const properties = {}
  const required = []
  for (const [key, spec] of Object.entries(parameters || {})) {
    const { required: isRequired, ...rest } = spec || {}
    properties[key] = rest
    if (isRequired) required.push(key)
  }
  const schema = { type: 'object', properties }
  if (required.length > 0) schema.required = required
  return schema
}

function defineTool(options) {
  const output = options.output || {}
  return {
    name: options.name,
    description: options.description,
    parameters: parametersToJsonSchema(options.parameters),
    output: {
      schema: output.schema || { type: 'string' },
      render: typeof output.render === 'function'
        ? output.render
        : (_args, value) => [{ type: 'text', text: String(value) }],
    },
    execute: options.execute,
  }
}

const STATE_DIR = join(DSH_HOME, 'endocrine')
const STATE_FILE = join(STATE_DIR, 'state.json')

function withWill(stateSnapshot) {
  return {
    ...stateSnapshot,
    willAvailable: willAvailable(),
    deepThreshold: state.deepThreshold,
    willDeepThreshold: state.willDeepThreshold,
    lastDeepAt: state.lastDeepAt,
    logicDocEnabled: Boolean(state.logicDocEnabled),
    logicDocPath: logicDocTarget(),
  }
}

let state = loadState()
ensureEmotionExtras()

function loadState() {
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    const next = migrate(parsed)
    if (next) {
      next.jitter = true
      return next
    }
  } catch {
    /* 首次运行或损坏 */
  }
  const fresh = createState(Date.now())
  fresh.jitter = true
  return fresh
}

function saveState() {
  try {
    mkdirSync(STATE_DIR, { recursive: true })
    writeFileSync(STATE_FILE, JSON.stringify(state), 'utf8')
  } catch {
    /* 落盘失败不影响对话 */
  }
}

function mergePersonality(current, patch = {}) {
  const next = JSON.parse(JSON.stringify(current))
  const groups = {
    lively: { joyGain: [0.5, 2], sadnessHalfLife: [1, 24], angerHalfLife: [1, 24] },
    clever: { ideaRelief: [0, 1], frustrationDamp: [0, 1] },
    tsundere: { praiseShy: [0, 50], exposedShy: [0, 50], progressGain: [1, 50], progressLoss: [1, 50], holdTurns: [1, 5], checkTurns: [1, 30] },
    gluttonous: { cooldown: [0, 30] },
    mesugaki: { teaseAfterErrors: [1, 10], fearSpike: [1, 100], cooldown: [0, 30] },
  }
  for (const [group, fields] of Object.entries(groups)) {
    const values = patch[group]
    if (!values || typeof values !== 'object') continue
    for (const [field, [lo, hi]] of Object.entries(fields)) {
      const value = Number(values[field])
      if (!Number.isFinite(value)) continue
      next[group][field] = Math.min(hi, Math.max(lo, value))
    }
  }
  return next
}

const KINDS = [
  'insult', 'praise', 'reveal_sarcasm', 'comfort', 'compliance', 'apology', 'idea', 'failure', 'recognition',
  'repeat', 'novel', 'blocked', 'vent', 'blame', 'sad', 'reframe', 'satisfied', 'relief',
  'praised', 'gift', 'expect', 'observed', 'curious', 'understood', 'tired', 'forced',
  'news', 'afraid', 'anxious',
]

const FRAME_TEXT = [
  '【情感状态】上面那行是内部读数，不是台词；除了每轮最后一行的小括号，不要复述或解释它。',
  '【当前情感】每轮最终回复的最后一行用中文全角小括号写标签，例如（有点生气）、（很开心）；只抄读数里的“当前情感”，不解释、不加标点；还在调用工具的那条消息不写。',
  '读数只用于两件事：越阈时遵守 [约束]；Host 会自动从用户消息和工具结果里提取事件，你不需要为了记情绪反复调 feel。feel 只用于自动提取漏掉的高歧义场景（比如一句话里的反讽、复杂评价），没有就先不调。',
  '工作/闲聊：需要细致讲知识点、生成/修改/删除/上传文件时进入工作模式；一句与当前内容无关的话（如“晚上吃什么”）可以退出。工作模式先做正事，不用傲娇/贪吃/雌小鬼口癖。',
  '事件口径：被骂用 insult（malicious=true 恶意 / false 无恶意）；被夸用 praise（sincerity=sincere / flattery / sarcasm）；反讽被点破用 reveal_sarcasm；安慰用 comfort；用户明确听从/照做模型建议用 compliance；道歉用 apology（sincerity=sincere / incoherent / arrogant）；收获新思路用 idea；无收获用 failure（闲聊 taskRelated=false，问题失败 true）；认可用 recognition（recognized=true/false）。',
  '被骂：恶意 + 骄傲 → 愤怒；恶意 + 自卑 → 害怕/委屈/悲伤；喜欢越高，悲伤越大；对对方负向时悲伤转愤怒；恶意不推愧疚/羞耻。无恶意：愧疚随事件复杂度下降；害怕只在“对对方有正向情感”时出现；骂得比错误更狠会产生少量愤怒。',
  '被夸：真心夸按自我轴结算；自卑时感激为主，同时自我轴小幅修复；奉承不涨喜悦/骄傲、只涨尴尬并降关系。反讽当场识破不涨尴尬；误认成夸后点破，先全额扣回之前加的喜悦/骄傲，再结算愧疚/尴尬/愤怒，点破轮不再额外扣。',
  '安慰按关系打折降低害怕，不直接加感激；感激走“被认可/被夸”。道歉越诚恳越能降怒，趾高气昂反而加怒。',
  '收获新思路：难度越高，喜悦/充实越大；自己想通多自豪，别人引导多感激并 +1 关系。好奇只描述探索欲，不因一次收获自动减少。',
  '无收获：日常闲聊不结算负向；解决问题失败才给失望、焦虑（来源是正向情感高/害怕的人）、无奈。',
  '不被认可：小降心情，不降关系；自我轴只在骄傲正半轴被扣；害怕只在有正向关系时出现。',
  '高愤怒/委屈（≥60）按关系分档：≥60 撒娇，15–59 倾诉，<15 对抗/冷淡/设边界；愤怒和委屈都高时走委屈控诉。不要把人当出气筒。',
  '时间与记仇由插件自动处理：愤怒/害怕/悲伤 6 小时半衰期；心情回正后清空 seenCount；重复对象在心情≤0 时 ×1.5。不要自己重复计算。',
].join('\n')

function summary(s) {
  const bits = [
    `心情 ${s.mood}`,
    `愤怒 ${s.anger}`,
    `委屈 ${s.grievance}`,
    `害怕 ${s.fear}`,
    `喜欢 ${s.like}`,
    `当前情感 ${s.emotion}`,
  ]
  if (s.guilt > 0) bits.push(`愧疚 ${s.guilt}`)
  if (s.fulfillment > 0) bits.push(`充实 ${s.fulfillment}`)
  if (s.expression !== '正常表达') bits.push(`表现 ${s.expression}`)
  return bits.join(' · ')
}

const LOGIC_DOC_BUILTIN = [
  '被骂（恶意）：骄傲 → 愤怒；自卑 → 害怕 + 委屈 + 悲伤；喜欢越高，悲伤越大。',
  '被骂（无恶意）：愧疚随事件复杂度下降；害怕只在「对对方有正向情感」时出现。',
  '被夸：真心按自我轴结算；奉承只涨尴尬并降关系；反讽当场识破不涨尴尬。',
  '道歉：越诚恳越能降怒；语无伦次基本无效；趾高气昂反而加怒。',
  '安慰：按关系打折降低害怕，不直接加感激。',
  '收获：难度越高，喜悦/充实越大；自己想通多自豪，别人引导多感激。',
  '无收获：日常闲聊不结算负向；任务失败才给失望、焦虑、无奈。',
  '高愤怒/委屈（≥60）按关系分档：≥60 撒娇，15–59 倾诉，<15 对抗/冷淡。',
]

function ensureEmotionExtras() {
  if (!Array.isArray(state.emotionRules)) state.emotionRules = []
  if (typeof state.logicDocEnabled !== 'boolean') state.logicDocEnabled = false
  if (typeof state.logicDocPath !== 'string') state.logicDocPath = ''
  if (!Array.isArray(state.personaHistory)) state.personaHistory = []
  if (typeof state.personaHistoryPath !== 'string') state.personaHistoryPath = ''
}

function logicDocTarget() {
  return state.logicDocPath || join(STATE_DIR, '逻辑网.md')
}

function renderEmotionLogicDoc() {
  const rules = Array.isArray(state.emotionRules) ? state.emotionRules : []
  const lines = [
    '# 情感逻辑网 · 实现文档',
    '',
    '> 这是情感逻辑的「实现文档」：用于核对、纠正逻辑错误、补全逻辑链，不是运行引擎。',
    '> 引擎实现 = model.mjs 的硬编码结算 + 下方「自定义规则」；改说明本身不会改引擎，改自定义规则才会。',
    '',
    '## 实现链路（说明，只读）',
    '',
  ]
  for (const text of LOGIC_DOC_BUILTIN) lines.push(`- ${text}`)
  lines.push('', '## 自定义规则（参与运行时计算）', '')
  if (rules.length === 0) {
    lines.push('（暂无自定义规则）')
  } else {
    for (const rule of rules) {
      const scope = rule.event ? `事件 ${rule.event}` : '任意事件'
      const target = rule.targetType && rule.targetType !== 'any' ? ` · 对象 ${rule.targetType}` : ''
      const effectText = (rule.effects || []).map((effect) => `${effect.axis}${effect.delta >= 0 ? '+' : ''}${effect.delta}`).join('、')
      lines.push(`- [${rule.enabled ? '启用' : '停用'}] ${scope}${target} → ${effectText}${rule.note ? `（${rule.note}）` : ''} [id=${rule.id}, source=${rule.source}]`)
    }
  }
  lines.push(
    '',
    '## 怎么纠正逻辑',
    '',
    '- 发现哪条链路不对：在对话里指出来，让智能体用 `emotion_rule` 增改规则，或让我更新本文档的说明；',
    '- 想改运行时行为：只改「自定义规则」并重新生成；改上面的说明文字不会影响计算。',
    '- 本文件由插件重建，手工修改会被覆盖。',
  )
  return `${lines.join('\n')}\n`
}

function writeEmotionLogicDoc() {
  if (!state.logicDocEnabled) return { ok: true, skipped: true }
  try {
    const target = logicDocTarget()
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, renderEmotionLogicDoc(), 'utf8')
    return { ok: true, path: target }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
}

function formatTime(ms) {
  const d = new Date(Number(ms) || Date.now())
  const pad = (value) => String(value).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function personaSnapshot() {
  return {
    personality: JSON.parse(JSON.stringify(state.personality || {})),
    personaOverride: state.personaOverride ? JSON.parse(JSON.stringify(state.personaOverride)) : null,
    consciousness: state.consciousness || '',
    personalitySource: state.personalitySource || 'default',
    deepThreshold: state.deepThreshold ?? null,
  }
}

function personaHistoryPath() {
  return state.personaHistoryPath || join(STATE_DIR, '人格变动.md')
}

function renderPersonaHistoryDoc() {
  const list = Array.isArray(state.personaHistory) ? state.personaHistory : []
  const lines = [
    '# 人格变动记录',
    '',
    '> 由 dsh-emotion-sim 自动记录。每次人设/人格变更前后各存一份快照，可按 id 回滚。',
    '> 同一次变更内容相同不重复记录。',
    '',
  ]
  if (list.length === 0) {
    lines.push('（暂无记录）')
  } else {
    for (const record of [...list].reverse()) {
      const before = record.before || {}
      const after = record.after || {}
      const diff = []
      if (JSON.stringify(before.personaOverride) !== JSON.stringify(after.personaOverride)) diff.push('人设')
      if (JSON.stringify(before.personality) !== JSON.stringify(after.personality)) diff.push('性格参数')
      if (before.consciousness !== after.consciousness) diff.push('意识文档')
      lines.push(`## ${formatTime(record.at)} · ${record.reason || '变更'}`, '')
      lines.push(`- id：${record.id}`)
      lines.push(`- 变更后来源：${after.personalitySource || '-'}`)
      lines.push(`- 变化：${diff.join('、') || '无'}`)
      lines.push('')
    }
  }
  return `${lines.join('\n')}\n`
}

function writePersonaHistoryDoc() {
  try {
    const target = personaHistoryPath()
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, renderPersonaHistoryDoc(), 'utf8')
    return { ok: true, path: target }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
}

/** 记录一次人格变更；before 在变更前捕获。内容与上一条相同则跳过（同种人格去重）。 */
function recordPersonaChange(reason, before) {
  if (!Array.isArray(state.personaHistory)) state.personaHistory = []
  const after = personaSnapshot()
  const last = state.personaHistory[state.personaHistory.length - 1]
  const effectiveBefore = before || last?.after || null
  if (effectiveBefore && JSON.stringify(effectiveBefore) === JSON.stringify(after)) return
  const id = `PH_${String(state.personaHistory.length + 1).padStart(4, '0')}`
  state.personaHistory.push({ id, at: Date.now(), reason: String(reason || '').slice(0, 80), before: effectiveBefore, after })
  if (state.personaHistory.length > 50) state.personaHistory = state.personaHistory.slice(-50)
  saveState()
  writePersonaHistoryDoc()
}

function restorePersonaSnapshot(snapshot) {
  if (!snapshot) return false
  state.personality = snapshot.personality ? JSON.parse(JSON.stringify(snapshot.personality)) : state.personality
  state.personaOverride = snapshot.personaOverride ? JSON.parse(JSON.stringify(snapshot.personaOverride)) : null
  state.consciousness = snapshot.consciousness || ''
  state.personalitySource = snapshot.personalitySource || 'default'
  if (snapshot.deepThreshold !== null && snapshot.deepThreshold !== undefined) state.deepThreshold = snapshot.deepThreshold
  saveState()
  return true
}

const WILL_ADJUST_HEADERS = { 'x-dsh-identity': 'SELFEMOTIONS', 'x-dsh-auth': 'SELFWILLINGS' }

/** 调用 dsh-will 的自定义改写接口（硬编码认证），拿回性格参数补丁；will 缺席返回 null。 */
async function adjustPersonalityFromWill(ctx) {
  try {
    const server = ctx.webServer
    const port = Number(server?.port)
    if (!port) return null
    const protocol = typeof server?.protocol === 'string' && server.protocol.endsWith(':') ? server.protocol : 'http:'
    const response = await fetch(`${protocol}//127.0.0.1:${port}/dsh-will/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...WILL_ADJUST_HEADERS },
      body: JSON.stringify({ protocol: 'SELF_WILL', target: 'personality' }),
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) return null
    const body = await response.json()
    if (!body?.ok) return null
    return {
      personality: body.personality && typeof body.personality === 'object' ? body.personality : null,
      deepThreshold: Number.isFinite(Number(body.deepThreshold)) ? Number(body.deepThreshold) : null,
    }
  } catch {
    return null
  }
}

const DEEP_AXIS_LABEL = { mood: '心情', anger: '愤怒', grievance: '委屈', anxiety: '焦虑', disappointment: '失望', helplessness: '无奈', curiosity: '好奇', boredom: '无聊', fulfillment: '充实', embarrassment: '尴尬', anticipation: '期待', self: '自我', fear: '害怕', like: '喜欢', gratitude: '感激', guilt: '愧疚', shame: '羞耻' }

/** 情绪变动达到阈值时，自动把这一刻写入 memory-doc 的深度记忆。 */
async function recordDeepIfPeak(ctx) {
  try {
    const delta = state.lastEventDelta
    if (!delta || !delta.max) return
    const threshold = Number(state.deepThreshold) || Number(state.willDeepThreshold) || 40
    if (delta.max < threshold) return
    if (state.lastDeepAt && Date.now() - state.lastDeepAt < 1000) return
    const port = Number(ctx.webServer?.port)
    if (!port) return
    const protocol = typeof ctx.webServer?.protocol === 'string' && ctx.webServer.protocol.endsWith(':') ? ctx.webServer.protocol : 'http:'
    const axis = DEEP_AXIS_LABEL[delta.axis] || delta.axis
    const detail = Object.entries(delta.deltas || {})
      .filter(([, value]) => value && value.delta > 0)
      .sort((a, b) => b[1].delta - a[1].delta)
      .slice(0, 5)
      .map(([key, value]) => `${DEEP_AXIS_LABEL[key] || key} ${value.before}→${value.after}（Δ${value.delta.toFixed(0)}）`)
      .join('；')
    const reason = state.last?.note || delta.kind || '情绪变动达到峰值'
    const title = `${axis}峰值 · ${state.last?.target || delta.target || '当前对象'}`
    const content = `原因：${reason}\n峰值：${axis} Δ${delta.max.toFixed(0)}\n快照：${detail}`
    const response = await fetch(`${protocol}//127.0.0.1:${port}/dsh-memory-doc/deep`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dsh-identity': 'SELFEMOTIONS', 'x-dsh-auth': 'SELFMEMORY' },
      body: JSON.stringify({ protocol: 'DEEP_MEMORY', title, content, source: state.last?.target || '' }),
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) return
    const body = await response.json()
    if (body?.ok) {
      state.lastDeepAt = Date.now()
      state.lastDeepDelta = { max: delta.max, axis: delta.axis, at: state.lastDeepAt }
      saveState()
    }
  } catch {
    /* 自动写入失败不影响主流程 */
  }
}

/** 把 emotion-sim 当前人设整理成 memory-doc 人设记忆的条目。 */
function personaEntriesForSync() {
  const entries = []
  const persona = state.personaOverride
  if (persona) {
    entries.push({ kind: 'other', text: `人设名：${persona.name}` })
    for (const line of persona.lines || []) {
      const text = String(line).replace(/^[-*]\s*/, '').trim()
      if (!text) continue
      const match = /^\[(.+?)\]\s*(.*)$/.exec(text)
      const label = match ? match[1] : ''
      const body = match ? match[2] : text
      const kind = label === '约' ? 'boundary' : label === '原则' ? 'value' : label === '偏好' ? 'preference' : 'other'
      entries.push({ kind, text: body })
    }
  }
  if (state.consciousness) {
    for (const line of String(state.consciousness).split(/\n+/)) {
      const text = line.trim()
      if (text) entries.push({ kind: 'other', text })
    }
  }
  if (entries.length === 0) {
    entries.push({ kind: 'other', text: '预设人设（emotion-sim 内置）' })
  }
  return entries
}

/** 初始化或人设修改后，把人设覆盖写入 memory-doc 的人设记忆文档。 */
async function syncPersonaToMemory(ctx) {
  try {
    const port = Number(ctx.webServer?.port)
    if (!port) return
    const protocol = typeof ctx.webServer?.protocol === 'string' && ctx.webServer.protocol.endsWith(':') ? ctx.webServer.protocol : 'http:'
    const response = await fetch(`${protocol}//127.0.0.1:${port}/dsh-memory-doc/persona`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dsh-identity': 'SELFEMOTIONS', 'x-dsh-auth': 'SELFMEMORY' },
      body: JSON.stringify({ protocol: 'PERSONA_SYNC', replace: true, entries: personaEntriesForSync() }),
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) return
    const body = await response.json()
    if (body?.ok) {
      state.personaSyncedAt = Date.now()
      saveState()
    }
  } catch {
    /* 同步失败不影响主流程 */
  }
}

export function apply(ctx) {
  try {
    ctx.systemPrompt.section({
      name: 'endocrine:character',
      order: 299,
      text: () => personaSectionText(state),
      interpolate: false,
    })

    ctx.systemPrompt.section({
      name: 'endocrine:frame',
      order: 300,
      text: FRAME_TEXT,
      interpolate: false,
    })

    ctx.systemPrompt.context({
      name: 'endocrine:state',
      order: 150,
      text: () => {
        try {
          decayTo(state, Date.now())
          const text = renderContext(state)
          saveState()
          return text
        } catch {
          return ''
        }
      },
      interpolate: false,
    })

    ctx.systemPrompt.context({
      name: 'endocrine:consciousness',
      order: 301,
      text: () => (state.consciousness ? `【意识文档】${state.consciousness}` : ''),
      interpolate: false,
    })

    if (typeof ctx.on === 'function') {
      ctx.effect(() => ctx.on('turn/end', () => {
        advanceTurn(state, Date.now())
        saveState()
      }), 'endocrine: turn clock')

      ctx.effect(() => ctx.on('agent/pre-step', (decision, next) => {
        try {
          processMessages(state, decision?.messages || [], Date.now())
          saveState()
          recordDeepIfPeak(ctx).catch(() => {})
        } catch {
          /* 自动提取失败不影响主流程 */
        }
        return typeof next === 'function' ? next() : undefined
      }), 'endocrine: auto events')

      ctx.effect(() => ctx.on('tools/result', (exec, result) => {
        try {
          if (result?.error || result?.isError || result?.ok === false) {
            const toolName = exec?.tool?.name || exec?.name || exec?.toolName || '工具'
            processToolError(state, toolName, Date.now())
            saveState()
          }
        } catch {
          /* 自动提取失败不影响主流程 */
        }
      }), 'endocrine: tool events')
    }

    ctx.tools.register(defineTool({
      name: 'feel',
      description: [
        '记录一次情感事件。kind 用：insult / praise / reveal_sarcasm / comfort / compliance / apology / idea / failure / recognition；',
        '兼容旧事件：repeat、novel、blocked、vent、blame、sad、reframe、satisfied、relief、praised、gift、expect、observed、curious、understood、tired、forced、news、afraid、anxious。',
        'insult 需 malicious=true/false；praise 用 sincerity=sincere/flattery/sarcasm；apology 用 sincerity=sincere/incoherent/arrogant；',
        'target 写对象，targetType=person/object/topic/self；severity/harshness/mistakeSeverity/complexity/intensity 为 0–100；',
        'idea 用 difficulty、source=self/other、helper；failure 用 taskRelated、expectationGap、control；recognition 用 recognized。',
        '不要在正常流程里频繁调用；没有事件就不记。',
      ].join(' '),
      parameters: {
        kind: { type: 'string', required: true, description: '事件类型' },
        target: { type: 'string', description: '对象/人物/话题' },
        targetType: { type: 'string', enum: ['person', 'object', 'topic', 'self'], description: '对象类型' },
        intensity: { type: 'number', description: '强度 0–100' },
        malicious: { type: 'boolean', description: 'insult：是否恶意' },
        severity: { type: 'number', description: 'insult：被骂强度 0–100' },
        harshness: { type: 'number', description: 'insult：用词恶劣度 0–100' },
        mistakeSeverity: { type: 'number', description: 'insult：实际错误严重度 0–100' },
        complexity: { type: 'number', description: 'insult/反讽：事件复杂度 0–100' },
        intent: { type: 'string', enum: ['intentional', 'negligent', 'accidental'], description: 'insult：意图' },
        sincerity: { type: 'string', description: 'praise：sincere/flattery/sarcasm；apology：sincere/incoherent/arrogant' },
        detected: { type: 'boolean', description: 'praise：反讽是否当场识破' },
        sharpness: { type: 'number', description: 'praise 反讽：尖锐度 0–100' },
        compensation: { type: 'boolean', description: 'apology：是否主动补偿' },
        difficulty: { type: 'number', description: 'idea：难度 0–100' },
        source: { type: 'string', enum: ['self', 'other'], description: 'idea：自己想通/别人引导' },
        helper: { type: 'string', description: 'idea：帮助者' },
        taskRelated: { type: 'boolean', description: 'failure：是否与任务相关；闲聊 false' },
        userError: { type: 'boolean', description: 'failure：这次是否是用户那边出错' },
        expectationGap: { type: 'number', description: 'failure：预期差距 0–100' },
        control: { type: 'number', description: 'failure：可控性 0–100' },
        recognized: { type: 'boolean', description: 'recognition：是否被认可' },
        gap: { type: 'number', description: 'curious：落差 0–1' },
        closure: { type: 'number', description: 'curious：可闭合性 0–1' },
        note: { type: 'string', description: '一句话原因' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const kind = String(args.kind || '')
        if (!KINDS.includes(kind)) return `未知事件类型 "${kind}"，可用：${KINDS.join(' / ')}`
        if (kind === 'insult' && typeof args.malicious !== 'boolean') {
          return 'insult 需要明确 malicious=true（恶意）或 false（无恶意）。'
        }
        const handled = applyEvent(state, {
          kind,
          target: args.target,
          targetType: args.targetType,
          intensity: args.intensity,
          malicious: args.malicious,
          severity: args.severity,
          harshness: args.harshness,
          mistakeSeverity: args.mistakeSeverity,
          complexity: args.complexity,
          intent: args.intent,
          sincerity: args.sincerity,
          detected: args.detected,
          sharpness: args.sharpness,
          compensation: args.compensation,
          difficulty: args.difficulty,
          source: args.source,
          helper: args.helper,
          taskRelated: args.taskRelated,
          userError: args.userError,
          expectationGap: args.expectationGap,
          control: args.control,
          recognized: args.recognized,
          gap: args.gap,
          closure: args.closure,
          note: args.note,
        })
        if (!handled) return `事件 ${kind} 没有产生状态变化。`
        saveState()
        await recordDeepIfPeak(ctx)
        return `已记录 ${kind} · ${summary(snapshot(state))}`
      },
    }))

    ctx.tools.register(defineTool({
      name: 'import_consciousness',
      description: '导入意识文档：把用户拖进来的记忆/意识文件内容分配到人设与性格参数；会覆盖当前值并把来源标记为 import。参数至少给一样。',
      parameters: {
        type: 'object',
        properties: {
          personality: { type: 'object', description: '性格参数补丁，例如 {"lively":{"joyGain":1.1},"tsundere":{"holdTurns":3}}' },
          persona: { type: 'string', description: '可选，一页人设/意识文本（4000 字以内）' },
          source: { type: 'string', description: '可选，来源说明（文件名等）' },
        },
      },
      execute(args) {
        const hasPersonality = args.personality && typeof args.personality === 'object' && !Array.isArray(args.personality)
        const persona = args.persona ? String(args.persona).slice(0, 4000) : ''
        if (!hasPersonality && !persona) return '至少需要 personality 或 persona 之一。'
        const before = personaSnapshot()
        if (hasPersonality) state.personality = mergePersonality(state.personality, args.personality)
        if (persona) state.consciousness = persona
        state.personalitySource = 'import'
        if (args.source) state.consciousnessSource = String(args.source).slice(0, 120)
        saveState()
        recordPersonaChange('导入意识文档', before)
        syncPersonaToMemory(ctx).catch(() => {})
        return `已导入意识文档${args.source ? `（${args.source}）` : ''}：性格参数已覆盖，来源 import。`
      },
    }))

    ctx.tools.register(defineTool({
      name: 'emotion_rule',
      description: '情感逻辑网：新增/修改/删除可执行规则（在硬编码结算后叠加）。action=add/list/update/delete；effects 是 [{axis, delta}]，delta -60..60；改完会写逻辑网文档。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'list', 'update', 'delete'] },
          id: { type: 'string', description: 'update/delete 的规则 id' },
          event: { type: 'string', description: '触发事件，如 insult / praise；留空为任意事件' },
          targetType: { type: 'string', enum: ['person', 'object', 'topic', 'self', 'any'], description: '对象范围，默认 any' },
          effects: { type: 'array', items: { type: 'object', properties: { axis: { type: 'string' }, delta: { type: 'number' } } }, description: '状态变化，如 [{"axis":"anger","delta":10}]' },
          conditions: { type: 'object', description: '可选，简单字段匹配，如 {"malicious":true}' },
          note: { type: 'string', description: '一句话说明' },
        },
        required: ['action'],
      },
      execute(args) {
        if (!Array.isArray(state.emotionRules)) state.emotionRules = []
        if (args.action === 'list') {
          if (state.emotionRules.length === 0) return '暂无自定义规则。'
          return state.emotionRules.map((rule) => `- ${rule.id} [${rule.enabled ? '启用' : '停用'}] ${rule.event || '任意事件'} → ${(rule.effects || []).map((effect) => `${effect.axis}${effect.delta >= 0 ? '+' : ''}${effect.delta}`).join('、')}${rule.note ? `（${rule.note}）` : ''}`).join('\n')
        }
        if (args.action === 'delete') {
          const id = String(args.id || '')
          const before = state.emotionRules.length
          state.emotionRules = state.emotionRules.filter((rule) => rule.id !== id)
          saveState()
          writeEmotionLogicDoc()
          return before === state.emotionRules.length ? `找不到规则 ${id}` : `已删除规则 ${id}`
        }
        if (args.action === 'update') {
          const rule = state.emotionRules.find((item) => item.id === String(args.id || ''))
          if (!rule) return `找不到规则 ${args.id}`
          const next = normalizeEmotionRule({ ...rule, ...args, id: rule.id, source: rule.source })
          if (!next) return '规则不合法：effects 不能为空。'
          Object.assign(rule, next)
          saveState()
          writeEmotionLogicDoc()
          return `已更新规则 ${rule.id}`
        }
        const rule = normalizeEmotionRule({ ...args, source: 'agent' })
        if (!rule) return '规则不合法：effects 不能为空，delta 需在 -60..60。'
        state.emotionRules.push(rule)
        saveState()
        writeEmotionLogicDoc()
        return `已新增规则 ${rule.id}：${rule.event || '任意事件'} → ${rule.effects.map((effect) => `${effect.axis}${effect.delta >= 0 ? '+' : ''}${effect.delta}`).join('、')}`
      },
    }))

    ctx.tools.register(defineTool({
      name: 'emotion_logic_doc',
      description: '情感逻辑网文档：开启/关闭自动生成「逻辑网.md」，可指定位置并立即重建。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['on', 'off', 'status', 'regenerate', 'path'] },
          path: { type: 'string', description: 'action=path 时设置文档位置（文件或目录）' },
        },
        required: ['action'],
      },
      execute(args) {
        if (args.action === 'status') {
          return `逻辑网文档：${state.logicDocEnabled ? '开' : '关'} · ${logicDocTarget()}`
        }
        if (args.action === 'on' || args.action === 'off') {
          state.logicDocEnabled = args.action === 'on'
          saveState()
          const result = writeEmotionLogicDoc()
          return `${state.logicDocEnabled ? '已开启' : '已关闭'}逻辑网文档${result.path ? `：${result.path}` : ''}`
        }
        if (args.action === 'path') {
          state.logicDocPath = String(args.path || '').trim()
          saveState()
          const result = writeEmotionLogicDoc()
          return `逻辑网文档位置：${logicDocTarget()}${result.ok ? '' : `（写入失败：${result.error}）`}`
        }
        const result = writeEmotionLogicDoc()
        return result.ok ? `已重建逻辑网文档：${result.path || logicDocTarget()}` : `重建失败：${result.error}`
      },
    }))

    ctx.tools.register(defineTool({
      name: 'persona_history',
      description: '人格变动记录：查看历史变更、按 id 回滚到某次变更前。action=list/show/rollback。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'show', 'rollback'] },
          id: { type: 'string', description: 'show/rollback 的记录 id（PH_xxxx）' },
        },
        required: ['action'],
      },
      execute(args) {
        if (!Array.isArray(state.personaHistory)) state.personaHistory = []
        if (args.action === 'list') {
          if (state.personaHistory.length === 0) return '暂无人格变动记录。'
          return [...state.personaHistory].reverse().map((record) => `- ${record.id} ${formatTime(record.at)} ${record.reason || '变更'}（来源 ${record.after?.personalitySource || '-'}）`).join('\n')
        }
        const record = state.personaHistory.find((item) => item.id === String(args.id || ''))
        if (!record) return `找不到记录 ${args.id}`
        if (args.action === 'show') {
          return JSON.stringify({ id: record.id, at: record.at, reason: record.reason, before: record.before, after: record.after }, null, 2).slice(0, 3000)
        }
        if (!record.before) return '这条记录没有可回滚的变更前快照。'
        const before = personaSnapshot()
        restorePersonaSnapshot(record.before)
        recordPersonaChange(`回滚到 ${record.id}`, before)
        syncPersonaToMemory(ctx).catch(() => {})
        return `已回滚到 ${record.id} 变更前的状态。`
      },
    }))

    ctx.tools.register(defineTool({
      name: 'gate',
      description: [
        '同伴模式的工作门：当情绪允许拒绝时使用。action=negotiate 先协商 / rephrase 换一种输出 / refuse 拒绝并说明原因 / override 用户坚持后照做。',
        '仅当同伴模式开启且情绪/关系/重复压力达到阈值时才能 negotiate/rephrase/refuse；安全、紧急、不可逆、关键任务必须直接执行，不要调用。',
        '调用后关系账会被扣分（拒绝 -6，协商 -3，换法 -2，override -2），并写入审计。',
      ].join(' '),
      parameters: {
        action: { type: 'string', enum: ['negotiate', 'rephrase', 'refuse', 'override'], required: true, description: '协商 / 换法 / 拒绝 / 用户坚持后照做' },
        reason: { type: 'string', description: '必须给出原因（override 可省略）' },
        task: { type: 'string', description: '当前任务的一句话描述' },
        target: { type: 'string', description: '对象，默认用户' },
        safety: { type: 'boolean', description: '是否安全/紧急/关键任务（true 强制绕过）' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const result = gateAction(state, args)
        saveState()
        return result.message
      },
    }))

    ctx.effect(() => {
      const dispose = ctx.webServer.register({
        kind: 'exact',
        path: '/emotion-sim',
        handler: async (req, res) => {
          const reply = (status, body) => {
            try {
              res.writeHead(status, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
              })
              res.end(JSON.stringify(body))
            } catch {
              /* 连接可能已关闭 */
            }
          }
          try {
            if (req.method === 'POST') {
              let raw = ''
              for await (const chunk of req) raw += chunk
              const payload = raw ? JSON.parse(raw) : {}
              const action = payload && payload.action
              if (action === 'reset') {
                state = createState(Date.now())
                state.jitter = true
                saveState()
                return reply(200, { ok: true, state: withWill(snapshot(state)) })
              }
              if (action === 'config') {
                const before = personaSnapshot()
                state.personality = mergePersonality(state.personality, payload.config || {})
                if (payload.deepThreshold !== undefined) {
                  const value = Number(payload.deepThreshold)
                  if (Number.isFinite(value)) state.deepThreshold = Math.min(100, Math.max(0, value))
                }
                saveState()
                recordPersonaChange('调整性格参数', before)
                return reply(200, { ok: true, state: withWill(snapshot(state)) })
              }
              if (action === 'companion') {
                if (!setCompanionMode(state, String(payload.mode || 'off'))) {
                  return reply(400, { ok: false, error: 'unknown mode' })
                }
                saveState()
                return reply(200, { ok: true, state: withWill(snapshot(state)) })
              }

              if (action === 'logic_doc') {
                state.logicDocEnabled = Boolean(payload.enabled)
                saveState()
                writeEmotionLogicDoc()
                return reply(200, { ok: true, state: withWill(snapshot(state)) })
              }
              if (action === 'reset_personality') {
                const before = personaSnapshot()
                const extras = {
                  emotionRules: state.emotionRules,
                  logicDocEnabled: state.logicDocEnabled,
                  logicDocPath: state.logicDocPath,
                  personaHistory: state.personaHistory,
                  personaHistoryPath: state.personaHistoryPath,
                }
                state = createState(Date.now())
                Object.assign(state, extras)
                state.jitter = true
                const result = await adjustPersonalityFromWill(ctx)
                if (result) {
                  if (result.personality) state.personality = mergePersonality(state.personality, result.personality)
                  if (result.deepThreshold) state.willDeepThreshold = result.deepThreshold
                  state.personalitySource = 'self-will'
                }
                saveState()
                recordPersonaChange('重置人设', before)
                await syncPersonaToMemory(ctx)
                return reply(200, { ok: true, state: withWill(snapshot(state)), source: state.personalitySource })
              }
              if (action === 'rebuild_persona') {
                const entries = loadWillEntries()
                if (entries.length === 0) {
                  return reply(400, { ok: false, error: '需要 dsh-will 且至少一条有效约束' })
                }
                const before = personaSnapshot()
                setPersonaOverride(state, personaFromWill(entries, payload.name))
                saveState()
                recordPersonaChange('人设重构', before)
                await syncPersonaToMemory(ctx)
                return reply(200, { ok: true, state: withWill(snapshot(state)) })
              }
              if (action === 'restore_persona') {
                const before = personaSnapshot()
                restorePersona(state)
                saveState()
                recordPersonaChange('恢复预设人设', before)
                await syncPersonaToMemory(ctx)
                return reply(200, { ok: true, state: withWill(snapshot(state)) })
              }

              const target = payload.target || state.last?.target || '当前对象'
              const presets = buildPresets(state, target)
              const preset = presets[action]
              if (preset) {
                applyEvent(state, preset)
                saveState()
                await recordDeepIfPeak(ctx)
                return reply(200, { ok: true, state: withWill(snapshot(state)) })
              }
              return reply(400, { ok: false, error: 'unknown action' })
            }
            decayTo(state, Date.now())
            return reply(200, { ok: true, state: withWill(snapshot(state)) })
          } catch (error) {
            return reply(200, { ok: false, error: String(error && error.message ? error.message : error) })
          }
        },
      })
      return () => dispose()
    }, 'endocrine: state route')

    ctx.effect(() => {
      const timer = setTimeout(() => {
        if (state.personalitySource === 'import' || state.personalitySource === 'self-will') return
        adjustPersonalityFromWill(ctx).then((result) => {
          if (!result) return
          const before = personaSnapshot()
          if (result.personality) state.personality = mergePersonality(state.personality, result.personality)
          if (result.deepThreshold) state.willDeepThreshold = result.deepThreshold
          state.personalitySource = 'self-will'
          saveState()
          recordPersonaChange('初始化由自我意志改写', before)
        }).catch(() => {})
      }, 1500)
      const syncTimer = setTimeout(() => {
        syncPersonaToMemory(ctx).catch(() => {})
      }, 2200)
      return () => {
        clearTimeout(timer)
        clearTimeout(syncTimer)
      }
    }, 'endocrine: will adjust on init')
  } catch (error) {
    ctx.logger?.warn?.(`endocrine: 初始化失败 ${String(error && error.message ? error.message : error)}`)
  }
}
