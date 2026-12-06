import { BellRing } from 'lucide-react'
import type { Preferences } from '../../../shared/ipc'
import { SettingsSection } from '../components/SettingsSection'
import { Toggle } from '../components/Toggle'
import type { UpdatePreference } from '../hooks/usePreferences'

type SystemSectionProps = {
  prefs: Preferences
  onChange: UpdatePreference
}

export function SystemSection({ prefs, onChange }: SystemSectionProps) {
  return (
    <SettingsSection
      icon={BellRing}
      title="Система"
      description="трей, Центр уведомлений Windows и восстановление сети"
    >
      <Toggle
        checked={prefs.trayUnreadBadge}
        label="Счётчик в трее"
        onChange={(value) => onChange('trayUnreadBadge', value)}
      />
      <Toggle
        checked={prefs.windowsNotifications}
        label="Уведомления Windows"
        note="Без текста сообщений и имён"
        onChange={(value) => onChange('windowsNotifications', value)}
      />
      <Toggle checked={prefs.quietHoursEnabled} label="Тихие часы"
        note="Приостанавливают уведомления клиента по местному времени"
        onChange={(value) => onChange('quietHoursEnabled', value)} />
      {prefs.quietHoursEnabled && <div className="time-settings">
        <label>Начало <input type="time" value={prefs.quietHoursStart}
          onChange={(event) => { if (event.target.value) onChange('quietHoursStart', event.target.value) }} /></label>
        <label>Конец <input type="time" value={prefs.quietHoursEnd}
          onChange={(event) => { if (event.target.value) onChange('quietHoursEnd', event.target.value) }} /></label>
        {prefs.quietHoursStart === prefs.quietHoursEnd && <small>При одинаковом времени уведомления не приглушаются.</small>}
      </div>}
      <Toggle
        checked={prefs.reconnectEnabled}
        label="Переподключаться при обрыве"
        onChange={(value) => onChange('reconnectEnabled', value)}
      />
    </SettingsSection>
  )
}
