import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { DesktopUpdate, DesktopUpdateProgress, DiscordPresenceRequest, MediaDevice, Preferences, ProjectNews, SecurityStatus } from './types'

/**
 * The desktop IPC surface for the local settings window.
 * Nothing outside this module calls `invoke` directly.
 */

/** False in a plain browser (dev server, Storybook, e2e preview), where every command rejects. */
export function isDesktopRuntime(): boolean {
  return isTauri()
}

export function loadPreferences(): Promise<Preferences> {
  return invoke<Preferences>('desktop_preferences')
}

export function savePreferences(preferences: Preferences): Promise<Preferences> {
  return invoke<Preferences>('desktop_save_preferences', { preferences })
}

export function addAccount(label: string): Promise<Preferences> {
  return invoke<Preferences>('desktop_add_account', { label })
}

export function switchAccount(id: number): Promise<Preferences> {
  return invoke<Preferences>('desktop_switch_account', { id })
}

export function removeAccount(id: number): Promise<Preferences> {
  return invoke<Preferences>('desktop_remove_account', { id })
}

export function openCreatorProfile(): Promise<void> {
  return invoke<void>('desktop_open_creator_profile')
}

export function openMediaSettings(device: MediaDevice): Promise<void> {
  return invoke<void>('desktop_media_settings', { device })
}

export function loadSecurityStatus(): Promise<SecurityStatus> {
  return invoke<SecurityStatus>('desktop_security_status')
}

/** Resolves with a short human-readable connection state. */
export function setDiscordPresence({ enabled, section, showSection }: DiscordPresenceRequest): Promise<string> {
  return invoke<string>('discord_presence', { enabled, section, showSection })
}

export function runQuickAction(action: 'feed' | 'messages' | 'unixplace'): Promise<void> {
  return invoke<void>('desktop_quick_action', { action })
}

export function checkDesktopUpdate(): Promise<DesktopUpdate | null> {
  return invoke<DesktopUpdate | null>('desktop_check_update')
}

export function installDesktopUpdate(expectedVersion: string): Promise<void> {
  return invoke<void>('desktop_install_update', { expectedVersion })
}

export function loadProjectNews(): Promise<ProjectNews> {
  return invoke<ProjectNews>('desktop_project_news')
}

async function listenInSettings<T>(event: 'desktop-open-updates' | 'desktop-update-progress', receive: (payload: T) => void) {
  const stop = await listen<T>(event, ({ payload }) => receive(payload), { target: { kind: 'WebviewWindow', label: 'settings' } })
  return async () => stop()
}

export function listenForUpdateSettings(open: () => void) {
  return listenInSettings('desktop-open-updates', open)
}

export function listenForUpdateProgress(receive: (progress: DesktopUpdateProgress) => void) {
  return listenInSettings('desktop-update-progress', receive)
}
