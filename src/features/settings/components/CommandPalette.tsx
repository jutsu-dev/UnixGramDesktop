import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp, CornerDownLeft, Search } from 'lucide-react'

export type CommandEntry = {
  id: string
  title: string
  keywords: string
  group: string
  run: () => void
}

function normalize(value: string) {
  return value.toLocaleLowerCase('ru').replaceAll('ё', 'е')
}

export function CommandPalette({ entries }: { entries: readonly CommandEntry[] }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const activated = useRef(false)
  const opener = useRef<HTMLElement | null>(null)
  const [visible, setVisible] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const words = normalize(query.trim()).split(/\s+/).filter(Boolean)
  const results = visible ? entries.filter((entry) => {
    const searchable = normalize(`${entry.title} ${entry.keywords}`)
    return words.every((word) => searchable.includes(word))
  }) : []
  const groups = [...new Set(results.map((entry) => entry.group))]

  function open() {
    if (!dialog.current || dialog.current.open) return
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    activated.current = false
    setQuery('')
    setActive(0)
    setVisible(true)
  }

  useLayoutEffect(() => {
    if (!visible || !dialog.current || dialog.current.open) return
    dialog.current.showModal()
    input.current?.focus()
  }, [visible])

  useEffect(() => {
    const handle = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      if (event.code !== 'KeyK' && event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      open()
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [])

  function activate(entry: CommandEntry) {
    activated.current = true
    dialog.current?.close()
    entry.run()
  }

  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (!results.length || event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      activate(results[Math.min(active, results.length - 1)])
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = (active + (event.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length
      setActive(next)
      dialog.current?.querySelectorAll('li > button')[next]?.scrollIntoView({ block: 'nearest' })
    }
  }

  return <>
    <button className="settings-search" type="button" ref={trigger} onClick={open} aria-haspopup="dialog">
      <Search size={16} aria-hidden="true" /><span>Поиск и команды</span><kbd>Ctrl K</kbd>
    </button>
    <dialog className="command-dialog" ref={dialog} aria-label="Поиск и команды"
      onClose={() => {
        setVisible(false)
        if (!activated.current) {
          (opener.current ?? trigger.current)?.focus()
        }
      }}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current?.close()
      }}>
      {visible && <div className="command-panel">
        <div className="command-query">
          <Search size={20} aria-hidden="true" />
          <input ref={input} type="search" aria-label="Поиск настроек и команд" value={query} placeholder="Найти настройку или действие"
            onChange={(event) => { setQuery(event.target.value); setActive(0) }} onKeyDown={handleKeys} />
          <button type="button" className="command-dismiss" aria-label="Закрыть поиск" onClick={() => dialog.current?.close()}>Esc</button>
        </div>
        <p className="sr-only" aria-live="polite" aria-atomic="true">{results[active]?.title}</p>
        <div className="command-results">
          {groups.map((group) => (
            <div className="command-group" key={group}>
              <h2>{group}</h2>
              <ul>
                {results.filter((entry) => entry.group === group).map((entry) => {
                  const index = results.indexOf(entry)
                  return <li key={entry.id}>
                    <button type="button" data-active={index === active} onClick={() => activate(entry)}>
                      {entry.title}
                      {index === active && <CornerDownLeft size={15} aria-hidden="true" />}
                    </button>
                  </li>
                })}
              </ul>
            </div>
          ))}
          {!results.length && <p className="command-empty" role="status">Ничего не найдено</p>}
        </div>
        <div className="command-help" aria-hidden="true">
          <span><ArrowUp size={13} /><ArrowDown size={13} /> Выбор</span>
          <span><CornerDownLeft size={13} /> Открыть</span>
        </div>
      </div>}
    </dialog>
  </>
}
