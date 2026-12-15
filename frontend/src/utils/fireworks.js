const COLORS = ['#064e3b', '#065f46', '#059669', '#a7f3d0', '#ffffff']
const PARTICLE_COUNT = 28
const DURATION_MS = 1000
const GRAVITY = 260

const FAREWELL_MS = 600
const FAREWELL_FADE_MS = 300

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

// Plays one burst on a temporary canvas attached to the page, so it keeps running
// after the Login page is replaced by the dashboard. It removes itself when done.
export function playFireworks({ x, y }) {
  if (prefersReducedMotion()) return

  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return

  const scale = window.devicePixelRatio || 1
  canvas.width = window.innerWidth * scale
  canvas.height = window.innerHeight * scale
  canvas.setAttribute('aria-hidden', 'true')
  canvas.dataset.praiseFireworks = ''
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:9999'
  context.scale(scale, scale)
  document.body.appendChild(canvas)

  const particles = Array.from({ length: PARTICLE_COUNT }, (_, index) => {
    const angle = (index / PARTICLE_COUNT) * Math.PI * 2 + Math.random() * 0.3
    const speed = 110 + Math.random() * 170
    return {
      velocityX: Math.cos(angle) * speed,
      velocityY: Math.sin(angle) * speed,
      radius: 1.5 + Math.random() * 1.5,
      color: COLORS[index % COLORS.length],
    }
  })

  const start = performance.now()

  const draw = (now) => {
    const seconds = (now - start) / 1000
    const progress = (now - start) / DURATION_MS
    if (progress >= 1) {
      canvas.remove()
      return
    }

    context.clearRect(0, 0, window.innerWidth, window.innerHeight)
    context.globalAlpha = 1 - progress * progress
    for (const particle of particles) {
      // Slows each spark as it spreads, then lets it fall.
      const spread = (1 - Math.exp(-3 * seconds)) / 3
      context.beginPath()
      context.arc(
        x + particle.velocityX * spread,
        y + particle.velocityY * spread + 0.5 * GRAVITY * seconds * seconds,
        particle.radius,
        0,
        Math.PI * 2,
      )
      context.fillStyle = particle.color
      context.fill()
    }

    requestAnimationFrame(draw)
  }

  requestAnimationFrame(draw)
}

// Sign Out: the page softly fades to the background colour with a quiet "Signing out" line, the
// person is signed out, and the veil fades away over the Login page. It always calls onDone
// (immediately when motion is reduced or anything fails), so signing out is never blocked.
export function playFarewell(onDone) {
  let done = false
  let overlay = null
  const finish = () => {
    if (done) return
    done = true
    try {
      onDone?.()
    } catch {
      // Signing out is the caller's job; nothing more to do here.
    }
    if (!overlay) return
    // The overlay sits on <body>, so it outlives the page and fades out over the Login page.
    overlay.style.opacity = '0'
    setTimeout(() => overlay.remove(), FAREWELL_FADE_MS + 50)
  }

  try {
    if (prefersReducedMotion()) return finish()

    overlay = document.createElement('div')
    overlay.setAttribute('aria-hidden', 'true')
    overlay.dataset.praiseFarewell = ''
    overlay.textContent = 'Signing out…'
    overlay.style.cssText = [
      'position:fixed;inset:0;z-index:9999;pointer-events:all;cursor:progress',
      'display:flex;align-items:center;justify-content:center',
      'background:var(--p-bg,#f5f5f7);color:var(--p-muted,#6b7280);font-family:inherit;font-size:14px',
      `opacity:0;transition:opacity ${FAREWELL_FADE_MS}ms ease`,
    ].join(';')
    document.body.appendChild(overlay)
    requestAnimationFrame(() => requestAnimationFrame(() => (overlay.style.opacity = '1')))

    setTimeout(finish, FAREWELL_MS)
  } catch {
    finish()
  }
}
