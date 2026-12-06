/** Data shapes exchanged with the Rust process. Field names follow the camelCase serde output. */

export type GlassMode = 'frosted' | 'clear'

export type AccountProfile = {
  id: number
  label: string
}

export type ShortcutAction = 'focus' | 'messages' | 'unixplace' | 'settings'

export type Preferences = {
  theme: string
  liquidGlass: boolean
  glassStrength: number
  glassMode: GlassMode
  reduceTransparency: boolean
  compactChats: boolean
  largeChatText: boolean
  reduceMotion: boolean
  smoothScroll: boolean
  underlineLinks: boolean
  fullscreen: boolean
  alwaysOnTop: boolean
  zoom: number
  discordPresence: boolean
  discordShowSection: boolean
  trayUnreadBadge: boolean
  windowsNotifications: boolean
  newsEnabled: boolean
  quietHoursEnabled: boolean
  quietHoursStart: string
  quietHoursEnd: string
  reconnectEnabled: boolean
  globalHotkeys: boolean
  shortcutOverrides: Partial<Record<ShortcutAction, string | null>>
  activeAccount: number
  accounts: AccountProfile[]
}

export type SecurityStatus = {
  httpsOnly: boolean
  trustedHosts: string[]
  sessionStorage: string
  isolatedAccounts: number
  maxAccounts: number
  online: boolean
  notificationsPrivate: boolean
  discordPrivate: boolean
  globalHotkeys: boolean
  registeredHotkeys: number
  expectedHotkeys: number
  unavailableHotkeys: string[]
  version: string
}

export type DesktopUpdate = {
  currentVersion: string
  version: string
}

export type DesktopUpdateProgress = {
  downloadedBytes: number
  totalBytes: number | null
}

export type ProjectAnnouncement = {
  id: string
  publishedAt: string
  title: string
  body: string
}

export type ProjectNews = {
  items: ProjectAnnouncement[]
  stale: boolean
}

/** Windows settings page opened by `desktop_media_settings`. */
export type MediaDevice = 'microphone' | 'camera' | 'sound'

export type DiscordPresenceRequest = {
  enabled: boolean
  section: string
  showSection: boolean
}
