# Security rules tests (emulator)

Automated tests live in `functions/test/rules/` (`@firebase/rules-unit-testing` + vitest).
They need Java 11+ for the Firestore/Storage emulators.

```bash
npm run test:rules      # firebase emulators:exec --only firestore,storage (demo project, no deploy)
npm run test:functions  # pure helper + dispatch handler unit tests, no emulator needed
npm run test:online     # end-to-end callables against auth/firestore/functions emulators
```

## Model

The server owns game state. Clients read; Cloud Functions (Admin SDK, bypasses rules) write.

- `games/{id}` holds the public match state (`PublicMatchState` from `@astrum/game`: every
  `MatchState` field except that Epic decks/hands are `{ deckCount, handCount, discard }` and team
  lists carry `epicCount` instead of `epicIds`) plus `version`, `createdAt`, `updatedAt`,
  `expiresAt`.
- `games/{id}/private/{uid}` holds that seat's `{ seat, deck, hand, listEpicIds, version }`.
- All writes go through the `createGame`, `joinGame` and `dispatch` callables.

| Path | Client read | Client write |
|------|-------------|--------------|
| `games/{id}` | seated players (A or B) | never |
| `games/{id}/log/*` | seated players | create only: `{type:'chat', uid: self, text: 1..500 chars, at: serverTimestamp()}` |
| `games/{id}/private/{uid}` | that uid only (not the opponent) | never |
| `codes/{code}` | never | never |
| `lists/{id}` | owner | owner; `ownerUid` must be self on create and unchanged on update |
| Storage `art/**` | signed-in | never |

Non-players cannot read lobby docs: joining goes through the `joinGame` callable with
the share code, which returns the `gameId`; once seated the joiner can read the game.
Game queries must filter on `players.A.uid` or `players.B.uid` equal to the caller.
