// LLM-authored reconciliation of the existing Fang state. The program only
// validates references and applies the patch; it does not decide what belongs
// in a belief area.

import { AREAS, NEED_STATUSES } from './schema.js'

const REVIEW_AREAS = AREAS
const RESOLUTION_STATUSES = NEED_STATUSES.filter((status) => status !== 'open')

export const STATE_RECONCILE_SYSTEM_PROMPT = `你是 Fang 的状态整理器。你的工作只是整理现有的 fang.json：按下面的类别定义，逐条判断旧信念属于哪一类，以及旧的需要假设是否已经有结论。你不是在写回复，不讨论题目内容，也不创造新的事实。

类别定义：
- self（自我定位）：关于“我是什么人、我守什么原则、我要怎么做才是我”的信念。应当跨情境成立、有规范性、能约束选择、变化慢。不能是某一轮的论点、发言记录或对自己的临时评价。
- view（我的观点）：对某个具体问题或论证的判断。可以随证据改变，不回答“我是谁”。
- character（自我认知 / 习性）：关于自己倾向的观察，描述性、可能出错，需要证据。
- situation（当前情景）：眼下发生的处境、还没结束的事。
- relationship（人际关系）：与主人的互动和关系状态。

整理规则：
1. 先读 currentState 中每一条旧信念的 id、area、text，再读 dialogue 的上下文。不要只看文字开头做机械规则；按语义判断。
2. 不属于它当前 area 的，改到合适 area。比如把对题目的判断移到 view，把“我刚才说过……”或一次性自评移出信念层。若一条根本不是可保留的信念，用 beliefRetire，并在 reason 里说明。
3. 允许为了分类清楚而重写信念文字，但只能压缩、改写原意；不能添加对话没有的事实。evidence 和原始引用不能改（它们不在输出里）。
4. 不要为了填满 self 而造身份。若没有合格的自我定位信念，就让 self 少或为空。不要新增条目，这次只整理现有条目。
5. 逐条检查 needs：已经有结论的标为 confirmed（被证实）、rejected（被否定）或 superseded（被新判断取代）；只有仍然开放且有效的才不列。status 只能是这三个之一。每项给一句 resolution。
6. 不确定的保持原样，不要为了“有变化”而改。每个改动都要有 reason。

只返回一个 JSON 对象，不要 Markdown 围栏，不要解释。形状：
{
  "review": "简短说明这次整理的原则和结果",
  "beliefUpdates": [
    {"id": "b_...", "area": "self|view|character|relationship|situation", "text": "可选的新文本", "reason": "为什么这样归类"}
  ],
  "beliefRetire": [
    {"id": "b_...", "reason": "为什么不再作为信念保留"}
  ],
  "needUpdates": [
    {"id": "need_...", "status": "confirmed|rejected|superseded", "resolution": "一句理由"}
  ]
}`

export function buildStateReconcileInput(state, transcript = []) {
  return JSON.stringify({
    currentState: {
      beliefs: state.beliefs.map((belief) => ({
        id: belief.id,
        area: belief.area,
        text: belief.text,
        confidence: belief.confidence,
        inertia: belief.inertia,
        status: belief.status,
      })),
      needs: state.needs.map((need) => ({
        id: need.id,
        text: need.text,
        confidence: need.confidence,
        status: need.status,
        ...(need.resolution ? { resolution: need.resolution } : {}),
      })),
    },
    dialogue: transcript.map((message) => ({
      turn: message.turnId,
      role: message.role,
      text: message.text,
    })),
  }, null, 2)
}

export function normalizeStateReconcile(raw, state) {
  const errors = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['整理结果不是对象'] }
  }
  const beliefIds = new Set(state.beliefs.map((belief) => belief.id))
  const needIds = new Set(state.needs.map((need) => need.id))
  const seenBeliefs = new Set()
  const seenNeeds = new Set()
  const beliefUpdates = []
  const beliefRetire = []
  const needUpdates = []

  for (const [index, item] of (Array.isArray(raw.beliefUpdates) ? raw.beliefUpdates : []).entries()) {
    if (!item || typeof item !== 'object' || !beliefIds.has(item.id)) {
      errors.push(`beliefUpdates[${index}] 引用了不存在的信念 id`)
      continue
    }
    if (seenBeliefs.has(item.id)) {
      errors.push(`beliefUpdates[${index}] 重复修改同一个信念 id`)
      continue
    }
    if (item.area !== undefined && !REVIEW_AREAS.includes(item.area)) {
      errors.push(`beliefUpdates[${index}].area 无效`)
    }
    if (item.text !== undefined && (typeof item.text !== 'string' || item.text.trim().length === 0 || item.text.length > 2000)) {
      errors.push(`beliefUpdates[${index}].text 无效`)
    }
    if (typeof item.reason !== 'string' || item.reason.trim().length === 0 || item.reason.length > 500) {
      errors.push(`beliefUpdates[${index}].reason 无效`)
    }
    seenBeliefs.add(item.id)
    if (errors.length === 0) {
      beliefUpdates.push({
        id: item.id,
        ...(item.area !== undefined ? { area: item.area } : {}),
        ...(item.text !== undefined ? { text: item.text.trim() } : {}),
        reason: item.reason.trim(),
      })
    }
  }

  for (const [index, item] of (Array.isArray(raw.beliefRetire) ? raw.beliefRetire : []).entries()) {
    if (!item || typeof item !== 'object' || !beliefIds.has(item.id)) {
      errors.push(`beliefRetire[${index}] 引用了不存在的信念 id`)
      continue
    }
    if (seenBeliefs.has(item.id)) {
      errors.push(`beliefRetire[${index}] 与 beliefUpdates 冲突：${item.id}`)
      continue
    }
    if (typeof item.reason !== 'string' || item.reason.trim().length === 0 || item.reason.length > 500) {
      errors.push(`beliefRetire[${index}].reason 无效`)
    }
    seenBeliefs.add(item.id)
    if (errors.length === 0) beliefRetire.push({ id: item.id, reason: item.reason.trim() })
  }

  for (const [index, item] of (Array.isArray(raw.needUpdates) ? raw.needUpdates : []).entries()) {
    if (!item || typeof item !== 'object' || !needIds.has(item.id)) {
      errors.push(`needUpdates[${index}] 引用了不存在的需要假设 id`)
      continue
    }
    if (!RESOLUTION_STATUSES.includes(item.status)) {
      errors.push(`needUpdates[${index}].status 无效`)
    }
    if (typeof item.resolution !== 'string' || item.resolution.trim().length === 0 || item.resolution.length > 500) {
      errors.push(`needUpdates[${index}].resolution 无效`)
    }
    if (seenNeeds.has(item.id)) {
      errors.push(`needUpdates[${index}] 重复修改同一个需要假设 id`)
      continue
    }
    seenNeeds.add(item.id)
    if (errors.length === 0) {
      needUpdates.push({ id: item.id, status: item.status, resolution: item.resolution.trim() })
    }
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      review: typeof raw.review === 'string' ? raw.review.trim().slice(0, 2000) : '',
      beliefUpdates,
      beliefRetire,
      needUpdates,
    },
  }
}

export function applyStateReconcile(state, plan, now) {
  for (const item of plan.beliefUpdates) {
    const belief = state.beliefs.find((candidate) => candidate.id === item.id)
    if (!belief) continue
    if (item.area !== undefined) belief.area = item.area
    if (item.text !== undefined) belief.text = item.text
    belief.updatedAt = now
  }
  for (const item of plan.beliefRetire) {
    const belief = state.beliefs.find((candidate) => candidate.id === item.id)
    if (!belief) continue
    belief.status = 'retired'
    belief.updatedAt = now
  }
  for (const item of plan.needUpdates) {
    const need = state.needs.find((candidate) => candidate.id === item.id)
    if (!need) continue
    need.status = item.status
    need.resolution = item.resolution
    need.resolvedAt = now
    need.updatedAt = now
  }
  return {
    beliefsChanged: plan.beliefUpdates.length,
    beliefsRetired: plan.beliefRetire.length,
    needsResolved: plan.needUpdates.length,
  }
}
