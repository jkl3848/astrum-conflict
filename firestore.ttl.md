# Firestore TTL

Lobbies, finished games and join codes are deleted about 30 days after they are created. `createGame` sets `expiresAt` on `games/{id}` and `codes/{code}`, and the TTL policies in `firestore.indexes.json` tell Firestore to delete the docs once it has passed.

The policies are deployed with everything else (`npm run deploy`, or a push to `main`). Firestore can take a day or more to remove an expired doc; the functions already treat it as gone.

TTL does not delete subcollections, so the hidden-hand docs in `games/{id}/private` and chat in `games/{id}/log` outlive the game. Nobody can reach them without the game, but they still take up storage.

To check the policies:

```
gcloud firestore fields ttls list --project=astrum-conflict
```
