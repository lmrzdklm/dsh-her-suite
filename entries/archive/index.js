/**
 * dsh-her-archive —— 她的档案层（学自 Alforiack 1.0，落到我们自己的情绪/记忆插件之上）。
 *
 * 做四件事：
 *  - 把「她是谁、相信什么、在等什么、最近记下什么、此刻状态」收成一份卡，注入提示词；
 *  - 写入口统一走权限与封存校验（角色能写日记/提信念，身份与价值观封存后只能主人改）；
 *  - 判断与状态分离：judge 只交「推力」，判不出来只衰减并留痕，不编情绪；
 *  - 白板迁移：空档案 + 迁移指引，角色自己写回来，写完由主人封存。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  createBlankArchive, judgeAndApply, loadArchive, renderCard, sealArchive, verifySeal,
  writeArchive, listArchives, archiveDir, decideBelief, closeExpectation,
} from '../../lib/archive-core.mjs'

export const name = 'dsh-her-archive'
export const inject = ['systemPrompt', 'tools', 'webServer']

const TEXT = (t) => [{ type: 'text', text: t }]
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DEFAULT_BASE = join(DSH_HOME, 'her-archive')
const DEFAULT_ID = 'xiaoyu'

function log(entry) {
  try {
    const dir = join(DSH_HOME, 'her-archive')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'doctor.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', { flag: 'a' })
  } catch { /* 记日志失败不影响主流程 */ }
}

/** 读外部状态：情绪引擎读数 + 记忆库规模（只读，失败就当没有）。 */
export function readExternal() {
  const ext = {}
  try {
    const f = join(DSH_HOME, 'endocrine', 'state.json')
    if (existsSync(f)) {
      const s = JSON.parse(readFileSync(f, 'utf8'))
      const parts = []
      if (typeof s.mood === 'number') parts.push(`心情${Math.round(s.mood)}`)
      if (typeof s.energy === 'number') parts.push(`精力${Math.round(s.energy)}`)
      if (typeof s.anger === 'number') parts.push(`生气${Math.round(s.anger)}`)
      if (typeof s.anxiety === 'number') parts.push(`不安${Math.round(s.anxiety)}`)
      if (typeof s.curiosity === 'number') parts.push(`好奇${Math.round(s.curiosity)}`)
      if (parts.length) ext.emotion = parts.join(' ') + (s.mode ? `（${s.mode === 'work' ? '工作' : '闲聊'}模式）` : '')
    }
  } catch { /* 忽略 */ }
  try {
    const dir = join(DSH_HOME, 'xiaoyu-wake')
    let anchors = 0
    try { anchors = readdirSync(join(dir, 'anchors')).length } catch { /* 忽略 */ }
    let events = 0
    try {
      const files = readdirSync(join(dir, 'data', 'events')).filter((f) => f.endsWith('.jsonl')).sort()
      if (files.length) events = readFileSync(join(dir, 'data', 'events', files[files.length - 1]), 'utf8').split('\n').filter(Boolean).length
    } catch { /* 忽略 */ }
    if (anchors || events) ext.memory = `锚点${anchors}条${events ? `，今天事件${events}条` : ''}`
  } catch { /* 忽略 */ }
  return ext
}

export function apply(ctx, config = {}) {
  const base = config.archiveDir || DEFAULT_BASE
  const archiveId = config.archiveId || DEFAULT_ID
  const shadow = Boolean(config.shadow)
  mkdirSync(base, { recursive: true })

  if (!loadArchive(base, archiveId)) {
    try { createBlankArchive(base, archiveId, { name: config.archiveName || '她' }) } catch (err) { log({ why: 'init-err', err: String(err && err.message || err) }) }
  }

  // 1) 档案卡注入：把身份/信念/期待/近况/状态合成一段上下文
  try {
    ctx.systemPrompt.context({
      name: 'her-archive:card',
      order: 310,
      interpolate: false,
      text: (cardCtx) => {
        try {
          // 子代理会话不注入私人档案
          const origin = cardCtx && cardCtx.agent && cardCtx.agent.session && cardCtx.agent.session.header && cardCtx.agent.session.header.origin
          const depth = cardCtx && cardCtx.agent && cardCtx.agent.session && cardCtx.agent.session.header && cardCtx.agent.session.header.delegationDepth
          if (origin === 'subagent' || Number(depth) > 0) return ''
          const ext = readExternal()
          const card = renderCard(base, archiveId, { external: ext })
          // 状态总线：每次注入顺手落一份统一快照，情绪/记忆/档案在同一份文件里对齐
          try {
            mkdirSync(join(archiveDir(base, archiveId), 'state'), { recursive: true })
            writeFileSync(join(archiveDir(base, archiveId), 'state', 'snapshot.json'), JSON.stringify({
              at: new Date().toISOString(), archiveId, external: ext,
              dynamics: (loadArchive(base, archiveId) || {}).dynamics,
              seal: verifySeal(base, archiveId),
            }, null, 2), 'utf8')
            // 影子模式（学自状态总线影子层）：只记会注入什么，不改提示词
            if (shadow) {
              mkdirSync(join(DSH_HOME, 'her-archive'), { recursive: true })
              writeFileSync(join(DSH_HOME, 'her-archive', 'shadow.jsonl'), JSON.stringify({ at: new Date().toISOString(), archiveId, card }) + '\n', { flag: 'a' })
              return ''
            }
          } catch { /* 忽略 */ }
          return card
        } catch { return '' }
      },
    })
  } catch (err) { log({ why: 'prompt-err', err: String(err && err.message || err) }) }

  // 2) 角色可用工具（写入只走 role 权限：日记 / 信念 / 期待 / 判断留痕 / 看档案）
  try {
    ctx.tools?.register({
      name: 'her_archive',
      description: '她的档案：看档案（status）、记日记（journal）、提一条信念（belief）、记一条期待（expectation）、给一句话的情绪判断留痕（judge）。身份与价值观只能由主人改/封存。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'status | journal | belief | expectation | judge' },
          text: { type: 'string', description: '要写的文字（journal/belief/expectation）' },
          id: { type: 'string', description: '更新已有信念时的 id' },
          confidence: { type: 'number', description: '信念把握 0–1（belief）' },
          horizon: { type: 'string', description: '期待的时间范围（expectation）' },
          expectationId: { type: 'string', description: '要关掉的期待 id（close-expectation）' },
          reality: { type: 'string', description: '现实层：fact / speech / hypothesis / fiction（默认角色写信念记 hypothesis、日记记 speech）' },
          evidence: { type: 'string', description: '证据出处（有证据角色才能记 fact）' },
          topics: { type: 'array', items: { type: 'string' }, description: '主题坐标，不传会自动按关键词归类' },
          cue: { type: 'string', description: 'status 时只看这条话题相关的档案；对不上会明说不知道' },
          pushes: { type: 'object', description: '情绪推力，如 {"mood":12,"anger":-5}（judge）' },
          input: { type: 'string', description: 'judge 针对的那句话/事件' },
          error: { type: 'string', description: 'judge 失败原因（留痕用）' },
        },
        required: ['action'],
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render(_a, v) {
          if (!v || v.ok === false) return TEXT(`档案操作失败：${(v && v.error) || (v && v.reason) || '未知'}`)
          if (v.card) return TEXT(v.card)
          if (v.action === 'judge') return TEXT(v.applied ? `已记下推力：${JSON.stringify(v.applied)}` : '这次判断没成，已记一条失败留痕，状态只回落')
          return TEXT(`已记下（${v.layer || v.action}）`)
        },
      },
      async execute(args) {
        try {
          const action = String(args && args.action || '').trim()
          if (action === 'status') {
            const card = renderCard(base, archiveId, { external: readExternal(), cue: args.cue })
            return { ok: true, card, seal: verifySeal(base, archiveId) }
          }
          const meta = { reality: args.reality, evidence: args.evidence, topics: args.topics }
          if (action === 'journal') return writeArchive(base, archiveId, { actor: 'role', layer: 'journal', data: { ...meta, text: args.text, kind: args.kind } })
          if (action === 'belief') return writeArchive(base, archiveId, { actor: 'role', layer: 'belief', data: { ...meta, id: args.id, text: args.text, confidence: args.confidence } })
          if (action === 'expectation') return writeArchive(base, archiveId, { actor: 'role', layer: 'expectation', data: { ...meta, text: args.text, horizon: args.horizon } })
          if (action === 'close-expectation') return closeExpectation(base, archiveId, { expectationId: args.expectationId, actor: 'role' })
          if (action === 'judge') {
            if (args.error) return { ...judgeAndApply(base, archiveId, { input: args.input, error: args.error }), action }
            if (!args.pushes || typeof args.pushes !== 'object') return { ok: false, error: 'judge 要么给 pushes，要么给 error' }
            return { ...judgeAndApply(base, archiveId, { input: args.input, result: { pushes: args.pushes } }), action }
          }
          return { ok: false, error: `未知 action：${action}` }
        } catch (err) {
          log({ why: 'tool-err', action: args && args.action, err: String(err && err.message || err) })
          return { ok: false, error: String(err && err.message || err) }
        }
      },
    })
  } catch (err) { log({ why: 'tool-register-err', err: String(err && err.message || err) }) }

  // 3) 主人通道（本机 HTTP）：身份/价值观、封存、校验、建白板档案
  try {
    if (ctx.webServer && typeof ctx.webServer.register === 'function') {
      ctx.effect(() => ctx.webServer.register({
        kind: 'exact',
        path: '/her-archive',
        handler: async (req, res) => {
          const reply = (status, body) => {
            try {
              res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
              res.end(JSON.stringify(body))
            } catch { /* 忽略 */ }
          }
          try {
            if (req.method === 'GET') {
              return reply(200, { ok: true, file: join(archiveDir(base, archiveId), 'archive.json'), card: renderCard(base, archiveId, { external: readExternal() }), seal: verifySeal(base, archiveId) })
            }
            let raw = ''
            for await (const chunk of req) raw += chunk
            const payload = raw ? JSON.parse(raw) : {}
            const action = payload && payload.action
            if (action === 'identity') return reply(200, writeArchive(base, archiveId, { actor: 'owner', layer: 'identity', data: { text: payload.text } }))
            if (action === 'value') return reply(200, writeArchive(base, archiveId, { actor: 'owner', layer: 'value', data: { text: payload.text } }))
            if (action === 'seal') return reply(200, sealArchive(base, archiveId, { actor: 'owner' }))
            if (action === 'confirm-belief') return reply(200, decideBelief(base, archiveId, { beliefId: payload.id, decision: 'confirm', actor: 'owner' }))
            if (action === 'reject-belief') return reply(200, decideBelief(base, archiveId, { beliefId: payload.id, decision: 'reject', actor: 'owner' }))
            if (action === 'close-expectation') return reply(200, closeExpectation(base, archiveId, { expectationId: payload.id, actor: 'owner' }))
            if (action === 'verify') return reply(200, verifySeal(base, archiveId))
            if (action === 'list') return reply(200, { ok: true, archives: listArchives(base) })
            if (action === 'blank') {
              const id = String(payload.id || archiveId)
              if (loadArchive(base, id)) return reply(409, { ok: false, error: '档案已存在' })
              return reply(200, { ok: true, archive: createBlankArchive(base, id, { name: payload.name }) })
            }
            return reply(400, { ok: false, error: `未知 action：${action}` })
          } catch (err) {
            return reply(500, { ok: false, error: String(err && err.message || err) })
          }
        },
      }), 'her-archive: routes')
    }
  } catch (err) { log({ why: 'route-err', err: String(err && err.message || err) }) }

  return { base, archiveId }
}
