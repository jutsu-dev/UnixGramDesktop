import { useLayoutEffect, useRef } from 'react'
import { Download, Newspaper, RefreshCw } from 'lucide-react'
import { SettingsSection } from '../components/SettingsSection'
import { Toggle } from '../components/Toggle'
import type { useProjectUpdates } from '../hooks/useProjectUpdates'
import './UpdatesSection.css'

const dates = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'UTC' })
const byteSize = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })

function formatBytes(bytes: number) {
  const megabytes = bytes >= 1_000_000
  return `${byteSize.format(bytes / (megabytes ? 1_000_000 : 1000))} ${megabytes ? 'МБ' : 'КБ'}`
}

export const UPDATE_CHECK_LABEL = 'Проверить обновления'
export const NEWS_REFRESH_LABEL = 'Обновить новости'
export const NEWS_TOGGLE_LABEL = 'Уведомления о новостях'

type Props = {
  desktop: boolean
  installedVersion?: string
  installBlocked: boolean
  newsEnabled: boolean
  windowsNotifications: boolean
  onNewsEnabledChange: (enabled: boolean) => void
  updates: ReturnType<typeof useProjectUpdates>
}

export function UpdatesSection({
  desktop, installedVersion, installBlocked, newsEnabled, windowsNotifications, onNewsEnabledChange, updates,
}: Props) {
  const { updateStatus, progress, news, newsError, loadingNews, check, install, refreshNews } = updates
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const checkButton = useRef<HTMLButtonElement>(null)
  const handoffStatus = useRef<HTMLParagraphElement>(null)
  const installProgress = useRef<HTMLParagraphElement>(null)
  const phase = updateStatus.phase
  const candidate = 'candidate' in updateStatus ? updateStatus.candidate : undefined
  const currentVersion = candidate?.currentVersion ?? installedVersion
  const installing = phase === 'installing'
  const checkDisabled = !desktop || phase === 'checking' || installing || phase === 'handed-off'
  const progressValue = progress?.totalBytes ? Math.floor(progress.downloadedBytes / progress.totalBytes * 100) : undefined
  const progressText = progressValue !== undefined ? `${progressValue}%`
    : progress?.downloadedBytes ? `Получено ${formatBytes(progress.downloadedBytes)}` : undefined

  useLayoutEffect(() => {
    if (installing) installProgress.current?.focus()
    if (!dialog.current?.open || (phase !== 'handed-off' && phase !== 'install-error')) return
    dialog.current.close()
    if (phase === 'install-error') checkButton.current?.focus()
    else handoffStatus.current?.focus()
  }, [installing, phase])

  const updateMessage = {
    idle: desktop ? 'Проверьте, вышла ли новая версия.' : 'Обновление доступно в приложении Windows.',
    checking: 'Проверяем обновления…',
    current: 'Новых версий нет.',
    available: `Доступна версия ${candidate?.version}.`,
    installing: progressValue === 100 ? 'Проверяем подпись обновления…' : 'Загружаем и проверяем обновление…',
    'handed-off': 'Установщик запущен. Клиент закроется для обновления.',
    'check-error': 'Проверка обновлений не удалась.',
    'install-error': 'Установка не началась. Проверьте обновления ещё раз.',
  }[phase]

  const newsMessage = !desktop ? 'Новости доступны в приложении Windows.'
    : loadingNews ? 'Загружаем новости…'
    : newsError ? 'Не удалось обновить новости.'
    : news?.stale ? 'Свежие новости недоступны. Показана сохранённая копия.'
    : news && news.items.length === 0 ? 'Пока нет объявлений.'
    : news ? '' : 'Загрузите объявления UnixGram Desktop.'

  return <>
    <SettingsSection icon={Download} title="Обновление клиента">
      <div className="project-updates">
        <dl className="project-update-versions">
          <div><dt>Установлена</dt><dd>{currentVersion ?? '—'}</dd></div>
          {candidate && <div><dt>Доступна</dt><dd>{candidate.version}</dd></div>}
        </dl>
        <p className="project-update-status" role="status" aria-label="Состояние обновления" tabIndex={-1}
          ref={handoffStatus}>{updateMessage}</p>
        {'error' in updateStatus && <p className="project-update-error">{updateStatus.error}</p>}
        <div className="project-update-actions">
          <button type="button" className="secondary-button" ref={checkButton} disabled={checkDisabled}
            onClick={() => void check()}>
            <RefreshCw size={15} aria-hidden="true" /> {UPDATE_CHECK_LABEL}
          </button>
          {phase === 'available' && <button type="button" className="secondary-button project-update-install"
            aria-haspopup="dialog" disabled={installBlocked} onClick={() => {
              dialog.current?.showModal()
              cancel.current?.focus()
            }}>
            <Download size={15} aria-hidden="true" /> Установить обновление
          </button>}
        </div>
        {phase === 'available' && installBlocked && <p className="project-update-note">
          Перед установкой примените или отмените изменения в настройках и дождитесь завершения операций с профилями.
        </p>}
      </div>
      <dialog ref={dialog} className="confirm-dialog project-update-dialog" aria-labelledby="update-confirm-title"
        aria-describedby="update-confirm-description" onCancel={(event) => {
          if (installing) event.preventDefault()
        }}>
        <form method="dialog">
          <h3 id="update-confirm-title">Установить версию {candidate?.version}?</h3>
          <p id="update-confirm-description">
            Клиент закроется, чтобы установщик NSIS обновил приложение. Сохраните работу в окнах UnixGram и UnixPlace.
          </p>
          {installing && <div className="project-update-progress">
            <p ref={installProgress} tabIndex={-1} role="status">{updateMessage}</p>
            <progress aria-label="Загрузка обновления" aria-valuetext={progressText} max={100} value={progressValue} />
            {progressText && <small aria-hidden="true">{progressText}</small>}
          </div>}
          <div className="confirm-actions">
            <button type="submit" ref={cancel} disabled={installing}>Отменить</button>
            <button type="button" className="project-update-install" disabled={installBlocked || phase !== 'available'}
              onClick={() => void install()}>Подтвердить установку</button>
          </div>
        </form>
      </dialog>
    </SettingsSection>

    <SettingsSection icon={Newspaper} title="Новости проекта">
      <Toggle checked={newsEnabled} label={NEWS_TOGGLE_LABEL}
        note={windowsNotifications ? 'Уведомления Windows учитывают тихие часы.' : 'Для доставки включите уведомления Windows.'}
        onChange={onNewsEnabledChange} />
      <div className="project-updates">
        <div className="project-update-actions">
          <button type="button" className="secondary-button" disabled={!desktop || loadingNews}
            onClick={() => void refreshNews()}>
            <RefreshCw size={15} aria-hidden="true" /> {NEWS_REFRESH_LABEL}
          </button>
        </div>
        <p className="project-update-status" role="status" aria-label="Состояние загрузки новостей">{newsMessage}</p>
        {newsError && newsError !== 'Не удалось загрузить новости' && <p className="project-update-error">{newsError}</p>}
        {news && news.items.length > 0 && <ul className="project-news-list" aria-label="Объявления UnixGram Desktop">
          {news.items.map(({ id, publishedAt, title, body }) => (
            <li key={id}>
              <article>
                <h3>{title}</h3>
                {Number.isFinite(Date.parse(publishedAt)) &&
                  <time dateTime={publishedAt}>{dates.format(new Date(publishedAt))}</time>}
                <p>{body}</p>
              </article>
            </li>
          ))}
        </ul>}
      </div>
    </SettingsSection>
  </>
}
