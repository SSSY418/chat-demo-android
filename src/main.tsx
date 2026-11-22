// 必须先于其它模块执行：给老内核补上 ES2023 数组方法
import './app/polyfills.js'
import { hasStep, mark } from './app/bootTimeline.js'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { ensureKatex } from './services/markdown/katex.js'
import { installDiagHooks } from './services/diagnostics.js'
import './app/theme.css'
import './app/global.css'

mark('js-start')
installDiagHooks()
ensureKatex()
setupTheme()

createRoot(document.getElementById('root') as HTMLElement).render(<App />)

// 首屏首帧：连等两帧，说明浏览器真的把这一帧画出来了
requestAnimationFrame(() => {
  requestAnimationFrame(() => mark('first-frame'))
})

// 兜底：12 秒还没画出首帧就记一笔，方便对照白屏那次停在哪
setTimeout(() => {
  if (!hasStep('first-frame')) {
    mark('frame-timeout', '12s 内未画出首屏')
  }
}, 12_000)
