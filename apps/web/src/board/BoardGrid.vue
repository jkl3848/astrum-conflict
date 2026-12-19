<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, watch } from 'vue'
import { Billboard } from '@tresjs/cientos'
import { useTres } from '@tresjs/core'
import {
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Plane,
  PlaneGeometry,
  Raycaster,
  Vector2,
  Vector3,
  type CanvasTexture,
} from 'three'
import { getCharacter } from '@astrum/game'
import { useGameStore } from '../stores/game'
import type { ReachCell } from '../stores/game'
import { FACTION_COLOR } from '../lib/icons'
import { MAP_SIZE, zoneAt } from './layout'
import { costChip, highlightTexture, mapTexture, tableTexture } from './textures'

interface Cell {
  x: number
  y: number
}

const emit = defineEmits<{
  /** A square was clicked. */
  cell: [x: number, y: number]
  /** A figure was clicked; `behind` is the square it covers under the pointer, if any. */
  unit: [id: string, behind: Cell | null]
}>()
const store = useGameStore()
const { camera, renderer, scene } = useTres()

const BOARD_MID = MAP_SIZE / 2 - 0.5
const raycaster = new Raycaster()
const ndc = new Vector2()
const hit = new Vector3()
const ground = new Plane(new Vector3(0, 1, 0), 0)
let pointerDown: Cell | null = null

function canvasEl() {
  const r = renderer.value as { domElement?: HTMLCanvasElement } | undefined
  return r?.domElement ?? document.querySelector('canvas')
}

/** Point the raycaster through the pointer; false when there is nothing to aim from. */
function aim(e: PointerEvent): boolean {
  const cam = camera.value
  const el = canvasEl()
  if (!cam || !el) return false
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
  ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
  raycaster.setFromCamera(ndc, cam)
  return true
}

function groundCell(): Cell | null {
  if (!raycaster.ray.intersectPlane(ground, hit)) return null
  const x = Math.round(hit.x)
  const y = Math.round(hit.z)
  return x < 0 || y < 0 || x >= MAP_SIZE || y >= MAP_SIZE ? null : { x, y }
}

/** The nearest figure or terrain block under the pointer. Gaps in a figure's outline don't count. */
function pieceUnderPointer(): { unitId?: string; cell?: Cell } | null {
  for (const h of raycaster.intersectObjects(scene.value.children, true)) {
    const d = h.object.userData
    if (d.cell) return { cell: d.cell }
    if (d.unitId && h.uv && (!d.solidAt || d.solidAt(h.uv.x, h.uv.y))) return { unitId: d.unitId }
  }
  return null
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return
  pointerDown = { x: e.clientX, y: e.clientY }
}

function onPointerUp(e: PointerEvent) {
  if (e.button !== 0 || !pointerDown) return
  const dx = e.clientX - pointerDown.x
  const dy = e.clientY - pointerDown.y
  pointerDown = null
  if (dx * dx + dy * dy > 25 || !aim(e)) return
  const piece = pieceUnderPointer()
  if (piece?.unitId) {
    emit('unit', piece.unitId, groundCell())
    return
  }
  const cell = piece?.cell ?? groundCell()
  if (cell) emit('cell', cell.x, cell.y)
}

/** Square under the mouse, outlined so it is clear what a click will hit. */
const hovered = shallowRef<Cell | null>(null)
function onPointerMove(e: PointerEvent) {
  const next = e.pointerType !== 'touch' && !e.buttons && aim(e) ? groundCell() : null
  if (next?.x !== hovered.value?.x || next?.y !== hovered.value?.y) hovered.value = next
}
function onPointerLeave() {
  hovered.value = null
}

let bound: HTMLCanvasElement | null = null
onMounted(() => {
  bound = canvasEl()
  bound?.addEventListener('pointerdown', onPointerDown)
  bound?.addEventListener('pointerup', onPointerUp)
  bound?.addEventListener('pointermove', onPointerMove)
  bound?.addEventListener('pointerleave', onPointerLeave)
})

// --- Map print -------------------------------------------------------------------------------------

/**
 * Each corner Starting Zone in the color of the side deployed in it (neutral if none), as a string
 * so the print is only redrawn when a color really changes.
 */
const zoneKey = computed(() => {
  const out = new Map<string, string>()
  for (const u of store.game?.units ?? []) {
    const z = zoneAt(u.pos.x, u.pos.y)
    const faction = getCharacter(u.characterId)?.faction
    if (z && faction && !out.has(z)) out.set(z, FACTION_COLOR[faction])
  }
  return JSON.stringify([...out].sort())
})
const printZones = (key: string) => mapTexture(new Map(JSON.parse(key) as [string, string][]))
const map = shallowRef<CanvasTexture>(printZones(zoneKey.value))
watch(zoneKey, (key) => {
  const old = map.value
  map.value = printZones(key)
  old.dispose()
})

// --- Highlighted squares ---------------------------------------------------------------------------

function reachColor(cell: ReachCell) {
  if (cell.free) return '#2fd06b'
  if (cell.energyCost <= 1) return '#ffbe1a'
  if (cell.energyCost === 2) return '#f58b16'
  return '#dd5f10'
}

const highlights = computed(() => {
  const out: (Cell & { color: string })[] = store.reachCells.map((c) => ({ x: c.x, y: c.y, color: reachColor(c) }))
  for (let y = 0; y < MAP_SIZE; y++) {
    for (let x = 0; x < MAP_SIZE; x++) {
      if (store.placementCells.has(`${x},${y}`)) out.push({ x, y, color: '#2fa8ec' })
    }
  }
  return out
})

// One instanced mesh: a whole-map highlight is still a single draw call.
const squares = new InstancedMesh(
  new PlaneGeometry(0.96, 0.96).rotateX(-Math.PI / 2),
  new MeshBasicMaterial({ map: highlightTexture(), transparent: true, depthWrite: false }),
  MAP_SIZE * MAP_SIZE * 2,
)
squares.frustumCulled = false
squares.raycast = () => {}
const matrix = new Matrix4()
const tint = new Color()
watch(highlights, (list) => {
  squares.count = list.length
  list.forEach((c, i) => {
    squares.setMatrixAt(i, matrix.makeTranslation(c.x, 0.02, c.y))
    squares.setColorAt(i, tint.set(c.color))
  })
  squares.instanceMatrix.needsUpdate = true
  if (squares.instanceColor) squares.instanceColor.needsUpdate = true
}, { immediate: true })

const markers = computed(() =>
  store.reachCells
    .filter((c) => !c.free)
    .map((c) => ({ key: c.key, x: c.x, y: c.y, tex: costChip(String(c.energyCost)) })),
)

onUnmounted(() => {
  bound?.removeEventListener('pointerdown', onPointerDown)
  bound?.removeEventListener('pointerup', onPointerUp)
  bound?.removeEventListener('pointermove', onPointerMove)
  bound?.removeEventListener('pointerleave', onPointerLeave)
  map.value.dispose()
})
</script>

<template>
  <TresGroup>
    <!-- table -->
    <TresMesh :rotation-x="-Math.PI / 2" :position="[BOARD_MID, -0.2, BOARD_MID]" receive-shadow>
      <TresPlaneGeometry :args="[110, 110]" />
      <TresMeshLambertMaterial :map="tableTexture()" />
    </TresMesh>

    <!-- cardboard map -->
    <TresMesh :position="[BOARD_MID, -0.11, BOARD_MID]" cast-shadow receive-shadow>
      <TresBoxGeometry :args="[MAP_SIZE + 0.16, 0.18, MAP_SIZE + 0.16]" />
      <TresMeshLambertMaterial color="#efe7d8" />
    </TresMesh>
    <TresMesh :rotation-x="-Math.PI / 2" :position="[BOARD_MID, 0, BOARD_MID]" receive-shadow>
      <TresPlaneGeometry :args="[MAP_SIZE, MAP_SIZE]" />
      <TresMeshLambertMaterial :map="map" />
    </TresMesh>

    <primitive :object="squares" />

    <TresMesh v-if="hovered" :rotation="[-Math.PI / 2, 0, Math.PI / 4]" :position="[hovered.x, 0.03, hovered.y]">
      <TresRingGeometry :args="[0.6, 0.68, 4]" />
      <TresMeshBasicMaterial color="#0d0b10" />
    </TresMesh>

    <Billboard v-for="m in markers" :key="`chip-${m.key}`" :position="[m.x, 0.34, m.y]">
      <TresMesh>
        <TresPlaneGeometry :args="[0.54, 0.54]" />
        <TresMeshBasicMaterial :map="m.tex" :transparent="true" :alpha-test="0.1" />
      </TresMesh>
    </Billboard>
  </TresGroup>
</template>
