/** biome-ignore-all assist/source/organizeImports: off */
/** biome-ignore-all lint/correctness/useExhaustiveDependencies: off */
'use client'

// ? Merengombolo

import { useEffect, useMemo, useRef, useState } from 'react'

import { useWindowSize } from 'usehooks-ts'

function randomBetween(min: number, max: number) {
  return Math.random() * (max - min) + min
}

type Screen = {
  width: number
  height: number
}

type Render = {
  ctx: CanvasRenderingContext2D
  screen: Screen
}

type InitCircle = {
  x: number
  y: number

  r: number

  screen: Screen
}

type InitSquare = {
  x: number
  y: number

  w: number

  screen: Screen
}

class Circle {
  constructor({ x, y, r }: InitCircle) {
    this.x = x
    this.y = y

    this.r = r
  }

  x: number
  y: number

  r: number

  color = '#090'

  render({ ctx }: Render) {
    ctx.beginPath()

    ctx.arc(this.x, this.y, this.r, 0, Math.PI * 2)

    ctx.fillStyle = this.color
    ctx.fill()
  }
}

class Square {
  constructor({ x, y, w }: InitSquare) {
    this.x = x
    this.y = y

    this.w = w
  }

  x: number
  y: number

  w: number
  h = 30

  color = '#900'

  render({ ctx }: Render) {
    ctx.fillStyle = this.color
    ctx.fillRect(this.x - this.w / 2, this.y, this.w, this.h)
  }
}

type Game = {
  circles: Circle[]
  squares: Square[]
}

export default function Home() {
  const [gameOverMessage, setGameOverMessage] = useState(false)
  const [run, setRun] = useState(false)

  const { width = 0, height = 0 } = useWindowSize({
    initializeWithValue: false,
  })

  const screen: Screen = useMemo(() => ({ width, height }), [width, height])

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const initializedRef = useRef(false)
  const rafRef = useRef<number | null>(null)

  const gameRef = useRef<Game>({
    circles: [],
    squares: [],
  })

  useEffect(() => {
    if (!canvasRef.current) {
      return
    }

    const canvas = canvasRef.current

    const ctx = canvas.getContext('2d')

    if (!ctx || !gameRef.current || initializedRef.current) {
      return
    }

    const isDesktop = screen.width > 780

    let gameOver = false
    let score = 0
    let speedFactor = isDesktop ? 1.1 : 1.02
    const speedIncreaseFactor = isDesktop ? 0.05 : 0.04

    initializedRef.current = true
    gameRef.current = {
      circles: [],
      squares: [],
    }

    const game = gameRef.current
    const keyPressEvents: Record<
      string,
      { pressed: boolean; handlers: (() => void)[] }
    > = {}
    const keyPressEventsKeys: string[] = []

    const addKeyEvent = (_key: string, handler: () => void) => {
      const key = _key.toUpperCase()

      if (!keyPressEvents[key]) {
        keyPressEvents[key] = { handlers: [], pressed: false }
      }

      keyPressEvents[key].handlers.push(handler)

      keyPressEventsKeys.push(key)
    }

    const addSquare = () => {
      const square = new Square({
        x: randomBetween(0, screen.width),
        y: screen.height,
        screen,
        w:
          screen.width /
          (isDesktop ? randomBetween(4, 8) : randomBetween(4, 5)),
      })

      game.squares.push(square)
    }

    const moveSquaresUp = () => {
      game.squares.forEach((square) => {
        square.y = square.y - 2 * speedFactor
      })
    }

    const applyKeyEvents = () => {
      keyPressEventsKeys.forEach((key) => {
        const definitions = keyPressEvents[key]

        if (!definitions) {
          return
        }

        if (!definitions.pressed) {
          return
        }

        definitions.handlers.forEach((handler) => {
          handler()
        })
      })
    }

    const clearOutSquares = () => {
      game.squares = game.squares.filter((square) => square.y > 30)
    }

    const GRAVITY = isDesktop ? 5 : 3

    const gravity = () => {
      const edgeFactor = 3

      for (const circle of game.circles) {
        // 1) Proponha um novo Y apenas uma vez
        const proposedY = circle.y + GRAVITY
        let newY = proposedY

        // 2) Descubra se colidiria com algum quadrado no caminho
        //    (vamos travar no quadrado mais próximo acima)
        let supportY: number | null = null

        for (const square of game.squares) {
          const squareLeft = square.x - square.w / 2
          const squareRight = square.x + square.w / 2

          const inSameColumn =
            circle.x + (circle.r - edgeFactor) >= squareLeft &&
            circle.x - (circle.r - edgeFactor) <= squareRight

          if (!inSameColumn) continue

          // topo do quadrado
          const top = square.y
          const bottom = square.y + square.h

          // base atual e base proposta da bolinha
          const baseNow = circle.y + circle.r
          const baseNext = proposedY + circle.r

          // "swept collision": se a base vai cruzar o topo
          const wouldHitTop = baseNow <= top && baseNext >= top

          // Também vale considerar se já está dentro (correção estática)
          const insideNow = baseNow > top && baseNow <= bottom

          if (wouldHitTop || insideNow) {
            // travar no topo
            const candidateY = top - circle.r
            // escolhe o suporte mais próximo (maior Y)
            if (supportY === null || candidateY < newY) {
              supportY = candidateY
              newY = candidateY
            }
          }
        }

        circle.y = newY

        // 3) Game over se passou da base da tela (sem suporte)
        if (circle.y >= screen.height) {
          setGameOverMessage(true)
          gameOver = true
        }
      }
    }

    const tick = () => {
      addSquare()

      speedFactor = speedFactor + speedIncreaseFactor
    }

    const LEFT = 'ARROWLEFT'
    const RIGHT = 'ARROWRIGHT'

    const setPressed = (key: string, pressed: boolean) => {
      const k = key.toUpperCase()
      if (keyPressEvents[k]) keyPressEvents[k].pressed = pressed
    }

    const bootstrap = () => {
      const bola1 = new Circle({
        x: screen.width / 2,
        y: -400,
        screen,
        r: isDesktop ? 30 : 18,
      })

      game.circles.push(bola1)

      const moveRate = isDesktop ? 10 : 3

      addKeyEvent('A', () => {
        if (bola1.x <= bola1.r) {
          return
        }

        bola1.x -= moveRate
      })

      addKeyEvent('D', () => {
        if (bola1.x >= screen.width - bola1.r) {
          return
        }

        bola1.x += moveRate
      })

      addKeyEvent('ArrowLeft', () => {
        if (bola1.x <= bola1.r) {
          return
        }

        bola1.x -= moveRate
      })

      addKeyEvent('ArrowRight', () => {
        if (bola1.x >= screen.width - bola1.r) {
          return
        }

        bola1.x += moveRate
      })
    }

    bootstrap()

    // Handlers de toque/arrasto no canvas (metade esquerda = esquerda, metade direita = direita)
    const onPointerDownOrMove = (e: PointerEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const x = e.clientX - rect.left
      const leftSide = x < rect.width / 2

      setPressed(LEFT, leftSide)
      setPressed(RIGHT, !leftSide)
    }

    const onPointerUpOrCancel = (e: PointerEvent) => {
      e.preventDefault()
      setPressed(LEFT, false)
      setPressed(RIGHT, false)
    }

    if (!isDesktop) {
      canvas.addEventListener('pointerdown', onPointerDownOrMove, {
        passive: false,
      })
      canvas.addEventListener('pointermove', onPointerDownOrMove, {
        passive: false,
      })
      canvas.addEventListener('pointerup', onPointerUpOrCancel, {
        passive: false,
      })
      canvas.addEventListener('pointercancel', onPointerUpOrCancel, {
        passive: false,
      })
    }

    let currentRender = 0

    const renderAll = () => {
      if (gameOver) {
        return
      }

      currentRender += 1
      score += 1

      moveSquaresUp()
      gravity()
      clearOutSquares()
      applyKeyEvents()

      ctx.clearRect(0, 0, screen.width, screen.height)

      if (currentRender > 60) {
        tick()

        currentRender = 0
      }

      const currentRenderState: Render = {
        ctx,
        screen,
      }

      game.circles.forEach((circle) => {
        circle.render(currentRenderState)
      })

      game.squares.forEach((square) => {
        square.render(currentRenderState)
      })

      rafRef.current = requestAnimationFrame(renderAll)

      ctx.font = '24px Arial'
      ctx.fillStyle = 'red'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'

      ctx.fillText(String(score), 10, 10)
    }

    rafRef.current = requestAnimationFrame(renderAll)

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase()

      if (!keyPressEvents[key]) {
        return
      }

      keyPressEvents[key].pressed = true
    }

    const handleKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase()

      if (!keyPressEvents[key]) {
        return
      }

      keyPressEvents[key].pressed = false
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)

    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)

      initializedRef.current = false
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)

      if (!isDesktop) {
        canvas.removeEventListener('pointerdown', onPointerDownOrMove)
        canvas.removeEventListener('pointermove', onPointerDownOrMove)
        canvas.removeEventListener('pointerup', onPointerUpOrCancel)
        canvas.removeEventListener('pointercancel', onPointerUpOrCancel)
      }
    }
  }, [width, height, run])

  return (
    <div className='relative'>
      <canvas
        width={width}
        height={height}
        ref={canvasRef}
        style={{ touchAction: 'none' }}
      />

      {gameOverMessage ? (
        <div className='fixed w-[100vw] h-[100vh] flex justify-center items-center z-1 top-0 left-0 flex-col gap-8'>
          <p className='text-black dark:text-white font-bold text-3xl'>
            Game Over
          </p>

          <button
            className='button py-2 px-4 rounded-2xl bg-blue-400'
            onClick={() => {
              setRun((prev) => !prev)
              setGameOverMessage(false)
            }}
            type='button'
          >
            Try Again
          </button>
        </div>
      ) : null}
    </div>
  )
}
