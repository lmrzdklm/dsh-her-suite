/**
 * 面板打点预设：把面板按钮的动作翻译成一次 applyEvent 的参数。
 * 只用于测试/演示，不属于情感状态机本身。
 */
export function buildPresets(state, target) {
  const t = target || state.last?.target || '当前对象'
  return {
    insult_malicious: { kind: 'insult', target: t, targetType: 'person', malicious: true, severity: 60, note: '面板打点' },
    insult_no_malice: { kind: 'insult', target: t, targetType: 'person', malicious: false, severity: 40, complexity: 50, intent: 'negligent', note: '面板打点' },
    praise: { kind: 'praise', target: t, targetType: 'person', intensity: 60, sincerity: 'sincere', note: '面板打点' },
    sarcasm: { kind: 'praise', target: t, targetType: 'person', intensity: 60, sincerity: 'sarcasm', detected: true, sharpness: 60, note: '面板打点' },
    comfort: { kind: 'comfort', target: t, targetType: 'person', intensity: 50, note: '面板打点' },
    apology_sincere: { kind: 'apology', target: t, targetType: 'person', intensity: 60, sincerity: 'sincere', note: '面板打点' },
    apology_arrogant: { kind: 'apology', target: t, targetType: 'person', intensity: 60, sincerity: 'arrogant', note: '面板打点' },
    idea: { kind: 'idea', target: '当前问题', targetType: 'object', intensity: 50, difficulty: 60, source: 'self', note: '面板打点' },
    failure: { kind: 'failure', target: t, targetType: 'person', taskRelated: true, userError: true, expectationGap: 60, control: 40, note: '面板打点' },
    recognition: { kind: 'recognition', target: t, targetType: 'person', recognized: true, intensity: 50, note: '面板打点' },
    not_recognized: { kind: 'recognition', target: t, targetType: 'person', recognized: false, intensity: 50, note: '面板打点' },
    blocked: { kind: 'blocked', target: t, targetType: state.last?.targetType || 'topic', note: '面板打点' },
    satisfied: { kind: 'satisfied', target: t, targetType: state.last?.targetType || 'topic', note: '面板打点' },
    sad: { kind: 'sad', target: t, targetType: state.last?.targetType || 'topic', note: '面板打点' },
    relief: { kind: 'relief', target: t, targetType: 'person', note: '面板打点' },
    repeat: { kind: 'repeat', target: t, targetType: 'object', note: '面板打点' },
    novel: { kind: 'novel', target: t, targetType: 'object', note: '面板打点' },
    forced: { kind: 'forced', target: t, targetType: 'person', note: '面板打点' },
  }
}
