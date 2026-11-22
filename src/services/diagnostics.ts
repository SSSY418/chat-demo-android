/** 诊断版专用：收集运行时信息与错误，供客户截图定位导入失败原因。正式版发布前移除。 */
const LOG_KEY = '__chat_diag_log'
const MAX_LINES = 40

type Sink = Record<string, unknown>

const sink = () => window as unknown as Sink

const lines = () => {
  const holder = sink()
  const existing = holder[LOG_KEY]
  if (Array.isArray(existing)) {
    return existing as string[]
  }
  const created: string[] = []
  holder[LOG_KEY] = created
  return created
}

export const diagLog = (line: string) => {
  const list = lines()
  list.push(`${new Date().toISOString().slice(11, 19)} ${line}`)
  while (list.length > MAX_LINES) {
    list.shift()
  }
}

export const diagLogText = () => lines().join('\n')

/** 把错误整理成一行可读文本：优先 name + message，BackupError 再带上 key。 */
export const formatError = (error: unknown) => {
  if (error && typeof error === 'object') {
    const detail = error as { name?: string; message?: string; key?: string }
    const head = `${detail.name ?? 'Error'}: ${detail.message ?? '(无 message)'}`
    return detail.key ? `${head} [key=${detail.key}]` : head
  }
  return String(error)
}

export const installDiagHooks = () => {
  window.addEventListener('error', (event) => {
    const file = String(event.filename || '').split('/').pop() || '(inline)'
    diagLog(`window.onerror ${file}:${event.lineno} ${event.message}`)
  })
  window.addEventListener('unhandledrejection', (event) => {
    diagLog(`unhandledrejection ${formatError(event.reason)}`)
  })
}
