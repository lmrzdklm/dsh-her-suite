/**
 * will 账本只读桥。
 *
 * emotion-sim 不静态依赖 dsh-will 包：账本是唯一真相源
 * （~/.dsh/will/ledger.jsonl，旧版回退 self-covenant），这里只做
 * declare/void 折叠，不写任何文件。dsh-will 缺席时静默返回空。
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PERSONA_LABEL } from './model.mjs'

export const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')

const WILL_LEDGERS = [
  join(DSH_HOME, 'will', 'ledger.jsonl'),
  join(DSH_HOME, 'self-covenant', 'ledger.jsonl'),
]

let willCache = { at: 0, entries: [] }

/** 只读 dsh-will 账本：declare 入册、void 出册；取不到就当没有。 */
export function loadWillEntries() {
  if (Date.now() - willCache.at < 5000) return willCache.entries
  for (const file of WILL_LEDGERS) {
    try {
      const raw = readFileSync(file, 'utf8')
      const map = new Map()
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue
        let entry
        try {
          entry = JSON.parse(line)
        } catch {
          continue
        }
        if (!entry || typeof entry !== 'object' || !entry.id) continue
        if (entry.type === 'declare') map.set(entry.id, entry)
        else if (entry.type === 'void') map.delete(entry.id)
      }
      const entries = [...map.values()].filter((entry) => ['covenant', 'principle', 'preference'].includes(entry.kind))
      willCache = { at: Date.now(), entries }
      return entries
    } catch {
      /* 试下一个账本 */
    }
  }
  willCache = { at: Date.now(), entries: [] }
  return []
}

export function willAvailable() {
  return loadWillEntries().length > 0
}

export function personaFromWill(entries, name) {
  const lines = entries.slice(0, 12).map((entry) => {
    const text = String(entry.text || `${entry.question || ''} → ${entry.choice || ''}`).slice(0, 160)
    return `- [${PERSONA_LABEL[entry.kind] || entry.kind}] ${text}`
  })
  return {
    name: String(name || '').trim().slice(0, 40) || '自我',
    lines,
    source: 'will',
    willCount: entries.length,
    rebuiltAt: Date.now(),
  }
}
