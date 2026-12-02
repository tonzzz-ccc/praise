import { useEffect, useMemo, useState } from 'react'
import { ThemeModeContext } from '../hooks/useThemeMode'

const STORAGE_KEY = 'praise.theme'

// Night mode is remembered per browser. Before anyone picks, it follows the computer's setting.
function readStoredMode() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'dark' || stored === 'light') return stored
  } catch {
    // Storage blocked: fall back to the computer's setting.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export default function ThemeModeProvider({ children }) {
  const [mode, setMode] = useState(readStoredMode)

  // theme.css switches the page colours on this attribute; App switches the Ant Design theme.
  useEffect(() => {
    document.documentElement.dataset.theme = mode
  }, [mode])

  const value = useMemo(
    () => ({
      isDark: mode === 'dark',
      toggle: () =>
        setMode((current) => {
          const next = current === 'dark' ? 'light' : 'dark'
          try {
            localStorage.setItem(STORAGE_KEY, next)
          } catch {
            // Still applies until the page reloads.
          }
          return next
        }),
    }),
    [mode],
  )

  return <ThemeModeContext.Provider value={value}>{children}</ThemeModeContext.Provider>
}
