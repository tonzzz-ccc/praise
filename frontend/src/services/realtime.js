import { openLiveSocket } from './api'

// One live-update WebSocket per tab, shared by the whole app (the server side is
// backend/services/realtime.js). Parts of the app subscribe to its messages:
// - { type: 'unread', count }: the bell's unread count.
// - { type: 'changed', topics }: someone changed data of these kinds; pages reload what they show.
// - { type: 'resync' }: made here after the connection comes back, since changes may have been
//   missed while it was down. Treat it as "everything changed".
//
// The socket opens while anything is subscribed and the tab is signed in. When it drops it reconnects
// with a growing delay (1 s, 2 s, 4 s … up to 30 s), and at once when the tab becomes visible again.

const RETRY_MIN_MS = 1000
const RETRY_MAX_MS = 30 * 1000
// Route changes unsubscribe and resubscribe in the same moment, so wait a little before closing.
const IDLE_CLOSE_MS = 2000
const SIGNED_OUT = 4001

const listeners = new Set()
const statusListeners = new Set()
let socket = null
let connected = false
let missedChanges = false
let retryTimer = null
let idleTimer = null
let retryDelay = RETRY_MIN_MS

function setConnected(value) {
  if (connected === value) return
  connected = value
  statusListeners.forEach((listener) => listener(value))
}

function emit(message) {
  for (const listener of listeners) {
    try {
      listener(message)
    } catch (error) {
      console.error('Live update handler failed:', error)
    }
  }
}

function connect() {
  clearTimeout(retryTimer)
  retryTimer = null
  if (socket || listeners.size === 0) return
  let next = null
  try {
    next = openLiveSocket()
  } catch {
    next = null
  }
  // Signed out: nothing to do until something subscribes again after sign-in.
  if (!next) return
  socket = next

  next.onopen = () => {
    retryDelay = RETRY_MIN_MS
    setConnected(true)
    if (missedChanges) {
      missedChanges = false
      emit({ type: 'resync' })
    }
  }
  next.onmessage = (event) => {
    let data
    try {
      data = JSON.parse(event.data)
    } catch {
      return
    }
    if (data && typeof data.type === 'string') emit(data)
  }
  next.onclose = (event) => {
    if (socket !== next) return
    socket = null
    setConnected(false)
    if (event.code === SIGNED_OUT || listeners.size === 0) {
      missedChanges = false
      return
    }
    missedChanges = true
    retryTimer = setTimeout(connect, retryDelay)
    retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS)
  }
}

function disconnect() {
  clearTimeout(retryTimer)
  retryTimer = null
  missedChanges = false
  if (!socket) return
  const closing = socket
  socket = null
  closing.onclose = null
  closing.onmessage = null
  setConnected(false)
  // Closing one that is still connecting logs a browser warning, so let it open first.
  if (closing.readyState === WebSocket.CONNECTING) closing.onopen = () => closing.close()
  else closing.close()
}

// Coming back to the tab (or waking the PC) reconnects at once instead of waiting for the retry.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || socket || listeners.size === 0) return
    retryDelay = RETRY_MIN_MS
    connect()
  })
}

// Calls listener with every live message. Returns the unsubscribe function.
export function subscribeLive(listener) {
  listeners.add(listener)
  clearTimeout(idleTimer)
  connect()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(() => listeners.size === 0 && disconnect(), IDLE_CLOSE_MS)
    }
  }
}

// Calls listener(true/false) when the connection opens or drops. Returns the unsubscribe function.
export function subscribeLiveStatus(listener) {
  statusListeners.add(listener)
  return () => statusListeners.delete(listener)
}

export const isLiveConnected = () => connected

// True when a live message means data of one of these topics may have changed.
export function affectsTopics(message, topics) {
  if (message.type === 'resync') return true
  return message.type === 'changed' && Array.isArray(message.topics) && message.topics.some((topic) => topics.includes(topic))
}
