// /recall 显式回查的提示词（借鉴 dsh-recollection 的用户命令交互）。
// 只负责拼文本；命令注册与投递在 index.js。保持纯函数，便于单测。

export const RECALL_TARGET_MAX = 2000

const NO_TARGET = `[/recall — 用户显式回查]

用户通过 /recall 要求回查原始历史。先根据当前任务、最近的问题或缺失的信息，推断一个具体的回查目标；推断不出就先问用户，不要盲目调用工具。

用可用的回查工具找原文证据（本会话历史：history_search / history_read / ctx_slim_search；长期记忆：mem_recall / mem_open），拿到证据后补充或纠正当前回答。该要求只对当前任务有效，不开启持续回查模式。`

export function recallPrompt(rawInput) {
  const target = String(rawInput ?? '').trim()
  if (!target) return NO_TARGET
  const clipped = target.length > RECALL_TARGET_MAX ? `${target.slice(0, RECALL_TARGET_MAX - 1)}…` : target
  return `[/recall — 用户显式回查]

用户明确要回查的目标：
${clipped}

围绕这个目标，用可用的回查工具找原文证据（本会话历史：history_search / history_read / ctx_slim_search；长期记忆：mem_recall / mem_open），再据此回答或补充/纠正当前回答。该要求只对当前任务有效，不开启持续回查模式。`
}

export function recallSummary(rawInput) {
  const target = String(rawInput ?? '').trim().replace(/\s+/g, ' ')
  if (!target) return '回查：当前任务相关历史'
  const raw = `回查：${target}`
  return raw.length <= 80 ? raw : `${raw.slice(0, 79)}…`
}
