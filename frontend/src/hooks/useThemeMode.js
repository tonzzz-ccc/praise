import { createContext, useContext } from 'react'

export const ThemeModeContext = createContext({ isDark: false, toggle: () => {} })

export function useThemeMode() {
  return useContext(ThemeModeContext)
}
