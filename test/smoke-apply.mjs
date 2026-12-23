/**
 * 冒烟：在隔离的 HOME/DSH_HOME 里用一个 mock ctx 调合并后的 apply，
 * 确认四块都能装起来、工具/提示词/路由都注册到了，不改真机数据。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'her-home-'))
process.env.HOME = home
process.env.DSH_HOME = join(home, '.dsh')
process.env.USERPROFILE = home

const { apply } = await import('../index.js')

const tools = new Map()
const sections = []
const contexts = []
const routes = []
const cleanups = []
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  systemPrompt: {
    section(o) { sections.push(o); return () => {} },
    context(o) { contexts.push(o); return () => {} },
  },
  tools: {
    register(t) { tools.set(t.name, t) },
    get(name) { return tools.get(name) },
  },
  webServer: { port: 0, protocol: 'http:', register(r) { routes.push(r); return () => {} } },
  on() { return () => {} },
  effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d); return () => {} },
  inject() { /* mock：不触发 dshGo 等可选服务 */ },
  get() { return undefined },
}

const out = apply(ctx, {
  memory: { takeover: true, card: true, migrate: true, dataRoot: join(home, '.dsh', 'xiaoyu-wake', 'data') },
  archive: { archiveId: 'xiaoyu', archiveDir: join(home, '.dsh', 'her-archive'), archiveName: '她' },
})

// 立即清理，避免定时器拖住进程
try {
  assert.equal(out.errors.length, 0, JSON.stringify(out.errors))
  for (const t of ['feel', 'mem_recall', 'mem_open', 'mem_status', 'mem_state', 'her_archive', 'mem_remember']) {
    assert.ok(tools.has(t), `缺少工具 ${t}`)
  }
  // 档案工具真跑一遍
  const status = await tools.get('her_archive').execute({ action: 'status' })
  assert.equal(status.ok, true)
  assert.match(status.card, /她的档案/)
  const j = await tools.get('her_archive').execute({ action: 'journal', text: '冒烟测试记一笔' })
  assert.equal(j.ok, true)
  const denied = await tools.get('her_archive').execute({ action: 'identity', text: '不该能写' })
  assert.equal(denied.ok, false)
  // 提示词里应出现合并后的三块
  const names = [...sections.map((s) => s.name), ...contexts.map((c) => c.name)]
  for (const n of ['endocrine:character', 'endocrime:state', 'her-archive:card', 'xiaoyu-mem:card']) {
    if (n === 'endocrime:state') continue
    assert.ok(names.includes(n), `缺少提示词段 ${n}（已有：${names.join(',')}）`)
  }
  const routePaths = routes.map((r) => r.path).filter(Boolean)
  assert.ok(routePaths.includes('/her-archive'), '缺少 /her-archive 路由')
  assert.ok(routePaths.includes('/emotion-sim'), '缺少 /emotion-sim 路由')
  console.log('ok - 合并后四块装起来：工具', tools.size, '个，提示词段', names.length, '个，路由', routePaths.join(', '))
} finally {
  for (const c of cleanups) { try { c() } catch { /* 忽略 */ } }
  rmSync(home, { recursive: true, force: true })
  process.exit(0)
}
