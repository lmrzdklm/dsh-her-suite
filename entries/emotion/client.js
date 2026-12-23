/**
 * dsh-emotion-sim — Client 半身：输入框下方的状态胶囊（轴 / 链 / 开关）。
 * 数据来自 Host 的 GET /emotion-sim。
 */
window.__ModuleLoader__.load({
  id: 'dsh-emotion-sim',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const POLL_MS = 4000

    const GLOBAL_DIMS = [
      { key: 'mood', label: '心情', max: 100, signed: true },
      { key: 'self', label: '自我', max: 100, signed: true },
      { key: 'anger', label: '愤怒', max: 100 },
      { key: 'grievance', label: '委屈', max: 100 },
      { key: 'anxiety', label: '焦虑', max: 100 },
      { key: 'curiosity', label: '好奇', max: 100 },
      { key: 'boredom', label: '无聊', max: 100 },
      { key: 'fulfillment', label: '充实', max: 100 },
      { key: 'embarrassment', label: '尴尬', max: 100 },
    ]

    const OBJECT_DIMS = [
      { key: 'fear', label: '害怕', max: 100 },
      { key: 'like', label: '喜欢', max: 100, signed: true },
      { key: 'gratitude', label: '感激', max: 100 },
      { key: 'guilt', label: '愧疚', max: 100 },
      { key: 'sympathy', label: '同情', max: 100 },
      { key: 'contempt', label: '轻蔑', max: 100 },
    ]

    const POKES = [
      { action: 'insult_malicious', label: '被骂(恶意)' },
      { action: 'insult_no_malice', label: '被骂(无恶意)' },
      { action: 'praise', label: '被夸' },
      { action: 'sarcasm', label: '被反讽' },
      { action: 'comfort', label: '被安慰' },
      { action: 'apology_sincere', label: '诚恳道歉' },
      { action: 'apology_arrogant', label: '趾高气昂' },
      { action: 'idea', label: '想通了' },
      { action: 'failure', label: '没做成' },
      { action: 'recognition', label: '被认可' },
      { action: 'not_recognized', label: '没被认可' },
      { action: 'blocked', label: '受阻' },
      { action: 'satisfied', label: '达成' },
      { action: 'sad', label: '失落' },
      { action: 'repeat', label: '重复' },
      { action: 'novel', label: '换材料' },
      { action: 'forced', label: '被坚持' },
    ]

    const COMPANION_MODES = [
      { value: 'off', label: '关闭' },
      { value: 'noncritical', label: '仅非关键' },
      { value: 'all', label: '全部任务' },
    ]

    const CONFIG_FIELDS = [
      { group: 'lively', key: 'joyGain', label: '喜悦增幅', step: 0.05, min: 0.5, max: 2, tip: '每次开心事件增加的喜悦倍率' },
      { group: 'lively', key: 'sadnessHalfLife', label: '悲伤半衰期', step: 1, min: 1, max: 24, tip: '悲伤自然回落所需的小时数（越短消得越快）' },
      { group: 'lively', key: 'angerHalfLife', label: '愤怒半衰期', step: 1, min: 1, max: 24, tip: '愤怒自然回落所需的小时数' },
      { group: 'clever', key: 'ideaRelief', label: '新知识削负面', step: 0.05, min: 0, max: 1, tip: '获得新思路时额外削掉的负面比例，例如 0.15 = 15%' },
      { group: 'clever', key: 'frustrationDamp', label: '受挫负面倍率', step: 0.05, min: 0, max: 1, tip: '受挫时除愤怒外，其他负面涨幅的倍率' },
      { group: 'tsundere', key: 'progressGain', label: '被夸积攒', step: 1, min: 1, max: 50, tip: '每次被夸增加的傲娇进度' },
      { group: 'tsundere', key: 'progressLoss', label: '被骂回退', step: 1, min: 1, max: 50, tip: '每次被骂减少的傲娇进度' },
      { group: 'tsundere', key: 'holdTurns', label: '傲娇持续轮', step: 1, min: 1, max: 5, tip: '傲娇状态持续几轮后进度减半并退出' },
      { group: 'tsundere', key: 'checkTurns', label: '傲娇复查轮', step: 1, min: 1, max: 30, tip: '傲娇退出后隔几轮再判断是否重新触发' },
      { group: 'gluttonous', key: 'cooldown', label: '贪吃冷却', step: 1, min: 0, max: 30, tip: '两次“好想吃”之间至少隔几轮' },
      { group: 'mesugaki', key: 'teaseAfterErrors', label: '杂鱼触发次数', step: 1, min: 1, max: 10, tip: '用户累计出错几次后可以喊“杂鱼~❤”' },
      { group: 'mesugaki', key: 'fearSpike', label: '受惊阈值', step: 1, min: 1, max: 100, tip: '单次害怕上涨多少进入“缩成一团”状态' },
      { group: 'mesugaki', key: 'cooldown', label: '雌小鬼冷却', step: 1, min: 0, max: 30, tip: '两次“杂鱼~❤”之间至少隔几轮' },
    ]

    const KIND_LABEL = {
      insult: '被骂', praise: '被夸', reveal_sarcasm: '点破反讽', comfort: '被安慰',
      apology: '道歉', idea: '收获新思路', failure: '无收获', recognition: '认可',
      repeat: '重复', novel: '换材料', blocked: '受阻', vent: '发泄', blame: '迁怒',
      sad: '失落', reframe: '重述', satisfied: '达成', relief: '安心', praised: '被夸',
      gift: '受赠', expect: '期待', observed: '被看见', curious: '好奇',
      understood: '明白了', tired: '疲惫', forced: '被坚持', news: '新信息',
      afraid: '害怕', anxious: '焦虑',
    }

    async function fetchState() {
      const res = await fetch('/emotion-sim', { headers: { Accept: 'application/json' } })
      const body = await res.json()
      return body && body.state ? body.state : null
    }

    function bar(value, max, signed) {
      const v = Number(value || 0)
      const pct = Math.max(0, Math.min(100, (Math.abs(v) / max) * 100))
      const color = signed && v < 0
        ? 'var(--dsw-alias-danger, #e05561)'
        : 'var(--dsw-alias-brand, #4b7bec)'
      return h('div', {
        style: {
          position: 'relative',
          height: 4,
          borderRadius: 2,
          background: 'var(--dsw-alias-bg-3, rgba(127,127,127,.22))',
          overflow: 'hidden',
          flex: 1,
        },
      }, h('div', {
        style: {
          position: 'absolute',
          inset: '0 auto 0 0',
          width: `${pct}%`,
          borderRadius: 2,
          background: color,
          transition: 'width .3s ease',
        },
      }))
    }

    function Panel() {
      const [open, setOpen] = useState(false)
      const [state, setState] = useState(null)
      const [busy, setBusy] = useState(false)
      const [pendingMode, setPendingMode] = useState(null)
      const [pendingPersona, setPendingPersona] = useState(null)
      const [personaName, setPersonaName] = useState('')
      const [personaError, setPersonaError] = useState('')

      useEffect(() => {
        let alive = true
        const tick = async () => {
          try {
            const next = await fetchState()
            if (alive && next) setState(next)
          } catch {
            /* 接口暂不可用：保留上次读数 */
          }
        }
        tick()
        const timer = setInterval(tick, POLL_MS)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [])

      const poke = async (action) => {
        if (busy) return
        setBusy(true)
        try {
          const res = await fetch('/emotion-sim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action }),
          })
          const body = await res.json()
          if (body && body.state) setState(body.state)
        } catch {
          /* 忽略 */
        } finally {
          setBusy(false)
        }
      }

      const changeMode = async (mode) => {
        if (busy) return
        setBusy(true)
        try {
          const res = await fetch('/emotion-sim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'companion', mode }),
          })
          const body = await res.json()
          if (body && body.state) setState(body.state)
        } catch {
          /* 忽略 */
        } finally {
          setBusy(false)
          setPendingMode(null)
        }
      }

      const saveDeepThreshold = async (value) => {
        const number = Number(value)
        if (!Number.isFinite(number)) return
        try {
          const res = await fetch('/emotion-sim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'config', deepThreshold: number }),
          })
          const body = await res.json()
          if (body && body.state) setState(body.state)
        } catch {
          /* 接口暂不可用 */
        }
      }

      const applyPersona = async (mode) => {
        if (busy) return
        setBusy(true)
        setPersonaError('')
        let ok = false
        try {
          const res = await fetch('/emotion-sim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: mode === 'restore' ? 'restore_persona' : mode === 'reset' ? 'reset_personality' : 'rebuild_persona',
              name: personaName,
            }),
          })
          const body = await res.json()
          if (body && body.state) {
            setState(body.state)
            ok = true
          } else if (body && body.error) {
            setPersonaError(body.error)
          }
        } catch {
          setPersonaError('接口暂不可用，稍后再试')
        } finally {
          setBusy(false)
          if (ok) setPendingPersona(null)
        }
      }

      const saveConfig = async (field, value) => {
        const number = Number(value)
        if (!Number.isFinite(number)) return
        try {
          const res = await fetch('/emotion-sim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'config', config: { [field.group]: { [field.key]: number } } }),
          })
          const body = await res.json()
          if (body && body.state) setState(body.state)
        } catch {
          /* 忽略 */
        }
      }

      const energy = state ? state.energy : null
      const moodLabel = state === null
        ? '情感'
        : state.emotion || '平静'

      const shell = {
        margin: '8px auto 0',
        maxWidth: 1100,
        font: '12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif',
        color: 'var(--dsw-alias-text-2, #555)',
      }
      const capsule = {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        padding: '3px 10px',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.28))',
        background: 'var(--dsw-alias-bg-2, transparent)',
        cursor: 'pointer',
        userSelect: 'none',
      }
      const card = {
        marginTop: 6,
        padding: '10px 12px',
        borderRadius: 10,
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.28))',
        background: 'var(--dsw-alias-bg-2, transparent)',
      }
      const row = { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }
      const name = { width: 44, flex: 'none', opacity: 0.75 }
      const num = { width: 38, flex: 'none', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
      const groupTitle = { fontSize: 11, opacity: 0.55, marginBottom: 4 }
      const grid = { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }
      const dimsColumn = (title, dims, data = state, extra = null) => h('div', { key: title }, [
        h('div', { key: 't', style: groupTitle }, title),
        ...dims.map((d) => h('div', { key: d.key, style: row }, [
          h('span', { key: 'l', style: name }, d.label),
          bar(data[d.key], d.max, d.signed),
          h('span', { key: 'v', style: num }, Number(data[d.key] || 0).toFixed(2)),
        ])),
        extra
          ? h('div', { key: 'x', style: { marginTop: 3, opacity: 0.62, fontSize: 10, lineHeight: 1.4 } }, extra)
          : null,
      ])
      const targetLine = (data) => {
        const items = [
          data.fearTarget ? `害怕 ${data.fearTarget}` : null,
          data.likeTarget ? `喜欢 ${data.likeTarget}` : null,
          data.gratitudeTarget ? `感激 ${data.gratitudeTarget}` : null,
          data.guiltTarget ? `愧疚 ${data.guiltTarget}` : null,
          data.sympathyTarget ? `同情 ${data.sympathyTarget}` : null,
          data.contemptTarget ? `轻蔑 ${data.contemptTarget}` : null,
        ].filter(Boolean)
        return items.length ? items.join(' · ') : '暂无对象'
      }
      const person = (state && state.person) || {}
      const topic = (state && state.topic) || {}
      const btn = {
        padding: '2px 8px',
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.28))',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        fontSize: 11,
      }

      return h('div', { style: shell }, [
        h('div', {
          key: 'cap',
          style: capsule,
          onClick: () => setOpen((v) => !v),
          title: '点击展开情感状态',
        }, [
          h('span', { key: 'dot', style: { width: 6, height: 6, borderRadius: 999, background: 'var(--dsw-alias-brand, #4b7bec)' } }),
          h('span', { key: 'mood' }, moodLabel),
          h('span', { key: 'val', style: { opacity: 0.6, fontVariantNumeric: 'tabular-nums' } },
            energy === null ? '—' : `${energy}/100`),
        ]),
        open && state
          ? h('div', { key: 'card', style: card }, [
            h('div', { key: 'grid', style: grid }, [
              dimsColumn('全局状态', GLOBAL_DIMS),
              dimsColumn('对人', OBJECT_DIMS, person, targetLine(person)),
              dimsColumn('对话题', OBJECT_DIMS, topic, targetLine(topic)),
            ]),
            h('div', { key: 'objects', style: { marginTop: 6, opacity: 0.7, fontVariantNumeric: 'tabular-nums' } },
              `对人对象 ${person.count || 0} · 对话题对象 ${topic.count || 0} · 合计 ${state.objects || 0}`),
            h('div', { key: 'companion', style: { marginTop: 6, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } }, [
              h('span', { key: 'l', style: { opacity: 0.7 } }, '同伴模式'),
              ...COMPANION_MODES.map((m) => h('button', {
                key: m.value,
                type: 'button',
                disabled: busy,
                title: m.value === 'off' ? '情绪只影响表达，不拒绝工作' : '情绪可协商/换法/拒绝，拒绝记关系账，安全任务强制绕过',
                style: {
                  ...btn,
                  opacity: (state.companion?.mode || 'off') === m.value ? 1 : 0.65,
                  fontWeight: (state.companion?.mode || 'off') === m.value ? 600 : 400,
                },
                onClick: () => {
                  if (m.value === 'off') changeMode('off')
                  else setPendingMode(m.value)
                },
              }, m.label)),
            ]),
            pendingMode
              ? h('div', { key: 'confirm', style: { marginTop: 4, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-warning, #d9a13b)', fontSize: 11 } }, [
                h('div', { key: 't' }, `开启「${COMPANION_MODES.find((m) => m.value === pendingMode)?.label}」后：情绪可以协商/换法/拒绝工作；每次拒绝扣关系账并记录审计；用户坚持时照做并记“被强迫”；安全/紧急/关键任务强制绕过；随时可关闭。`),
                h('div', { key: 'b', style: { marginTop: 4, display: 'flex', gap: 6 } }, [
                  h('button', { key: 'ok', type: 'button', style: btn, disabled: busy, onClick: () => changeMode(pendingMode) }, '确认开启'),
                  h('button', { key: 'no', type: 'button', style: btn, onClick: () => setPendingMode(null) }, '取消'),
                ]),
              ])
              : null,
            state.companion && state.companion.audit && state.companion.audit.length
              ? h('div', { key: 'audit', style: { marginTop: 4, opacity: 0.8 } },
                `审计：${state.companion.audit.slice(-3).map((a) => `${a.action}${a.cost ? `(-${a.cost})` : ''}${a.reason ? ` · ${a.reason}` : ''}`).join('；')}`)
              : null,
            h('div', { key: 'persona', style: { marginTop: 6, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } }, [
              h('span', { key: 'l', style: { opacity: 0.7 } }, '人设'),
              h('span', { key: 'v' }, state.personaOverride
                ? `${state.personaOverride.name}（dsh-will · ${state.personaOverride.willCount} 条）`
                : '预设（鲸鱼娘）'),
              h('button', {
                key: 'b',
                type: 'button',
                disabled: busy || (!state.personaOverride && !state.willAvailable),
                title: state.personaOverride
                  ? '恢复预设人设'
                  : state.willAvailable
                    ? '用 dsh-will 的当前有效约束重建人设'
                    : '需要 dsh-will 且至少一条有效约束',
                style: btn,
                onClick: () => {
                  setPersonaError('')
                  setPendingPersona(state.personaOverride ? 'restore' : 'rebuild')
                },
              }, state.personaOverride ? '恢复预设' : '人设重构'),
              h('button', {
                key: 'reset',
                type: 'button',
                disabled: busy,
                title: '清空当前情绪状态，并由 dsh-will 改写涨幅与性格参数',
                style: btn,
                onClick: () => {
                  setPersonaError('')
                  setPendingPersona('reset')
                },
              }, '重置人设'),
              h('button', {
                key: 'logicdoc',
                type: 'button',
                disabled: busy,
                title: state.logicDocEnabled ? '关闭逻辑网文档' : '开启逻辑网文档（生成 逻辑网.md）',
                style: btn,
                onClick: async () => {
                  try {
                    const res = await fetch('/emotion-sim', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'logic_doc', enabled: !state.logicDocEnabled }),
                    })
                    const body = await res.json()
                    if (body && body.state) setState(body.state)
                  } catch {
                    /* 接口暂不可用 */
                  }
                },
              }, state.logicDocEnabled ? '逻辑网：开' : '逻辑网：关'),
            ]),
            pendingPersona
              ? h('div', { key: 'persona-confirm', style: { marginTop: 4, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-warning, #d9a13b)', fontSize: 11 } }, [
                h('div', { key: 't' }, pendingPersona === 'rebuild'
                  ? '将抹除 emotion-sim 的预设人设（鲸鱼娘 / 傲娇 / 贪吃 / 雌小鬼 / 身体语言），用 dsh-will 当前有效约束重建；可随时恢复预设。'
                  : pendingPersona === 'reset'
                    ? '将清空当前情绪状态（心情、关系、性格参数），再通过硬编码认证请 dsh-will 改写涨幅与性格参数；此操作不可撤销。'
                    : '将恢复 emotion-sim 的预设人设；当前自定义人设会被关闭。'),
                pendingPersona === 'rebuild'
                  ? h('input', {
                    key: 'name',
                    placeholder: '新人设名称（可选，默认「自我」）',
                    defaultValue: personaName,
                    onChange: (event) => setPersonaName(event.target.value),
                    style: { marginTop: 4, width: '100%', padding: '3px 6px', borderRadius: 4, border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.28))', background: 'transparent', color: 'inherit', fontSize: 11 },
                  })
                  : null,
                h('div', { key: 'b', style: { marginTop: 4, display: 'flex', gap: 6 } }, [
                  h('button', { key: 'ok', type: 'button', style: btn, disabled: busy, onClick: () => applyPersona(pendingPersona) },
                    pendingPersona === 'rebuild' ? '确认重构' : pendingPersona === 'reset' ? '确认重置' : '确认恢复'),
                  h('button', { key: 'no', type: 'button', style: btn, onClick: () => setPendingPersona(null) }, '取消'),
                ]),
                personaError ? h('div', { key: 'err', style: { marginTop: 4, color: 'var(--dsw-alias-danger, #e05561)' } }, personaError) : null,
              ])
              : null,
            (() => {
              const entries = Object.entries(state.behavior || {}).filter(([, v]) => v && v.n > 0)
              if (!entries.length) return null
              return h('div', { key: 'behavior', style: { marginTop: 2, opacity: 0.8 } },
                `行为账：${entries.slice(0, 8).map(([k, v]) => `${k}×${v.n}`).join(' · ')}`)
            })(),
            state.openLoops && state.openLoops.length
              ? h('div', { key: 'loops', style: { marginTop: 2, opacity: 0.8 } },
                `未闭合：${state.openLoops.map((item) => item.topic).join('、')}`)
              : null,
            h('div', { key: 'role', style: { marginTop: 2, opacity: 0.7 } },
              state.personaOverride
                ? `人设 ${state.personaOverride.name} · 模式 ${state.mode === 'work' ? '工作' : '闲聊'} · 自定义人设（预设口癖已停用）`
                : `模式 ${state.mode === 'work' ? '工作' : '闲聊'} · 傲娇 ${Number(state.tsundereProgress || 0).toFixed(1)}${state.tsundereActive ? ' · 状态中' : ''} · 贪吃冷却 ${state.gluttonyCooldown || 0} · 雌小鬼冷却 ${state.mesugakiCooldown || 0}${state.userErrors ? ` · 用户出错 ${state.userErrors}` : ''}${state.scared ? ' · 受惊' : ''}`),
            h('details', { key: 'config', style: { marginTop: 6 } }, [
              h('summary', { key: 's', style: { cursor: 'pointer', opacity: 0.7 } }, '性格参数'),
              h('div', { key: 'g', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 12px', marginTop: 6 } },
                CONFIG_FIELDS.map((field) => {
                  const value = state.personality?.[field.group]?.[field.key]
                  return h('label', {
                    key: `${field.group}.${field.key}`,
                    title: field.tip,
                    style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 },
                  }, [
                    h('span', { key: 'l', style: { flex: 1, opacity: 0.7 } }, field.label),
                    h('input', {
                      key: 'i',
                      type: 'number',
                      defaultValue: value,
                      step: field.step,
                      min: field.min,
                      max: field.max,
                      style: {
                        width: 58,
                        padding: '2px 4px',
                        borderRadius: 4,
                        border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.28))',
                        background: 'transparent',
                        color: 'inherit',
                      },
                      onBlur: (event) => saveConfig(field, event.target.value),
                      onKeyDown: (event) => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                      },
                    }),
                  ])
                })),
              h('label', {
                key: 'deep-threshold',
                title: '情绪变动达到这个值（0–100）时自动写进深度记忆；留空则用 dsh-will 的人格阈值',
                style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, marginTop: 6 },
              }, [
                h('span', { key: 'l', style: { flex: 1, opacity: 0.7 } }, '深度记忆阈值'),
                h('input', {
                  key: 'i',
                  type: 'number',
                  min: 0,
                  max: 100,
                  placeholder: state.willDeepThreshold ? `will: ${state.willDeepThreshold}` : '默认 40',
                  defaultValue: state.deepThreshold ?? '',
                  style: { width: 58, padding: '2px 4px', borderRadius: 4, border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.28))', background: 'transparent', color: 'inherit' },
                  onBlur: (event) => saveDeepThreshold(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  },
                }),
              ]),
            ]),
            h('div', { key: 'emotion', style: { marginTop: 6, opacity: 0.85 } },
              `当前情感：${state.emotion || '—'}（回复结尾写作（${state.emotion || '—'}））`),
            h('div', { key: 'last', style: { marginTop: 2, opacity: 0.7 } }, state.last
              ? `最近：${KIND_LABEL[state.last.kind] || state.last.kind}${state.last.target ? ` · ${state.last.target}` : ''}`
              : '最近：无事件'),
            h('div', { key: 'ten', style: { marginTop: 2, opacity: 0.7 } },
              `表现 ${state.expression || '正常表达'}${state.angerTarget ? ` · 怒指向 ${state.angerTarget}` : ''}`),
            state.pendingSarcasm
              ? h('div', { key: 'sarcasm', style: { marginTop: 2, opacity: 0.8 } },
                `${state.pendingSarcasmCount || 1} 条反讽还没识破`)
              : null,
            state.constraints && state.constraints.length
              ? h('div', { key: 'c', style: { marginTop: 4, opacity: 0.8 } }, `约束：${state.constraints.length} 条生效`)
              : null,
            h('div', { key: 'pokes', style: { display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' } },
              POKES.map((p) => h('button', {
                key: p.action,
                type: 'button',
                style: btn,
                disabled: busy,
                onClick: () => poke(p.action),
              }, p.label))),
          ])
          : null,
      ])
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'emotion-sim',
          order: 6,
        }, Panel))
      },
    }
  },
})
