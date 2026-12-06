import { Check, Moon, Sparkles, Sun } from 'lucide-react'
import type { GlassMode, Preferences } from '../../../shared/ipc'
import { themes, type Theme } from '../../../shared/theme/themes'
import { RangeRow } from '../components/RangeRow'
import { Toggle } from '../components/Toggle'
import type { UpdatePreference } from '../hooks/usePreferences'
import { MAX_PANEL_OPACITY, minPanelOpacity } from '../glass'

const PRIMARY_IDS = ['light', 'oled'] as const
const PRIMARY = PRIMARY_IDS.map((id) => themes.find((theme) => theme.id === id)!)
const ADDITIONAL = themes.filter((theme) => !PRIMARY.some((primary) => primary.id === theme.id))
const GLASS_MODES: readonly { mode: GlassMode; label: string }[] = [
  { mode: 'frosted', label: 'Матовое' },
  { mode: 'clear', label: 'Прозрачное' },
]

type AppearanceSectionProps = {
  prefs: Preferences
  panelOpacity: number
  onChange: UpdatePreference
}

export function AppearanceSection({ prefs, panelOpacity, onChange }: AppearanceSectionProps) {
  const transparencyPercent = prefs.reduceTransparency ? 0 : Math.round((1 - panelOpacity) * 100)

  function themeChoice(theme: Theme, primary: boolean) {
    const Icon = theme.id === 'light' ? Sun : Moon
    return <label className={`theme-card ${primary ? 'theme-primary' : ''} ${prefs.theme === theme.id ? 'active' : ''}`.trim()} key={theme.id}>
      <input type="radio" name="theme" value={theme.id} aria-label={theme.title}
        checked={prefs.theme === theme.id} onChange={() => onChange('theme', theme.id)} />
      {primary ? (
        <span className={`theme-sample theme-sample-${theme.id}`} aria-hidden="true">
          <span /><span /><Icon size={15} />
        </span>
      ) : <i className="theme-swatch" style={{ backgroundColor: theme.accent }} aria-hidden="true" />}
      <span className="theme-name"><strong>{theme.title}</strong><small>{theme.note}</small></span>
      {prefs.theme === theme.id && <Check className="theme-selected" size={15} aria-hidden="true" />}
    </label>
  }

  return <div className="appearance-layout">
    <div className="appearance-controls">
      <fieldset className="theme-picker">
        <legend>Тема</legend>
        <div className="theme-grid primary-themes">{PRIMARY.map((theme) => themeChoice(theme, true))}</div>
        <details className="additional-themes" open={!PRIMARY.some((theme) => theme.id === prefs.theme) || undefined}>
          <summary>Дополнительные темы</summary>
          <div className="theme-grid extra-themes">{ADDITIONAL.map((theme) => themeChoice(theme, false))}</div>
        </details>
      </fieldset>
      <section className="glass-section" aria-label="Материал поверхностей">
        <Toggle checked={prefs.liquidGlass} label="Liquid Glass" note="Прозрачность панелей и меню"
          onChange={(value) => onChange('liquidGlass', value)} />
        {prefs.liquidGlass && <>
          <div className="glass-modes" role="group" aria-label="Вид стекла">
            {GLASS_MODES.map(({ mode, label }) => (
              <button key={mode} type="button" aria-pressed={prefs.glassMode === mode}
                onClick={() => onChange('glassMode', mode)}>{label}</button>
            ))}
          </div>
          <RangeRow icon={Sparkles} label="Прозрачность" ariaLabel="Прозрачность панелей"
            valueLabel={`${transparencyPercent}%`} value={panelOpacity}
            min={minPanelOpacity(prefs.glassMode).toFixed(2)} max={MAX_PANEL_OPACITY.toFixed(2)} step="0.01"
            disabled={prefs.reduceTransparency} onChange={(value) => onChange('glassStrength', value)} />
          <Toggle checked={prefs.reduceTransparency} label="Без прозрачности" note="Использовать сплошные поверхности"
            onChange={(value) => onChange('reduceTransparency', value)} />
        </>}
      </section>
      <section className="glass-section" aria-label="Отображение чата">
        <Toggle checked={prefs.compactChats} label="Компактный текст"
          onChange={(value) => onChange('compactChats', value)} />
        <Toggle checked={prefs.largeChatText} label="Крупный текст"
          onChange={(value) => onChange('largeChatText', value)} />
      </section>
    </div>

    <div className="appearance-preview"><Preview prefs={prefs} /></div>
  </div>
}

function Preview({ prefs }: { prefs: Preferences }) {
  return <section className="chat-preview" aria-label="Предпросмотр чата" data-theme={prefs.theme}
    data-compact={prefs.compactChats} data-large={prefs.largeChatText}>
    <h3>Предпросмотр чата</h3>
    <div className="preview-window">
      <div className="preview-title"><span className="preview-avatar" aria-hidden="true">А</span><strong>Алекс</strong></div>
      <div className="preview-messages">
        <p>Привет! Ты на связи?</p>
        <p>Да, уже здесь.</p>
        <p className="preview-link">Открыть обсуждение</p>
      </div>
      <div className="preview-compose">Написать сообщение <span aria-hidden="true">↗</span></div>
    </div>
  </section>
}
