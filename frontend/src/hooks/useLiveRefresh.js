import { useEffect, useRef } from 'react'
import { affectsTopics, subscribeLive } from '../services/realtime'

// Wait this long after a change before reloading, so a burst of changes (a Secretariat ticking
// several documents) causes one reload, not many.
const SETTLE_MS = 400

// Calls refresh when someone else changes data of one of these topics (see CHANGE_TOPICS in
// backend/routes/api.js), and after the live connection comes back. While the tab is hidden the
// reload waits until it is shown again. Pass null or an empty list to turn it off.
export function useLiveRefresh(topics, refresh) {
  const refreshRef = useRef(refresh)
  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])

  const topicKey = topics?.length ? topics.join(',') : ''

  useEffect(() => {
    if (!topicKey) return undefined
    const watched = topicKey.split(',')
    let timer = null
    let pending = false

    const run = () => {
      timer = null
      if (document.visibilityState === 'visible') refreshRef.current?.()
      else pending = true
    }
    const onVisible = () => {
      if (pending && document.visibilityState === 'visible') {
        pending = false
        refreshRef.current?.()
      }
    }
    const unsubscribe = subscribeLive((message) => {
      if (!affectsTopics(message, watched)) return
      clearTimeout(timer)
      timer = setTimeout(run, SETTLE_MS)
    })
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      unsubscribe()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [topicKey])
}
