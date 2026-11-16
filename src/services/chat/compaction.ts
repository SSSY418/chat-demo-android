import { streamMessage } from '../api/client.js'
import type { ChatModel } from '../api/types.js'
import { getContextRounds } from './reply.js'
import type {
  AssistantMessage,
  Message,
  Session,
  SessionCompaction,
  TextPart,
  UserMessage,
} from './types.js'
import { getVisibleMessages } from './branches.js'

/** 上下文窗口按模型给；目前用的是 1M 窗口的模型。 */
const CONTEXT_WINDOW = 1_000_000
/** 用到窗口的八成开始压缩，留出输出和后续几轮的余量。 */
const TRIGGER_TOKENS = Math.floor(CONTEXT_WINDOW * 0.8)
/** 压缩时保留最近这么多轮原文，让模型接得住当前话题。 */
const KEEP_ROUNDS = 20
/** 单条消息压进提示词时的截断长度，避免压缩本身又变成一次超长请求。 */
const PROMPT_MESSAGE_CLIP = 2000

const COMPACT_SYSTEM =
  '你是对话记录压缩器。用户会给出一段较早的对话和（可能存在的）旧摘要，你只输出合并后的摘要正文，不要任何前后缀、标题或解释。'

export type Compaction = SessionCompaction

const failure = (): Error => new Error('compact failed')

/** 粗估 token：中日韩字符按 1 个算，其余按 3.5 个字符算，不需要引入分词库。 */
const estimate = (text: string): number => {
  let tokens = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    tokens += code >= 0x2e80 && code <= 0x9fff ? 1 : 1 / 3.5
  }
  return Math.ceil(tokens)
}

const userText = (message: UserMessage): string => message.content

const assistantText = (message: AssistantMessage): string =>
  message.blocks
    .filter((block): block is TextPart => block.type === 'text')
    .map((block) => block.text)
    .join('\n')

const roundTokens = (user: Message, reply: Message): number => {
  let total = 8
  if (user.role === 'user') {
    total += estimate(userText(user))
  }
  if (reply.role === 'assistant') {
    total += estimate(assistantText(reply))
  }
  return total
}

/** 当前会发出去的历史估算 token（含已有摘要）。 */
export const estimateContextTokens = (session: Session): number => {
  const rounds = getContextRounds(getVisibleMessages(session))
  const tokens = rounds.reduce((sum, [user, reply]) => sum + roundTokens(user, reply), 0)
  return tokens + (session.compaction ? estimate(session.compaction.summary) : 0)
}

const clip = (text: string): string =>
  text.length > PROMPT_MESSAGE_CLIP ? `${text.slice(0, PROMPT_MESSAGE_CLIP)}…` : text

const buildPrompt = (previous: string | undefined, rounds: [Message, Message][]): string => {
  const lines: string[] = []
  if (previous) {
    lines.push('【已有摘要】', previous, '')
  }
  lines.push('【新增对话】')
  for (const [user, reply] of rounds) {
    if (user.role === 'user') {
      lines.push(`用户：${clip(userText(user))}`)
    }
    if (reply.role === 'assistant') {
      lines.push(`助手：${clip(assistantText(reply))}`)
    }
  }
  lines.push(
    '',
    '请把上面的内容压缩成一段前情摘要，要求：',
    '1. 保留人物、关系、事实、数字、结论、用户的偏好与禁忌、尚未完成的事项',
    '2. 丢掉寒暄、重复、试错过程和已经废弃的方案',
    '3. 用第三人称客观陈述，不要评价，不要分点过多',
    '4. 不超过 800 字'
  )
  return lines.join('\n')
}

/**
 * 上下文接近窗口上限时，把较早的轮次压成摘要：新增摘要覆盖「旧摘要 + 这次丢掉的轮次」，
 * 最近 KEEP_ROUNDS 轮保持原文。未到阈值、轮次不够、或摘要调用失败时返回原样。
 */
export const compactContext = async (
  session: Session,
  apiKey: string,
  model: ChatModel,
  signal: AbortSignal
): Promise<Compaction | undefined> => {
  const visible = getVisibleMessages(session)
  const rounds = getContextRounds(visible)
  const tokens = estimateContextTokens(session)
  if (tokens < TRIGGER_TOKENS) {
    return session.compaction
  }
  const covered = rounds.slice(0, Math.max(0, rounds.length - KEEP_ROUNDS))
  if (covered.length === 0) {
    return session.compaction
  }
  const prompt = buildPrompt(session.compaction?.summary, covered)
  const events = streamMessage(
    apiKey,
    {
      model,
      system: COMPACT_SYSTEM,
      messages: [{ role: 'user', content: prompt }],
      thinking: { type: 'disabled' },
      tools: [],
      safety_check: { level: 'high' },
    },
    signal
  )
  let text = ''
  for await (const event of events) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      text += event.delta.text
    }
  }
  const summary = text.trim()
  if (!summary) {
    throw failure()
  }
  const coveredIds = [
    ...(session.compaction?.coveredIds ?? []),
    ...covered.flatMap(([user, reply]) => [user.id, reply.id]),
  ]
  return { summary, coveredIds, createdAt: Date.now(), tokens }
}

/** 发请求时把摘要接到 system 后面。 */
export const withSummary = (system: string, compaction: Compaction | undefined): string =>
  compaction ? `${system}\n\n【此前对话摘要】\n${compaction.summary}` : system
