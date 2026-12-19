<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BUILDING_COUNT, allScenarios, isDefaultName, seatsDecided, getCharacter, getEpic, type Faction, type TeamList } from '@astrum/game'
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
import MatchHeader from '../ui/MatchHeader.vue'
import LeaveMatch from '../ui/LeaveMatch.vue'
import RosterCard from '../ui/RosterCard.vue'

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

const bothTeamsReady = computed(() => store.canStart())
const isOnline = computed(() => Boolean(store.online))
const isHost = computed(() => !isOnline.value || store.mySeat === (store.game?.hostSeat ?? 'A'))
/** Teams wait until the opening roll has settled who is Player A. */
const decided = computed(() => Boolean(store.game && seatsDecided(store.game)))
const routeCode = computed(() => (route.params.code ? String(route.params.code).toUpperCase() : null))
const connecting = computed(() => store.onlineState === 'connecting')
const scenario = computed(() => allScenarios.find((s) => s.id === store.game?.scenarioId) ?? null)
/** A roll waiting to be applied moves the dice tray to the top of the panel, where it can't be missed. */
const rollPending = computed(() => Boolean(store.game?.lastRoll?.pending))
const sidePanel = ref<HTMLElement | null>(null)
watch(rollPending, (p) => {
  if (p) sidePanel.value?.scrollTo({ top: 0 })
}, { flush: 'post' })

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
        <h1 class="comic-title text-4xl">Lobby: {{ isOnline ? store.game.code : 'Local' }}</h1>
        <p class="mt-2 text-sm text-white/70">
          Choose local hotseat or an online room, then load a saved list or draft.
        </p>
        <p v-if="isOnline" class="mt-1 text-sm font-bold text-[var(--color-teal)]">
          <template v-if="decided">You are Player {{ store.mySeat }}{{ isHost ? ' (host)' : '' }}.</template>
          <template v-else>You are the {{ isHost ? 'host' : 'guest' }}. The opening roll decides who is Player A.</template>
        </p>

        <div class="mt-4">
          <p class="text-xs uppercase tracking-wide text-white/50">Match type</p>
          <div class="mt-2 flex flex-wrap gap-3">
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
          <p v-if="store.onlineError" class="mt-2 text-sm text-[var(--color-alert)]" role="alert">{{ store.onlineError }}</p>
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
            class="field ml-2"
          />
        </label>
      </div>

      <OpeningRollPanel class="mt-4" />

      <div v-if="decided" class="mt-4 ink-panel p-4">
        <h2 class="plate">Player A's side</h2>
        <p class="mt-1 text-sm text-white/70">
          Player A chooses Heroes or Villains. Player B takes the other side.
        </p>
        <div class="mt-3 flex flex-wrap gap-3">
          <button
            type="button"
            class="comic-btn"
            :class="['hero', store.game.players.A.faction === 'heroes' ? '' : 'secondary']"
            :disabled="!store.canEditSeat('A')"
            @click="pickFaction('heroes')"
          >Heroes</button>
          <button
            type="button"
            class="comic-btn"
            :class="['villain', store.game.players.A.faction === 'villains' ? '' : 'secondary']"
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
        <span v-if="store.actionError" class="text-sm text-[var(--color-alert)]" role="alert">{{ store.actionError }}</span>
        <button v-if="!isOnline" type="button" class="ml-auto text-xs underline text-white/50" @click="store.quickStart()">
          Practice with sample squads
        </button>
      </div>
    </div>

    <template v-else-if="store.game">
      <header class="flex flex-wrap items-center gap-3 border-b-[3px] border-black bg-[var(--color-board)] px-3 py-2">
        <MatchHeader />
        <div class="ml-auto flex gap-3">
          <button type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="drawer.open()">Rules (?)</button>
          <button v-if="isOnline" type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="share">Share</button>
        </div>
        <LeaveMatch />
        <p v-if="store.actionError" class="w-full bg-[var(--color-villain-red)] px-3 py-1 text-sm font-bold text-white" role="alert">
          {{ store.actionError }}
        </p>
      </header>

      <div class="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[14.5rem_minmax(0,1fr)_22.5rem]">
        <aside class="order-3 grid grid-cols-2 content-start gap-3 p-2.5 sm:grid-cols-3 lg:order-none lg:block lg:min-h-0 lg:space-y-3 lg:overflow-y-auto">
          <div
            v-if="store.setupStep === 'buildings'"
            class="ink-panel p-2 text-xs"
          >
            Buildings are walls with a doorway. Players take turns placing {{ BUILDING_COUNT }} of them.
          </div>
          <div
            v-for="b in store.game.buildings"
            v-show="store.setupStep === 'buildings'"
            :key="b.id"
            class="ink-panel w-full px-2 py-1 text-left text-sm"
          >
            Building {{ b.id }} · {{ b.w }}×{{ b.h }} · door {{ b.entrance }}
          </div>
          <RosterCard v-for="u in store.game.units.filter((x) => !x.removed)" :key="u.id" :unit="u" />
        </aside>

        <div class="relative order-1 h-[65dvh] min-h-[20rem] lg:order-none lg:h-auto lg:min-h-[28rem]">
          <GameBoard />
        </div>

        <aside ref="sidePanel" class="order-2 flex min-h-0 flex-col gap-3.5 p-2.5 pr-3 lg:order-none lg:overflow-y-auto">
          <MatchResult />
          <DiceTray v-if="rollPending" />
          <div v-if="store.game.status === 'setup'" class="ink-panel shrink-0 p-4" data-testid="scenario-panel">
            <h3 class="plate">Scenario</h3>
            <div class="mt-2 flex flex-wrap gap-3">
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
          <div v-if="store.setupStep === 'deploy'" class="ink-panel shrink-0 p-4" data-testid="deploy-panel">
            <h3 class="plate">Deploy</h3>
            <p class="mt-1 text-sm text-white/70">
              Select one of your units, then click a square in any corner Starting Zone. Once a player deploys in a
              zone, it is closed to the opponent. Clicking an ally swaps places.
            </p>
            <div class="mt-3 flex flex-wrap gap-3">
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
          <div v-if="store.setupStep === 'terrain'" class="ink-panel shrink-0 p-4" data-testid="terrain-panel">
            <h3 class="plate">Terrain</h3>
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
          <div v-if="store.game.status === 'setup' && store.setupStep === 'buildings'" class="ink-panel shrink-0 p-4">
            <h3 class="plate">Buildings {{ store.game.buildings.length }}/{{ BUILDING_COUNT }}</h3>
            <p class="mt-1 text-sm text-white/70">
              Take turns placing buildings. Keep them 2 squares from the map edge, the starting zones and other
              buildings' doors. Blue squares are legal centers.
            </p>
            <p class="mt-2 text-sm font-bold text-[var(--color-banner)]">
              {{ store.canPlaceBuilding ? `Player ${store.game.setupSeat}: your turn to place a building.` : `Waiting for Player ${store.game.setupSeat}.` }}
            </p>
            <p v-if="store.buildingError" class="mt-2 text-sm text-[var(--color-alert)]" role="alert">{{ store.buildingError }}</p>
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
          <div v-if="store.myPendingDrop" class="ink-panel shrink-0 !border-[var(--color-banner)] p-3 text-sm">
            A Downed unit dropped an objective token. Click a square within Range 1 to place it, or
            <button type="button" class="underline" @click="store.dropObjectiveAt(store.myPendingDrop.from.x, store.myPendingDrop.from.y)">leave it where it fell</button>.
          </div>
          <div
            v-if="store.epicMoves"
            class="ink-panel shrink-0 !border-[var(--color-banner)] p-3 text-sm"
            data-testid="epic-moves"
          >
            <p>
              {{ getEpic(store.epicMoves.cardId)?.name }}: each unit may move {{ store.epicMoves.spaces }} for free.
              Pick a unit, then a green square.
            </p>
            <div class="mt-2 flex flex-wrap gap-3">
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
          <div v-else class="ink-panel shrink-0 p-4 text-sm text-white/70">
            {{ store.setupStep === 'buildings' ? 'Take turns placing buildings. Player B chooses the scenario.' : store.setupStep === 'terrain' ? 'Take turns placing terrain.' : store.setupStep === 'objectives' ? 'Place the scenario objective tokens.' : store.setupStep === 'deploy' ? 'Select one of your units to deploy it.' : 'Choose one unactivated character. Green squares are free; gold costs energy.' }}
          </div>
          <div v-if="store.selectedUnit && store.game.status === 'playing' && !store.game.epicMoves && !store.reaction" class="sticky bottom-1 z-10 shrink-0 px-1">
            <button type="button" class="comic-btn w-full !py-2 text-lg" @click="store.endActivation()">End Activation</button>
          </div>
          <EpicHand v-if="store.game.status === 'playing'" seat="A" />
          <EpicHand v-if="store.game.status === 'playing'" seat="B" />
          <DiceTray v-if="!rollPending" />
          <GameLog />
        </aside>
      </div>
    </template>
  </div>
</template>
