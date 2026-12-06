import { useCallback, useRef, useState } from 'react'
import {
  checkDesktopUpdate, installDesktopUpdate, loadProjectNews, type DesktopUpdate, type DesktopUpdateProgress, type ProjectNews,
} from '../../../shared/ipc'

type UpdateStatus =
  | { phase: 'idle' | 'checking' | 'current' }
  | { phase: 'available' | 'installing' | 'handed-off'; candidate: DesktopUpdate }
  | { phase: 'check-error' | 'install-error'; error: string }

function commandError(error: unknown, fallback: string) {
  return typeof error === 'string' && error.trim() ? error : fallback
}

export function useProjectUpdates(desktop: boolean) {
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({ phase: 'idle' })
  const [progress, setProgress] = useState<DesktopUpdateProgress | null>(null)
  const [news, setNews] = useState<ProjectNews>()
  const [newsError, setNewsError] = useState('')
  const [loadingNews, setLoadingNews] = useState(false)
  const updatePending = useRef(false)
  const installPending = useRef(false)
  const newsPending = useRef(false)

  const onProgress = useCallback((next: DesktopUpdateProgress) => {
    if (!installPending.current || !next || !Number.isSafeInteger(next.downloadedBytes) || next.downloadedBytes < 0) return
    setProgress((previous) => {
      const receivedTotal = next.totalBytes !== null && Number.isSafeInteger(next.totalBytes) && next.totalBytes > 0
        ? next.totalBytes : null
      const totalBytes = previous?.totalBytes ?? receivedTotal
      const downloadedBytes = Math.max(previous?.downloadedBytes ?? 0, next.downloadedBytes)
      return { totalBytes, downloadedBytes: totalBytes === null ? downloadedBytes : Math.min(totalBytes, downloadedBytes) }
    })
  }, [])

  async function check() {
    if (!desktop || updatePending.current || updateStatus.phase === 'handed-off') return
    updatePending.current = true
    setUpdateStatus({ phase: 'checking' })
    try {
      const candidate = await checkDesktopUpdate()
      setUpdateStatus(candidate ? { phase: 'available', candidate } : { phase: 'current' })
    } catch (error) {
      setUpdateStatus({ phase: 'check-error', error: commandError(error, 'Не удалось проверить обновления') })
    } finally {
      updatePending.current = false
    }
  }

  async function install() {
    if (!desktop || updatePending.current || updateStatus.phase !== 'available') return
    const { candidate } = updateStatus
    updatePending.current = true
    installPending.current = true
    setProgress(null)
    setUpdateStatus({ phase: 'installing', candidate })
    try {
      await installDesktopUpdate(candidate.version)
      setUpdateStatus({ phase: 'handed-off', candidate })
    } catch (error) {
      setUpdateStatus({ phase: 'install-error', error: commandError(error, 'Не удалось запустить обновление') })
    } finally {
      updatePending.current = false
      installPending.current = false
    }
  }

  async function refreshNews() {
    if (!desktop || newsPending.current) return
    newsPending.current = true
    setLoadingNews(true)
    setNewsError('')
    try {
      setNews(await loadProjectNews())
    } catch (error) {
      setNewsError(commandError(error, 'Не удалось загрузить новости'))
    } finally {
      newsPending.current = false
      setLoadingNews(false)
    }
  }

  return { updateStatus, progress, onProgress, news, newsError, loadingNews, check, install, refreshNews }
}
