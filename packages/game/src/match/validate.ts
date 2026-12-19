/**
 * Shape validation for actions arriving from untrusted clients (the online `dispatch`
 * callable). The reducer validates game legality; this validates that the payload is a
 * well-formed `MatchAction` with bounded sizes, and strips unknown keys.
 */
import { z } from 'zod'
import { allCharacters, allEpics, allUpgrades, gameConstants } from '../content/bundle.js'
import { validateTeam } from '../engine/listValidation.js'
import type { StatusId, TeamList } from '../types.js'
import type { MatchAction, MatchActionType } from './actions.js'

const MAX_ID = 64
const id = z.string().min(1).max(MAX_ID)
/** Optional field: the callable wire format turns `undefined` into `null`, so accept both. */
const optional = <T extends z.ZodTypeAny>(t: T) => t.nullish().transform((v) => v ?? undefined)
const seat = z.enum(['A', 'B'])
const faction = z.enum(['heroes', 'villains'])
const coord = z.number().int().min(-1000).max(1000)
const STATUS_IDS = ['bleed', 'slow', 'stunned', 'shield', 'stealth', 'heat', 'exposed'] as const satisfies readonly StatusId[]

export const MAX_LIST_UNITS = 20
export const MAX_DICE = 20

export const teamListSchema = z.object({
  name: z.string().trim().min(1).max(60),
  faction,
  units: z
    .array(z.object({ characterId: id, upgradeIds: z.array(id).max(8) }))
    .min(1)
    .max(MAX_LIST_UNITS),
  epicIds: z.array(id).max(gameConstants.epicDeckSize),
  contentVersion: optional(z.string().max(32)),
})

const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setPlayMode'), playMode: z.enum(['local', 'online']) }),
  z.object({ type: z.literal('joinSeat'), seat, uid: id.max(128), name: z.string().max(24) }),
  z.object({ type: z.literal('rollOpening'), seat }),
  z.object({ type: z.literal('setReady'), seat, ready: z.boolean() }),
  z.object({ type: z.literal('setFaction'), seat, faction }),
  z.object({ type: z.literal('assignTeam'), seat, list: teamListSchema }),
  z.object({ type: z.literal('clearTeam'), seat }),
  z.object({ type: z.literal('startMatch') }),
  z.object({ type: z.literal('quickStart') }),
  z.object({ type: z.literal('placeBuilding'), x: coord, y: coord, entrance: z.enum(['N', 'S', 'E', 'W']) }),
  z.object({ type: z.literal('setScenario'), scenarioId: id }),
  z.object({ type: z.literal('placeTerrain'), x: coord, y: coord }),
  z.object({ type: z.literal('finishTerrain') }),
  z.object({ type: z.literal('deployUnit'), unitId: id, x: coord, y: coord }),
  z.object({ type: z.literal('finishDeploy'), seat }),
  z.object({
    type: z.literal('placeObjective'),
    x: optional(coord),
    y: optional(coord),
    unitId: optional(id),
  }),
  z.object({ type: z.literal('objectiveAction'), unitId: id, objectiveId: id }),
  z.object({ type: z.literal('dropObjective'), objectiveId: id, x: coord, y: coord }),
  z.object({ type: z.literal('moveUnit'), unitId: id, x: coord, y: coord, useTokens: z.boolean().nullish() }),
  z.object({
    type: z.literal('changeDie'),
    mode: z.enum(['boost', 'reroll', 'six']),
    index: z.number().int().min(0).max(MAX_DICE - 1),
  }),
  z.object({
    type: z.literal('react'),
    unitId: id,
    kind: z.enum(['reroll', 'guard', 'raise', 'move']),
    use: z.boolean(),
    index: z.number().int().min(0).max(MAX_DICE - 1).nullish(),
    square: z.object({ x: coord, y: coord }).nullish(),
  }),
  z.object({
    type: z.literal('useAbility'),
    unitId: id,
    abilityId: id,
    targetUnitId: id.nullish(),
    targetTerrainId: id.nullish(),
    targetSquare: z.object({ x: coord, y: coord }).nullish(),
    consumeUnitId: id.nullish(),
    x: z.number().int().min(0).max(MAX_DICE).nullish(),
    finalShot: z.boolean().nullish(),
  }),
  z.object({
    type: z.literal('rerollDice'),
    indices: z.array(z.number().int().min(0).max(MAX_DICE - 1)).min(1).max(MAX_DICE),
  }),
  z.object({
    type: z.literal('resolveRoll'),
    chosenUnitId: optional(id),
    removeStatus: optional(z.enum(STATUS_IDS)),
  }),
  z.object({ type: z.literal('chooseShield'), unitId: id, spend: z.boolean() }),
  z.object({ type: z.literal('defend'), unitId: id }),
  z.object({
    type: z.literal('rollAttack'),
    unitId: id,
    dice: z.number().int().min(1).max(MAX_DICE),
    modifier: optional(z.number().int().min(-10).max(10)),
  }),
  z.object({ type: z.literal('endActivation'), unitId: id.nullish() }),
  z.object({
    type: z.literal('playEpic'),
    cardId: id,
    targetUnitId: id.nullish(),
    choices: z
      .object({
        unitId: id.nullish(),
        square: z.object({ x: coord, y: coord }).nullish(),
        removeTokens: z
          .array(z.object({ unitId: id, status: z.enum(STATUS_IDS) }))
          .max(MAX_LIST_UNITS)
          .nullish(),
        heals: z
          .array(z.object({ unitId: id, hp: z.number().int().min(0).max(50) }))
          .max(MAX_LIST_UNITS)
          .nullish(),
      })
      .nullish(),
  }),
  z.object({ type: z.literal('epicMove'), unitId: id, x: coord, y: coord }),
  z.object({ type: z.literal('finishEpicMoves') }),
  z.object({ type: z.literal('drawEpic'), seat }),
  z.object({ type: z.literal('concede'), seat }),
  z.object({ type: z.literal('claimWin'), seat }),
  z.object({
    type: z.literal('adjustStat'),
    unitId: id,
    stat: z.enum(['hp', 'energy']),
    delta: z.number().int().min(-50).max(50),
  }),
  z.object({ type: z.literal('toggleStatus'), unitId: id, status: z.enum(STATUS_IDS) }),
  z.object({
    type: z.literal('adjustStatus'),
    unitId: id,
    status: z.enum(STATUS_IDS),
    delta: z.number().int().min(-20).max(20),
  }),
])

export type ParseActionResult = { ok: true; action: MatchAction } | { ok: false; error: string }

/** Validate an untrusted payload as a `MatchAction`. Unknown keys are dropped. */
export function parseMatchAction(input: unknown): ParseActionResult {
  const res = actionSchema.safeParse(input)
  if (res.success) return { ok: true, action: res.data as MatchAction }
  const issue = res.error.issues[0]
  const where = issue?.path.length ? ` at ${issue.path.join('.')}` : ''
  return { ok: false, error: `Invalid action${where}: ${issue?.message ?? 'malformed'}` }
}

/**
 * Actions a client may send to the online server. `joinSeat` (seats come from auth via
 * `joinGame`), `setPlayMode` (an online room stays online) and `quickStart` (would pick the
 * opponent's team) are server-only or local-only.
 */
export const ONLINE_CLIENT_ACTIONS: readonly MatchActionType[] = [
  'rollOpening',
  'setReady',
  'setFaction',
  'assignTeam',
  'clearTeam',
  'startMatch',
  'placeBuilding',
  'setScenario',
  'placeTerrain',
  'finishTerrain',
  'placeObjective',
  'deployUnit',
  'finishDeploy',
  'moveUnit',
  'useAbility',
  'rerollDice',
  'changeDie',
  'react',
  'resolveRoll',
  'chooseShield',
  'defend',
  'objectiveAction',
  'dropObjective',
  'rollAttack',
  'endActivation',
  'playEpic',
  'epicMove',
  'finishEpicMoves',
  'drawEpic',
  'concede',
  'claimWin',
  'adjustStat',
  'toggleStatus',
  'adjustStatus',
]

let listCtx: Parameters<typeof validateTeam>[1] | null = null

/**
 * Team-building errors that make a list unusable online (points, slots, copies, unknown
 * ids...). An empty Epic deck is allowed: the engine then builds a random deck for the list.
 */
export function onlineListError(list: TeamList): string | null {
  listCtx ??= {
    constants: gameConstants,
    characters: new Map(allCharacters.map((c) => [c.id, c])),
    upgrades: new Map(allUpgrades.map((u) => [u.id, u])),
    epics: new Map(allEpics.map((e) => [e.id, e])),
  }
  const issues = validateTeam(list, listCtx).filter(
    (i) => i.level === 'error' && !(i.path === 'epics' && list.epicIds.length === 0),
  )
  return issues.length ? issues[0].message : null
}
