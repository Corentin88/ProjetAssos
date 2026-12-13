import { useEffect, useRef } from 'react'

/**
 * Feux d'artifice dessinés sur un canevas pendant un passage occasionnel.
 * Une seule boucle requestAnimationFrame, active uniquement pendant le passage : quelques fusées
 * montent l'une après l'autre, éclatent en fines étincelles (gravité, freinage, traînées), puis
 * s'éteignent doucement. Aucun éclair plein écran ni clignotement : chaque étincelle ne fait que
 * pâlir. Le canevas est vidé et la boucle arrêtée à la fin ou au démontage.
 */

type Spark = { x: number; y: number; px: number; py: number; vx: number; vy: number; life: number; age: number; color: string; width: number }
type Rocket = { x: number; y: number; px: number; py: number; vy: number; targetY: number; color: string; palette: readonly string[]; exploded: boolean }

/** Départs échelonnés (secondes) et positions d'éclatement relatives : quelques explosions successives. */
const launches: readonly [delay: number, x: number, y: number][] = [
  [0, 0.24, 0.2], [1.3, 0.7, 0.15], [2.5, 0.47, 0.27], [3.6, 0.84, 0.24], [4.7, 0.13, 0.13], [5.6, 0.58, 0.11],
]
const obstruction = 'dialog:modal, :fullscreen, [data-decoration-pause]'

function seededRandom(seed: number) {
  let value = seed
  return () => {
    value = (value * 16807) % 2147483647
    return (value - 1) / 2147483646
  }
}

export function Fireworks({ colors, sparkles, onEnd }: { colors: readonly string[]; sparkles: readonly string[]; onEnd: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const endRef = useRef(onEnd)
  endRef.current = onEnd

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const random = seededRandom(Date.now() % 2147483647 || 1)
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5)
    let width = 0
    let height = 0
    const resize = () => {
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    // Sur petit écran : moins d'étincelles et des gerbes plus compactes.
    const compact = width < 640
    const sparkCount = compact ? 60 : 96
    const rockets: Rocket[] = []
    const sparks: Spark[] = []
    let launched = 0
    let elapsed = 0
    let last = performance.now()
    let frame = 0

    function launch([, x, y]: readonly [number, number, number]) {
      const palette = [colors[launched % colors.length], sparkles[launched % sparkles.length]]
      rockets.push({
        x: x * width, y: height * 0.72, px: x * width, py: height * 0.72,
        vy: -(height * 0.75), targetY: y * height + random() * height * 0.05,
        color: palette[0], palette, exploded: false,
      })
    }

    function explode(rocket: Rocket) {
      const radius = (compact ? 0.7 : 1) * Math.min(width, height * 1.6) * (0.19 + random() * 0.06)
      for (let index = 0; index < sparkCount; index++) {
        // Répartition régulière avec un léger désordre : gerbe ronde mais naturelle.
        const angle = (index / sparkCount) * Math.PI * 2 + random() * 0.2
        const speed = radius * (0.55 + random() * 0.6)
        sparks.push({
          x: rocket.x, y: rocket.y, px: rocket.x, py: rocket.y,
          vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
          life: 1.5 + random() * 0.9, age: 0,
          color: rocket.palette[index % 3 === 0 ? 1 : 0],
          width: 1.2 + random() * 1.1,
        })
      }
    }

    function step(now: number) {
      const delta = Math.min(0.05, (now - last) / 1000)
      last = now
      // Interface modale ou lecteur ouvert : le temps du passage est suspendu.
      if (document.querySelector(obstruction)) {
        frame = requestAnimationFrame(step)
        return
      }
      elapsed += delta
      while (launched < launches.length && elapsed >= launches[launched][0]) launch(launches[launched++])

      // Effacement progressif : les traînées pâlissent sans fond coloré, la page reste visible.
      context!.globalCompositeOperation = 'destination-out'
      context!.fillStyle = 'rgba(0, 0, 0, 0.2)'
      context!.fillRect(0, 0, width, height)
      context!.globalCompositeOperation = 'source-over'
      context!.lineCap = 'round'

      for (const rocket of rockets) {
        if (rocket.exploded) continue
        rocket.px = rocket.x
        rocket.py = rocket.y
        rocket.y += rocket.vy * delta
        rocket.x += Math.sin(rocket.y / 40) * 0.25
        context!.strokeStyle = rocket.color
        context!.globalAlpha = 0.6
        context!.lineWidth = 1.6
        context!.beginPath()
        context!.moveTo(rocket.px, rocket.py + 10)
        context!.lineTo(rocket.x, rocket.y)
        context!.stroke()
        if (rocket.y <= rocket.targetY) {
          rocket.exploded = true
          explode(rocket)
        }
      }

      for (let index = sparks.length - 1; index >= 0; index--) {
        const spark = sparks[index]
        spark.age += delta
        if (spark.age >= spark.life) {
          sparks.splice(index, 1)
          continue
        }
        spark.px = spark.x
        spark.py = spark.y
        // Freinage de l'air puis chute : trajectoires légèrement courbées.
        const drag = Math.pow(0.18, delta)
        spark.vx *= drag
        spark.vy = spark.vy * drag + 70 * delta
        spark.x += spark.vx * delta
        spark.y += spark.vy * delta
        const fade = 1 - spark.age / spark.life
        context!.strokeStyle = spark.color
        context!.beginPath()
        context!.moveTo(spark.px, spark.py)
        context!.lineTo(spark.x, spark.y)
        // Léger halo (trait large et transparent) puis cœur de l'étincelle.
        context!.globalAlpha = Math.min(1, fade * 1.4) * 0.22
        context!.lineWidth = spark.width * 3.2
        context!.stroke()
        context!.globalAlpha = Math.min(1, fade * 1.4)
        context!.lineWidth = spark.width * (0.55 + fade * 0.6)
        context!.stroke()
      }
      context!.globalAlpha = 1

      const finished = launched === launches.length && sparks.length === 0 && rockets.every(rocket => rocket.exploded)
      if (finished) {
        context!.clearRect(0, 0, width, height)
        endRef.current()
        return
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(now => { last = now; step(now) })

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      sparks.length = 0
      rockets.length = 0
    }
  }, [colors, sparkles])

  return <canvas ref={canvasRef} aria-hidden="true" className="deco-fireworks" />
}
