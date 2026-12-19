<script setup lang="ts">
import { computed } from 'vue'
import { TresCanvas } from '@tresjs/core'
import { DirectionalLight, NoToneMapping } from 'three'
import { useGameStore } from '../stores/game'
import BoardGrid from './BoardGrid.vue'
import BoardControls from './BoardControls.vue'
import UnitStandee from './UnitStandee.vue'
import BuildingMesh from './BuildingMesh.vue'
import ShieldPrompt from '../ui/ShieldPrompt.vue'
import ReactionPrompt from '../ui/ReactionPrompt.vue'
import ActionToasts from '../ui/ActionToasts.vue'
import ObjectiveToken from './ObjectiveToken.vue'
import TerrainBlock from './TerrainBlock.vue'
import EpicDeck from './EpicDeck.vue'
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
  if (store.reaction) {
    if (!store.canReact) return 'Waiting for the other player to decide about an upgrade'
    return store.reaction.kind === 'move' ? 'Click a green square to move, or skip it' : 'Decide whether to use the upgrade'
  }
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
    const there = unitAt(x, y)
    const moving = selectedUnit.value && store.canDeploySeat(selectedUnit.value.seat) ? selectedUnit.value : null
    // A square held by an ally swaps the two; otherwise clicking a unit's square picks that unit.
    if (there && there.seat !== moving?.seat) store.selectUnit(there.id)
    else store.deploySelectedTo(x, y)
    return
  }
  if (g.status === 'setup' && store.setupStep === 'terrain') {
    store.placeTerrainAt(x, y)
    return
  }
  if (g.status === 'setup' && store.setupStep === 'objectives') {
    const carrier = unitAt(x, y)
    if (g.scenarioId !== 'special-target') store.placeObjectiveAt(x, y)
    else if (carrier) store.selectUnit(carrier.id)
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
  if (store.reaction) {
    store.moveSelectedTo(x, y)
    return
  }
  if (store.chooseEpicSquare(x, y)) return
  if (store.targetingAbility && store.targetSquare(x, y)) return
  // A unit's square works like its figure, unless the selected unit can move there.
  const there = unitAt(x, y)
  if (there && !canReach(x, y)) {
    store.selectUnit(there.id)
    return
  }
  if (store.selectedUnitId) store.moveSelectedTo(x, y)
}

const unitAt = (x: number, y: number) => units.value.find((u) => u.pos.x === x && u.pos.y === y)
const canReach = (x: number, y: number) => store.reachCells.some((c) => c.x === x && c.y === y)

/** A figure was clicked. `behind` is the square it was covering under the pointer. */
function onUnit(id: string, behind: { x: number; y: number } | null) {
  // The selected figure must not get in the way of moving to a square it overlaps on screen.
  if (id === store.selectedUnitId && behind && canReach(behind.x, behind.y)) onCell(behind.x, behind.y)
  else store.selectUnit(id)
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

// One lamp over the table. Its shadow camera has to cover the whole map, not just the origin.
const lamp = new DirectionalLight('#fff8ef', 1.8)
lamp.position.set(BOARD_CENTER + 9, 26, BOARD_CENTER + 5)
lamp.target.position.set(BOARD_CENTER, 0, BOARD_CENTER)
lamp.castShadow = true
lamp.shadow.mapSize.set(2048, 2048)
lamp.shadow.bias = -0.0006
lamp.shadow.normalBias = 0.03
const spread = MAP_SIZE * 0.78
Object.assign(lamp.shadow.camera, { left: -spread, right: spread, top: spread, bottom: -spread, near: 1, far: 60 })

const deckCount = (seat: 'A' | 'B') => store.game?.epics?.[seat]?.deck.length ?? 0
</script>

<template>
  <div
    class="board-stage relative h-full min-h-[20rem] w-full lg:min-h-[28rem] overflow-hidden bg-[#0c080f]"
    :class="reachable.length || setup || store.placementCells.size ? 'cursor-pointer' : 'cursor-grab'"
  >
    <TresCanvas clear-color="#0c080f" shadows :tone-mapping="NoToneMapping">
      <TresPerspectiveCamera :position="camPos" :look-at="[BOARD_CENTER, 0, BOARD_CENTER]" :fov="40" />
      <BoardControls />
      <TresAmbientLight :intensity="1.6" />
      <primitive :object="lamp" />
      <primitive :object="lamp.target" />

      <BoardGrid @cell="onCell" @unit="onUnit" />
      <EpicDeck :position="[MAP_SIZE + 0.9, -0.2, 6]" :count="deckCount('A')" />
      <EpicDeck :position="[-1.9, -0.2, MAP_SIZE - 7]" :count="deckCount('B')" />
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
      />
    </TresCanvas>
    <ShieldPrompt />
    <ReactionPrompt />
    <ActionToasts />
    <p class="pointer-events-none absolute bottom-2 left-3 right-3 rounded bg-black/70 px-2 py-1 text-[11px] uppercase tracking-wide text-white/90">
      {{ hint }}
      <span class="mt-0.5 block normal-case tracking-normal text-white/70">
        Right-drag or Q/E to look around · WASD pan · +/− zoom · Home reset
      </span>
    </p>
  </div>
</template>
