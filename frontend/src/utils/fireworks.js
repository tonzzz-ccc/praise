const COLORS = ['#064e3b', '#065f46', '#059669', '#a7f3d0', '#ffffff']
const PARTICLE_COUNT = 28
const DURATION_MS = 1000
const GRAVITY = 260

const FAREWELL_GROW_MS = 550
const FAREWELL_MS = 1500
const FAREWELL_FADE_MS = 450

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

// Sign Out: an emerald circle grows from the account button until it covers the page, a short
// "See you soon" with the person's name rises in the middle, then the person is signed out and the
// veil fades away over the Login page. It always calls onDone (immediately when motion is reduced
// or anything fails), so signing out is never blocked by the animation.
export function playFarewell(onDone, { name, origin } = {}) {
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
    overlay.style.transition = `opacity ${FAREWELL_FADE_MS}ms ease`
    overlay.style.opacity = '0'
    setTimeout(() => overlay.remove(), FAREWELL_FADE_MS + 50)
  }

  try {
    if (prefersReducedMotion()) return finish()

    const box = origin?.getBoundingClientRect?.()
    const x = box ? box.left + box.width / 2 : window.innerWidth - 40
    const y = box ? box.top + box.height / 2 : 36
    // Far enough to cover the farthest corner of the screen.
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))

    overlay = document.createElement('div')
    overlay.setAttribute('aria-hidden', 'true')
    overlay.dataset.praiseFarewell = ''
    overlay.style.cssText = [
      'position:fixed;inset:0;z-index:9999;pointer-events:all;cursor:progress',
      'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px',
      'background:linear-gradient(135deg,#064e3b 0%,#065f46 55%,#047857 100%);color:#fff;font-family:inherit',
      `clip-path:circle(0px at ${x}px ${y}px)`,
      `transition:clip-path ${FAREWELL_GROW_MS}ms cubic-bezier(0.65,0,0.35,1)`,
    ].join(';')

    const line = (text, css) => {
      const element = document.createElement('div')
      element.textContent = text
      element.style.cssText = `opacity:0;transform:translateY(12px);transition:opacity 420ms ease,transform 420ms cubic-bezier(0.2,0.8,0.2,1);${css}`
      overlay.append(element)
      return element
    }
    const lines = [
      line('👋', 'font-size:40px;line-height:1;margin-bottom:6px'),
      line('See you soon', 'font-size:26px;font-weight:600;letter-spacing:-0.01em'),
      ...(name ? [line(name, 'font-size:15px;color:#a7f3d0')] : []),
    ]
    document.body.appendChild(overlay)

    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        overlay.style.clipPath = `circle(${radius}px at ${x}px ${y}px)`
      }),
    )
    lines.forEach((element, index) => {
      setTimeout(() => {
        element.style.opacity = '1'
        element.style.transform = 'none'
      }, FAREWELL_GROW_MS - 150 + index * 90)
    })

    setTimeout(finish, FAREWELL_MS)
  } catch {
    finish()
  }
}
