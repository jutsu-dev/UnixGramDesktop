import { useState, type KeyboardEvent } from 'react'
import { Keyboard } from 'lucide-react'
import type { Preferences, SecurityStatus, ShortcutAction } from '../../../shared/ipc'
import { SettingsSection } from '../components/SettingsSection'
import { Toggle } from '../components/Toggle'
import type { UpdatePreference } from '../hooks/usePreferences'

const SHORTCUTS: readonly { id: ShortcutAction; primary: string; legacy: string; title: string }[] = [
  { id: 'focus', primary: 'Ctrl+Shift+1', legacy: 'Ctrl+Alt+U', title: 'Открыть UnixGram' },
  { id: 'messages', primary: 'Ctrl+Shift+2', legacy: 'Ctrl+Alt+M', title: 'Сообщения' },
  { id: 'unixplace', primary: 'Ctrl+Shift+3', legacy: 'Ctrl+Alt+G', title: 'UnixPlace' },
  { id: 'settings', primary: 'Ctrl+Shift+4', legacy: 'Ctrl+Alt+S', title: 'Настройки' },
]

function capture(event: KeyboardEvent<HTMLInputElement>) {
  const match = /^(?:Key([A-Z])|Digit([0-9])|(F(?:[1-9]|1[0-2])))$/.exec(event.code)
  if (!match || !(event.ctrlKey || event.altKey || event.metaKey)) return
  const key = match.slice(1).find(Boolean)
  const modifiers = [
    event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super',
  ].filter(Boolean)
  return [...modifiers, key].join('+')
}

export function HotkeysSection({ prefs, security, onChange }: {
  prefs: Preferences
  security: SecurityStatus | null
  onChange: UpdatePreference
}) {
  const [message, setMessage] = useState('')
  const overrides = prefs.shortcutOverrides ?? {}

  function change(action: ShortcutAction, binding: string | null) {
    onChange('shortcutOverrides', { ...overrides, [action]: binding })
  }

  function record(event: KeyboardEvent<HTMLInputElement>, action: ShortcutAction) {
    if (event.key === 'Tab' || event.key === 'Escape') return
    event.preventDefault()
    const binding = capture(event)
    if (!binding) {
      setMessage('Нажмите Ctrl, Alt или Win вместе с буквой, цифрой либо F1–F12.')
      return
    }
    if (binding === 'Ctrl+K' || binding === 'Super+K') {
      setMessage('Это сочетание открывает поиск и команды.')
      return
    }
    const conflict = SHORTCUTS.find((entry) => entry.id !== action &&
      [overrides[entry.id] || entry.primary, entry.legacy].includes(binding))
    if (conflict) {
      setMessage(`Это сочетание уже назначено: ${conflict.title}.`)
      return
    }
    change(action, binding)
    setMessage('Сочетание записано. Примените изменения.')
  }

  let registration = 'Регистрация сочетаний проверяется после применения.'
  if (security?.unavailableHotkeys.length) registration = `Заняты: ${security.unavailableHotkeys.join(', ')}`
  else if (security) registration = `Зарегистрировано ${security.registeredHotkeys} из ${security.expectedHotkeys}`

  return <SettingsSection icon={Keyboard} title="Сочетания Windows"
    description="Поставьте фокус на поле и нажмите новое сочетание.">
    <Toggle checked={prefs.globalHotkeys} label="Глобальные сочетания" onChange={(value) => onChange('globalHotkeys', value)} />
    <div className="shortcut-editor" aria-label="Сочетания клавиш">
      {SHORTCUTS.map((entry) => (
        <div className="shortcut-edit-row" key={entry.id}>
          <label htmlFor={`shortcut-${entry.id}`}>{entry.title}</label>
          <input id={`shortcut-${entry.id}`} type="text" readOnly aria-label={`Сочетание: ${entry.title}`}
            value={overrides[entry.id] || entry.primary} onKeyDown={(event) => record(event, entry.id)} />
          <button type="button" disabled={!overrides[entry.id]}
            aria-label={`Сбросить сочетание: ${entry.title}`} onClick={() => { change(entry.id, null); setMessage('Восстановлено исходное сочетание.') }}>Сбросить</button>
        </div>
      ))}
    </div>
    <p className="shortcut-status" role="status">{message || (prefs.globalHotkeys ? registration : 'Глобальные сочетания выключены.')}</p>
    <p className="shortcut-legacy">Дополнительные сочетания Ctrl + Alt + U/M/G/S остаются доступны.</p>
  </SettingsSection>
}
