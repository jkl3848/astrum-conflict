# Security rules tests (emulator)

Automated tests live in `functions/test/rules/` (`@firebase/rules-unit-testing` + vitest).
They need Java 11+ for the Firestore/Storage emulators.

```bash
npm run test:rules      # firebase emulators:exec --only firestore,storage (demo project, no deploy)
npm run test:functions  # pure helper unit tests, no emulator needed
```

## Model

The server owns game state. Clients read; Cloud Functions (Admin SDK, bypasses rules) write.

| Path | Client read | Client write |
|------|-------------|--------------|
| `games/{id}` | seated players (A or B) | never |
| `games/{id}/units/*`, `board/*` | seated players | never |
| `games/{id}/rolls/{rollId}` | seated players | never |
| `games/{id}/log/*` | seated players | create only: `{type:'chat', uid: self, text: 1..500 chars, at: serverTimestamp()}` |
| `games/{id}/private/{uid}` | that uid only | never |
| `codes/{code}` | never | never |
| `lists/{id}` | owner | owner; `ownerUid` must be self on create and unchanged on update |
| Storage `art/**` | signed-in | never |

Non-players cannot read lobby docs: joining goes through the `joinGame` callable with
the share code, which returns the `gameId`; once seated the joiner can read the game.
Game queries must filter on `players.A.uid` or `players.B.uid` equal to the caller.
