# Astrum Conflict (Web)

Vue 3 + Vite + Firebase online tabletop for **Astrum Conflict**. Comic-book UI, share-link multiplayer, web cards, 3D board, server dice, and versioned rules content.

## Monorepo

| Path | Purpose |
|------|---------|
| `apps/web` | Vue 3 client |
| `packages/game` | Shared types, card/rules content, rules engine |
| `functions` | Cloud Functions (rooms, dice, epic draws) |
| `scripts/` | Asset upload (art never committed) |

## Quick start (offline / no Firebase)

```bash
npm install
npm run dev
```

Open http://localhost:5173 — Create Game → Quick Setup & Play works fully offline.

## Content edits (rules & cards)

Everything balance-related lives in `packages/game/content/`:

- `rules/*.md` — searchable rulebook
- `glossary.yaml` — keyword hover tips
- `cards/*.json` — characters, upgrades, epics, statuses, scenarios
- `constants.json` — point cap, free movement, rounds, etc.
- `changelog/` — What's New copy

```bash
npm run content:check
npm run content:diff
npm run content:release -- 0.2.0
```

## Firebase

Project **`astrum-conflict`** is created and wired in `.firebaserc`. Web app config lives in `apps/web/.env.local` (gitignored).

### One-time Console steps

1. Open https://console.firebase.google.com/project/astrum-conflict
2. **Upgrade to Blaze** and set a budget alert ($5–10 is plenty for friends-scale play)
3. Enable **Cloud Firestore API** if prompted, then create the `(default)` database (Native, `nam5`)
4. Confirm **Anonymous** auth is on (optional: Google)
5. Storage: create the default bucket if missing
6. App Check: add reCAPTCHA Enterprise, put the site key in `VITE_RECAPTCHA_SITE_KEY`, then enforce on Firestore/Storage/Functions
7. Deploy:

```bash
firebase login
firebase use astrum-conflict
npm run deploy
```

App Check on Cloud Functions is opt-in so emulators keep working: create `functions/.env.astrum-conflict` containing `ENFORCE_APP_CHECK=true` before deploying (ignored under the emulator).

Security rules tests: `npm run test:rules` (needs Java for the emulators); see `scripts/firestore.rules.test.md`.

Offline play works without these steps (`npm run dev` → Create Game → Quick Setup).

### Deploying from CI

Pushing to `main` runs every test, then deploys the security rules, TTL policies, functions and site, in that order. Finish the one-time Console steps above first: until billing is on and the Firestore database and Storage bucket exist, the deploy fails. The workflow needs, under Settings → Secrets and variables → Actions:

- **Variables:** the `VITE_FIREBASE_*` values from `apps/web/.env.local`. Copy them all with `gh variable set -f apps/web/.env.local`. `VITE_RECAPTCHA_SITE_KEY` is optional.
- **Variable, optional:** `ENFORCE_APP_CHECK` set to `true` makes the functions refuse callers without an App Check token. Set it once `VITE_RECAPTCHA_SITE_KEY` is live and the App Check page in the Console shows verified requests.
- **Secret:** `FIREBASE_SERVICE_ACCOUNT`, a service account key JSON for the project. Its account needs the Firebase Admin, Cloud Functions Admin, Service Account User and Service Usage Consumer roles.

### Art (private)

```bash
ASSET_SOURCE=D:\projects\minis_game npm run upload-assets
```

This takes the drawn characters from `character designs/final/transparent` (never the sculpt renders; characters without finished art show a lettered pawn), trims them, shrinks them to WebP and writes them to the gitignored `.asset-cache` folder. Nothing is uploaded.

- **Dev:** `npm run dev` serves `.asset-cache` directly, so art works without Firebase.
- **Production:** copy the folders to the private `art/` prefix, and allow the site to read the bucket (once per bucket, and again if `storage.cors.json` changes):

```bash
gsutil -m cp -r .asset-cache/characters .asset-cache/logo gs://<bucket>/art/
gsutil cors set storage.cors.json gs://<bucket>
```

Without the art the game still works: every character shows as a lettered pawn.

Clients load art with Storage `getBlob()` (see `apps/web/src/lib/art.ts`), which signs visitors in anonymously on any page that shows art. Do **not** commit PDFs, PSDs, or card PNGs to GitHub. The one exception is the site logo, `apps/web/src/images/astrum-conflict-logo.png`, which is not covered by the MIT license.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Vite dev server |
| `npm test` | Engine unit tests |
| `npm run content:check` | Validate content schemas |
| `npm run emulators` | Firebase emulators |
| `npm run deploy` | Build + Firebase deploy |
