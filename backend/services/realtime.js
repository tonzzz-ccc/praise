// Live updates over a WebSocket at /api/ws, shared by the whole app. Two kinds of message:
// - { type: 'unread', count }: this user's unread notification count changed (the bell).
// - { type: 'changed', topics }: data of these kinds was changed by someone (see changeTopics in
//   routes/api.js). Open pages showing that data reload it through the normal, permission-checked
//   API. The message carries only topic names, never data, so it reveals nothing a user may not see.
//
// Each browser tab sends a random tab id (?tab= on the socket URL, X-Praise-Tab on API calls), so the
// tab that made a change is not told about it again: it already reloads after its own save.
//
// The browser cannot set an Authorization header on a WebSocket, so it sends its sign-in token as
// the second subprotocol: new WebSocket(url, ['praise', token]). The server answers with 'praise'.
const { WebSocketServer } = require('ws')
const { db } = require('../config/db')
const { getSessionUser } = require('./auth')

const PATH = '/api/ws'
const PROTOCOL = 'praise'
const HEARTBEAT_MS = 30 * 1000
// Every 10th heartbeat (about 5 minutes) each connection's session is checked again, so a signed-out
// or deactivated account stops receiving updates.
const RECHECK_EVERY = 10

// user id -> the open sockets of that user (one per tab).
const clients = new Map()

async function unreadCount(userId) {
  const [[{ unread }]] = await db.query('SELECT COUNT(*) AS unread FROM praise_notifications WHERE recipient_id = ? AND is_read = 0', [
    userId,
  ])
  return Number(unread)
}

// Tab ids are short random strings made by the browser; anything else is ignored.
function cleanTabId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null
}

function send(socket, payload) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(payload))
}

function track(socket) {
  let sockets = clients.get(socket.userId)
  if (!sockets) clients.set(socket.userId, (sockets = new Set()))
  sockets.add(socket)
  socket.on('close', () => {
    sockets.delete(socket)
    if (sockets.size === 0 && clients.get(socket.userId) === sockets) clients.delete(socket.userId)
  })
}

// Sends each listed user still connected their current unread count. Never throws: a missed push
// is caught up by the bell's fallback check or the next push.
async function pushUnread(userIds) {
  const connected = [...new Set(userIds)].filter((id) => clients.has(id))
  await Promise.all(
    connected.map(async (id) => {
      try {
        const count = await unreadCount(id)
        for (const socket of clients.get(id) ?? []) send(socket, { type: 'unread', count })
      } catch (error) {
        console.error('Could not push the unread count:', error.message)
      }
    }),
  )
}

// Tells every connected tab that data of these topics changed, except the tab that changed it.
function broadcastChange(topics, fromTab) {
  if (!topics?.length) return
  const payload = { type: 'changed', topics }
  for (const sockets of clients.values()) {
    for (const socket of sockets) if (!fromTab || socket.tabId !== fromTab) send(socket, payload)
  }
}

// Closes the live connections opened with this sign-in token (used on sign-out).
function closeSession(token) {
  if (!token) return
  for (const sockets of clients.values()) {
    for (const socket of sockets) if (socket.token === token) socket.close(4001, 'Signed out')
  }
}

function reject(socket, status, text) {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

function attach(server) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    handleProtocols: (protocols) => (protocols.has(PROTOCOL) ? PROTOCOL : false),
  })

  server.on('upgrade', async (req, socket, head) => {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost')
    if (pathname !== PATH) return reject(socket, 404, 'Not Found')

    const offered = (req.headers['sec-websocket-protocol'] ?? '').split(',').map((value) => value.trim())
    const token = offered.find((value) => value !== PROTOCOL)
    let user = null
    try {
      user = offered.includes(PROTOCOL) ? await getSessionUser(token) : null
    } catch (error) {
      console.error('WebSocket sign-in check failed:', error.message)
    }
    if (!user) return reject(socket, 401, 'Unauthorized')

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.userId = user.id
      ws.token = token
      ws.tabId = cleanTabId(searchParams.get('tab'))
      ws.isAlive = true
      ws.beats = 0
      ws.on('pong', () => {
        ws.isAlive = true
      })
      // The browser only listens; anything it sends is ignored.
      ws.on('error', () => ws.terminate())
      track(ws)
      void pushUnread([user.id])
    })
  })

  // Drops connections that stopped answering (a closed laptop, a lost network) and re-checks sessions.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate()
        continue
      }
      ws.isAlive = false
      ws.ping()
      ws.beats += 1
      if (ws.beats % RECHECK_EVERY === 0) {
        getSessionUser(ws.token)
          .then((user) => {
            if (!user || user.id !== ws.userId) ws.close(4001, 'Signed out')
          })
          .catch(() => {})
      }
    }
  }, HEARTBEAT_MS)
  heartbeat.unref()
  wss.on('close', () => clearInterval(heartbeat))

  return wss
}

module.exports = { attach, broadcastChange, cleanTabId, closeSession, pushUnread }
