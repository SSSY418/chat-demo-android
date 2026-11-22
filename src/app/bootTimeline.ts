/**
 * 启动时间线：记录每次启动走到了哪一步，用来定位偶发白屏 / 黑屏。
 * 存在 localStorage（同步、不受 IndexedDB 状态影响），跨启动保留。
 * 探针本身绝不能影响主流程，所有读写都包在 try/catch 里。正式版发布前评估是否保留。
 */
const KEY = '__chat_boot_timeline'
const MAX_BOOTS = 20
/** index.html 里那条 html-start 与主包开始执行的时间差通常几百毫秒，超过这个窗口就当两次启动。 */
const ADOPT_WINDOW_MS = 60_000

export type BootStep = {
  step: string
  /** 绝对时间戳 */
  at: number
  /** 距本次启动开始的毫秒数 */
  rel: number
  extra?: string
}

export type BootRecord = {
  id: number
  at: number
  steps: BootStep[]
}

type Store = { boots: BootRecord[] }

const read = (): Store => {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) {
      return { boots: [] }
    }
    const parsed = JSON.parse(raw) as Store
    return parsed && Array.isArray(parsed.boots) ? parsed : { boots: [] }
  } catch {
    return { boots: [] }
  }
}

const write = (store: Store) => {
  try {
    while (store.boots.length > MAX_BOOTS) {
      store.boots.shift()
    }
    window.localStorage.setItem(KEY, JSON.stringify(store))
  } catch {
    // 探针写不进去也不能影响主流程
  }
}

let bootId: number | null = null

const ensureBoot = (store: Store): BootRecord => {
  if (bootId !== null) {
    const found = store.boots.find((boot) => boot.id === bootId)
    if (found) {
      return found
    }
  }
  const last = store.boots[store.boots.length - 1]
  // 采纳 index.html 里写下的那条记录，接在它后面继续打点
  const adoptable =
    last !== undefined &&
    Date.now() - last.at < ADOPT_WINDOW_MS &&
    !last.steps.some((step) => step.step === 'js-start')
  if (last && adoptable) {
    bootId = last.id
    return last
  }
  const created: BootRecord = { id: Date.now() + store.boots.length, at: Date.now(), steps: [] }
  store.boots.push(created)
  bootId = created.id
  return created
}

/** 记一步；同一次启动里同名步骤只记第一次。 */
export const mark = (step: string, extra?: string) => {
  try {
    const store = read()
    const boot = ensureBoot(store)
    if (boot.steps.some((entry) => entry.step === step)) {
      return
    }
    const at = Date.now()
    const entry: BootStep = { step, at, rel: at - boot.at }
    if (extra) {
      entry.extra = extra
    }
    boot.steps.push(entry)
    write(store)
  } catch {
    // 忽略
  }
}

export const hasStep = (step: string): boolean => {
  try {
    const store = read()
    const boot = ensureBoot(store)
    return boot.steps.some((entry) => entry.step === step)
  } catch {
    return false
  }
}

export const readBoots = (): BootRecord[] => read().boots.slice()

const DONE_STEP = 'first-frame'

const duration = (ms: number) => (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`)

const clock = (at: number) => {
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export type BootSummary = {
  /** 那一刻的时间 */
  label: string
  /** 是否走到了首屏 */
  finished: boolean
  /** 一句话结论 */
  verdict: string
  /** 逐步明细 */
  steps: string
}

const summarize = (boot: BootRecord, title: string): BootSummary => {
  const finishedStep = boot.steps.find((entry) => entry.step === DONE_STEP)
  const opened = boot.steps.some((entry) => entry.step === 'db-open')
  const dbFailed = boot.steps.find((entry) => entry.step === 'db-error')
  const last = boot.steps[boot.steps.length - 1]
  const verdict = finishedStep
    ? opened
      ? `到达首屏，首帧 ${duration(finishedStep.rel)}，数据库 ${duration(boot.steps.find((entry) => entry.step === 'db-open')?.rel ?? 0)}`
      : `到达首屏，但数据库${dbFailed ? `打开失败（${dbFailed.extra ?? '未知'}）` : '没有打开'}`
    : last
      ? `未到首屏，停在 ${last.step}（${duration(last.rel)}）`
      : '没有任何记录'
  return {
    label: `${title} ${clock(boot.at)}`,
    finished: finishedStep !== undefined && opened,
    verdict,
    steps: boot.steps.map((entry) => `${entry.step}@${duration(entry.rel)}`).join(' → '),
  }
}

/** 已经结束的启动记录（末尾那条是当前正在进行的，单独看）。 */
const finishedBoots = (): BootRecord[] => readBoots().slice(0, -1)

/** 当前这次启动的打点，面板里单独显示，不参与「上次失败」判断。 */
export const currentBootSummary = (): BootSummary | null => {
  const boots = readBoots()
  const last = boots[boots.length - 1]
  return last ? summarize(last, '本次启动') : null
}

/** 最近几次已结束的启动结论，新的在前。 */
export const bootSummaries = (limit = 6): BootSummary[] =>
  finishedBoots()
    .reverse()
    .slice(0, limit)
    .map((boot, index) => summarize(boot, index === 0 ? '上次' : '更早'))

/** 最近一次「没走到首屏」的已结束启动，用来在面板顶部报警。 */
export const lastFailedBoot = (): BootSummary | null => {
  for (const boot of finishedBoots().reverse()) {
    const summary = summarize(boot, '上次启动')
    if (!summary.finished) {
      return summary
    }
  }
  return null
}

/** 供复制用的纯文本时间线。 */
export const timelineText = (): string => {
  const boots = readBoots()
  return boots
    .map((boot) => {
      const head = `${clock(boot.at)} ${boot.steps.some((entry) => entry.step === DONE_STEP) ? '首屏成功' : '未到首屏'}`
      const body = boot.steps.map((entry) => `  ${entry.step} +${entry.rel}ms${entry.extra ? ` ${entry.extra}` : ''}`).join('\n')
      return `${head}\n${body}`
    })
    .join('\n')
}
