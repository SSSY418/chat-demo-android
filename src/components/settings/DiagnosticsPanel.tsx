import { useEffect, useState } from 'react'
import {
  bootSummaries,
  currentBootSummary,
  lastFailedBoot,
  timelineText,
  type BootSummary,
} from '../../app/bootTimeline.js'
import { diagLog, diagLogText, formatError } from '../../services/diagnostics.js'

const MB = 1024 * 1024

const mb = (bytes: number) => `${(bytes / MB).toFixed(1)} MB`

/** 诊断版专用面板：把 app 内部的运行环境和存储能力打印出来。正式版发布前移除。 */
export const DiagnosticsPanel = () => {
  const [report, setReport] = useState('采集环境信息…')
  const [busy, setBusy] = useState(false)
  const [summaries, setSummaries] = useState<BootSummary[]>([])
  const [current, setCurrent] = useState<BootSummary | null>(null)
  const [failed, setFailed] = useState<BootSummary | null>(null)
  const [copied, setCopied] = useState('')
  const [fallbackText, setFallbackText] = useState('')

  const reloadTimeline = () => {
    setSummaries(bootSummaries())
    setCurrent(currentBootSummary())
    setFailed(lastFailedBoot())
  }

  useEffect(() => {
    reloadTimeline()
    // 面板挂载时本次启动可能还没走完，过一会儿自己再看一眼，免得显示成「数据库没打开」
    const timers = [2500, 6000].map((delay) => window.setTimeout(reloadTimeline, delay))
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [])

  useEffect(() => {
    const parts: string[] = []
    const push = (key: string, value: string) => parts.push(`${key}: ${value}`)

    push('origin', window.location.origin)
    push('UA', navigator.userAgent)
    const nav = navigator as Navigator & { deviceMemory?: number }
    push('内存/核心', `${nav.deviceMemory ?? '未知'} GB / ${nav.hardwareConcurrency ?? '未知'}`)
    push('屏幕', `${window.innerWidth}x${window.innerHeight} dpr=${window.devicePixelRatio}`)
    push('安全上下文', String(window.isSecureContext))
    push('存储接口', navigator.storage ? '有' : '无')

    setReport(parts.join('\n'))

    const loadStorage = async () => {
      if (!navigator.storage) {
        return
      }
      try {
        const estimate = await navigator.storage.estimate()
        push('存储配额', `${mb(estimate.quota ?? 0)}（已用 ${mb(estimate.usage ?? 0)}）`)
      } catch (error) {
        push('存储配额', `读取失败 ${formatError(error)}`)
      }
      try {
        const persisted = await navigator.storage.persisted()
        push('持久化', persisted ? '已授予' : '未授予')
      } catch (error) {
        push('持久化', `读取失败 ${formatError(error)}`)
      }
      push('运行时错误', diagLogText() || '(无)')
      setReport(parts.join('\n'))
    }
    void loadStorage()
  }, [])

  /** 一键复制：环境信息 + 启动时间线 + 运行时错误，客户粘贴给开发者即可。 */
  const copyAll = async () => {
    const text = [report, '', '== 启动时间线 ==', timelineText(), '', '== 运行时错误 ==', diagLogText() || '(无)'].join('\n')
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        ok = document.execCommand('copy')
        document.body.removeChild(area)
      } catch {
        ok = false
      }
    }
    if (ok) {
      setFallbackText('')
      setCopied('已复制')
    } else {
      // 老内核的 WebView 可能两个复制接口都不给用，退回可长按选中的输入框
      setFallbackText(text)
      setCopied('自动复制失败，请长按下面的框全选复制')
    }
    setTimeout(() => setCopied(''), 5000)
  }

  /** 分块写入 IndexedDB，报告能写多少，失败时打出错误名。 */
  const runWriteTest = async () => {
    setBusy(true)
    const dbName = 'diag_probe_db'
    const storeName = 'chunks'
    const chunk = 2 * MB
    const maxChunks = 10
    const started = Date.now()
    let written = 0
    let open: IDBDatabase | null = null

    const append = (line: string) => {
      setReport((prev) => `${prev}\n${line}`)
    }

    try {
      const payload = new Uint8Array(chunk)
      payload[0] = 1
      payload[chunk - 1] = 1
      open = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, 1)
        request.onupgradeneeded = () => request.result.createObjectStore(storeName)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const db = open
      for (let index = 0; index < maxChunks; index++) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite')
          tx.objectStore(storeName).put(new Blob([payload]), `chunk-${index}`)
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
          tx.onerror = () => reject(tx.error)
        })
        written += chunk
      }
      append(`写入自检: ${mb(written)} 全部成功，耗时 ${((Date.now() - started) / 1000).toFixed(1)} 秒`)
    } catch (error) {
      append(`写入自检: 写到 ${mb(written)} 失败 ${formatError(error)}`)
      diagLog(`写入自检失败 ${formatError(error)}`)
    } finally {
      try {
        open?.close()
        indexedDB.deleteDatabase(dbName)
      } catch {
        // 清理失败不影响结论
      }
      setBusy(false)
    }
  }

  return (
    <div style={{ marginTop: 12, padding: 10, border: '1px solid #d0d5dd', borderRadius: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <strong style={{ fontSize: 13 }}>诊断信息（测试版）</strong>
        <span style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            onClick={() => void copyAll()}
            style={{
              fontSize: 12,
              padding: '4px 10px',
              borderRadius: 6,
              border: '1px solid #3a7bf5',
              background: '#3a7bf5',
              color: '#fff',
            }}
          >
            复制诊断信息
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runWriteTest()}
            style={{
              fontSize: 12,
              padding: '4px 10px',
              borderRadius: 6,
              border: '1px solid #3a7bf5',
              background: '#fff',
              color: '#3a7bf5',
            }}
          >
            {busy ? '测试中…' : '存储写入自检'}
          </button>
        </span>
      </div>
      {copied ? <div style={{ fontSize: 11, color: '#3a7bf5', marginTop: 6 }}>{copied}</div> : null}
      {fallbackText ? (
        <textarea
          readOnly
          value={fallbackText}
          onFocus={(event) => event.currentTarget.select()}
          onClick={(event) => event.currentTarget.select()}
          style={{
            marginTop: 6,
            width: '100%',
            height: 120,
            fontSize: 11,
            lineHeight: 1.5,
            padding: 8,
            borderRadius: 6,
            border: '1px solid #d0d5dd',
            background: '#fff',
            color: '#1a1a1a',
          }}
        />
      ) : null}
      <div style={{ marginTop: 8, padding: 8, background: '#f5f7fa', borderRadius: 6 }}>
        <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 12 }}>启动时间线</strong>
          <button
            type="button"
            onClick={reloadTimeline}
            style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, border: '1px solid #98a2b3', background: '#fff', color: '#475467' }}
          >
            刷新
          </button>
        </span>
        {failed ? (
          <div style={{ marginTop: 4, fontSize: 11, lineHeight: 1.5, color: '#c62828' }}>
            上次启动未完成：{failed.label} — {failed.verdict}
          </div>
        ) : null}
        <div style={{ marginTop: 4, fontSize: 11, lineHeight: 1.6, color: '#1a1a1a' }}>
          {current ? (
            <div style={{ color: '#475467' }}>
              {current.label}：{current.verdict}
              <div style={{ color: '#98a2b3', wordBreak: 'break-all' }}>{current.steps || '(无步骤)'}</div>
            </div>
          ) : null}
          {summaries.length === 0 ? (
            <div>还没有已结束的启动记录</div>
          ) : (
            summaries.map((item) => (
              <div key={item.label} style={{ color: item.finished ? '#1a1a1a' : '#c62828' }}>
                {item.label}：{item.verdict}
                <div style={{ color: '#667085', wordBreak: 'break-all' }}>{item.steps || '(无步骤)'}</div>
              </div>
            ))
          )}
        </div>
      </div>
      <pre
        style={{
          margin: '8px 0 0',
          padding: 8,
          background: '#f5f7fa',
          borderRadius: 6,
          fontSize: 11,
          lineHeight: 1.5,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-all',
          color: '#1a1a1a',
          maxHeight: 260,
          overflow: 'auto',
          userSelect: 'text',
        }}
      >
        {report}
      </pre>
    </div>
  )
}
