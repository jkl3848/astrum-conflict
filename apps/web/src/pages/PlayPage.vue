<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BUILDING_COUNT, allScenarios, isDefaultName, seatsDecided, getCharacter, getEpic, statusCap, type Faction, type StatusId, type TeamList } from '@astrum/game'
import { useGameStore } from '../stores/game'
import { useRulesDrawer } from '../stores/rulesDrawer'
import GameBoard from '../board/GameBoard.vue'
import RulesDrawer from '../ui/RulesDrawer.vue'
import OpeningRollPanel from '../ui/OpeningRollPanel.vue'
import DiceTray from '../ui/DiceTray.vue'
import TeamPicker from '../ui/TeamPicker.vue'
import UnitInspector from '../ui/UnitInspector.vue'
import EpicHand from '../ui/EpicHand.vue'
import GameLog from '../ui/GameLog.vue'
import MatchResult from '../ui/MatchResult.vue'

const route = useRoute()
const router = useRouter()
const store = useGameStore()
const drawer = useRulesDrawer()
/** The seat the name box edits: yours online, the person who opened the match locally. */
function nameSeat() {
  return (store.online ? store.mySeat : store.game?.hostSeat) ?? 'A'
}
const NAME_KEY = 'astrum:displayName'
const displayName = ref(
  store.game?.players[nameSeat()].name || localStorage.getItem(NAME_KEY) || 'Player A',
)
watch(displayName, (name) => {
  if (!isDefaultName(name)) localStorage.setItem(NAME_KEY, name.trim())
  // Online names are sent when creating/joining; the server owns the room state.
  if (store.game && !store.online) {
    store.game.players[nameSeat()].name = name.trim() || `Player ${nameSeat()}`
  }
})
// Locally, the opening roll can move the person who opened the match to the other seat.
watch(
  () => store.game?.hostSeat,
  () => {
    if (store.game && !store.online) displayName.value = store.game.players[nameSeat()].name
  },
)
const shareNote = ref('')
const statusKeys: StatusId[] = ['bleed', 'slow', 'stunned', 'shield', 'stealth', 'heat', 'exposed']
/** Bleed and Heat stack: click adds a token, the − button removes one. Others toggle. */
const stacks = (s: StatusId) => statusCap(s) > 1

const bothTeamsReady = computed(() => store.canStart())
const isOnline = computed(() => Boolean(store.online))
const isHost = computed(() => !isOnline.value || store.mySeat === (store.game?.hostSeat ?? 'A'))
/** Teams wait until the opening roll has settled who is Player A. */
const decided = computed(() => Boolean(store.game && seatsDecided(store.game)))
const routeCode = computed(() => (route.params.code ? String(route.params.code).toUpperCase() : null))
const connecting = computed(() => store.onlineState === 'connecting')
const opponentSeat = computed(() => (store.mySeat === 'A' ? 'B' : 'A'))
const opponent = computed(() => store.game?.players[opponentSeat.value] ?? null)
const scenario = computed(() => allScenarios.find((s) => s.id === store.game?.scenarioId) ?? null)
const activeName = computed(() => {
  const g = store.game
  if (!g) return ''
  return g.players[g.activeSeat].name || `Player ${g.activeSeat}`
})
const turnBanner = computed(() => {
  const g = store.game
  if (!g) return ''
  if (g.status === 'setup') {
    if (store.setupStep === 'objectives') return 'Setup — objective tokens'
    if (store.setupStep === 'terrain') return 'Setup — terrain'
    if (store.setupStep === 'deploy') return 'Setup — deploy'
    return 'Setup — buildings'
  }
  if (g.status === 'finished') return 'Game over'
  return `${activeName.value}'s turn`
})

/**
 * /play/:code is an online room: join it (or rejoin: the server returns an existing seat, so a
 * refresh or the host reopening the link just re-subscribes). /play is a local hotseat room.
 */
function openRoute(code: string | null) {
  if (code) {
    if (store.online?.code === code) return
    void store.joinOnline(code, displayName.value)
  } else if (!store.game || store.online) {
    store.createLocal(displayName.value)
  }
}

async function goOnline() {
  if (isOnline.value || connecting.value) return
  const code = await store.createOnline(displayName.value)
  if (code) router.replace(`/play/${code}`)
}

function goLocal() {
  if (isOnline.value || routeCode.value) {
    store.createLocal(displayName.value)
    router.replace('/play')
  } else {
    store.setPlayMode('local')
  }
}

function retryJoin() {
  if (routeCode.value) void store.joinOnline(routeCode.value, displayName.value)
}

onMounted(() => {
  openRoute(routeCode.value)
  const onKey = (e: KeyboardEvent) => {
    if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
      e.preventDefault()
      drawer.toggle()
    }
  }
  window.addEventListener('keydown', onKey)
  onUnmounted(() => window.removeEventListener('keydown', onKey))
})

onUnmounted(() => store.leaveOnline())

watch(routeCode, (c) => openRoute(c))

async function share() {
  const url = `${location.origin}/play/${store.game?.code}`
  try {
    if (navigator.share) await navigator.share({ title: 'Astrum Conflict', url })
    else {
      await navigator.clipboard.writeText(url)
      shareNote.value = 'Link copied!'
      setTimeout(() => (shareNote.value = ''), 2000)
    }
  } catch {
    shareNote.value = url
  }
}

function pickFaction(faction: Faction) {
  store.setFaction('A', faction)
}

function pickTeam(seat: 'A' | 'B', list: TeamList) {
  store.assignTeam(seat, list)
}
</script>

<template>
  <div
    class="play-shell flex min-h-0 flex-1 flex-col"
    :class="store.game?.status === 'lobby' ? 'overflow-auto' : 'lg:h-full lg:overflow-hidden'"
  >
    <RulesDrawer />

    <div v-if="!store.game && store.onlineError" class="mx-auto w-full max-w-md px-3 py-10" role="alert">
      <div class="ink-panel p-6">
        <h1 class="comic-title text-2xl">Can't open room {{ routeCode }}</h1>
        <p class="mt-2 text-sm text-white/80" data-testid="online-error">{{ store.onlineError }}</p>
        <div class="mt-4 flex flex-wrap gap-2">
          <button v-if="store.onlineAvailable" type="button" class="comic-btn" @click="retryJoin">Try again</button>
          <button type="button" class="comic-btn secondary" @click="goLocal">Play locally</button>
          <RouterLink to="/join" class="comic-btn secondary">Enter another code</RouterLink>
        </div>
      </div>
    </div>

    <div v-else-if="!store.game && connecting" class="mx-auto w-full max-w-md px-3 py-10" role="status">
      <div class="ink-panel p-6 text-center">
        <p class="comic-title text-2xl">Connecting{{ routeCode ? ` to ${routeCode}` : '' }}…</p>
      </div>
    </div>

    <div v-else-if="store.game?.status === 'lobby'" class="mx-auto w-full max-w-5xl px-3 py-6">
      <div class="ink-panel p-6">
        <h1 class="comic-title text-3xl">Lobby · {{ isOnline ? store.game.code : 'Local' }}</h1>
        <p class="mt-2 text-sm text-white/70">
          Choose local hotseat or an online room, then load a saved list or draft.
        </p>
        <p v-if="isOnline" class="mt-1 text-sm font-bold text-[var(--color-teal)]">
          <template v-if="decided">You are Player {{ store.mySeat }}{{ isHost ? ' (host)' : '' }}.</template>
          <template v-else>You are the {{ isHost ? 'host' : 'guest' }}. The opening roll decides who is Player A.</template>
        </p>

        <div class="mt-4">
          <p class="text-xs uppercase tracking-wide text-white/50">Match type</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              class="comic-btn"
              :class="isOnline ? 'secondary' : ''"
              @click="goLocal"
            >Local</button>
            <button
              type="button"
              class="comic-btn"
              :class="isOnline ? '' : 'secondary'"
              :disabled="!store.onlineAvailable || connecting"
              :title="store.onlineAvailable ? '' : 'Online play is not configured on this site'"
              @click="goOnline"
            >{{ connecting ? 'Creating room…' : 'Online' }}</button>
          </div>
          <p class="mt-2 text-sm text-white/70">
            <template v-if="!store.onlineAvailable">
              Online play is unavailable: Firebase is not configured for this site. Local hotseat works as usual.
            </template>
            <template v-else-if="!isOnline">Hotseat on this device — pick both teams.</template>
            <template v-else>Pick only your team. Share the link so the other player can join and pick theirs.</template>
          </p>
          <p v-if="store.onlineError" class="mt-2 text-sm text-[var(--color-villain-red)]" role="alert">{{ store.onlineError }}</p>
        </div>

        <div v-if="isOnline" class="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" class="comic-btn" @click="share">Share Link</button>
          <span class="text-sm text-white/70">Room code <strong class="tracking-widest">{{ store.game.code }}</strong></span>
        </div>
        <p v-if="shareNote" class="mt-2 text-xs text-[var(--color-teal)]">{{ shareNote }}</p>
        <label class="mt-4 block text-sm">
          Your name
          <input
            v-model="displayName"
            :disabled="isOnline"
            class="ml-2 border-b border-white/40 bg-transparent outline-none disabled:opacity-60"
          />
        </label>
      </div>

      <OpeningRollPanel class="mt-4" />

      <div v-if="decided" class="mt-4 ink-panel p-4">
        <h2 class="comic-title text-xl">Player A's side</h2>
        <p class="mt-1 text-sm text-white/70">
          Player A chooses Heroes or Villains. Player B takes the other side.
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            class="comic-btn"
            :class="store.game.players.A.faction === 'heroes' ? '' : 'secondary'"
            :disabled="!store.canEditSeat('A')"
            @click="pickFaction('heroes')"
          >Heroes</button>
          <button
            type="button"
            class="comic-btn"
            :class="store.game.players.A.faction === 'villains' ? '' : 'secondary'"
            :disabled="!store.canEditSeat('A')"
            @click="pickFaction('villains')"
          >Villains</button>
        </div>
      </div>

      <div v-if="decided" class="mt-4 grid gap-4 md:grid-cols-2">
        <TeamPicker
          v-if="store.canEditSeat('A')"
          seat="A"
          :faction="store.game.players.A.faction"
          :selected="store.game.lists.A"
          @pick="pickTeam('A', $event)"
          @clear="store.clearTeam('A')"
        />
        <div v-else class="ink-panel p-4">
          <h3 class="comic-title text-xl">Player A · {{ store.game.players.A.name || 'Host' }}</h3>
          <p class="mt-2 text-sm text-white/70">
            {{ store.game.lists.A ? `Team locked in: ${store.game.lists.A.name}.` : 'Waiting for Player A to pick a team.' }}
          </p>
        </div>
        <TeamPicker
          v-if="store.canEditSeat('B') && store.game.players.B.faction"
          seat="B"
          :faction="store.game.players.B.faction"
          :selected="store.game.lists.B"
          @pick="pickTeam('B', $event)"
          @clear="store.clearTeam('B')"
        />
        <div v-else class="ink-panel p-4">
          <h3 class="comic-title text-xl">Player B{{ store.game.players.B.uid ? ` · ${store.game.players.B.name}` : '' }}</h3>
          <p class="mt-2 text-sm text-white/70" data-testid="seat-b-status">
            {{
              store.game.lists.B
                ? `Team locked in: ${store.game.lists.B.name}.`
                : store.canEditSeat('B')
                  ? 'Player A chooses Heroes or Villains first; you take the other side.'
                  : store.game.players.B.uid
                  ? 'Joined — picking a team.'
                  : 'Waiting for Player B to join and pick a team.'
            }}
          </p>
        </div>
      </div>

      <div class="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="comic-btn"
          :disabled="!bothTeamsReady || !isHost"
          @click="store.startMatch()"
        >Start Match</button>
        <span class="text-sm text-white/60">
          {{
            !decided
              ? 'Roll for Player A first.'
              : !isOnline
              ? 'Both seats need a team.'
              : !isHost
                ? 'The host starts the match once both teams are in.'
                : 'Both players need a team before you can start.'
          }}
        </span>
        <span v-if="store.actionError" class="text-sm text-[var(--color-villain-red)]" role="alert">{{ store.actionError }}</span>
        <button v-if="!isOnline" type="button" class="ml-auto text-xs underline text-white/50" @click="store.quickStart()">
          Practice with sample squads
        </button>
      </div>
    </div>

    <template v-else-if="store.game">
      <header class="flex flex-wrap items-center gap-3 border-b-2 border-black bg-black/40 px-3 py-2">
        <div
          class="comic-title rounded border-2 border-black px-3 py-1 text-xl md:text-2xl"
          :class="store.game.status === 'setup'
            ? 'bg-[var(--color-banner)] text-black'
            : store.game.activeSeat === 'A'
              ? 'bg-[var(--color-teal)] text-black'
              : 'bg-[var(--color-villain-red)] text-white'"
        >
          {{ turnBanner }}
        </div>
        <div class="rounded border-2 border-black bg-black/40 px-2 py-1 text-sm">
          Round {{ store.game.round }} · {{ store.game.phase }}
        </div>
        <div class="rounded border-2 border-black bg-black/40 px-2 py-1 text-sm font-bold">
          {{ store.game.players.A.name || 'A' }}
          <span class="text-[var(--color-teal)]">{{ store.game.scores.A }} pts</span>
          —
          <span class="text-[var(--color-villain-red)]">{{ store.game.scores.B }} pts</span>
          {{ store.game.players.B.name || 'B' }}
        </div>
        <div v-if="isOnline" class="rounded border-2 border-black bg-black/40 px-2 py-1 text-sm">
          You: Player {{ store.mySeat }}
          <template v-if="store.game.status === 'playing'">
            · {{ store.game.activeSeat === store.mySeat ? 'your turn' : `waiting for ${opponent?.name || 'opponent'}` }}
          </template>
        </div>
        <div v-if="store.actionError" class="rounded border-2 border-black bg-[var(--color-villain-red)] px-2 py-1 text-sm text-white" role="alert">
          {{ store.actionError }}
        </div>
        <div class="ml-auto flex gap-2">
          <button type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="drawer.open()">Rules (?)</button>
          <button v-if="isOnline" type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="share">Share</button>
        </div>
      </header>

      <div class="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[13rem_minmax(0,1fr)_22rem]">
        <aside class="order-3 grid grid-cols-2 content-start gap-2 border-black/40 p-2 sm:grid-cols-3 lg:order-none lg:block lg:max-h-[calc(100dvh-8rem)] lg:space-y-2 lg:overflow-y-auto lg:border-r">
          <div
            v-if="store.setupStep === 'buildings'"
            class="rounded border-2 border-black/50 bg-black/35 p-2 text-xs text-white/80"
          >
            Buildings are walls with a doorway. Players take turns placing {{ BUILDING_COUNT }} of them.
          </div>
          <div
            v-for="b in store.game.buildings"
            v-show="store.setupStep === 'buildings'"
            :key="b.id"
            class="w-full rounded border-2 border-black/50 bg-black/35 p-2 text-left text-sm"
          >
            Building {{ b.id }} · {{ b.w }}×{{ b.h }} · door {{ b.entrance }}
          </div>
          <div
            v-for="u in store.game.units.filter((x) => !x.removed)"
            :key="u.id"
            class="w-full cursor-pointer rounded border-2 border-black/50 bg-black/35 p-2 text-left"
            :class="{
              'ring-2 ring-[var(--color-teal)]': u.id === store.selectedUnitId,
              'opacity-50': u.activated && u.id !== store.selectedUnitId,
            }"
            @click="store.selectUnit(u.id)"
          >
            <div class="flex justify-between text-sm font-bold">
              <span>{{ getCharacter(u.characterId)?.name }}</span>
              <span class="text-[10px] uppercase text-white/50">
                {{ u.seat }}
                <template v-if="u.activated"> · done</template>
                <template v-else-if="u.id === store.activatingUnitId"> · acting</template>
              </span>
            </div>
            <div class="mt-1 text-xs">
              <span class="text-[var(--color-hp)]">{{ u.hp }}/{{ u.maxHp }}</span>
              ·
              <span class="text-[var(--color-energy)]">{{ u.energy }}/{{ u.maxEnergy + (u.energyBonus ?? 0) }}</span>
            </div>
            <div class="mt-1 flex flex-wrap gap-1">
              <span v-for="s in statusKeys" :key="s" class="inline-flex">
                <button
                  type="button"
                  class="rounded border border-white/20 px-1 text-[10px] uppercase"
                  :class="[u.statuses[s] ? 'bg-[var(--color-banner)] text-black' : '', stacks(s) && u.statuses[s] ? 'rounded-r-none' : '']"
                  :title="stacks(s) ? `Add 1 ${s}` : `Toggle ${s}`"
                  :data-testid="`status-${u.id}-${s}`"
                  @click.stop="stacks(s) ? store.adjustStatus(u.id, s, 1) : store.toggleStatus(u.id, s)"
                >{{ s }}<span v-if="stacks(s) && u.statuses[s]" class="ml-1 font-bold">{{ u.statuses[s] }}</span></button>
                <button
                  v-if="stacks(s) && u.statuses[s]"
                  type="button"
                  class="rounded-r border border-l-0 border-white/20 px-1 text-[10px]"
                  :title="`Remove 1 ${s}`"
                  :aria-label="`Remove 1 ${s}`"
                  @click.stop="store.adjustStatus(u.id, s, -1)"
                >−</button>
              </span>
            </div>
          </div>
        </aside>

        <div class="relative order-1 h-[65dvh] min-h-[20rem] lg:order-none lg:h-auto lg:min-h-[28rem]">
          <GameBoard />
        </div>

        <aside class="order-2 flex min-h-0 flex-col gap-2 border-black/40 p-2 lg:order-none lg:overflow-y-auto lg:border-l">
          <MatchResult />
          <div v-if="store.game.status === 'setup'" class="ink-panel p-4" data-testid="scenario-panel">
            <h3 class="comic-title text-lg">Scenario</h3>
            <div class="mt-2 flex flex-wrap gap-2">
              <button
                v-for="sc in allScenarios"
                :key="sc.id"
                type="button"
                class="comic-btn !py-1 !px-3 text-sm"
                :class="sc.id === store.game.scenarioId ? '' : 'secondary'"
                :disabled="!store.canChooseScenario"
                @click="store.setScenario(sc.id)"
              >{{ sc.name }}</button>
            </div>
            <p v-if="!store.canChooseScenario && store.setupStep === 'buildings'" class="mt-2 text-xs text-white/60">Player B chooses the scenario.</p>
            <dl v-if="scenario" class="mt-2 space-y-1 text-xs text-white/80">
              <div><dt class="inline font-bold uppercase text-[var(--color-teal)]">Setup · </dt><dd class="inline">{{ scenario.setup }}</dd></div>
              <div><dt class="inline font-bold uppercase text-[var(--color-teal)]">Gameplay · </dt><dd class="inline">{{ scenario.gameplay }}</dd></div>
              <div><dt class="inline font-bold uppercase text-[var(--color-teal)]">Scoring · </dt><dd class="inline">{{ scenario.scoring }}</dd></div>
            </dl>
            <p v-if="store.setupStep === 'objectives'" class="mt-3 text-sm font-bold text-[var(--color-banner)]">
              {{ store.canPlaceObjective ? 'Your turn: place an objective token on the board.' : `Waiting for Player ${store.game.setupSeat} to place an objective token.` }}
              ({{ store.game.objectives.length }} placed)
            </p>
          </div>
          <div v-if="store.setupStep === 'deploy'" class="ink-panel p-4" data-testid="deploy-panel">
            <h3 class="comic-title text-lg">Deploy</h3>
            <p class="mt-1 text-sm text-white/70">
              Select one of your units, then click a square in any corner Starting Zone. Once a player deploys in a
              zone, it is closed to the opponent. Clicking an ally swaps places.
            </p>
            <div class="mt-3 flex flex-wrap gap-2">
              <button
                v-for="seat in (['A', 'B'] as const)"
                v-show="store.canDeploySeat(seat)"
                :key="seat"
                type="button"
                class="comic-btn !py-1 !px-3 text-sm"
                :class="store.game.deployReady?.includes(seat) ? 'secondary' : ''"
                :disabled="store.game.deployReady?.includes(seat)"
                @click="store.finishDeploy(seat)"
              >{{ store.game.deployReady?.includes(seat) ? `Player ${seat} ready` : `Player ${seat}: done deploying` }}</button>
            </div>
            <p class="mt-2 text-xs text-white/60">
              Ready: {{ (store.game.deployReady ?? []).length ? store.game.deployReady!.map((s) => `Player ${s}`).join(', ') : 'nobody yet' }}
            </p>
          </div>
          <div v-if="store.setupStep === 'terrain'" class="ink-panel p-4" data-testid="terrain-panel">
            <h3 class="comic-title text-lg">Terrain</h3>
            <p class="mt-1 text-sm text-white/70">
              Take turns placing terrain blocks (up to {{ store.terrainPerPlayer }} each). Terrain blocks movement and
              Line of Sight; Flight units can cross it and stand on top. Blue squares are legal.
            </p>
            <p class="mt-2 text-sm">
              Player A {{ store.terrainCount('A') }}/{{ store.terrainPerPlayer }} ·
              Player B {{ store.terrainCount('B') }}/{{ store.terrainPerPlayer }}
            </p>
            <p class="mt-2 text-sm font-bold text-[var(--color-banner)]">
              {{ store.canPlaceTerrain ? `Player ${store.game.setupSeat}: your turn to place terrain.` : `Waiting for Player ${store.game.setupSeat}.` }}
            </p>
            <button
              type="button"
              class="comic-btn secondary mt-3 !py-1 !px-3 text-sm"
              :disabled="!store.canPlaceTerrain"
              @click="store.finishTerrain()"
            >Done placing terrain</button>
          </div>
          <div v-if="store.game.status === 'setup' && store.setupStep === 'buildings'" class="ink-panel p-4">
            <h3 class="comic-title text-lg">Buildings · {{ store.game.buildings.length }}/{{ BUILDING_COUNT }}</h3>
            <p class="mt-1 text-sm text-white/70">
              Take turns placing buildings. Keep them 2 squares from the map edge, the starting zones and other
              buildings' doors. Blue squares are legal centers.
            </p>
            <p class="mt-2 text-sm font-bold text-[var(--color-banner)]">
              {{ store.canPlaceBuilding ? `Player ${store.game.setupSeat}: your turn to place a building.` : `Waiting for Player ${store.game.setupSeat}.` }}
            </p>
            <p v-if="store.buildingError" class="mt-2 text-sm text-[var(--color-villain-red)]" role="alert">{{ store.buildingError }}</p>
            <div v-if="store.canPlaceBuilding" class="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                class="comic-btn !py-1 !px-3 text-sm"
                :disabled="!store.buildingDraft || Boolean(store.buildingError)"
                @click="store.placeBuilding()"
              >Place building</button>
              <button type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="store.rotateBuilding()">
                Rotate door ({{ store.buildingEntrance }})
              </button>
              <button type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="store.suggestBuildingSpot()">Suggest a spot</button>
            </div>
          </div>
          <div v-if="store.myPendingDrop" class="ink-panel border-2 border-[var(--color-banner)] p-3 text-sm">
            A Downed unit dropped an objective token. Click a square within Range 1 to place it, or
            <button type="button" class="underline" @click="store.dropObjectiveAt(store.myPendingDrop.from.x, store.myPendingDrop.from.y)">leave it where it fell</button>.
          </div>
          <div
            v-if="store.epicMoves"
            class="ink-panel border-2 border-[var(--color-banner)] p-3 text-sm"
            data-testid="epic-moves"
          >
            <p>
              {{ getEpic(store.epicMoves.cardId)?.name }}: each unit may move {{ store.epicMoves.spaces }} for free.
              Pick a unit, then a green square.
            </p>
            <div class="mt-2 flex flex-wrap gap-2">
              <button
                v-for="id in store.epicMoves.unitIds"
                :key="id"
                type="button"
                class="rounded border border-black/60 px-2 py-1 text-xs"
                :class="id === store.selectedUnitId ? 'bg-[var(--color-teal)] font-bold text-black' : 'bg-black/40'"
                @click="store.selectUnit(id)"
              >{{ getCharacter(store.game.units.find((u) => u.id === id)?.characterId ?? '')?.name }}</button>
              <button type="button" class="comic-btn !py-1 !px-3 text-xs" @click="store.finishEpicMoves()">Done moving</button>
            </div>
          </div>
          <UnitInspector v-if="store.selectedUnit" :unit="store.selectedUnit" />
          <div v-else class="ink-panel p-4 text-sm text-white/70">
            {{ store.setupStep === 'buildings' ? 'Take turns placing buildings. Player B chooses the scenario.' : store.setupStep === 'terrain' ? 'Take turns placing terrain.' : store.setupStep === 'objectives' ? 'Place the scenario objective tokens.' : store.setupStep === 'deploy' ? 'Select one of your units to deploy it.' : 'Choose one unactivated character. Green squares are free; gold costs energy.' }}
          </div>
          <div v-if="store.selectedUnit && store.game.status === 'playing' && !store.game.epicMoves" class="flex flex-wrap gap-2 px-1">
            <button type="button" class="comic-btn !py-1 !px-3 text-sm" @click="store.endActivation()">End Activation</button>
          </div>
          <EpicHand v-if="store.game.status === 'playing'" seat="A" />
          <EpicHand v-if="store.game.status === 'playing'" seat="B" />
          <DiceTray />
          <GameLog />
        </aside>
      </div>
    </template>
  </div>
</template>
