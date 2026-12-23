/**
 * dsh-her-suite —— 把「凑出一个完整的她」的几个插件合成一个包，再加一层学自 Alforiack 的档案层。
 *
 * 一个包里住着四块，共用同一个 ctx、同一份 DSH_HOME：
 *  - emotion：情感模拟（事件 → 评价 → 状态；来自 dsh-emotion-sim）
 *  - memory ：记忆内核（事件/条目/锚点，跨设备同步；来自 dsh-xiaoyu-wake）
 *  - archive：档案层（身份/信念/期待/日记/封存/判断留痕；新写）
 *  - panel  ：她的状态面板（dsh-go 原生界面；来自 local-her-panel，非 dsh-go 环境自动跳过）
 */
import * as emotion from './entries/emotion/index.js'
import * as memory from './entries/memory/index.js'
import * as archive from './entries/archive/index.js'
import * as panel from './entries/panel/lib/index.js'

export const name = 'dsh-her-suite'
export const inject = ['systemPrompt', 'tools', 'webServer']

export function apply(ctx, config = {}) {
  const errors = []
  const run = (key, mod, cfg) => {
    try {
      return mod.apply(ctx, cfg || {})
    } catch (err) {
      const error = String((err && err.stack) || err)
      errors.push({ key, error })
      try { ctx.logger && ctx.logger.warn && ctx.logger.warn(`[her-suite] ${key} 启动失败：${error}`) } catch { /* 忽略 */ }
      return null
    }
  }
  const emotionCfg = { ...(config.emotion || {}) }
  const memoryCfg = { ...config, ...(config.memory || {}) }
  delete memoryCfg.emotion
  delete memoryCfg.archive
  const archiveCfg = { ...(config.archive || {}) }
  const out = {
    emotion: run('emotion', emotion, emotionCfg),
    memory: run('memory', memory, memoryCfg),
    archive: run('archive', archive, archiveCfg),
    panel: run('panel', panel, {}),
    errors,
  }
  for (const e of errors) {
    try { console.error(`[her-suite] ${e.key} 启动失败：${e.error}`) } catch { /* 忽略 */ }
  }
  return out
}
