// /recall 命令注册（借鉴 dsh-recollection 的用户命令交互）。
// 只投递一条 user 通知消息（不直接检索）；由模型用本机已有的回查工具取证。
import { randomUUID } from 'node:crypto'
import { recallPrompt, recallSummary } from './recall-prompt.mjs'

export function registerRecallCommand(commandsApi, log) {
  if (!commandsApi || typeof commandsApi.register !== 'function') return false
  try {
    commandsApi.register({
      name: 'recall',
      description: '显式回查：按目标找回本会话历史或长期记忆的原文',
      input: { hint: '输入你想回想的内容（可留空）' },
      handler: async (inv) => {
        try {
          const agent = inv && inv.agent
          if (!agent || typeof agent.steer !== 'function') return { kind: 'error', text: '当前没有活动会话，无法发起回查。' }
          const rawInput = String((inv && inv.rawInput) || '')
          agent.steer({
            id: randomUUID(),
            role: 'user',
            content: [{ type: 'text', text: recallPrompt(rawInput) }],
            source: { kind: 'plugin:recall', form: 'notice', summary: recallSummary(rawInput) },
          })
          log?.({ why: 'recall-command', target: rawInput.trim() ? 'user' : 'infer' })
          return { kind: 'success' }
        } catch (err) {
          log?.({ why: 'recall-command-err', err: String(err && err.message || err) })
          return { kind: 'error', text: '发起回查失败：' + String(err && err.message || err) }
        }
      },
    })
    log?.({ why: 'recall-command', ok: true })
    return true
  } catch (err) {
    log?.({ why: 'recall-command-register-err', err: String(err && err.message || err) })
    return false
  }
}
