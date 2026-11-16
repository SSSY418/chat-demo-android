import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { IconPanelLeftOutline16, IconSearchOutline16, IconSettingsOutline16, NewChatIcon } from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { groupSessions } from '../../services/chat/sessionGroups.js'
import { searchMessages, type MessageSearchHit } from '../../services/chat/messageSearch.js'
import { newChat, removeSession, selectSession, useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import styles from './Sider.module.css'

/** 抽屉开合动画时长，与 Sider.module.css 里的 drawerIn / drawerOut 保持一致。 */
const DRAWER_ANIMATION = 150
/** 输入停顿多久开始搜索。 */
const SEARCH_DEBOUNCE = 180

/** 命中片段：命中词标色，两侧带省略的上下文。 */
const HitSnippet = ({ hit }: { hit: MessageSearchHit }) => (
  <span className={styles.resultSnippet}>
    {hit.before}
    <mark className={styles.mark}>{hit.match}</mark>
    {hit.after}
  </span>
)

/** 展开的侧边栏：搜索、按时间分组的会话列表、底部设置；移动端放在抽屉里，收起按钮关闭抽屉 */
export const Sider = ({ mobile = false }: { mobile?: boolean }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const [now, setNow] = useState(Date.now)
  const groups = useMemo(() => groupSessions(sessions, now, t), [sessions, now, t])
  const [deleting, setDeleting] = useState<SessionSummary | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<MessageSearchHit[]>([])
  const [searchPending, setSearchPending] = useState(false)
  const searchSeq = useRef(0)
  const keyword = query.trim()

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  // 输入停顿后才查库，避免每次按键都遍历全部会话
  useEffect(() => {
    if (!keyword) {
      searchSeq.current++
      setHits([])
      setSearchPending(false)
      return
    }
    setSearchPending(true)
    const seq = ++searchSeq.current
    const timer = setTimeout(() => {
      void searchMessages(keyword).then((result) => {
        if (seq === searchSeq.current) {
          setHits(result)
          setSearchPending(false)
        }
      })
    }, SEARCH_DEBOUNCE)
    return () => clearTimeout(timer)
  }, [keyword])

  const openHit = (hit: MessageSearchHit) => {
    setQuery('')
    selectSession(hit.sessionId)
    closeMobileSider()
  }

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      {mobile ? null : (
        <div className={styles.top}>
          <div className={styles.appName}>{t('appName')}</div>
          <IconButton
            size="m"
            icon={<IconPanelLeftOutline16 />}
            tooltip={t('collapseSiderbarButton')}
            tooltipPlacement="bottom"
            onClick={() => setSiderCollapsed(true)}
          />
        </div>
      )}
      <div className={styles.searchBox}>
        <span className={styles.searchIcon}>
          <IconSearchOutline16 />
        </span>
        <input
          className={styles.searchInput}
          value={query}
          placeholder={t('searchSessionsPlaceholder')}
          aria-label={t('searchSessions')}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {mobile ? null : (
        <button
          type="button"
          className={styles.newChat}
          onClick={() => {
            newChat()
            closeMobileSider()
          }}
        >
          <span className={styles.newChatIcon}>
            <NewChatIcon />
          </span>
          {t('newChat')}
        </button>
      )}
      <div className={styles.listWrap}>
        {keyword ? (
          <div className={styles.list}>
            {hits.length === 0 ? (
              <div className={styles.searchHint}>
                {searchPending ? t('searchSessionsHint') : t('searchSessionsEmpty')}
              </div>
            ) : (
              <>
                {hits.map((hit) => (
                  <button
                    key={hit.key}
                    type="button"
                    className={styles.resultItem}
                    onClick={() => openHit(hit)}
                  >
                    <span className={styles.resultTitle}>{hit.sessionTitle || t('untitledChat')}</span>
                    <HitSnippet hit={hit} />
                  </button>
                ))}
                {hits.length >= 60 ? (
                  <div className={styles.searchHint}>
                    {t('searchSessionsTruncated', { count: hits.length })}
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div className={styles.list}>
            {groups.map((group) => (
              <div key={group.key} className={styles.section}>
                <div className={styles.sectionHeader}>{group.label}</div>
                {group.sessions.map((session) => (
                  <SessionItem
                    key={session.id}
                    session={session}
                    active={session.id === activeId}
                    onDelete={() => setDeleting(session)}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className={styles.bottom}>
        <button type="button" className={styles.settings} onClick={() => openSettings('general')}>
          <span className={styles.settingsIcon}>
            <IconSettingsOutline16 />
          </span>
          <span className={styles.settingsLabel}>{t('settings')}</span>
        </button>
      </div>
      {deleting ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={async () => {
                  setDeletePending(true)
                  try {
                    if (await removeSession(deleting.id)) {
                      setDeleting(null)
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('deleteSessionWithFilesDescription')}
        </Modal>
      ) : null}
    </div>
  )
}

/** 移动端抽屉：从左侧滑入，占屏宽 88%，右侧留一条缝能看到聊天页；点空白区域关闭。 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  // 关闭时先播放退场动画再卸载
  const [rendered, setRendered] = useState(open)
  useEffect(() => {
    if (open) {
      setRendered(true)
      return
    }
    const timer = setTimeout(() => setRendered(false), DRAWER_ANIMATION)
    return () => clearTimeout(timer)
  }, [open])
  if (!rendered) {
    return null
  }
  const closing = !open
  return (
    <>
      <div
        className={clsx(styles.drawerMask, closing && styles.drawerMaskClosing)}
        onClick={closeMobileSider}
      />
      <div className={clsx(styles.drawer, closing ? styles.drawerClosing : styles.drawerOpening)}>
        <Sider mobile />
      </div>
    </>
  )
}
