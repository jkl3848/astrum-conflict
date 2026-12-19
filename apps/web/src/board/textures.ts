import { CanvasTexture, SRGBColorSpace } from 'three'
import { FACTION_COLOR, ICONS, STATUS_COLOR, type IconDef, type IconName } from '../lib/icons'
import { characterArtPath, loadArtUrl } from '../lib/art'
import { MAP_SIZE, STARTING_ZONE, TILE_SIZE, zoneAt } from './layout'

const INK = '#0d0b10'
const PAPER = '#f4f0e8'

type Faction = keyof typeof FACTION_COLOR

function makeCanvas(w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return { canvas, ctx: canvas.getContext('2d')! }
}

function toTexture(canvas: HTMLCanvasElement) {
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

/** Small deterministic PRNG so the table and map look the same every time. */
function seeded(seed: number) {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

// --- Table ---------------------------------------------------------------------------------------

let table: CanvasTexture | null = null
/** Dark walnut planks, fading to black away from the map. */
export function tableTexture() {
  if (table) return table
  const size = 1536
  const { canvas, ctx } = makeCanvas(size, size)
  const rnd = seeded(7)
  const planks = 16
  const plank = size / planks
  for (let p = 0; p < planks; p++) {
    const tone = 34 + rnd() * 14
    ctx.fillStyle = `rgb(${tone + 26},${tone + 5},${tone})`
    ctx.fillRect(0, p * plank, size, plank)
    for (let i = 0; i < 60; i++) {
      const y = p * plank + rnd() * plank
      ctx.strokeStyle = rnd() > 0.5 ? `rgba(0,0,0,${0.08 + rnd() * 0.16})` : `rgba(200,140,110,${rnd() * 0.09})`
      ctx.lineWidth = 0.6 + rnd() * 1.6
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.bezierCurveTo(size * 0.3, y + (rnd() - 0.5) * 16, size * 0.7, y + (rnd() - 0.5) * 16, size, y)
      ctx.stroke()
    }
    ctx.fillStyle = 'rgba(0,0,0,0.65)'
    ctx.fillRect(0, p * plank - 1.5, size, 3)
  }
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size * 0.5)
  g.addColorStop(0, 'rgba(12,8,15,0)')
  g.addColorStop(1, 'rgba(12,8,15,1)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return (table = toTexture(canvas))
}

// --- Map -----------------------------------------------------------------------------------------

/**
 * The printed map: cardboard tiles with halftone shading and inked squares. `zoneColors` fills each
 * corner Starting Zone with the side deployed there.
 */
export function mapTexture(zoneColors: Map<string, string>) {
  const cell = 80
  const size = cell * MAP_SIZE
  const { canvas, ctx } = makeCanvas(size, size)
  const rnd = seeded(21)
  const tile = TILE_SIZE * cell
  const tones = ['#dcd9d6', '#d0d1d6', '#d8d4d6', '#cccfd4']
  const tilesAcross = MAP_SIZE / TILE_SIZE

  for (let ty = 0; ty < tilesAcross; ty++) {
    for (let tx = 0; tx < tilesAcross; tx++) {
      const x0 = tx * tile
      const y0 = ty * tile
      ctx.fillStyle = tones[(tx * 2 + ty * 3) % tones.length]
      ctx.fillRect(x0, y0, tile, tile)
      // Halftone: dots grow toward one corner of each tile.
      ctx.fillStyle = 'rgba(70,50,90,0.24)'
      const step = 16
      ctx.beginPath()
      for (let y = step / 2; y < tile; y += step) {
        for (let x = step / 2; x < tile; x += step) {
          const t = (tx + ty) % 2 ? (x + y) / (2 * tile) : (tile - x + y) / (2 * tile)
          const r = (t - 0.3) * 11
          if (r < 0.6) continue
          ctx.moveTo(x0 + x + r, y0 + y)
          ctx.arc(x0 + x, y0 + y, r, 0, Math.PI * 2)
        }
      }
      ctx.fill()
      // Cracks, kept faint so squares stay readable.
      ctx.strokeStyle = 'rgba(40,32,48,0.2)'
      ctx.lineWidth = 2
      for (let i = 0; i < 5; i++) {
        let x = x0 + rnd() * tile
        let y = y0 + rnd() * tile
        ctx.beginPath()
        ctx.moveTo(x, y)
        for (let k = 0; k < 4; k++) {
          x = Math.min(x0 + tile, Math.max(x0, x + (rnd() - 0.5) * 70))
          y = Math.min(y0 + tile, Math.max(y0, y + (rnd() - 0.5) * 70))
          ctx.lineTo(x, y)
        }
        ctx.stroke()
      }
    }
  }

  // Starting Zones: hazard-striped corners.
  const far = MAP_SIZE - STARTING_ZONE
  for (const [gx, gy] of [[0, 0], [far, 0], [0, far], [far, far]]) {
    const zone = zoneAt(gx, gy)
    const x0 = gx * cell
    const y0 = gy * cell
    const s = STARTING_ZONE * cell
    ctx.save()
    ctx.beginPath()
    ctx.rect(x0, y0, s, s)
    ctx.clip()
    ctx.fillStyle = (zone && zoneColors.get(zone)) || '#8d8798'
    ctx.fillRect(x0, y0, s, s)
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'
    ctx.lineWidth = 16
    for (let k = -s; k < s; k += 48) {
      ctx.beginPath()
      ctx.moveTo(x0 + k, y0 + s)
      ctx.lineTo(x0 + k + s, y0)
      ctx.stroke()
    }
    ctx.restore()
    ctx.strokeStyle = INK
    ctx.lineWidth = 8
    ctx.strokeRect(x0, y0, s, s)
  }

  // Square grid, then the heavier tile seams.
  ctx.strokeStyle = 'rgba(28,22,34,0.5)'
  ctx.lineWidth = 2.5
  ctx.beginPath()
  for (let i = 0; i <= MAP_SIZE; i++) {
    ctx.moveTo(i * cell, 0)
    ctx.lineTo(i * cell, size)
    ctx.moveTo(0, i * cell)
    ctx.lineTo(size, i * cell)
  }
  ctx.stroke()
  for (let i = 0; i <= MAP_SIZE; i += TILE_SIZE) {
    ctx.fillStyle = INK
    ctx.fillRect(i * cell - 4, 0, 8, size)
    ctx.fillRect(0, i * cell - 4, size, 8)
    ctx.fillStyle = 'rgba(255,255,255,0.5)'
    ctx.fillRect(i * cell + 4, 0, 2, size)
    ctx.fillRect(0, i * cell + 4, size, 2)
  }
  return toTexture(canvas)
}

let highlight: CanvasTexture | null = null
/** White square marker with a solid edge; tinted per square. */
export function highlightTexture() {
  if (highlight) return highlight
  const { canvas, ctx } = makeCanvas(96, 96)
  ctx.beginPath()
  ctx.roundRect(7, 7, 82, 82, 12)
  ctx.fillStyle = 'rgba(255,255,255,0.6)'
  ctx.fill()
  ctx.lineWidth = 8
  ctx.strokeStyle = '#fff'
  ctx.stroke()
  return (highlight = toTexture(canvas))
}

// --- Tokens --------------------------------------------------------------------------------------

const chips = new Map<string, CanvasTexture>()

/** A punched cardboard token: colored disc, ink ring, white die-cut edge. */
function chip(key: string, fill: string, draw: (ctx: CanvasRenderingContext2D) => void) {
  const cached = chips.get(key)
  if (cached) return cached
  const { canvas, ctx } = makeCanvas(128, 128)
  const disc = (r: number, color: string) => {
    ctx.beginPath()
    ctx.arc(64, 64, r, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  disc(62, INK)
  disc(58, PAPER)
  disc(51, INK)
  disc(46, fill)
  draw(ctx)
  const tex = toTexture(canvas)
  chips.set(key, tex)
  return tex
}

function drawIcon(ctx: CanvasRenderingContext2D, name: IconName, size: number) {
  const icon: IconDef = ICONS[name]
  ctx.save()
  ctx.translate(64 - size / 2, 64 - size / 2)
  ctx.scale(size / 24, size / 24)
  const path = new Path2D(icon.d)
  ctx.lineWidth = 2.4
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = INK
  ctx.fillStyle = INK
  if (icon.fill) ctx.fill(path)
  ctx.stroke(path)
  ctx.restore()
}

function drawNumber(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, color: string) {
  ctx.fillStyle = color
  ctx.font = `700 ${px}px Oswald, "Arial Narrow", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x, y)
}

export function costChip(label: string) {
  return chip(`cost|${label}`, '#f2c14b', (ctx) => drawNumber(ctx, label, 64, 68, 62, INK))
}

export function statusChip(status: string, count: number) {
  return chip(`status|${status}|${count}`, STATUS_COLOR[status] ?? PAPER, (ctx) => {
    if (status in ICONS) drawIcon(ctx, status as IconName, 58)
    if (count < 2) return
    ctx.beginPath()
    ctx.arc(98, 98, 27, 0, Math.PI * 2)
    ctx.fillStyle = INK
    ctx.fill()
    drawNumber(ctx, String(count), 98, 101, 38, '#fff')
  })
}

export function objectiveTexture() {
  return chip('objective', '#f2c14b', (ctx) => drawIcon(ctx, 'check', 64))
}

// --- Scenery -------------------------------------------------------------------------------------

const bricks = new Map<string, CanvasTexture>()
/** Comic brickwork for a wall `len` squares long; tinted by the material color. */
export function brickTexture(len: number) {
  const key = len.toFixed(2)
  const cached = bricks.get(key)
  if (cached) return cached
  const w = Math.max(64, Math.round(len * 96))
  const h = 132
  const bh = 22
  const { canvas, ctx } = makeCanvas(w, h)
  const rnd = seeded(Math.round(len * 100))
  ctx.fillStyle = '#6f6678'
  ctx.fillRect(0, 0, w, h)
  for (let row = 0; row * bh < h; row++) {
    for (let x = row % 2 ? -22 : 0; x < w; x += 44) {
      const shade = 205 + Math.round(rnd() * 50)
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`
      ctx.fillRect(x + 1.5, row * bh + 1.5, 41, bh - 3)
    }
  }
  const tex = toTexture(canvas)
  bricks.set(key, tex)
  return tex
}

let crate: CanvasTexture | null = null
/** Supply crate, for terrain blocks. */
export function crateTexture() {
  if (crate) return crate
  const { canvas, ctx } = makeCanvas(128, 128)
  ctx.fillStyle = '#c79a5b'
  ctx.fillRect(0, 0, 128, 128)
  ctx.strokeStyle = 'rgba(40,22,10,0.7)'
  ctx.lineWidth = 3
  for (let i = 1; i < 5; i++) {
    ctx.beginPath()
    ctx.moveTo(0, (i * 128) / 5)
    ctx.lineTo(128, (i * 128) / 5)
    ctx.stroke()
  }
  for (const [color, width] of [[INK, 26], ['#a87a40', 18]] as const) {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(8, 120)
    ctx.lineTo(120, 8)
    ctx.stroke()
    ctx.strokeRect(9, 9, 110, 110)
  }
  return (crate = toTexture(canvas))
}

// --- Standees ------------------------------------------------------------------------------------

export interface StandeeArt {
  texture: CanvasTexture
  /** Width / height. */
  aspect: number
  /** True where the cutout is solid at a texture coordinate (clicks pass through the gaps). */
  solidAt: (u: number, v: number) => boolean
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = url
  })
}

/** Plain pawn, for when the art isn't available. */
function pawn(name: string, faction: Faction) {
  const { canvas, ctx } = makeCanvas(320, 560)
  ctx.fillStyle = FACTION_COLOR[faction]
  ctx.beginPath()
  ctx.arc(160, 130, 110, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(160, 190)
  ctx.bezierCurveTo(250, 260, 240, 420, 300, 560)
  ctx.lineTo(20, 560)
  ctx.bezierCurveTo(80, 420, 70, 260, 160, 190)
  ctx.fill()
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = INK
  ctx.lineWidth = 16
  ctx.lineJoin = 'round'
  ctx.font = '150px Bangers, Impact, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.strokeText(name[0], 160, 136)
  ctx.fillText(name[0], 160, 136)
  return canvas
}

/** Cut the figure out like a punch-board standee: white card edge with a thin ink line around it. */
function dieCut(source: HTMLImageElement | HTMLCanvasElement): StandeeArt {
  const h = 560
  const w = Math.round((source.width / source.height) * h)
  const pad = 18
  const out = makeCanvas(w + pad * 2, h + pad * 2)
  for (const [color, r] of [[INK, 16], ['#fffdf7', 11]] as const) {
    const s = makeCanvas(w, h)
    s.ctx.drawImage(source, 0, 0, w, h)
    s.ctx.globalCompositeOperation = 'source-in'
    s.ctx.fillStyle = color
    s.ctx.fillRect(0, 0, w, h)
    for (let a = 0; a < 28; a++) {
      const t = (a / 28) * Math.PI * 2
      out.ctx.drawImage(s.canvas, pad + Math.cos(t) * r, pad + Math.sin(t) * r)
    }
  }
  out.ctx.drawImage(source, pad, pad, w, h)
  const { width, height } = out.canvas
  const pixels = out.ctx.getImageData(0, 0, width, height).data
  const solid = new Uint8Array(width * height)
  for (let i = 0; i < solid.length; i++) solid[i] = pixels[i * 4 + 3] > 127 ? 1 : 0
  return {
    texture: toTexture(out.canvas),
    aspect: width / height,
    solidAt: (u, v) => {
      const px = Math.min(width - 1, Math.floor(u * width))
      const py = Math.min(height - 1, Math.floor((1 - v) * height))
      return solid[py * width + px] === 1
    },
  }
}

const standees = new Map<string, Promise<StandeeArt>>()
export function standeeArt(id: string, name: string, faction: Faction): Promise<StandeeArt> {
  let pending = standees.get(id)
  if (!pending) {
    pending = (async () => {
      const path = characterArtPath(id)
      const url = path ? await loadArtUrl(path) : null
      const image = url ? await loadImage(url).catch(() => null) : null
      return dieCut(image ?? pawn(name, faction))
    })()
    standees.set(id, pending)
  }
  return pending
}
