<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { OrbitControls } from '@tresjs/cientos'
import { useTres } from '@tresjs/core'
import { MOUSE, PerspectiveCamera, Vector3 } from 'three'
import { useGameStore } from '../stores/game'
import { BOARD_CENTER, MAP_SIZE } from './layout'

const POLAR = 0.88
const TARGET: [number, number, number] = [BOARD_CENTER, 0, BOARD_CENTER]
const MIN_DISTANCE = 12

/**
 * Candidate camera headings for a seat, so that seat's starting corner is at the bottom of the
 * screen. Seat A starts at (0,0), seat B at the opposite corner. The diagonal view puts the zone
 * bottom-centre; the edge-on view (bottom corner) is much tighter on narrow/portrait canvases.
 */
function azimuthsFor(seat: 'A' | 'B'): { diagonal: number; edge: number } {
  return seat === 'A'
    ? { diagonal: (5 * Math.PI) / 4, edge: Math.PI }
    : { diagonal: Math.PI / 4, edge: 0 }
}

const { camera, controls: tresControls, sizes } = useTres()
const store = useGameStore()
const maxDistance = ref(42)
/** Until the player moves the camera, keep refitting the board when the canvas resizes. */
let userMoved = false
function markMoved() {
  userMoved = true
}

function viewSeat(): 'A' | 'B' {
  const g = store.game
  if (!g) return 'A'
  if (g.playMode === 'online' && store.mySeat) return store.mySeat
  return g.activeSeat ?? 'A'
}

/** Smallest camera distance at which the whole board (plus standee height) fits the viewport. */
function fitDistance(cam: PerspectiveCamera, azimuth: number): number {
  const probe = cam.clone()
  const target = new Vector3(...TARGET)
  const dir = new Vector3(
    Math.sin(POLAR) * Math.sin(azimuth),
    Math.cos(POLAR),
    Math.sin(POLAR) * Math.cos(azimuth),
  )
  const lo = -0.5
  const hi = MAP_SIZE - 0.5
  const points: Vector3[] = []
  for (const x of [lo, hi]) for (const z of [lo, hi]) for (const y of [0, 1.2]) points.push(new Vector3(x, y, z))
  const fits = (d: number) => {
    probe.position.copy(target).addScaledVector(dir, d)
    probe.lookAt(target)
    probe.updateMatrixWorld(true)
    return points.every((p) => {
      const v = p.clone().project(probe)
      // Leave room at the bottom for the hint overlay.
      return Math.abs(v.x) <= 0.95 && v.y <= 0.95 && v.y >= -0.8
    })
  }
  let a = MIN_DISTANCE
  let b = 120
  if (fits(a)) return a
  for (let i = 0; i < 24; i++) {
    const mid = (a + b) / 2
    if (fits(mid)) b = mid
    else a = mid
  }
  return b
}

interface BoardOrbit {
  target: Vector3
  maxDistance: number
  update: () => void
}

function controls(): BoardOrbit | null {
  const c = tresControls.value as unknown as BoardOrbit | null
  return c?.target && typeof c.update === 'function' ? c : null
}

function clampTarget(target: Vector3) {
  const pad = 3
  target.x = Math.min(MAP_SIZE - 1 - pad, Math.max(pad, target.x))
  target.y = 0
  target.z = Math.min(MAP_SIZE - 1 - pad, Math.max(pad, target.z))
}

function pan(dx: number, dz: number) {
  const cam = camera.value
  const c = controls()
  if (!cam || !c) return
  const forward = new Vector3()
  cam.getWorldDirection(forward)
  forward.y = 0
  if (forward.lengthSq() < 0.0001) forward.set(0, 0, -1)
  forward.normalize()
  const right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0)).normalize()
  c.target.addScaledVector(right, dx)
  c.target.addScaledVector(forward, -dz)
  clampTarget(c.target)
  cam.position.addScaledVector(right, dx)
  cam.position.addScaledVector(forward, -dz)
  c.update()
}

function rotateYaw(delta: number) {
  const cam = camera.value
  const c = controls()
  if (!cam || !c) return
  const offset = cam.position.clone().sub(c.target)
  offset.applyAxisAngle(new Vector3(0, 1, 0), delta)
  cam.position.copy(c.target).add(offset)
  c.update()
}

function dolly(factor: number) {
  const cam = camera.value
  const c = controls()
  if (!cam || !c) return
  const offset = cam.position.clone().sub(c.target)
  offset.multiplyScalar(factor)
  const dist = offset.length()
  if (dist < MIN_DISTANCE || dist > maxDistance.value) return
  cam.position.copy(c.target).add(offset)
  c.update()
}

function resetView(seat: 'A' | 'B' = viewSeat()) {
  const cam = camera.value
  const c = controls()
  if (!cam || !c) return
  const options = azimuthsFor(seat)
  let azimuth = options.diagonal
  let dist = 26
  if (cam instanceof PerspectiveCamera) {
    if (sizes.aspectRatio.value > 0) {
      cam.aspect = sizes.aspectRatio.value
      cam.updateProjectionMatrix()
    }
    dist = fitDistance(cam, options.diagonal)
    // Prefer the diagonal; switch to edge-on only when it frames the board noticeably larger.
    const edgeDist = fitDistance(cam, options.edge)
    if (edgeDist < dist * 0.85) {
      azimuth = options.edge
      dist = edgeDist
    }
  }
  maxDistance.value = Math.max(42, Math.ceil(dist * 1.25))
  // Apply now too: the prop only reaches the controls on the next render, and update() clamps.
  c.maxDistance = maxDistance.value
  c.target.set(...TARGET)
  cam.position.set(
    BOARD_CENTER + dist * Math.sin(POLAR) * Math.sin(azimuth),
    dist * Math.cos(POLAR),
    BOARD_CENTER + dist * Math.sin(POLAR) * Math.cos(azimuth),
  )
  c.update()
}

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

const CAMERA_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'q', 'e', '+', '=', '-', '_'])

function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (isTypingTarget(e.target)) return
  if (CAMERA_KEYS.has(e.key.toLowerCase())) userMoved = true
  const step = e.shiftKey ? 2.4 : 1.2
  switch (e.key) {
    case 'ArrowUp':
    case 'w':
    case 'W':
      e.preventDefault()
      pan(0, -step)
      break
    case 'ArrowDown':
    case 's':
    case 'S':
      e.preventDefault()
      pan(0, step)
      break
    case 'ArrowLeft':
    case 'a':
    case 'A':
      e.preventDefault()
      pan(-step, 0)
      break
    case 'ArrowRight':
    case 'd':
    case 'D':
      e.preventDefault()
      pan(step, 0)
      break
    case 'q':
    case 'Q':
      e.preventDefault()
      rotateYaw(0.12)
      break
    case 'e':
    case 'E':
      e.preventDefault()
      rotateYaw(-0.12)
      break
    case '+':
    case '=':
      e.preventDefault()
      dolly(0.92)
      break
    case '-':
    case '_':
      e.preventDefault()
      dolly(1.08)
      break
    case 'Home':
      e.preventDefault()
      userMoved = false
      resetView()
      break
    default:
      break
  }
}

function onControlChange() {
  const c = controls()
  if (c?.target) clampTarget(c.target)
}

function applyMouseMap() {
  const c = tresControls.value as unknown as {
    mouseButtons?: { LEFT: number; MIDDLE: number; RIGHT: number }
    minAzimuthAngle?: number
    maxAzimuthAngle?: number
  } | null
  if (!c?.mouseButtons) return
  c.mouseButtons.LEFT = -1
  c.mouseButtons.MIDDLE = MOUSE.DOLLY
  c.mouseButtons.RIGHT = MOUSE.ROTATE
  c.minAzimuthAngle = -Infinity
  c.maxAzimuthAngle = Infinity
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  applyMouseMap()
  onUnmounted(() => window.removeEventListener('keydown', onKey))
})

watch(tresControls, () => {
  applyMouseMap()
  if (controls()) resetView()
}, { immediate: true })

// Refit when the canvas first gets its real size (and on later resizes until the player moves the camera).
watch(
  () => [sizes.width.value, sizes.height.value],
  ([w, h]) => {
    if (!userMoved && w > 0 && h > 0) resetView()
  },
)

// Re-frame for the new viewer when a match starts.
watch(
  () => store.game?.status,
  (status, prev) => {
    if (status === 'playing' && prev && prev !== 'playing') {
      userMoved = false
      resetView()
    }
  },
)
</script>

<template>
  <OrbitControls
    make-default
    :target="TARGET"
    :enable-damping="true"
    :damping-factor="0.12"
    :enable-pan="false"
    :enable-rotate="true"
    :rotate-speed="0.35"
    :min-polar-angle="POLAR - 0.08"
    :max-polar-angle="POLAR + 0.22"
    :min-distance="MIN_DISTANCE"
    :max-distance="maxDistance"
    :zoom-speed="0.65"
    :mouse-buttons="{ LEFT: -1, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }"
    @change="onControlChange"
    @start="markMoved"
  />
</template>
