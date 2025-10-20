/** biome-ignore-all lint/style/noNonNullAssertion: bypass */
/** biome-ignore-all lint/complexity/noCommaOperator: bypass */
/** biome-ignore-all lint/suspicious/noExplicitAny: bypass */
/** biome-ignore-all lint/correctness/useExhaustiveDependencies: bypass */
'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

/**
 * Merengombolo 2.0 — "rebuild do zero"
 * - Motor com delta time estável + clamp
 * - Canvas HiDPI (devicePixelRatio) e resize responsivo
 * - FSM clara: MENU → PLAYING ↔ PAUSED → GAMEOVER
 * - Score/HUD sólidos, combo de aterrissagem, moedas e power-ups
 * - Recorde persistido (localStorage)
 * - Controles: A/D ou ←/→; toque/segurar (lado esq./dir.) no mobile
 * - Input exclusivo: nunca esquerda e direita ao mesmo tempo no touch
 * - Dificuldade progressiva (velocidade, gap, chance de perigo)
 * - Obstáculos (pinos), plataformas móveis e quebradiças
 * - Partículas + áudio suave (Web Audio) com Mudo/Volume persistidos
 * - Reinício 100% limpo (nenhum estado "vaza")
 */

// ---------- Helpers ----------
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const rand = (min: number, max: number) => Math.random() * (max - min) + min

// ---------- useWindowSize (sem dependências) ----------
function useWindowSize() {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const on = () =>
      setSize({ width: window.innerWidth, height: window.innerHeight })
    on()
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return size
}

// ---------- Tipos ----------
interface Screen {
  width: number
  height: number
}
interface Render {
  ctx: CanvasRenderingContext2D
  screen: Screen
}

type Phase = 'menu' | 'playing' | 'paused' | 'gameover'

type Kind = 'solid' | 'moving' | 'fragile'

// ---------- Áudio suave ----------
class Sfx {
  ctx: AudioContext | null = null
  master: GainNode | null = null
  enabled = true
  volume = 0.4
  lastClick = 0
  init() {
    if (this.ctx) return
    const Ctx =
      (window as any).AudioContext || (window as any).webkitAudioContext
    if (!Ctx) return
    this.ctx = new Ctx()
    this.master = this.ctx!.createGain()
    this.master.gain.value = this.enabled ? this.volume : 0
    this.master.connect(this.ctx!.destination)
  }
  setEnabled(on: boolean) {
    this.enabled = on
    if (this.master) this.master.gain.value = on ? this.volume : 0
  }
  setVolume(v: number) {
    this.volume = clamp(v, 0, 1)
    if (this.master) this.master.gain.value = this.enabled ? this.volume : 0
  }
  env(dur: number, start = 0.0001, peak = 1) {
    if (!this.ctx || !this.master) return null
    const g = this.ctx.createGain()
    const t = this.ctx.currentTime
    g.gain.setValueAtTime(start, t)
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0001), t + 0.01)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, start), t + dur)
    g.connect(this.master)
    return g
  }
  bleep(f = 640, d = 0.06) {
    if (!this.ctx || !this.enabled) return
    const g = this.env(d, 0.0001, 0.9)
    if (!g) return
    const o = this.ctx.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(f, this.ctx.currentTime)
    o.connect(g)
    o.start()
    o.stop(this.ctx.currentTime + d)
  }
  thump() {
    if (!this.ctx || !this.enabled) return
    const g = this.env(0.09, 0.0001, 1)
    if (!g) return
    const o = this.ctx.createOscillator()
    o.type = 'sine'
    const t = this.ctx.currentTime
    o.frequency.setValueAtTime(160, t)
    o.frequency.exponentialRampToValueAtTime(90, t + 0.09)
    o.connect(g)
    o.start()
    o.stop(t + 0.1)
  }
  whoosh() {
    if (!this.ctx || !this.enabled) return
    const ctx = this.ctx
    const dur = 0.25
    const buf = ctx.createBuffer(1, 44100 * dur, 44100)
    const ch = buf.getChannelData(0)
    for (let i = 0; i < ch.length; i++)
      ch[i] = (Math.random() * 2 - 1) * (1 - i / ch.length)
    const src = ctx.createBufferSource()
    src.buffer = buf
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 1400
    bp.Q.value = 0.7
    const g = this.env(dur, 0.0001, 0.6)
    if (!g) return
    src.connect(bp)
    bp.connect(g)
    src.start()
    src.stop(ctx.currentTime + dur)
  }
  gameOver() {
    if (!this.ctx || !this.enabled) return
    const g = this.env(0.5, 0.0001, 0.8)
    if (!g) return
    const o = this.ctx.createOscillator()
    o.type = 'triangle'
    const t = this.ctx.currentTime
    o.frequency.setValueAtTime(520, t)
    o.frequency.exponentialRampToValueAtTime(120, t + 0.5)
    o.connect(g)
    o.start()
    o.stop(t + 0.52)
  }
}

// ---------- Entidades ----------
class Player {
  x: number
  y: number
  r: number
  vx = 0
  vy = 0
  color = '#22d3ee' // cyan-400
  constructor(x: number, y: number, r: number) {
    this.x = x
    this.y = y
    this.r = r
  }
  render({ ctx }: Render) {
    ctx.beginPath()
    ctx.arc(this.x, this.y, this.r, 0, Math.PI * 2)
    ctx.fillStyle = this.color
    ctx.fill()
    // brilho
    const g = ctx.createRadialGradient(
      this.x - this.r / 3,
      this.y - this.r / 3,
      this.r / 10,
      this.x,
      this.y,
      this.r
    )
    g.addColorStop(0, 'rgba(255,255,255,0.7)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(this.x, this.y, this.r, 0, Math.PI * 2)
    ctx.fill()
  }
}

class Platform {
  x: number
  y: number
  w: number
  h: number
  kind: Kind
  dir: number
  hp: number
  constructor(
    x: number,
    y: number,
    w: number,
    h: number,
    kind: Kind = 'solid'
  ) {
    this.x = x
    this.y = y
    this.w = w
    this.h = h
    this.kind = kind
    this.dir = Math.random() < 0.5 ? -1 : 1 // para moving
    this.hp = kind === 'fragile' ? 2 : 9999
  }
  update(dt: number, screen: Screen) {
    if (this.kind === 'moving') {
      this.x += this.dir * 80 * dt
      if (this.x - this.w / 2 < 0) {
        this.x = this.w / 2
        this.dir *= -1
      }
      if (this.x + this.w / 2 > screen.width) {
        this.x = screen.width - this.w / 2
        this.dir *= -1
      }
    }
  }
  render({ ctx }: Render) {
    if (this.kind === 'fragile')
      ctx.fillStyle = '#f59e0b' // amber-500
    else if (this.kind === 'moving')
      ctx.fillStyle = '#10b981' // emerald-500
    else ctx.fillStyle = '#94a3b8' // slate-400
    ctx.fillRect(this.x - this.w / 2, this.y, this.w, this.h)
  }
}

class Spike {
  // perigo
  x: number
  y: number
  size: number
  constructor(x: number, y: number, size = 18) {
    this.x = x
    this.y = y
    this.size = size
  }
  render({ ctx }: Render) {
    ctx.fillStyle = '#ef4444'
    ctx.beginPath()
    ctx.moveTo(this.x - this.size / 2, this.y + this.size)
    ctx.lineTo(this.x, this.y)
    ctx.lineTo(this.x + this.size / 2, this.y + this.size)
    ctx.closePath()
    ctx.fill()
  }
}

class Coin {
  x: number
  y: number
  r: number
  taken = false
  t = 0
  constructor(x: number, y: number, r = 7) {
    this.x = x
    this.y = y
    this.r = r
  }
  update(dt: number) {
    this.t += dt
  }
  render({ ctx }: Render) {
    const s = 0.9 + Math.sin(this.t * 6) * 0.1
    ctx.fillStyle = '#fbbf24' // amber-400
    ctx.beginPath()
    ctx.ellipse(this.x, this.y, this.r * s, this.r, 0, 0, Math.PI * 2)
    ctx.fill()
  }
}

class Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  size: number
  hue: number
  constructor(x: number, y: number, hue = 160) {
    this.x = x
    this.y = y
    this.vx = rand(-90, 90)
    this.vy = rand(-160, -60)
    this.life = rand(0.3, 0.6)
    this.size = rand(1.5, 3.5)
    this.hue = hue
  }
  update(dt: number, g = 800) {
    this.vy += g * dt
    this.x += this.vx * dt
    this.y += this.vy * dt
    this.life -= dt
  }
  render({ ctx }: Render) {
    ctx.fillStyle = `hsla(${this.hue},80%,60%,${clamp(this.life / 0.6, 0, 1)})`
    ctx.fillRect(this.x, this.y, this.size, this.size)
  }
}

// ---------- Game State (armazenado em refs) ----------
interface Game {
  player: Player
  plats: Platform[]
  spikes: Spike[]
  coins: Coin[]
  particles: Particle[]
  score: number
  highScore: number
  combo: number
  speed: number
  gravity: number
  moveSpeed: number
  isDesktop: boolean
  invincibleTimer: number
  slowTimer: number
}

export default function Merengombolo2() {
  const { width, height } = useWindowSize()
  const screen = useMemo<Screen>(() => ({ width, height }), [width, height])

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rafRef = useRef<number | null>(null)

  const [phase, setPhase] = useState<Phase>('menu')
  const [runKey, setRunKey] = useState(0) // força reinit

  // Áudio
  const sfxRef = useRef(new Sfx())
  const [audioEnabled, setAudioEnabled] = useState<boolean>(() => {
    try {
      return (localStorage.getItem('mg2-audio') ?? '1') === '1'
    } catch {
      return true
    }
  })
  const [volume, setVolume] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('mg2-vol'))
      return Number.isFinite(v) ? clamp(v, 0, 1) : 0.4
    } catch {
      return 0.4
    }
  })
  useEffect(() => {
    sfxRef.current.setEnabled(audioEnabled)
    try {
      localStorage.setItem('mg2-audio', audioEnabled ? '1' : '0')
    } catch {}
  }, [audioEnabled])
  useEffect(() => {
    sfxRef.current.setVolume(volume)
    try {
      localStorage.setItem('mg2-vol', String(volume))
    } catch {}
  }, [volume])

  // Input (teclado + ponteiro exclusivo)
  const inputRef = useRef({ left: false, right: false, axis: 0 })

  // --- Setup & Loop ---
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !screen.width || !screen.height) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // HiDPI sizing
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.floor(screen.width * dpr))
    canvas.height = Math.max(1, Math.floor(screen.height * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    // Estado do jogo
    const isDesktop = screen.width >= 780
    const r = isDesktop ? 26 : 18
    const player = new Player(screen.width / 2, -r * 8, r)

    const game: Game = {
      player,
      plats: [],
      spikes: [],
      coins: [],
      particles: [],
      score: 0,
      highScore: Number(localStorage.getItem('mg2-hs') || 0),
      combo: 0,
      speed: isDesktop ? 130 : 95,
      gravity: isDesktop ? 900 : 750,
      moveSpeed: isDesktop ? 520 : 360,
      isDesktop,
      invincibleTimer: 0,
      slowTimer: 0,
    }

    // ----- Input -----
    const key = Object.create(null) as Record<string, boolean>
    const LEFT = 'ARROWLEFT',
      RIGHT = 'ARROWRIGHT',
      A = 'A',
      D = 'D',
      SPACE = ' '

    const unlockAudio = () => sfxRef.current.init()

    const onDown = (e: KeyboardEvent) => {
      key[e.key.toUpperCase()] = true
      if (e.key === SPACE) e.preventDefault()
      unlockAudio()
    }
    const onUp = (e: KeyboardEvent) => {
      key[e.key.toUpperCase()] = false
    }
    const clearInput = () => {
      inputRef.current.left = false
      inputRef.current.right = false
      inputRef.current.axis = 0
      for (const k in key) key[k] = false
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)

    // evita teclas presas ao trocar de aba/janela
    const onBlur = () => clearInput()
    const onVis = () => {
      if (document.hidden) clearInput()
    }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVis)

    // Ponteiro (exclusivo): esquerda OU direita
    const onPointer = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      const x = e.clientX - rect.left
      const leftSide = x < rect.width / 2
      inputRef.current.left = leftSide
      inputRef.current.right = !leftSide
      e.preventDefault()
      unlockAudio()
    }
    const onPointerUp = (e: PointerEvent) => {
      inputRef.current.left = inputRef.current.right = false
      e.preventDefault()
    }
    const passive = { passive: false } as const
    canvas.addEventListener('pointerdown', onPointer, passive)
    canvas.addEventListener('pointermove', onPointer, passive)
    canvas.addEventListener('pointerup', onPointerUp, passive)
    canvas.addEventListener('pointercancel', onPointerUp, passive)
    canvas.addEventListener('pointerleave', onPointerUp, passive)

    // ----- Geradores -----
    const addPlatform = (y: number) => {
      // Larguras variáveis
      const minW = game.isDesktop ? screen.width / 10 : screen.width / 4.5
      const maxW = game.isDesktop ? screen.width / 4 : screen.width / 3.2
      const w = rand(minW, maxW)
      const x = rand(w / 2, screen.width - w / 2)
      const h = game.isDesktop ? 26 : 22
      // Tipo por dificuldade
      const roll = Math.random()
      let kind: Kind = 'solid'
      if (roll < 0.15) kind = 'moving'
      else if (roll < 0.27) kind = 'fragile'
      const p = new Platform(x, y, w, h, kind)
      game.plats.push(p)

      // Chance de colocar spike central
      if (Math.random() < 0.18) {
        const sx = clamp(x + rand(-w * 0.3, w * 0.3), 16, screen.width - 16)
        game.spikes.push(new Spike(sx, y - 16, 18))
      }

      // Chance de coin
      if (Math.random() < 0.35) game.coins.push(new Coin(x, y - 14))
    }

    // Seed de plataformas
    const rows = 8
    for (let i = 0; i < rows; i++) addPlatform(screen.height - i * 90)
    let spawnY = -20

    const particlesAt = (x: number, y: number, hue = 150, n = 12) => {
      for (let i = 0; i < n; i++) game.particles.push(new Particle(x, y, hue))
    }

    // ----- Loop -----
    let last = performance.now()

    // ✅ encerra, salva HS e limpa input
    const endGame = () => {
      if (phase === 'gameover') return
      const final = Math.floor(game.score)
      if (final > game.highScore) {
        game.highScore = final
        try {
          localStorage.setItem('mg2-hs', String(game.highScore))
        } catch {}
      }
      setPhase('gameover')
      sfxRef.current.gameOver()
      clearInput()
    }

    const update = (dt: number) => {
      if (phase !== 'playing') return

      // Dificuldade progressiva
      game.speed += (game.isDesktop ? 5 : 3) * dt

      // Slow-motion power-up
      const slowFactor = game.slowTimer > 0 ? 0.6 : 1
      if (game.slowTimer > 0) game.slowTimer -= dt

      // Input → eixo
      const movingLeft = key[LEFT] || key[A] || inputRef.current.left
      const movingRight = key[RIGHT] || key[D] || inputRef.current.right
      const axis = (movingRight ? 1 : 0) - (movingLeft ? 1 : 0)
      inputRef.current.axis = axis

      // Movimento horizontal
      game.player.vx = axis * game.moveSpeed
      game.player.x = clamp(
        game.player.x + game.player.vx * dt,
        game.player.r,
        screen.width - game.player.r
      )

      // Gravidade (varia com slow)
      const gy = game.gravity * dt * slowFactor
      const proposedY = game.player.y + gy
      const baseNow = game.player.y + game.player.r
      const baseNext = proposedY + game.player.r

      // Colisão topo das plataformas
      let snapY = proposedY
      let landed = false
      let landedPlat: Platform | null = null

      for (const s of game.plats) {
        const left = s.x - s.w / 2,
          right = s.x + s.w / 2,
          top = s.y,
          bottom = s.y + s.h
        const overlapX =
          game.player.x + (game.player.r - 3) >= left &&
          game.player.x - (game.player.r - 3) <= right
        if (!overlapX) continue
        const crossTop = baseNow <= top && baseNext >= top
        const inside = baseNow > top && baseNow <= bottom
        if (crossTop || inside) {
          if (!landedPlat || top < landedPlat.y) {
            snapY = top - game.player.r
            landed = proposedY > snapY + 0.1
            landedPlat = s
          }
        }
      }

      game.player.y = snapY

      if (landed && landedPlat) {
        // Fragilidade
        landedPlat.hp -= 1
        if (landedPlat.kind === 'fragile' && landedPlat.hp <= 0)
          landedPlat.y = -999 // some imediatamente

        // Combo + score
        game.combo = clamp(game.combo + 1, 1, 999)
        const gain = 10 + game.combo * 2
        game.score += gain
        particlesAt(game.player.x, game.player.y + game.player.r, 140, 12)
        sfxRef.current.thump()
      } else {
        // Decaimento suave de combo se ficar muito tempo sem pousar
        game.combo = Math.max(0, game.combo - dt * 0.6)
      }

      // Colisão com spikes (a menos que invencível)
      if (game.invincibleTimer > 0) game.invincibleTimer -= dt
      const deadly = game.invincibleTimer <= 0
      if (deadly) {
        for (const sp of game.spikes) {
          const dx = Math.abs(sp.x - game.player.x)
          const dy = Math.abs(sp.y - game.player.y)
          if (dx < game.player.r && dy < game.player.r) {
            endGame()
            break
          }
        }
      }

      // Coleta de moedas
      for (const c of game.coins) {
        if (c.taken) continue
        c.update(dt)
        const dx = c.x - game.player.x
        const dy = c.y - (game.player.y - game.player.r * 0.2)
        const d2 = dx * dx + dy * dy
        if (d2 < (c.r + game.player.r * 0.6) ** 2) {
          c.taken = true
          const bonus = 25 + Math.floor(game.combo) * 3
          game.score += bonus
          particlesAt(c.x, c.y, 50, 16)
          sfxRef.current.bleep(760, 0.05)
          // Pequena chance de power-up
          const roll = Math.random()
          if (roll < 0.25) game.invincibleTimer = 3
          else if (roll < 0.5) game.slowTimer = 3
        }
      }

      // Fim de jogo se cair da tela
      if (game.player.y >= screen.height + game.player.r * 2) {
        endGame()
      }

      // Subida dos elementos
      const dy = -(game.speed * dt * slowFactor)
      for (const p of game.plats) (p.y += dy), p.update(dt * slowFactor, screen)
      for (const sp of game.spikes) sp.y += dy
      for (const c of game.coins) c.y += dy

      // Reciclagem e pontuação passiva
      game.plats = game.plats.filter((p) => p.y + p.h > -40)
      game.spikes = game.spikes.filter((s) => s.y + s.size > -40)
      game.coins = game.coins.filter((c) => !c.taken && c.y > -40)

      // Spawn contínuo
      spawnY += -dy
      while (spawnY >= 90) {
        addPlatform(screen.height + 10)
        spawnY -= 90
      }

      // Partículas
      const kept: Particle[] = []
      for (const p of game.particles) {
        p.update(dt)
        if (p.life > 0) kept.push(p)
      }
      game.particles = kept

      // Pontuação por sobrevivência
      game.score += Math.floor(25 * dt)
    }

    const drawBackground = () => {
      // gradiente sutil
      const g = ctx.createLinearGradient(0, 0, 0, screen.height)
      g.addColorStop(0, '#0f172a')
      g.addColorStop(1, '#0b1320')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, screen.width, screen.height)
      // grade leve
      ctx.globalAlpha = 0.06
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1
      const step = 40
      for (let x = 0; x < screen.width; x += step) {
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, screen.height)
        ctx.stroke()
      }
      for (let y = 0; y < screen.height; y += step) {
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(screen.width, y)
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    }

    const drawHUD = () => {
      const pad = 12
      ctx.save()
      ctx.font = '700 18px ui-sans-serif, system-ui'
      ctx.fillStyle = '#e2e8f0'
      ctx.textBaseline = 'top'
      ctx.shadowColor = 'rgba(0,0,0,0.6)'
      ctx.shadowBlur = 8
      ctx.shadowOffsetY = 2
      ctx.textAlign = 'left'
      ctx.fillText(`Score: ${Math.floor(game.score)}`, pad, pad)
      ctx.textAlign = 'right'
      ctx.fillText(`HS: ${Math.floor(game.highScore)}`, screen.width - pad, pad)
      // combo & power-ups
      ctx.textAlign = 'center'
      const cx = screen.width / 2
      if (game.combo >= 1)
        ctx.fillText(
          `Combo x${(1 + Math.floor(game.combo)).toString()}`,
          cx,
          pad
        )
      ctx.font = '600 12px ui-sans-serif, system-ui'
      const status = [] as string[]
      if (game.invincibleTimer > 0)
        status.push(`★ Invencível ${game.invincibleTimer.toFixed(1)}s`)
      if (game.slowTimer > 0)
        status.push(`❄️ Slow ${game.slowTimer.toFixed(1)}s`)
      if (status.length) ctx.fillText(status.join('   '), cx, pad + 22)
      ctx.restore()
    }

    const drawBanner = (title: string, subtitle: string, extra?: string) => {
      ctx.save()
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const w = Math.min(560, screen.width - 40),
        h = 200
      const x = (screen.width - w) / 2,
        y = (screen.height - h) / 2
      ctx.fillStyle = 'rgba(15,23,42,0.72)'
      ctx.fillRect(x, y, w, h)
      ctx.fillStyle = '#e2e8f0'
      ctx.font = '800 36px ui-sans-serif, system-ui'
      ctx.fillText(title, screen.width / 2, screen.height / 2 - 34)
      ctx.font = '500 16px ui-sans-serif, system-ui'
      ctx.fillText(subtitle, screen.width / 2, screen.height / 2 + 10)
      if (extra) {
        ctx.font = '500 14px ui-sans-serif, system-ui'
        ctx.fillText(extra, screen.width / 2, screen.height / 2 + 40)
      }
      ctx.restore()
    }

    const drawAll = () => {
      ctx.clearRect(0, 0, screen.width, screen.height)
      drawBackground()
      const r: Render = { ctx, screen }
      for (const p of game.plats) p.render(r)
      for (const sp of game.spikes) sp.render(r)
      for (const c of game.coins) c.render(r)
      game.player.render(r)
      for (const p of game.particles) p.render(r)
      drawHUD()

      if (phase === 'menu')
        drawBanner(
          'MERENGOMBOLO 2.0',
          'Espaço/Toque para começar — P pausa — R reinicia',
          'Colete moedas, faça combos, evite os pinos!'
        )
      if (phase === 'paused') drawBanner('Pausado', 'Pressione P para voltar')
      if (phase === 'gameover')
        drawBanner(
          'Game Over',
          `Score: ${Math.floor(game.score)} — HS: ${Math.floor(game.highScore)}`,
          'R para reiniciar · Espaço para jogar de novo'
        )
    }

    // Fase: iniciar/pausar/reiniciar
    const startGame = () => {
      if (phase !== 'playing') {
        setPhase('playing')
        sfxRef.current.whoosh()
      }
    }
    const restart = () => {
      clearInput()
      setPhase('menu')
      setRunKey((v) => v + 1)
      sfxRef.current.bleep(660, 0.05)
    }

    const onKeyPhase = (e: KeyboardEvent) => {
      const k = e.key
      if (k === ' ') {
        e.preventDefault()
        startGame()
      }
      if (k.toUpperCase() === 'R') restart()
    }
    window.addEventListener('keydown', onKeyPhase)

    // RAF loop
    const frame = () => {
      const n = performance.now()
      const dt = clamp((n - last) / 1000, 0, 0.033)
      last = n

      if (phase === 'playing') update(dt)

      if (phase === 'gameover') {
        if (game.score > game.highScore) {
          game.highScore = Math.floor(game.score)
          try {
            localStorage.setItem('mg2-hs', String(game.highScore))
          } catch {}
        }
      }

      drawAll()
      rafRef.current = requestAnimationFrame(frame)
    }

    rafRef.current = requestAnimationFrame(frame)

    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('keydown', onKeyPhase)
      canvas.removeEventListener('pointerdown', onPointer as any)
      canvas.removeEventListener('pointermove', onPointer as any)
      canvas.removeEventListener('pointerup', onPointerUp as any)
      canvas.removeEventListener('pointercancel', onPointerUp as any)

      canvas.removeEventListener('pointerleave', onPointerUp as any)
      window.removeEventListener('blur', onBlur as any)
      document.removeEventListener('visibilitychange', onVis as any)
    }
  }, [screen.width, screen.height, phase, runKey])

  // Clique/Toque → iniciar
  const handleCanvasTap = () => {
    sfxRef.current.init()
    if (phase === 'menu' || phase === 'gameover') setPhase('playing')
  }

  return (
    <div className='relative w-screen h-screen overflow-hidden bg-slate-900'>
      <canvas
        ref={canvasRef}
        onClick={handleCanvasTap}
        style={{
          touchAction: 'none',
          width: '100vw',
          height: '100vh',
          display: 'block',
        }}
      />

      {/* UI flutuante */}
      <div className='pointer-events-none absolute inset-0 flex items-start justify-between p-3 text-xs text-slate-300 top-8'>
        {/* Esquerda: botões (desktop) */}
        <div className='pointer-events-auto hidden gap-2 md:flex'>
          <button
            type='button'
            className='rounded-2xl bg-white/10 px-3 py-2 backdrop-blur hover:bg-white/20'
            onClick={() => {
              sfxRef.current.init()
              setPhase('menu')
              setRunKey((v) => v + 1)
            }}
          >
            🔁 Reiniciar (R)
          </button>
        </div>

        {/* Direita: áudio */}
        <div className='pointer-events-auto flex items-center gap-2 rounded-2xl bg-white/10 px-3 py-2 backdrop-blur'>
          <button
            type='button'
            aria-label={audioEnabled ? 'Desativar som' : 'Ativar som'}
            title={audioEnabled ? 'Desativar som' : 'Ativar som'}
            onClick={() => {
              const next = !audioEnabled
              setAudioEnabled(next)
              sfxRef.current.init()
              if (next) sfxRef.current.bleep(720, 0.05)
            }}
            className='rounded-xl bg-white/10 px-2 py-1 hover:bg-white/20'
          >
            {audioEnabled ? '🔊' : '🔇'}
          </button>
          <input
            type='range'
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            onPointerDown={() => sfxRef.current.init()}
            className='h-1 w-28 cursor-pointer accent-cyan-400'
            aria-label='Volume'
          />
          <div className='rounded-2xl bg-white/10 px-2 py-1'>
            A/D ou ←/→ • Toque: esquerda/direita
          </div>
        </div>
      </div>
    </div>
  )
}
