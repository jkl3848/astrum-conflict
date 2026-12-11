/**
 * Hidden-information split for online matches.
 *
 * `MatchState` holds both players' Epic decks and hands (and the Epic ids on their lists).
 * Online, the server stores the state in two places:
 *
 * - a public doc both players can read (`PublicMatchState`): decks/hands replaced by counts,
 *   list Epic ids replaced by a count;
 * - one private doc per seat that only its owner can read (`PrivateSeatState`): that seat's
 *   deck order, hand and list Epic ids.
 *
 * `splitMatchState` / `mergeMatchState` convert losslessly between the two forms (the server
 * reassembles the full state inside its transaction). `viewMatchState` builds the state a
 * client renders: its own seat complete, the opponent's hidden cards as placeholders so
 * counts still display.
 */
import type { TeamList } from '../types.js'
import type { SeatId } from './board.js'
import { clonePlain, type MatchState } from './state.js'

export interface PublicEpicZone {
  deckCount: number
  handCount: number
  /** Played cards are public. */
  discard: string[]
}

/** A team list without its Epic ids (which reveal the deck's contents). */
export type PublicTeamList = Omit<TeamList, 'epicIds'> & { epicCount: number }

export interface PublicMatchState extends Omit<MatchState, 'epics' | 'lists'> {
  epics: Record<SeatId, PublicEpicZone>
  lists: Record<SeatId, PublicTeamList | null>
}

export interface PrivateSeatState {
  seat: SeatId
  /** Draw pile, top card first. */
  deck: string[]
  hand: string[]
  /** Epic ids of the seat's chosen list, or null when no list is assigned. */
  listEpicIds: string[] | null
}

/** Placeholder id used for cards a viewer cannot see. Never a real card id. */
export const HIDDEN_CARD = '__hidden__'

const SEATS: readonly SeatId[] = ['A', 'B']

export function splitMatchState(state: MatchState): {
  public: PublicMatchState
  private: Record<SeatId, PrivateSeatState>
} {
  const s = clonePlain(state)
  const { epics, lists, ...rest } = s
  const pub: PublicMatchState = {
    ...rest,
    epics: {
      A: { deckCount: epics.A.deck.length, handCount: epics.A.hand.length, discard: epics.A.discard },
      B: { deckCount: epics.B.deck.length, handCount: epics.B.hand.length, discard: epics.B.discard },
    },
    lists: { A: publicList(lists.A), B: publicList(lists.B) },
  }
  const priv = {} as Record<SeatId, PrivateSeatState>
  for (const seat of SEATS) {
    priv[seat] = {
      seat,
      deck: epics[seat].deck,
      hand: epics[seat].hand,
      listEpicIds: lists[seat] ? lists[seat]!.epicIds : null,
    }
  }
  return { public: pub, private: priv }
}

function publicList(list: TeamList | null): PublicTeamList | null {
  if (!list) return null
  const { epicIds, ...rest } = list
  return { ...rest, epicCount: epicIds.length }
}

function fullList(list: PublicTeamList | null, epicIds: string[] | null): TeamList | null {
  if (!list) return null
  const { epicCount: _count, ...rest } = list
  return { ...rest, epicIds: epicIds ?? [] }
}

/**
 * Reassemble the full state. A missing private doc (seat not filled yet) is treated as empty;
 * the server validates that counts match so a lost private doc is detected, not papered over.
 */
export function mergeMatchState(
  pub: PublicMatchState,
  priv: Partial<Record<SeatId, PrivateSeatState | null>>,
): MatchState {
  const p = clonePlain(pub)
  const { epics, lists, ...rest } = p
  const out: MatchState = {
    ...rest,
    epics: { A: { deck: [], hand: [], discard: [] }, B: { deck: [], hand: [], discard: [] } },
    lists: { A: null, B: null },
  }
  for (const seat of SEATS) {
    const mine = priv[seat] ?? null
    out.epics[seat] = {
      deck: mine ? [...mine.deck] : [],
      hand: mine ? [...mine.hand] : [],
      discard: [...(epics[seat]?.discard ?? [])],
    }
    out.lists[seat] = fullList(lists[seat] ?? null, mine?.listEpicIds ?? null)
  }
  return out
}

/** Problems that would make `mergeMatchState` lose information (private docs out of sync). */
export function mergeMismatch(
  pub: PublicMatchState,
  priv: Partial<Record<SeatId, PrivateSeatState | null>>,
): string | null {
  for (const seat of SEATS) {
    const mine = priv[seat] ?? null
    const deck = mine?.deck.length ?? 0
    const hand = mine?.hand.length ?? 0
    if (deck !== pub.epics[seat].deckCount || hand !== pub.epics[seat].handCount) {
      return `Hidden state for seat ${seat} is out of sync.`
    }
    const list = pub.lists[seat]
    if (list && (mine?.listEpicIds?.length ?? 0) !== list.epicCount) {
      return `List for seat ${seat} is out of sync.`
    }
  }
  return null
}

/**
 * The state one client renders: `viewer`'s private cards filled in, the opponent's deck and
 * hand as `HIDDEN_CARD` placeholders (so lengths match), and the opponent's list Epic ids
 * as placeholders too. Not for feeding back to the server.
 */
export function viewMatchState(
  pub: PublicMatchState,
  mine: PrivateSeatState | null,
  viewer: SeatId | null,
): MatchState {
  const hidden = (n: number) => Array.from({ length: n }, () => HIDDEN_CARD)
  const priv: Partial<Record<SeatId, PrivateSeatState>> = {}
  for (const seat of SEATS) {
    if (seat === viewer && mine) {
      priv[seat] = mine
    } else {
      priv[seat] = {
        seat,
        deck: hidden(pub.epics[seat].deckCount),
        hand: hidden(pub.epics[seat].handCount),
        listEpicIds: pub.lists[seat] ? hidden(pub.lists[seat]!.epicCount) : null,
      }
    }
  }
  return mergeMatchState(pub, priv)
}
