# Firestore TTL

Create a TTL policy on `games.expiresAt` (Timestamp) so lobbies and finished games are deleted after ~30 days:

```
gcloud firestore fields ttls update expiresAt \
  --collection-group=games \
  --enable-ttl \
  --project=astrum-conflict
```

Set `expiresAt` when creating a game (already done in `createGame`).

Join-code reservations in `codes/{code}` carry the same `expiresAt`; give them a TTL too so codes are freed:

```
gcloud firestore fields ttls update expiresAt \
  --collection-group=codes \
  --enable-ttl \
  --project=astrum-conflict
```
