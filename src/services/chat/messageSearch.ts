import { loadAllSessions } from './db.js'
import type { Message, TextPart } from './types.js'

/** 一条命中：标题命中整条会话，消息命中给上下文片段。 */
export type MessageSearchHit = {
  key: string
  sessionId: string
  sessionTitle: string
  kind: 'title' | 'message'
  role: 'user' | 'assistant' | null
  /** 命中位置前后的文字，供高亮拼接 */
  before: string
  match: string
  after: string
  createdAt: number
}

/** 每个会话最多给几条消息命中，避免单个长会话刷满结果。 */
const PER_SESSION_LIMIT = 5
/** 片段两侧保留的字符数。 */
const SIDE = 28

const messageText = (message: Message): string => {
  if (message.role === 'user') {
    return message.content
  }
  return message.blocks
    .filter((block): block is TextPart => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}

const clip = (text: string, index: number, length: number) => {
  const start = Math.max(0, index - SIDE)
  const end = Math.min(text.length, index + length + SIDE)
  return {
    before: (start > 0 ? '…' : '') + text.slice(start, index).replace(/\s+/g, ' '),
    match: text.slice(index, index + length),
    after: text.slice(index + length, end).replace(/\s+/g, ' ') + (end < text.length ? '…' : ''),
  }
}

/** 遍历本地全部会话，按关键词匹配标题与消息正文；结果按时间倒序，最多 limit 条。 */
export const searchMessages = async (query: string, limit = 60): Promise<MessageSearchHit[]> => {
  const keyword = query.trim().toLowerCase()
  if (!keyword) {
    return []
  }
  const sessions = await loadAllSessions()
  const hits: MessageSearchHit[] = []

  for (const session of sessions) {
    const title = session.title ?? ''
    const titleIndex = title.toLowerCase().indexOf(keyword)
    if (titleIndex >= 0) {
      hits.push({
        key: `${session.id}:title`,
        sessionId: session.id,
        sessionTitle: title,
        kind: 'title',
        role: null,
        before: title.slice(0, titleIndex),
        match: title.slice(titleIndex, titleIndex + keyword.length),
        after: title.slice(titleIndex + keyword.length),
        createdAt: session.updatedAt,
      })
    }

    let perSession = 0
    for (const message of session.messages) {
      if (perSession >= PER_SESSION_LIMIT) {
        break
      }
      const text = messageText(message)
      if (!text) {
        continue
      }
      const index = text.toLowerCase().indexOf(keyword)
      if (index < 0) {
        continue
      }
      const part = clip(text, index, keyword.length)
      hits.push({
        key: `${session.id}:${message.id}`,
        sessionId: session.id,
        sessionTitle: title,
        kind: 'message',
        role: message.role,
        ...part,
        createdAt: message.createdAt,
      })
      perSession += 1
    }
  }

  hits.sort((a, b) => b.createdAt - a.createdAt)
  return hits.slice(0, limit)
}
