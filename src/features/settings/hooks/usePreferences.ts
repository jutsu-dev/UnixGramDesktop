import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { DEFAULT_PREFERENCES, isDesktopRuntime, loadPreferences, savePreferences, setDiscordPresence, type Preferences } from '../../../shared/ipc'

export type UpdatePreference = <K extends keyof Preferences>(key: K, value: Preferences[K]) => void

type Options = {
  setStatus: (message: string) => void
  onSaved: () => void
}

type AccountFields = 'accounts' | 'activeAccount'
type SettingKey = Exclude<keyof Preferences, AccountFields>

const settingKeys = (Object.keys(DEFAULT_PREFERENCES) as (keyof Preferences)[])
  .filter((key): key is SettingKey => key !== 'accounts' && key !== 'activeAccount')

function settingsEqual(a: Preferences, b: Preferences, key: SettingKey) {
  if (key !== 'shortcutOverrides') return a[key] === b[key]
  const left = a.shortcutOverrides ?? {}
  const right = b.shortcutOverrides ?? {}
  return (['focus', 'messages', 'unixplace', 'settings'] as const)
    .every((action) => (left[action] ?? null) === (right[action] ?? null))
}

function restoreSetting<K extends SettingKey>(target: Preferences, source: Preferences, key: K) {
  target[key] = source[key]
}

export function usePreferences({ setStatus, onSaved }: Options): {
  prefs: Preferences
  setPrefs: Dispatch<SetStateAction<Preferences>>
  update: UpdatePreference
  save: () => Promise<void>
  reset: () => void
  dirty: boolean
  saving: boolean
  ready: boolean
} {
  const [prefs, setPrefs] = useState(DEFAULT_PREFERENCES)
  const [saved, setSaved] = useState(DEFAULT_PREFERENCES)
  const [saving, setSaving] = useState(false)
  const [ready, setReady] = useState(() => !isDesktopRuntime())
  const pendingEdits = useRef(new Set<keyof Preferences>())
  const inFlight = useRef(false)
  const dirty = settingKeys.some((key) => !settingsEqual(prefs, saved, key))

  useEffect(() => {
    if (!isDesktopRuntime()) return
    let cancelled = false
    void loadPreferences().then((loaded) => {
      if (cancelled) return
      const snapshot = { ...DEFAULT_PREFERENCES, ...loaded }
      const edited = new Set(pendingEdits.current)
      setSaved(snapshot)
      setPrefs((current) => {
        const draft = { ...snapshot }
        for (const key of settingKeys) {
          if (!edited.has(key)) continue
          if (key === 'shortcutOverrides') {
            draft.shortcutOverrides = { ...snapshot.shortcutOverrides, ...current.shortcutOverrides }
          } else {
            restoreSetting(draft, current, key)
          }
        }
        return draft
      })
      setReady(true)
    }).catch(() => {
      if (!cancelled) setStatus('Не удалось загрузить сохранённые настройки')
    })
    return () => { cancelled = true }
  }, [setStatus])

  const update: UpdatePreference = (key, value) => {
    if (!ready) pendingEdits.current.add(key)
    setStatus('')
    setPrefs((current) => ({ ...current, [key]: value }))
  }

  function reset() {
    pendingEdits.current.clear()
    setPrefs((current) => ({ ...saved, accounts: current.accounts, activeAccount: current.activeAccount }))
    setStatus('')
  }

  async function save() {
    if (inFlight.current || !ready || !dirty || !isDesktopRuntime()) return
    inFlight.current = true
    setSaving(true)
    setStatus('Сохраняем изменения…')
    const submitted = prefs
    try {
      const confirmed = await savePreferences(submitted)
      setSaved(confirmed)
      setPrefs((current) => {
        const draft = { ...confirmed }
        for (const key of settingKeys) {
          if (!settingsEqual(current, submitted, key)) restoreSetting(draft, current, key)
        }
        return draft
      })
      const discordChanged = submitted.discordPresence !== saved.discordPresence ||
        submitted.discordShowSection !== saved.discordShowSection
      if (discordChanged) {
        const state = await setDiscordPresence({
          enabled: confirmed.discordPresence, section: 'UnixGram', showSection: confirmed.discordShowSection,
        }).catch(() => 'не удалось обновить')
        setStatus(confirmed.discordPresence ? `Применено · Discord: ${state}` : 'Применено')
      } else {
        setStatus('Применено')
      }
      onSaved()
    } catch {
      setStatus('Не удалось применить. Изменения сохранены в черновике')
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return { prefs, setPrefs, update, save, reset, dirty, saving, ready }
}
