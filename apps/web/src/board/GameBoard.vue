<script setup lang="ts">
import { computed } from 'vue'
import { TresCanvas } from '@tresjs/core'
import { useGameStore } from '../stores/game'
import BoardGrid from './BoardGrid.vue'
import BoardControls from './BoardControls.vue'
import UnitStandee from './UnitStandee.vue'
import BuildingMesh from './BuildingMesh.vue'
import ShieldPrompt from '../ui/ShieldPrompt.vue'
import ActionToasts from '../ui/ActionToasts.vue'
import ObjectiveToken from './ObjectiveToken.vue'
import TerrainBlock from './TerrainBlock.vue'
import { BUILDING_COUNT, getCharacter } from '@astrum/game'
import { BOARD_CENTER, MAP_SIZE } from './layout'

const store = useGameStore()
// Units removed from the board (replaced by Corrupted, or destroyed Corrupted) leave no token.
const units = computed(() => (store.game?.units ?? []).filter((u) => !u.removed))
const buildings = computed(() => store.game?.buildings ?? [])
const objectives = computed(() => store.game?.objectives ?? [])
const terrain = computed(() => store.game?.terrain ?? [])
const reachable = computed(() => store.reachCells)
const selectedUnit = computed(() => store.selectedUnit)
const setup = computed(() => store.game?.status === 'setup')

const hint = computed(() => {
  const g = store.game
  if (!g) return ''
  if (g.status === 'setup' && store.setupStep === 'deploy') {
    const u = selectedUnit.value
    if (u && store.canDeploySeat(u.seat)) {
      return `Deploying ${getCharacter(u.characterId)?.name ?? 'unit'} · click a highlighted corner square (a corner your opponent uses is closed)`
    }
    return 'Deploy · select one of your units, then click a square in a corner Starting Zone'
  }
  if (g.status === 'setup' && store.setupStep === 'terrain') {
    const who = g.players[g.setupSeat ?? 'A'].name || `Player ${g.setupSeat}`
    return store.canPlaceTerrain
      ? `${who}: click a highlighted square to place terrain · or press Done placing terrain`
      : `Waiting for ${who} to place terrain`
  }
  if (g.status === 'setup' && store.setupStep === 'objectives') {
    const who = g.players[g.setupSeat ?? 'A'].name || `Player ${g.setupSeat}`
    const where = g.scenarioId === 'special-target' ? 'click one of their units to carry it' : g.scenarioId === 'control-point' ? 'click a building (token goes in its center)' : 'click a square inside a building'
    return store.canPlaceObjective ? `${who}: place an objective token · ${where}` : `Waiting for ${who} to place an objective token`
  }
  if (g.status === 'playing' && store.myPendingDrop) {
    return 'Your Downed unit dropped an objective token · click a square within Range 1 to place it'
  }
  if (g.status === 'setup') {
    const who = g.players[g.setupSeat ?? 'A'].name || `Player ${g.setupSeat}`
    if (!store.canPlaceBuilding) return `Waiting for ${who} to place a building`
    return store.buildingDraft
      ? `${who}: rotate the door if you like, then press Place building · click another blue square to move it`
      : `${who}: click a blue square for building ${g.buildings.length + 1} of ${BUILDING_COUNT}`
  }
  if (g.status !== 'playing') return `${MAP_SIZE}×${MAP_SIZE}`
  if (g.lastRoll?.awaitingShield) return 'An attacked unit has a Shield · Its player decides whether to spend it before the dice are rolled'
  if (store.epicDraft) {
    return store.epicOptions?.square?.keys.length
      ? 'Playing an Epic Card · Click a highlighted square, or play it without one'
      : 'Playing an Epic Card · Make its choices in the card panel'
  }
  if (g.epicMoves) {
    return store.epicMoves
      ? `Epic movement · Each unit may move ${g.epicMoves.spaces} · Pick a unit, then a green square`
      : 'Your opponent is taking Epic movement'
  }
  if (store.targetingAbility?.createTerrain) {
    return `${store.targetingAbility.name} · Click a blue square in range to create the Ice Wall`
  }
  if (store.targetingAbility?.consume?.kind === 'downed') {
    return `${store.targetingAbility.name} · Pick a Downed unit in the target list`
  }
  if (store.targetingAbility) {
    return `${store.targetingAbility.name} · Click a gold-ringed unit${store.terrainOptions.length ? ' or an Ice Wall' : ''} to target it`
  }
  const seatName = g.players[g.activeSeat].name || `Player ${g.activeSeat}`
  if (store.activatingUnitId) {
    const acting = g.units.find((u) => u.id === store.activatingUnitId)
    const name = acting ? (getCharacter(acting.characterId)?.name ?? 'this unit') : 'this unit'
    const from = g.activation?.abilityEnergySpent ? 'Moves cost from where it acted' : 'Moves cost from its start square'
    return `Activating ${name} · ${from} · Green = free · Gold chip = energy cost`
  }
  if (!selectedUnit.value) return `${seatName}'s turn · Choose one unactivated character`
  if (selectedUnit.value.seat !== g.activeSeat) {
    return `It is ${seatName}'s turn · Select one of their unactivated characters`
  }
  if (selectedUnit.value.activated) return 'That unit already activated this round · Pick another'
  if (reachable.value.length) {
    return 'Range is from this unit\'s start · Green = free · Gold chip = energy cost'
  }
  return 'This character cannot move further · Use an ability or end activation'
})

function onCell(x: number, y: number) {
  const g = store.game
  if (!g) return
  if (g.status === 'setup' && store.setupStep === 'deploy') {
    store.deploySelectedTo(x, y)
    return
  }
  if (g.status === 'setup' && store.setupStep === 'terrain') {
    store.placeTerrainAt(x, y)
    return
  }
  if (g.status === 'setup' && store.setupStep === 'objectives') {
    if (g.scenarioId !== 'special-target') store.placeObjectiveAt(x, y)
    return
  }
  if (g.status === 'playing' && store.myPendingDrop) {
    store.dropObjectiveAt(x, y)
    return
  }
  if (g.status === 'setup') {
    store.aimBuilding(x, y)
    return
  }
  if (g.status !== 'playing') return
  if (store.chooseEpicSquare(x, y)) return
  if (!store.selectedUnitId) return
  if (store.targetingAbility && store.targetSquare(x, y)) return
  store.moveSelectedTo(x, y)
}

function onBuilding(id: string) {
  const g = store.game
  if (g?.status !== 'setup') return
  if (store.setupStep === 'objectives') {
    // Clicking a wall: Control Point tokens go to the center anyway.
    const b = g.buildings.find((x) => x.id === id)
    if (b && g.scenarioId === 'control-point') store.placeObjectiveAt(b.x + Math.floor(b.w / 2), b.y + Math.floor(b.h / 2))
  }
}

// Initial pose only; BoardControls refits the board to the canvas once it has a size.
const camDist = 30
const camPolar = 0.88
const camAzimuth = (5 * Math.PI) / 4
const camPos: [number, number, number] = [
  BOARD_CENTER + camDist * Math.sin(camPolar) * Math.sin(camAzimuth),
  camDist * Math.cos(camPolar),
  BOARD_CENTER + camDist * Math.sin(camPolar) * Math.cos(camAzimuth),
]
</script>

<template>
  <div
    class="board-stage relative h-full min-h-[20rem] w-full lg:min-h-[28rem] overflow-hidden rounded-none border-4 border-black bg-[#9aa7b3]"
    :class="reachable.length || setup || store.placementCells.size ? 'cursor-pointer' : 'cursor-grab'"
  >
    <TresCanvas clear-color="#9aa7b3" shadows>
      <TresPerspectiveCamera :position="camPos" :look-at="[BOARD_CENTER, 0, BOARD_CENTER]" :fov="40" />
      <BoardControls />
      <TresAmbientLight :intensity="1.35" />
      <TresHemisphereLight color="#f2efe6" ground-color="#7a8894" :intensity="0.9" />
      <TresDirectionalLight :position="[18, 28, 12]" :intensity="1.45" cast-shadow />

      <BoardGrid @cell="onCell" />
      <BuildingMesh
        v-for="b in buildings"
        :key="b.id"
        :x="b.x"
        :y="b.y"
        :w="b.w"
        :h="b.h"
        :entrance="b.entrance"
        @select="onBuilding(b.id)"
      />
      <BuildingMesh
        v-if="store.buildingDraft"
        :key="`draft-${store.buildingDraft.entrance}`"
        :x="store.buildingDraft.x"
        :y="store.buildingDraft.y"
        :w="store.buildingDraft.w"
        :h="store.buildingDraft.h"
        :entrance="store.buildingDraft.entrance"
        :invalid="Boolean(store.buildingError)"
        selected
      />
      <TerrainBlock
        v-for="t in terrain"
        :key="t.id"
        :x="t.x"
        :y="t.y"
        :height="t.height"
        :kind="t.kind"
        :breakable="t.breakable"
        :max-breakable="t.maxBreakable"
        :targetable="store.terrainOptions.some((o) => o.unitId === t.id && !o.reason)"
        @select="onCell(t.x, t.y)"
      />
      <ObjectiveToken
        v-for="o in objectives"
        :key="o.id"
        :x="o.x"
        :y="o.y"
        :carried="Boolean(o.carrierUnitId)"
        :pending="store.game?.pendingDrops?.some((d) => d.objectiveId === o.id) ?? false"
      />
      <UnitStandee
        v-for="u in units"
        :key="u.id"
        :unit="u"
        :selected="u.id === store.selectedUnitId"
        :target="store.targetStateFor(u.id)"
        @select="store.selectUnit(u.id)"
      />
    </TresCanvas>
    <ShieldPrompt />
    <ActionToasts />
    <p class="pointer-events-none absolute bottom-2 left-3 right-3 rounded bg-black/70 px-2 py-1 text-[11px] uppercase tracking-wide text-white/90">
      {{ hint }}
      <span class="mt-0.5 block normal-case tracking-normal text-white/70">
        Right-drag or Q/E to look around · WASD pan · +/− zoom · Home reset
      </span>
    </p>
  </div>
</template>
