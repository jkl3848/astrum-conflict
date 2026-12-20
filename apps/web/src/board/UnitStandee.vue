<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { useLoop, useTres } from '@tresjs/core'
import { DoubleSide, type Group, type Mesh } from 'three'
import { getCharacter, type UnitState } from '@astrum/game'
import { FACTION_COLOR } from '../lib/icons'
import { standeeArt, statusChip, type StandeeArt } from './textures'
import { ELEVATION_STEP } from './layout'

const props = defineProps<{
  unit: UnitState
  selected?: boolean
  /** While choosing an ability target: valid targets glow, others are marked out. */
  target?: 'valid' | 'invalid' | null
}>()

const character = computed(() => getCharacter(props.unit.characterId))
const faction = computed(() => character.value?.faction ?? 'heroes')
const color = computed(() => FACTION_COLOR[faction.value])

const art = shallowRef<StandeeArt | null>(null)
watch(
  () => props.unit.characterId,
  async (id) => {
    const loaded = await standeeArt(id, character.value?.name ?? '?', faction.value)
    if (id === props.unit.characterId) art.value = loaded
  },
  { immediate: true },
)

/** Figures are scaled by their printed size keyword, and kept narrow enough to share a crowded board. */
const size = computed(() => {
  const k = character.value?.keywords ?? []
  let h = k.includes('LARGE') ? 1.8 : k.includes('SMALL') ? 1.45 : 1.6
  const aspect = art.value?.aspect ?? 0.6
  if (h * aspect > 1.6) h = 1.6 / aspect
  return { w: h * aspect, h }
})

const tint = computed(() => {
  if (props.unit.downed) return '#8b8690'
  return props.unit.activated && !props.selected ? '#a09ba6' : '#ffffff'
})

/** HP as pips around the front of the base. */
const pips = computed(() => {
  const n = props.unit.maxHp
  const arc = (Math.PI * 200) / 180
  const step = arc / n
  const start = -Math.PI / 2 - arc / 2
  return Array.from({ length: n }, (_, i) => ({
    i,
    args: [0.31, 0.42, 6, 1, start + i * step + 0.05, step - 0.1] as [number, number, number, number, number, number],
    color: i < props.unit.hp ? '#ff5a52' : '#4b4352',
  }))
})

const tokens = computed(() => {
  const list = props.unit.downed ? [] : Object.entries(props.unit.statuses).filter(([, n]) => n)
  return list.map(([s, n], i) => ({ key: s, tex: statusChip(s, n ?? 1), x: (i - (list.length - 1) / 2) * 0.46 }))
})
const tokenKey = computed(() => Object.entries(props.unit.statuses).join())

const { camera } = useTres()
const { onBeforeRender } = useLoop()
const root = shallowRef<Group | null>(null)
const yaw = shallowRef<Group | null>(null)
const tilt = shallowRef<Group | null>(null)
const figure = shallowRef<Mesh | null>(null)
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

const goal = () => ({
  x: props.unit.pos.x,
  y: (props.unit.pos.elev ?? 0) * ELEVATION_STEP,
  z: props.unit.pos.y,
})
/** The current slide from one square to another; t = 1 is at rest. */
const slide = { from: goal(), to: goal(), t: 1, duration: 0.3 }

// Position is set here rather than in the template so a re-render can't cut a move short.
watch(root, (r) => {
  if (r) r.position.set(slide.to.x, slide.to.y, slide.to.z)
})
watch(
  () => [props.unit.pos.x, props.unit.pos.y, props.unit.pos.elev ?? 0].join(),
  () => {
    slide.to = goal()
    const at = root.value?.position
    if (!at) return
    if (reducedMotion) {
      at.set(slide.to.x, slide.to.y, slide.to.z)
      return
    }
    slide.from = { x: at.x, y: at.y, z: at.z }
    slide.t = 0
    slide.duration = Math.min(0.6, 0.22 + Math.hypot(slide.to.x - at.x, slide.to.z - at.z) * 0.05)
  },
)

// The mini is picked up, moved and set down; the cutout turns to face the player.
onBeforeRender(({ delta }: { delta: number }) => {
  const r = root.value
  const cam = camera.value
  if (!r || !cam) return
  if (slide.t < 1) {
    slide.t = Math.min(1, slide.t + delta / slide.duration)
    const { from, to, t } = slide
    const e = t * t * (3 - 2 * t)
    r.position.set(
      from.x + (to.x - from.x) * e,
      from.y + (to.y - from.y) * e + Math.sin(t * Math.PI) * 0.45,
      from.z + (to.z - from.z) * e,
    )
  }
  const dx = cam.position.x - r.position.x
  const dz = cam.position.z - r.position.z
  if (yaw.value) yaw.value.rotation.y = Math.atan2(dx, dz)
  if (tilt.value) {
    // Lean back a little toward the camera so steep views don't squash the art. Downed: on its back.
    const lean = Math.atan2(cam.position.y, Math.hypot(dx, dz)) * 0.4
    tilt.value.rotation.x = props.unit.downed ? -Math.PI / 2 + 0.06 : -lean
  }
})

// BoardGrid reads these to turn a click on the cutout into a click on this unit.
watch([figure, art], ([mesh, a]) => {
  if (!mesh) return
  mesh.userData.unitId = props.unit.id
  mesh.userData.solidAt = a?.solidAt
}, { flush: 'post' })
</script>

<template>
  <TresGroup ref="root">
    <TresGroup ref="yaw">
      <!-- round mini base, rimmed in the side's color -->
      <TresMesh :position="[0, 0.06, 0]" cast-shadow>
        <TresCylinderGeometry :args="[0.45, 0.49, 0.12, 36]" />
        <TresMeshLambertMaterial :color="color" />
      </TresMesh>
      <TresMesh :position="[0, 0.122, 0]" :rotation-x="-Math.PI / 2">
        <TresCircleGeometry :args="[0.44, 36]" />
        <TresMeshBasicMaterial color="#17131c" />
      </TresMesh>
      <!--
        Tres adds later v-for items to the component's root, not to the nested group they are written
        in. Lists in here get a wrapper keyed on their contents, so they are always rebuilt whole.
      -->
      <TresGroup :key="unit.maxHp" :position="[0, 0.128, 0]">
        <TresMesh v-for="p in pips" :key="p.i" :rotation-x="-Math.PI / 2">
          <TresRingGeometry :args="p.args" />
          <TresMeshBasicMaterial :color="p.color" />
        </TresMesh>
      </TresGroup>

      <!-- die-cut figure -->
      <TresGroup ref="tilt" :position="[0, unit.downed ? 0.17 : 0.12, unit.downed ? size.h / 2 : 0]">
        <TresMesh v-if="art" ref="figure" :position="[0, size.h / 2 - 0.03, 0]" cast-shadow>
          <TresPlaneGeometry :key="size.h" :args="[size.w, size.h]" />
          <TresMeshBasicMaterial :map="art.texture" :color="tint" :alpha-test="0.5" :side="DoubleSide" />
        </TresMesh>
        <TresGroup v-if="tokens.length" :key="tokenKey" :position="[0, size.h + 0.2, 0.02]">
          <TresMesh v-for="t in tokens" :key="t.key" :position="[t.x, 0, 0]">
            <TresPlaneGeometry :args="[0.46, 0.46]" />
            <TresMeshBasicMaterial :map="t.tex" :transparent="true" :alpha-test="0.1" />
          </TresMesh>
        </TresGroup>
      </TresGroup>
    </TresGroup>

    <!-- selection ring -->
    <TresMesh v-if="selected" :position="[0, 0.035, 0]" :rotation-x="-Math.PI / 2">
      <TresRingGeometry :args="[0.5, 0.68, 40]" />
      <TresMeshBasicMaterial color="#14e0cc" />
    </TresMesh>

    <!-- target ring -->
    <TresMesh v-if="target" :position="[0, 0.04, 0]" :rotation-x="-Math.PI / 2">
      <TresRingGeometry :args="[0.5, target === 'valid' ? 0.72 : 0.56, 40]" />
      <TresMeshBasicMaterial :color="target === 'valid' ? '#ffb800' : '#555'" />
    </TresMesh>
  </TresGroup>
</template>
