/**
 * Card and token icons (24x24 view box), drawn to match the printed cards and tokens. Kept as path
 * data so the same shapes work in the UI (GameIcon.vue) and on board textures (Path2D).
 */
export interface IconDef {
  d: string
  /** Filled shape; otherwise stroked. */
  fill?: boolean
}

const BURST =
  'M12 2 13.8 7.5 18 4 17 9 22 10 18 13 21.5 17.5 16.5 16.5 15 22 12 17.5 8 21.5 8 16.5 2.5 17 6 13 2 9.5 7 9 5.5 4 10.2 7.5Z'
const CROSSHAIR =
  'M12 1.5v6M12 16.5v6M1.5 12h6M16.5 12h6M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z'

export const ICONS = {
  hp: { d: 'M12 21 3.6 12.2A5.3 5.3 0 0 1 12 5.9a5.3 5.3 0 0 1 8.4 6.3Z' },
  energy: { d: 'M12 2.2 14.9 9.1 22 9.6 16.5 14.4 18.3 21.6 12 17.6 5.7 21.6 7.5 14.4 2 9.6 9.1 9.1Z' },
  shield: { d: 'M12 2.5C14.6 4.3 17.2 4.9 20 4.8 20.6 13 18.2 18.4 12 21.5 5.8 18.4 3.4 13 4 4.8 6.8 4.9 9.4 4.3 12 2.5Z' },
  melee: { d: 'M7 22v-5C4.5 15 4 13 4 11V7.5a1.8 1.8 0 0 1 3.6 0V10M7.6 9V5a1.9 1.9 0 0 1 3.8 0v4M11.4 8.5V5a1.9 1.9 0 0 1 3.8 0v4M15.2 9V6.5a1.9 1.9 0 0 1 3.8 0V13C19 15 18.5 16 17.5 17.5V22M7.6 10.5H12C14 10.5 14 13.5 12 13.5H10' },
  ranged: { d: `${CROSSHAIR}M13.2 12a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 0 1 2.4 0Z` },
  heal: { d: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z' },
  special: { d: BURST },
  die: { d: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3ZM8.2 8.2h.01M15.8 8.2h.01M12 12h.01M8.2 15.8h.01M15.8 15.8h.01' },
  gear: { d: 'M14.5 9.5 20.5 6C21.8 10 19.3 14 14.5 13.5L7.5 21A2.5 2.5 0 0 1 3.5 17.2L11 10C10 6 13 2.5 17.5 3Z' },
  trait: { d: 'M12 5C10 2.5 6.5 3.5 6.5 6.5 3.5 7 3 10.5 4.5 12 3 14.5 5 17.5 7.5 17.5 8 20.5 11.5 21 12 18ZM12 5C14 2.5 17.5 3.5 17.5 6.5 20.5 7 21 10.5 19.5 12 21 14.5 19 17.5 16.5 17.5 16 20.5 12.5 21 12 18ZM8 9.5C9.5 9.5 10 10.5 10 11.5M16 9.5C14.5 9.5 14 10.5 14 11.5' },
  power: { d: BURST },
  bleed: { d: 'M12 2.5C15 7.5 18 10.5 18 14.5a6 6 0 0 1-12 0C6 10.5 9 7.5 12 2.5Z', fill: true },
  slow: { d: 'M9 3h5v7C16 11 20 11 20 15v5H4v-6C4 12 9 11 9 9ZM4 17h16M14 6h-2M14 9h-2' },
  stunned: { d: 'M12.5 12C12.5 10.5 10.5 11 10.5 12.5 10.5 15 15.5 15 15.5 11S9 6.5 7.5 11 9 19.5 13.5 19 20.5 15 20 10.5 15 3 10.5 3.5 3.5 8 3.5 12' },
  stealth: { d: 'M2.5 12C7 5.5 17 5.5 21.5 12 17 18.5 7 18.5 2.5 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM20 3 4 21' },
  heat: { d: 'M8 21.5C3 18 3.5 12.5 7 9.5 7 12 8 13 9 13 8.5 8.5 10.5 4.5 14.5 2 14 6 20 9 20 15 20 18 18.5 20.3 16 21.5 17 18.5 15 17 13.5 14.5 12 17 9 17.5 8 21.5Z' },
  exposed: { d: CROSSHAIR },
  check: { d: 'M4 12.5 9.5 18 20 6.5' },
} satisfies Record<string, IconDef>

export type IconName = keyof typeof ICONS

/** Token colors, shared by the board chips and the UI tokens. */
export const STATUS_COLOR: Record<string, string> = {
  bleed: '#e5484d',
  slow: '#8fb7d9',
  stunned: '#f0c64a',
  shield: '#8cc9c5',
  stealth: '#a58bc4',
  heat: '#f58a3c',
  exposed: '#f4f0e8',
}

/** Heroes fight in cyan and villains in red, as on the printed cards. Teams never share a side. */
export const FACTION_COLOR = { heroes: '#45c1dd', villains: '#d2402f' } as const
