// 她的状态：读云端的 state_core / 夜间任务 / 最近消息，画在 dsh-go 原生界面里。
import { execFile } from 'node:child_process'

export const name = 'local-her-panel'

const CACHE = new Map()

function sh(what, ttl) {
  const hit = CACHE.get(what)
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.data)
  return new Promise((resolve) => {
    execFile(
      'ssh',
      ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', 'tencent',
        `python3 /home/ubuntu/her_status.py ${what}`],
      { timeout: 15000, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err) return resolve(null)
        try {
          const data = JSON.parse(String(stdout))
          CACHE.set(what, { at: Date.now(), data })
          resolve(data)
        } catch {
          resolve(null)
        }
      },
    )
  })
}

function angerLine(list) {
  if (!Array.isArray(list) || list.length === 0) return ''
  return '在生气：' + list.map((a) => `${a.who}（${a.why || '没说清'}）`).join('；')
}

export function apply(ctx) {
  ctx.inject(['dshGo'], (ctx) => {
    ctx.dshGo.strip('mood', (scope, emit) => {
      let alive = true
      const tick = async () => {
        const d = await sh('state', 60_000)
        if (!alive) return
        if (!d) {
          emit({ text: '她的状态：连不上', tone: 'warn' })
          return
        }
        const angry = Array.isArray(d.anger) && d.anger.length > 0
        const text = `心情 ${d.mood} · 精力 ${d.energy}${angry ? ' · 在生气' : ''}`
        emit({ text: text.slice(0, 24), tone: angry ? 'warn' : undefined })
      }
      tick()
      const timer = setInterval(tick, 120_000)
      return () => {
        alive = false
        clearInterval(timer)
      }
    })

    ctx.dshGo.panel('state', {
      view: () => ({
        v: 2,
        type: 'stack',
        title: '她此刻',
        children: [
          {
            type: 'row',
            children: [
              { type: 'metric', label: '心情', value: { $: 'data.mood' } },
              { type: 'metric', label: '精力', value: { $: 'data.energy' } },
            ],
          },
          { type: 'text', text: { $: 'data.life' } },
          { type: 'callout', text: { $: 'data.anger' }, tone: { $: 'data.angerTone' } },
          { type: 'text', text: '待跟进', tone: 'muted' },
          { type: 'list', items: { $: 'data.followups' } },
          { type: 'text', text: { $: 'data.updated' }, tone: 'muted' },
        ],
      }),
      data: async (scope, emit) => {
        const d = await sh('state', 30_000)
        if (!d) {
          emit({
            mood: '—',
            energy: '—',
            life: '连不上云端，检查隧道或引擎',
            anger: '未知',
            angerTone: 'warn',
            followups: [],
            updated: '',
          })
          return
        }
        const angry = angerLine(d.anger)
        emit({
          mood: d.mood || '平静',
          energy: String(d.energy ?? '—'),
          life: d.life || '（今天还没记日常）',
          anger: angry || '没有在生气',
          angerTone: angry ? 'warn' : 'good',
          followups: (d.followups || []).map((f) => ({
            title: String(f.what || ''),
            trailing: String(f.due || ''),
          })),
          updated: d.updated ? `状态更新于 ${d.updated}` : '',
        })
      },
      actions: {},
    })

    ctx.dshGo.panel('night', {
      view: () => ({
        v: 2,
        type: 'stack',
        title: '夜间任务',
        children: [
          { type: 'text', text: '最近一次复盘', tone: 'muted' },
          { type: 'text', text: { $: 'data.review' } },
          { type: 'text', text: '被纠正过的（最近 7 天）', tone: 'muted' },
          { type: 'list', items: { $: 'data.corrections' } },
          { type: 'text', text: { $: 'data.dedupe' }, tone: 'muted' },
        ],
      }),
      data: async (scope, emit) => {
        const d = await sh('night', 60_000)
        if (!d) {
          emit({ review: '连不上云端', corrections: [], dedupe: '' })
          return
        }
        emit({
          review: d.review || '还没有夜间记录（每晚 23:50 跑一次）',
          corrections: (d.corrections || []).map((c) => ({
            title: String(c.point || ''),
            subtitle: String(c.right || ''),
            trailing: String(c.date || ''),
          })),
          dedupe: d.dedupe ? `去重：${d.dedupe}` : '',
        })
      },
      actions: {},
    })

    ctx.dshGo.panel('chat', {
      view: () => ({
        v: 2,
        type: 'stack',
        title: '最近消息',
        children: [{ type: 'list', items: { $: 'data.items' } }],
      }),
      data: async (scope, emit) => {
        const rows = await sh('chat', 60_000)
        if (!rows) {
          emit({ items: [{ title: '连不上云端', subtitle: '检查隧道或引擎' }] })
          return
        }
        emit({
          items: rows.map((r) => ({
            title: String(r.text || ''),
            subtitle: String(r.who || ''),
            trailing: String(r.at || ''),
          })),
        })
      },
      actions: {},
    })
  })
}
