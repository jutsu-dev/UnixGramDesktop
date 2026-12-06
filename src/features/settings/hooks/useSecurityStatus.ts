import { useCallback, useEffect, useRef, useState } from 'react'
import { isDesktopRuntime, loadSecurityStatus, type SecurityStatus } from '../../../shared/ipc'

export function useSecurityStatus() {
  const [security, setSecurity] = useState<SecurityStatus | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const generation = useRef({ counter: 0 })

  const refresh = useCallback(() => {
    if (!isDesktopRuntime()) return
    const request = ++generation.current.counter
    void loadSecurityStatus().then((status) => {
      if (request !== generation.current.counter) return
      setSecurity(status)
      setUnavailable(false)
    }).catch(() => {
      if (request === generation.current.counter) setUnavailable(true)
    })
  }, [])

  useEffect(() => {
    const sequence = generation.current
    refresh()
    return () => { sequence.counter++ }
  }, [refresh])

  return { security, refresh, unavailable }
}
