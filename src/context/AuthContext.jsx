import { createContext, useState, useEffect, useCallback } from 'react'
import {
  AUTH_EXPIRED_EVENT,
  canSignInSilently,
  getAccessToken,
  getRedirectResult,
  getSavedEmail,
  getTokenExpiresAt,
  saveEmail,
  signOut as authSignOut,
  startSignIn
} from '../lib/auth.js'

export const AuthContext = createContext(null)

// Screens where the user may be typing. A renewal reloads the page, so on
// these we only renew once the token has actually run out.
const FORM_PATHS = ['/detail', '/import']
const RESUME_RENEW_BEFORE_MS = 10 * 60 * 1000
const CHECK_EVERY_MS = 30 * 1000

function onFormScreen() {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '')
  const path = window.location.pathname.slice(base.length) || '/'
  return FORM_PATHS.some(p => path.startsWith(p))
}

// Only one redirect per page load, even if React runs effects twice.
let renewing = false

export function AuthProvider({ children }) {
  const [accessToken, setAccessToken] = useState(getAccessToken)
  const [userEmail, setUserEmail] = useState(getSavedEmail)
  const [sheetId, setSheetIdState] = useState('102DPBAyklQVt_YGNacO0LTC9iE88AxK-xxqvIjyq3js')
  const [error, setError] = useState(() => getRedirectResult().error)
  // On launch with an expired token, renew silently instead of showing the sign-in screen.
  const [loading, setLoading] = useState(() => !getAccessToken() && canSignInSilently())

  const renew = useCallback(() => {
    if (renewing) return
    if (canSignInSilently()) {
      renewing = true
      setLoading(true)
      startSignIn({ silent: true })
    } else {
      setAccessToken(null)
    }
  }, [])

  // Launch with no valid token: go and get one silently (loading is already on).
  useEffect(() => {
    if (!loading || renewing) return
    renewing = true
    startSignIn({ silent: true })
  }, [loading])

  // Keep the signed-in email up to date after each new token.
  useEffect(() => {
    if (!accessToken) return
    if (userEmail && !getRedirectResult().fresh) return
    const controller = new AbortController()
    fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal
    })
      .then(res => (res.ok ? res.json() : null))
      .then(info => {
        if (info?.email) {
          saveEmail(info.email)
          setUserEmail(info.email)
        }
      })
      .catch(() => {
        // non-fatal, the saved email stays
      })
    return () => controller.abort()
  }, [accessToken, userEmail])

  // Renew before the token runs out: when the app comes back to the
  // foreground, on a timer while it stays open, and when Sheets rejects it.
  useEffect(() => {
    if (!accessToken) return

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const left = getTokenExpiresAt() - Date.now()
      if (left <= 0 || (left < RESUME_RENEW_BEFORE_MS && !onFormScreen())) renew()
    }
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !getAccessToken() && !onFormScreen()) renew()
    }, CHECK_EVERY_MS)

    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener(AUTH_EXPIRED_EVENT, renew)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener(AUTH_EXPIRED_EVENT, renew)
    }
  }, [accessToken, renew])

  const signIn = useCallback(() => {
    setError(null)
    startSignIn({ silent: false })
  }, [])

  const signOut = useCallback(() => {
    authSignOut()
    setAccessToken(null)
    setUserEmail('')
    setError(null)
  }, [])

  const saveSheetId = useCallback((id) => {
    localStorage.setItem('sheetId', id)
    setSheetIdState(id)
  }, [])

  return (
    <AuthContext.Provider value={{ accessToken, sheetId, loading, error, userEmail, signIn, signOut, saveSheetId }}>
      {children}
    </AuthContext.Provider>
  )
}
