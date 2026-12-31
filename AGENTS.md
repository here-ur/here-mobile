This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Here mobile scope

- This repository holds the mobile app (repository root) and the Spring backend (`server/`). Install the app at the repository root with `npm ci`. The existing Next.js web app stays in the separate `here-ur/here` repository.
- **Before changing anything under `server/`, read `server/AGENTS.md`.** Before adding or changing SQL, read `server/docs/DATABASE.md`: files merged to `dev` run on the development database automatically.
- Put app changes in `src/` and server changes in `server/`. When a feature needs both, change both in one pull request.
- The app still calls the existing web server (`here-dev.vercel.app`), so changes in `server/` do not show up in the app yet. If a server change must be visible in the app now, ask the server owner (LminWoo99) first. Do not switch `HERE_API_BASE_URL` to work around this.
- Branch from `dev` and open pull requests to `dev`. `main` only receives pull requests from `dev` or `hotfix/*`.
- Use `hotfix/*` only when the user asks for an urgent production fix: branch from `main`, open a pull request to `main`, then open a second one from the same branch to `dev` so the fix is not lost there. Do not put SQL in a hotfix; send it through `dev`.
- A pull request to `dev` merges automatically once it has 2 approvals and passing checks, and merged `server/` changes deploy to the development server. Open unfinished work as a draft. New commits cancel earlier approvals. Pull requests with SQL do not merge automatically. Do not approve or merge a pull request unless the user asks.
- Native screens use React Native and Expo Router. Do not copy Framework7, DOM or CSS components from the web app. Preserve measured designs when porting approved screens. The cat visual concept was retired on 2026-12-07; do not treat cat artwork as the approved direction for new screens.
- Preserve the existing personality, relationship and speech-style instructions. Keep behavior identity, voice profile and visual presentation independent; do not invent a replacement personality or visual concept. Follow `docs/architecture/behavior-and-presentation.md` and `natural-conversation.md` for the current design contracts.
- Keep the existing API contracts: older app versions and the web app still call them. Add new endpoints or fields instead of changing or removing them. Provider API keys stay on the server. `app.config.ts` and its `extra` values are public.
- Start from the development environment. Do not change the deployed app, production database, or submit a store build as part of local setup.
- `ios/` and `android/` are generated and ignored. Local simulator builds are supported with `npm run ios`; EAS is for subsequent shared builds and distribution.
- The voice-test UI follows Libraries.dev Voice: dark neutral surfaces, restrained typography and a shared React Native/Skia adaptation of VoiceGlow. Cat artwork has been removed. The official React Native port is not used; shared TypeScript owns conversation behavior and visualization. Local Swift/Kotlin adapters own only OS audio, lifecycle and migration. Keep the vendored MIT notice and pinned upstream revision. `assets/icon.png` is still the Expo template icon and must be replaced before store submission.
- Read `docs/voice-test.md` before changing the shared voice runtime. This is an integration build, not a claim that all architecture contracts or device QA are complete. Never label transport audio statistics as proof that a word was heard.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
