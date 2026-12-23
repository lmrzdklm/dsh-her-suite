// 技能候选匹配（影子用）：借 Cortico「经验卡只注入匹配的那张」。
// 纯函数：不读盘、不写盘、不调模型，任何输入都不抛异常。
// score 0~100，越大越像同一种任务；只用来记录「如果按匹配会留哪几条」。

const CJK = /[\u3400-\u9fff]/
const LATIN = /[a-z0-9_]/

function tokens(text) {
  const s = String(text || '').toLowerCase()
  const out = new Map()
  const add = (t, w) => {
    if (!t || out.has(t) && out.get(t) >= w) return
    out.set(t, w)
  }
  let cjk = ''
  let word = ''
  const flushCjk = () => {
    for (let i = 0; i + 1 < cjk.length; i++) add(cjk.slice(i, i + 2), 1)
    cjk = ''
  }
  const flushWord = () => {
    if (word.length >= 2) add(word, 2)
    word = ''
  }
  for (const ch of s) {
    if (CJK.test(ch)) {
      flushWord()
      cjk += ch
    } else if (LATIN.test(ch)) {
      flushCjk()
      word += ch
    } else {
      flushCjk()
      flushWord()
    }
  }
  flushCjk()
  flushWord()
  return out
}

function flowTokens(flow) {
  return tokens([flow && flow.title, flow && flow.summary, flow && flow.text].filter(Boolean).join('\n'))
}

export function scoreFlow(userText, flow) {
  try {
    const q = tokens(userText)
    const d = flowTokens(flow || {})
    let wa = 0
    let wb = 0
    let shared = 0
    for (const w of q.values()) wa += w
    for (const [t, w] of d) {
      wb += w
      if (q.has(t)) shared += Math.min(w, q.get(t))
    }
    if (!wa || !wb || !shared) return 0
    return Math.round((shared / Math.sqrt(wa * wb)) * 1000) / 10
  } catch {
    return 0
  }
}

// 返回 { ranked: 前 5 名（有分就列）, picked: 达到阈值、按分数取前 limit 条 }
export function rankFlows(flows, userText, { limit = 2, minScore = 5 } = {}) {
  const rows = []
  try {
    for (const f of Array.isArray(flows) ? flows : []) {
      if (!f || !f.id) continue
      const score = scoreFlow(userText, f)
      if (score > 0) rows.push({ id: f.id, score, days: Array.isArray(f.days) ? f.days.length : 0 })
    }
  } catch {
    // 任何异常都当没有匹配
  }
  rows.sort((a, b) => b.score - a.score || b.days - a.days || String(a.id).localeCompare(String(b.id)))
  const picked = rows.filter((r) => r.score >= minScore).slice(0, Math.max(0, limit))
  return { ranked: rows.slice(0, 5), picked }
}
