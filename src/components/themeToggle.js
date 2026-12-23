import React, { useEffect, useState } from 'react'

const THEME_COLORS = { light: '#FAFAFA', dark: '#121219' }

const setTheme = (theme) => {
  document.documentElement.setAttribute('data-theme', theme)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEME_COLORS[theme])
}

// Crossfade between themes where the browser supports view transitions
// (timing is in _variables.scss). Reduced motion, or no support: instant.
const applyTheme = (theme) => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduce || !document.startViewTransition) {
    setTheme(theme)
    return
  }
  // .theme-vt hands the knob's slide to the view transition (it has its
  // own view-transition-name), so it slides once instead of ghosting.
  const root = document.documentElement
  root.classList.add('theme-vt')
  const transition = document.startViewTransition(() => setTheme(theme))
  transition.finished.finally(() => root.classList.remove('theme-vt'))
}

const savedTheme = () => {
  try {
    const saved = localStorage.getItem('theme')
    return saved === 'light' || saved === 'dark' ? saved : null
  } catch (e) {
    return null
  }
}

// A switch: the knob slides right for dark. Its position and icon come
// from data-theme on <html> (see _layout.scss), so it's right from first
// paint; React state only drives aria-checked.
const ThemeToggle = () => {
  const [theme, setThemeState] = useState(null)

  useEffect(() => {
    setThemeState(document.documentElement.getAttribute('data-theme') || 'light')

    // Keep following the system setting until someone picks a theme here.
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e) => {
      if (savedTheme()) return
      const next = e.matches ? 'dark' : 'light'
      applyTheme(next)
      setThemeState(next)
    }
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  const toggle = () => {
    const current = document.documentElement.getAttribute('data-theme')
    const next = current === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    setThemeState(next)
    try {
      localStorage.setItem('theme', next)
    } catch (e) {}
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={theme === 'dark'}
      aria-label="Dark mode"
      className="theme-toggle"
      onClick={toggle}
    >
      <span className="theme-toggle__track" aria-hidden="true">
        <span className="theme-toggle__knob">
          <svg className="theme-toggle__sun" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
            <circle cx="12" cy="12" r="4.2" />
            <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M5.3 18.7l1.5-1.5M17.2 6.8l1.5-1.5" />
          </svg>
          <svg className="theme-toggle__moon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round">
            <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2z" />
          </svg>
        </span>
      </span>
    </button>
  )
}

export default ThemeToggle
