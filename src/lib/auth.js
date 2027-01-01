// Google OAuth 2.0 for a static, server-less web app.
//
// Why a full-page redirect instead of the Google Identity Services popup:
// the popup flow keeps the access token only in memory, so it is gone every
// time the app is closed, and its "silent" refresh (prompt: 'none') still
// opens a popup. Browsers block popups that are not started by a tap, which
// is always the case on app launch, so the user was sent back to the sign-in
// screen on every reopen. A redirect needs no popup, so it can renew the
// token silently on launch, and the token is kept in localStorage so a
// reopen within its lifetime needs no network round trip at all.

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets email profile'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'

const TOKEN_KEY = 'auth.token' // { accessToken, expiresAt }
const EMAIL_KEY = 'auth.email'
const PENDING_KEY = 'auth.pending' // { state, returnTo, historyState, silent, at }
const SILENT_FAILED_KEY = 'auth.silentFailedAt'

// Treat a token as expired this long before Google does, so a request never
// goes out with a token that dies on the way.
const EXPIRY_MARGIN_MS = 60 * 1000
// After a silent attempt fails, don't try again for this long. This stops a
// redirect loop if Google can't sign the user in without asking.
const SILENT_RETRY_AFTER_MS = 2 * 60 * 1000
// A pending sign-in older than this is stale and ignored.
const PENDING_TTL_MS = 5 * 60 * 1000

export const REDIRECT_URI = new URL(import.meta.env.BASE_URL, window.location.origin).href
export const AUTH_EXPIRED_EVENT = 'auth:expired'

let redirectResult = { error: null, silent: false, fresh: false }

function readJSON(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function writeJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value))
}

function readToken() {
  const token = readJSON(TOKEN_KEY)
  if (!token?.accessToken || !token.expiresAt) return null
  if (token.expiresAt - EXPIRY_MARGIN_MS <= Date.now()) return null
  return token
}

export function getAccessToken() {
  return readToken()?.accessToken ?? null
}

export function getTokenExpiresAt() {
  return readToken()?.expiresAt ?? 0
}

export function clearAccessToken() {
  localStorage.removeItem(TOKEN_KEY)
}

export function getSavedEmail() {
  return localStorage.getItem(EMAIL_KEY) ?? ''
}

export function saveEmail(email) {
  if (email) localStorage.setItem(EMAIL_KEY, email)
}

export function getRedirectResult() {
  return redirectResult
}

// Can we renew the token without showing anything to the user?
// Only for someone who signed in before and didn't sign out.
export function canSignInSilently() {
  if (!CLIENT_ID || !getSavedEmail()) return false
  const failedAt = Number(localStorage.getItem(SILENT_FAILED_KEY) ?? 0)
  return Date.now() - failedAt > SILENT_RETRY_AFTER_MS
}

// Send the browser to Google. With silent: true, Google signs the user in
// without any screen if they are still signed in to Google and already gave
// consent, otherwise it comes straight back with an error.
export function startSignIn({ silent = false } = {}) {
  if (!CLIENT_ID) throw new Error('Google sign-in is not configured for this build.')

  const email = getSavedEmail()
  const state = crypto.randomUUID()
  writeJSON(PENDING_KEY, {
    state,
    returnTo: window.location.pathname + window.location.search,
    historyState: window.history.state ?? null,
    silent,
    at: Date.now()
  })

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state
  })
  if (email) params.set('login_hint', email)
  if (silent) params.set('prompt', 'none')
  else if (!email) params.set('prompt', 'select_account')

  window.location.assign(`${AUTH_URL}?${params}`)
}

// Call once at startup, before the router reads the URL. Picks up the token
// (or error) Google put in the URL fragment, saves it, and puts the URL back
// to the page the user was on.
export function consumeRedirectResult() {
  const pending = readJSON(PENDING_KEY)
  const fragment = new URLSearchParams(window.location.hash.slice(1))
  const hasResult = fragment.has('access_token') || fragment.has('error')

  if (!hasResult) {
    // Came back without a result, for example with the back button from a
    // Google error page. Don't try silently again straight away.
    if (pending && Date.now() - pending.at < PENDING_TTL_MS && pending.silent) {
      localStorage.setItem(SILENT_FAILED_KEY, String(Date.now()))
    }
    localStorage.removeItem(PENDING_KEY)
    return redirectResult
  }

  localStorage.removeItem(PENDING_KEY)
  const valid = pending && pending.state === fragment.get('state') && Date.now() - pending.at < PENDING_TTL_MS

  // Drop the token from the address bar and restore the page and its router state.
  const returnTo = valid ? pending.returnTo : window.location.pathname + window.location.search
  window.history.replaceState(valid ? pending.historyState : null, '', returnTo)

  if (!valid) {
    redirectResult = { error: 'Sign-in could not be verified. Please try again.', silent: false, fresh: false }
    return redirectResult
  }

  const error = fragment.get('error')
  if (error) {
    if (pending.silent) localStorage.setItem(SILENT_FAILED_KEY, String(Date.now()))
    redirectResult = {
      error: pending.silent ? null : error === 'access_denied' ? 'Sign-in was cancelled.' : `Sign-in failed (${error}).`,
      silent: pending.silent,
      fresh: false
    }
    return redirectResult
  }

  const expiresIn = Number(fragment.get('expires_in') ?? 3600)
  writeJSON(TOKEN_KEY, { accessToken: fragment.get('access_token'), expiresAt: Date.now() + expiresIn * 1000 })
  localStorage.removeItem(SILENT_FAILED_KEY)
  redirectResult = { error: null, silent: pending.silent, fresh: true }
  return redirectResult
}

// Called by the Sheets client when Google rejects the token.
export function reportAuthExpired() {
  clearAccessToken()
  window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT))
}

export function signOut() {
  const token = readJSON(TOKEN_KEY)?.accessToken
  if (token) {
    // Fire and forget, the local sign-out doesn't depend on it.
    fetch(REVOKE_URL, { method: 'POST', mode: 'no-cors', body: new URLSearchParams({ token }) }).catch(() => {})
  }
  clearAccessToken()
  localStorage.removeItem(EMAIL_KEY)
  localStorage.removeItem(SILENT_FAILED_KEY)
  localStorage.removeItem(PENDING_KEY)
}
