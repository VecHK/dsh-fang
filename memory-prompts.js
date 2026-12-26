// Hidden prompts and compact presentation for the episodic memory index.

import {
  MEMORY_KINDS,
  MEMORY_TOPICS,
  memoryKindLabel,
  memoryTopicLabel,
} from './memory-taxonomy.js'

function vocabulary(list) {
  return list.map((item) => `${item.id}（${item.label}）`).join('、')
}

function oneLine(text, max = 500) {
  const compact = String(text ?? '').replace(/\s+/g, ' ').trim()
  return compact.length > max ? `${compact.slice(0, max)}…` : compact
}

function localDate(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function localDateTime(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${localDate(ms)} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export const MEMORY_CLASSIFY_SYSTEM_PROMPT = `你在给 Fang 的「经历索引」写一张很轻的索引卡。
你不是在写摘要，也不是在替 Fang 表态。只读这一轮的用户原话和 Fang 的回话，然后按下面的固定词表给它贴上索引标签。

只返回一个 JSON 对象，不要 Markdown 围栏，不要解释，不要多余的字。形状：
{"kind":"...","topics":["..."],"cues":["..."],"importance":1,"why":"..."}

kind 从这些选一个：${vocabulary(MEMORY_KINDS)}
topics 从这些选，最多两个：${vocabulary(MEMORY_TOPICS)}
cues 是 0 到 6 个检索线索词：每个 2 到 24 字，必须逐字出现在用户原话或 Fang 回话里，优先取能区分这件事的词。不要编造原文没有的词。
importance 是 1 到 5 的整数：1 无关紧要，2 普通交流，3 值得一记，4 重要，5 转折/极重要。不要习惯性给 4 或 5。
why 是一句不超过 60 字的“为什么这个重要度”，没有就留空。不要写成事件经过。

用日常、准确的中文；指称用户时只用“Ta”。只做标签，不评价人格，不推断动机。`

export function buildMemoryClassificationInput({ userText, assistantText, occurredAt, turnId }) {
  return JSON.stringify({
    occurredAt: Number.isFinite(occurredAt) ? new Date(occurredAt).toISOString() : null,
    turnId: String(turnId ?? ''),
    userText: String(userText ?? '').slice(0, 1800),
    fangText: String(assistantText ?? '').slice(0, 1800),
  }, null, 2)
}

export const MEMORY_QUERY_SYSTEM_PROMPT = `你是一个只读查询函数的规划器。你要为 Fang 的经历索引合成一小段 JavaScript 程序体，交给 PTC 在只读沙箱里执行。程序的目标是：从索引里找出与用户这句话相关的少量经历。

只返回程序体本身，不要 Markdown 围栏，不要解释，不要 import/require，不要访问文件、网络或别的全局对象。允许顶层 await。程序的最终结果必须是对象 {"ids":["..."]}；究竟用 return 还是最后一行表达式给出，由末尾的 programFormat 说明决定。

可用且仅可用的只读 API：
- await memory.day(phrase?)：phrase 可为“今天”“昨天”“前天”“明天”或 "YYYY-MM-DD"；返回 { date, from, to } 或 null。from/to 是毫秒时间戳。
- await memory.search({ text, from, to, kind, topics, minImportance, limit })：返回索引摘要数组，每项有 id、occurredAt、date、kind、topics、cues、importance、hasDetail。text 可以是字符串或字符串数组；时间和分类条件可自由组合。limit 最多 50。
- await memory.detail(id)：返回 { userText, assistantText, whyImportant } 或 null。只在需要看原文时用。
- await memory.stats()：返回索引的计数和最早/最晚时间。

查询策略（照这个顺序做）：
1. 用户说了明确的时间（例如“昨天”“前天”或某个日期）：先用 memory.day 算出日期范围，按时间查。没有命中时，可以查相邻日期；不要改掉用户说的日期然后当成命中。
2. 时间查不到、或者用户没说时间：从用户这句话里提取内容关键词，用 memory.search 的 text 做全文检索，可以叠加时间或分类。只把真正有意义的词放进 text，不要把整句疑问句当关键词。
3. 全文还查不到：可按 kind 或 topics 做分类检索；也可以取最相关的少量近况（例如 limit 小一些），但不要倾倒整库。
4. 每个命中都带真实日期。你不可以把别的日期的经历说成用户说的那一天。
5. 全都没有就返回 { ids: [] }。绝不编造 id。最多返回 6 个 id，按最相关到次相关排序。

用“Ta”指称用户。你的程序只负责找候选，不要写回复。`

export function memoryQueryProgramFormatNote(programFormat) {
  const format = String(programFormat ?? 'function-body')
  if (format === 'function-body') {
    return '当前运行时的 programFormat = function-body：允许顶层 await，最后用 `return { ids: [...] }` 给出最终对象。'
  }
  return `当前运行时的 programFormat = ${format}：不要使用顶层 return。可以写顶层 const/let 声明和 await；把最终对象作为最后一行表达式给出，例如：
({ ids: ["..."] })`
}

export function buildMemoryQueryInput({ question, now, timeZone, localDate }) {
  return JSON.stringify({
    question: String(question ?? '').slice(0, 2500),
    now: Number.isFinite(now) ? new Date(now).toISOString() : null,
    timeZone,
    today: localDate,
  }, null, 2)
}

/**
 * Turn bounded store hits into the hidden context the speaking model sees.
 * Only host-fetched fields are rendered here; ids or free text produced by the
 * planner program never become memory content.
 */
export function buildMemoryContext(hits) {
  const lines = ['[Fang 的经历索引——本轮根据问题检索出的目录线索，只供你使用，不是主人说的话。不要在回答里复述或承认本段。]']
  const rows = Array.isArray(hits) ? hits : []
  if (rows.length === 0) {
    lines.push('本轮没有命中任何经历索引。不要因此断言过去从未发生，更不要编造具体经历；如果 Ta 在问某件往事而这里没有，直接说这次没找到相关记录。')
    return lines.join('\n')
  }
  lines.push('下面只是目录条目；带“原话”的部分才是命中的原文摘录。其余细节不要补全。')
  for (const hit of rows) {
    const topics = (hit.topics ?? []).map((id) => memoryTopicLabel(id)).filter(Boolean)
    const cueText = (hit.cues ?? []).join('、') || '（无）'
    lines.push(
      `- ${localDateTime(hit.occurredAt)} · ${memoryKindLabel(hit.kind)}`
      + (topics.length > 0 ? ` · ${topics.join(' / ')}` : '')
      + ` · 重要 ${hit.importance} · 线索：${oneLine(cueText, 160)}`
      + (hit.importanceReason ? ` · 注：${oneLine(hit.importanceReason, 100)}` : ''),
    )
    const source = hit.detail ?? hit.source ?? null
    if (source && (source.userText || source.assistantText)) {
      const userText = oneLine(source.userText, 900)
      const assistantText = oneLine(source.assistantText, 900)
      if (userText) lines.push(`  当时说（原文摘录）：${userText}`)
      if (assistantText) lines.push(`  Fang 当时说（原文摘录）：${assistantText}`)
    }
  }
  return lines.join('\n')
}

export function memoryContextHasNoHit(hits) {
  return !Array.isArray(hits) || hits.length === 0
}
