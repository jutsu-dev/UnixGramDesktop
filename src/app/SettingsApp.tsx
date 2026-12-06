import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bell, ChevronRight, Gamepad2, Keyboard, MessageSquare, Monitor, PackageCheck, Palette, ShieldCheck, Users } from 'lucide-react'
import { ApplyButton } from '../features/settings/components/ApplyButton'
import { CommandPalette, type CommandEntry } from '../features/settings/components/CommandPalette'
import { glassAttribute } from '../features/settings/glass'
import { useAccountActions } from '../features/settings/hooks/useAccountActions'
import { useDesktopActions } from '../features/settings/hooks/useDesktopActions'
import { usePreferences } from '../features/settings/hooks/usePreferences'
import { useProjectUpdates } from '../features/settings/hooks/useProjectUpdates'
import { useSecurityStatus } from '../features/settings/hooks/useSecurityStatus'
import { useSettingsPalette } from '../features/settings/hooks/useSettingsPalette'
import { AccountsSection } from '../features/settings/sections/AccountsSection'
import { AppearanceSection } from '../features/settings/sections/AppearanceSection'
import { ChatsSection } from '../features/settings/sections/ChatsSection'
import { DevicesSection } from '../features/settings/sections/DevicesSection'
import { DiscordSection } from '../features/settings/sections/DiscordSection'
import { HotkeysSection } from '../features/settings/sections/HotkeysSection'
import { SecuritySection } from '../features/settings/sections/SecuritySection'
import { SystemSection } from '../features/settings/sections/SystemSection'
import { NEWS_REFRESH_LABEL, NEWS_TOGGLE_LABEL, UPDATE_CHECK_LABEL, UpdatesSection } from '../features/settings/sections/UpdatesSection'
import { WindowSection } from '../features/settings/sections/WindowSection'
import { isDesktopRuntime, listenForUpdateProgress, listenForUpdateSettings, runQuickAction } from '../shared/ipc'
import '../styles/settings.css'

const SECTIONS = [
  { id: 'appearance', title: 'Оформление', icon: Palette, keywords: 'темы светлая чёрная цвет стекло liquid glass' },
  { id: 'chats', title: 'Чаты', icon: MessageSquare, keywords: 'чтение текст анимации ссылки прокрутка' },
  { id: 'accounts', title: 'Аккаунты', icon: Users, keywords: 'профиль выбор слот сессия вход' },
  { id: 'system', title: 'Уведомления', icon: Bell, keywords: 'трей непрочитанные без звука связь система' },
  { id: 'window', title: 'Окно и устройства', icon: Monitor, keywords: 'размер полный экран звук звонки' },
  { id: 'hotkeys', title: 'Горячие клавиши', icon: Keyboard, keywords: 'клавиатура шорткаты сочетания' },
  { id: 'discord', title: 'Discord', icon: Gamepad2, keywords: 'интеграции присутствие rich presence' },
  { id: 'security', title: 'Приватность', icon: ShieldCheck, keywords: 'безопасность статус диагностика разрешённые сайты версия' },
  { id: 'updates', title: 'Обновления и новости', icon: PackageCheck, keywords: 'релиз версия обновить скачать установки подписка объявления' },
] as const

type SectionId = (typeof SECTIONS)[number]['id']

const SETTINGS = [
  { section: 'appearance', title: 'Liquid Glass', keywords: 'стекло прозрачность размытие' },
  { section: 'chats', title: 'Компактный текст', keywords: 'плотность размер' },
  { section: 'chats', title: 'Меньше анимаций', keywords: 'движение доступность' },
  { section: 'window', title: 'Масштаб', keywords: 'zoom размер окно' },
  { section: 'window', title: 'Микрофон', keywords: 'звонок разрешение звук' },
  { section: 'system', title: 'Уведомления Windows', keywords: 'звук тишина уведомить' },
  { section: 'system', title: 'Переподключаться при обрыве', keywords: 'интернет восстановление сеть' },
  { section: 'system', title: 'Счётчик в трее', keywords: 'непрочитанные значок' },
  { section: 'system', title: 'Тихие часы', keywords: 'уведомления тишина не беспокоить время' },
  { section: 'hotkeys', title: 'Глобальные сочетания', keywords: 'хоткеи комбинации' },
  { section: 'updates', title: NEWS_TOGGLE_LABEL, keywords: 'Windows настройки новости объявления' },
] as const satisfies readonly { section: SectionId; title: string; keywords: string }[]

export default function SettingsApp() {
  const desktop = isDesktopRuntime()
  const [status, setStatus] = useState('')
  const [section, setSection] = useState<SectionId>(() => new URLSearchParams(location.search).get('section') === 'updates'
    ? 'updates' : 'appearance')
  const [focusRequest, setFocusRequest] = useState<{ label?: string }>()
  const content = useRef<HTMLDivElement>(null)
  const { security, refresh: refreshSecurity, unavailable: statusUnavailable } = useSecurityStatus()
  const { prefs, setPrefs, update, save, reset, dirty, saving, ready } = usePreferences({
    setStatus, onSaved: refreshSecurity,
  })
  const accounts = useAccountActions({ saving: saving || !ready, setPrefs, setStatus, onChanged: refreshSecurity })
  const { openCreator, openDeviceSettings } = useDesktopActions({ setStatus })
  const updates = useProjectUpdates(desktop)
  const { onProgress } = updates
  const { style, panelOpacity } = useSettingsPalette(prefs)
  const current = SECTIONS.find((item) => item.id === section)!

  const navigate = useCallback((id: SectionId, label?: string) => {
    setSection(id)
    setFocusRequest({ label })
  }, [])

  useEffect(() => {
    if (!desktop) return
    let active = true
    const listeners = [
      listenForUpdateSettings(() => { if (active) navigate('updates') }),
      listenForUpdateProgress((progress) => { if (active) onProgress(progress) }),
    ]
    const unlisten: Array<() => Promise<void>> = []
    for (const listener of listeners) {
      void listener.then((stop) => {
        if (!active) return stop()
        unlisten.push(stop)
      }).catch(() => undefined)
    }
    return () => {
      active = false
      for (const stop of unlisten) void stop().catch(() => undefined)
    }
  }, [desktop, navigate, onProgress])

  useLayoutEffect(() => {
    if (!focusRequest || !content.current) return
    const scope = content.current
    scope.scrollTop = 0
    const target = focusRequest.label && Array.from(scope.querySelectorAll<HTMLElement>('input, button'))
      .find((element) => (element.getAttribute('aria-label') ?? element.textContent?.trim()) === focusRequest.label)
    if (target) {
      target.focus()
    } else {
      scope.querySelector<HTMLElement>('#settings-page-title')?.focus()
    }
  }, [focusRequest])

  const commands: CommandEntry[] = [
    ...SECTIONS.map((item) => ({
      id: item.id, title: item.title, group: 'Разделы', keywords: item.keywords,
      run: () => navigate(item.id),
    })),
    ...SETTINGS.map((item) => ({
      id: item.title, title: item.title, group: 'Настройки', keywords: item.keywords,
      run: () => navigate(item.section, item.title),
    })),
  ]
  if (desktop) {
    for (const [title, keywords] of [[UPDATE_CHECK_LABEL, 'проверить версия установщик'], [NEWS_REFRESH_LABEL, 'загрузить объявления']] as const) {
      commands.push({ id: title, title, group: 'Настройки', keywords, run: () => navigate('updates', title) })
    }
    for (const [action, title] of [['feed', 'Открыть ленту'], ['messages', 'Открыть сообщения'], ['unixplace', 'Открыть UnixPlace']] as const) {
      commands.push({
        id: action, title, group: 'Быстрые действия', keywords: action,
        run: () => void runQuickAction(action).catch(() => setStatus('Не удалось открыть раздел')),
      })
    }
    for (const item of prefs.accounts) {
      commands.push({
        id: `account-${item.id}`, title: `Открыть профиль «${item.label}»`, group: 'Быстрые действия',
        keywords: 'аккаунт слот', run: () => void accounts.switchTo(item.id),
      })
    }
  }

  return (
    <main className="settings-app" style={style} data-theme={prefs.theme}
      data-glass={glassAttribute(prefs)} data-motion={prefs.reduceMotion ? 'reduce' : 'normal'}>
      <aside className="settings-sidebar">
        <div className="settings-brand">
          <span className="settings-brand-mark" aria-hidden="true">U</span>
          <div><span>UnixGram Desktop</span><h1>Настройки</h1></div>
        </div>
        <CommandPalette entries={commands} />
        <nav className="settings-nav" aria-label="Разделы настроек">
          {SECTIONS.map(({ id, title, icon: Icon }) => (
            <button type="button" key={id} aria-current={section === id ? 'page' : undefined}
              onClick={() => navigate(id)}>
              <Icon size={17} aria-hidden="true" /><span>{title}</span>
            </button>
          ))}
        </nav>
      </aside>

      <div className="settings-workspace">
        <header className="settings-header">
          <span>Настройки</span><ChevronRight size={14} aria-hidden="true" /><span>{current.title}</span>
        </header>
        <div className="settings-content" ref={content}>
          <div className="settings-page" data-section={section}>
            <h2 id="settings-page-title" tabIndex={-1}>{current.title}</h2>
            {section === 'appearance' && <AppearanceSection prefs={prefs} panelOpacity={panelOpacity} onChange={update} />}
            {section === 'chats' && <ChatsSection prefs={prefs} onChange={update} />}
            {section === 'accounts' && <AccountsSection accounts={prefs.accounts} activeAccount={prefs.activeAccount}
              isDesktopRuntime={desktop} newLabel={accounts.label} onNewLabelChange={accounts.setLabel}
              onAdd={() => void accounts.add()} onSwitch={(id) => void accounts.switchTo(id)}
              onRemove={(id) => void accounts.remove(id)} onOpenCreatorProfile={openCreator} />}
            {section === 'system' && <SystemSection prefs={prefs} onChange={update} />}
            {section === 'window' && <>
              <WindowSection prefs={prefs} onChange={update} />
              <DevicesSection isDesktopRuntime={desktop} onOpenDeviceSettings={openDeviceSettings} />
            </>}
            {section === 'hotkeys' && <HotkeysSection prefs={prefs} security={security} onChange={update} />}
            {section === 'discord' && <DiscordSection prefs={prefs} onChange={update} />}
            {section === 'security' && <SecuritySection security={security} unavailable={statusUnavailable} onRefresh={refreshSecurity} />}
            {section === 'updates' && <UpdatesSection desktop={desktop} installedVersion={security?.version}
              installBlocked={!ready || dirty || saving || accounts.busy}
              newsEnabled={prefs.newsEnabled} windowsNotifications={prefs.windowsNotifications}
              onNewsEnabledChange={(value) => update('newsEnabled', value)} updates={updates} />}
          </div>
        </div>

        <footer className="settings-footer">
          <span role="status">{dirty && (!status || status.startsWith('Применено')) ? 'Есть несохранённые изменения' : status}</span>
          {dirty && <button type="button" className="secondary-button" disabled={saving || accounts.busy}
            onClick={reset}>Отменить</button>}
          <ApplyButton isDesktopRuntime={desktop} busy={!ready || !dirty || saving || accounts.busy} onApply={() => void save()} />
        </footer>
      </div>
    </main>
  )
}
