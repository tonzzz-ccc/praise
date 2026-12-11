import { useCallback, useEffect, useState } from 'react'
import { useLiveRefresh } from './useLiveRefresh'

// Runs load when it changes. Pass a function from useCallback, or one defined outside the component.
//
// Options:
// - live: topics this data depends on (e.g. ['nominations', 'awarding']). When someone else changes
//   that data the hook reloads it quietly: the old data stays on screen and `loading` stays false.
//   Leave it out for data PRAISE never changes (EMIS employees) or a form being edited.
export function useApi(load, { live } = {}) {
  const [request, setRequest] = useState({ version: 0, quiet: false })
  const [result, setResult] = useState({ data: null, error: null, load: null, version: -1 })
  const { version } = request

  useEffect(() => {
    let isCurrent = true
    load().then(
      (data) => isCurrent && setResult({ data, error: null, load, version }),
      (error) => isCurrent && setResult((current) => ({ data: current.data, error, load, version })),
    )
    return () => {
      isCurrent = false
    }
  }, [load, version])

  const reload = useCallback(() => setRequest((current) => ({ version: current.version + 1, quiet: false })), [])
  const refresh = useCallback(() => setRequest((current) => ({ version: current.version + 1, quiet: true })), [])

  useLiveRefresh(live, refresh)

  return {
    data: result.data,
    error: result.error,
    loading: result.load !== load || (result.version !== version && !request.quiet),
    reload,
    refresh,
  }
}
