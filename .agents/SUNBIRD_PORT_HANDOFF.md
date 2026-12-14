# Adventurer: port to Sunbird (Discord Phoenix) - handoff

Written 2026-12-01 in the session that investigated the Electron client's game detection and
rewrote the stub. Reader: the agent that performs the port, in a fresh session, working for the
user "ren" (git user ren, GitHub RenVencord). Use they/them for the user and for anyone else whose
pronouns are not known.

Status labels used throughout:

- [live] checked this session on the user's machine: Discord Phoenix with Sunbird
  `2026.11.30.1711-a501a6b` (phoenix.dll 9,795,584 bytes), through the Sunbird dev tools.
- [code] read from source: this repository, or `sunbird-tools/sunbird` on GitHub (`main` as of
  2026-12-01).
- [binary] read from strings in the Phoenix binary
  `%LOCALAPPDATA%\DiscordPhoenix\app\Discord.exe` (518,388,664 bytes, installed 2026-11-27).
- [inferred] reasoned from the above, not tested.
- [unverified] needs a test. The test is described where it appears.

Everything in this document was obtained read-only. No quest was started, enrolled or claimed on
Phoenix, and nothing was changed in the Sunbird install.

---

## 1. Goal and scope

The user wants the entire Adventurer Vencord plugin ported to Sunbird, so it runs on Discord's
native Rust client ("Phoenix"). The Vencord plugin must keep working in parallel; nothing is
removed from it. The Python companion server is reused as is wherever possible.

The user's words: "I want to port the entire Adventurer Vencord plugin to Sunbird."

---

## 2. Rules that bind the porting session

These come from `C:\Users\Serenity\.zcode\AGENTS.md` (the user's global instructions) and from
what the user said during this project. Read the file itself too; this is the short list.

- Start every message to the user with "Hiya!" exactly.
- When unsure what the user wants, or whether a fix should be applied or only suggested: ask.
- No band-aids, workarounds, stopgaps or partial patches. No TODOs. Every task is finished.
- Edit surgically. Do not rewrite a file to change part of it.
- Heavy reading happens in the main context; cheap sweeps go to one Explore subagent at a time.
- Every git command that writes anything (commit, push, pull, checkout, restore, reset, stash,
  and so on) needs the user's explicit yes first. Read-only git is fine. The user commits.
- No em-dashes and no special unicode symbols, in code, docs and messages.
- Project constraints stated by the user: "Do not make any other changes yet. Do not disable or
  remove any features." (said about the Vencord plugin while specific changes were approved).
- Use they/them for people whose pronouns are unknown.

Safety rules for the live clients on this machine:

- Electron Discord has CDP on `127.0.0.1:9225`. Never loop Vencord's `findModuleFactory` or
  `findModuleId` inside that client: one such loop froze the client for about 2.5 minutes.
- The Sunbird dev tools on `127.0.0.1:4242` need the debug shell token. Never print it, never
  put it in a file or a message. Section 6.5 has a helper that reads it from its file.
- `/eval` there runs with the user's Discord session. Only run read-only expressions through it.
  Section 7.1 lists the commands that change state; do not call those for testing.
- Never print other plugins' log lines: the installed message-logger plugin holds other people's
  messages. The helper in 6.5 only returns the lines of the eval that produced them.
- Do not read or print `accounts.json`, `session.json`, or the contents of `debug-shell-token`.
- Do not repeat other users' personal data seen in the client.

Harness hygiene for anything downloaded (the Sunbird repo, gists): each download goes into its
own new empty folder, scripts live elsewhere, paths are passed as arguments, and Python that
reads the files runs with `-I`. Never execute downloaded code.

---

## 3. Environment snapshot

| What | Where / value |
|---|---|
| Repo | `C:\Users\Serenity\PycharmProjects\DiscordAdventurer` |
| Plugin folder | `adventurer` in the repo is a symlink to `C:\Users\Serenity\Documents\Vencord\src\userplugins\adventurer` |
| Vencord tree | `C:\Users\Serenity\Documents\Vencord` (v1.15.19) |
| Electron client | DiscordDevelopment 1.0.1040, CDP on 9225 |
| Phoenix binary | `%LOCALAPPDATA%\DiscordPhoenix\app\Discord.exe` (518 MB Rust program, GPUI) |
| Sunbird loader | `%LOCALAPPDATA%\Sunbird\`: `sunbird.exe`, `phoenix.dll`, `version.txt` |
| Sunbird data | `%LOCALAPPDATA%\DiscordPhoenix\sunbird\`: `plugins\*.js`, `plugins.json`, `launcher.conf`, `locators.json`, `debug-shell-token`, `storage\` |
| Phoenix cache | `%LOCALAPPDATA%\DiscordPhoenix\store\<account>\cache.sqlite` |
| Dev tools | `http://127.0.0.1:4242`, listening while the DevTools panel is open (Ctrl+Shift+C) |
| Project venv Python | `C:\Users\Serenity\PycharmProjects\DiscordAdventurer\.venv\Scripts\python.exe` (system Python lacks psutil) |
| Investigation folder | `C:\Users\Serenity\AppData\Local\Temp\adventurer-inv\` (the user wants it kept) |

Sunbird updates itself on every launch (`auto_update = true` in `launcher.conf`). It changed
twice in three days during this project. Everything marked [live] is true for the build named
above; re-check before relying on it.

Uncommitted working tree at the time of writing (all from the parent session, the user will
commit): `README.md`, `adventurer/index.tsx`, `build_stub.py`, `server.py` modified; `stub.py`
deleted; `stub.c` and `stub_identity.py` new. More edits are being made in the parent session
after this handoff was written (detectables injection for the stub, Linux executable names).

---

## 4. What Adventurer is today

### 4.1 Files

| File | Lines | Role |
|---|---|---|
| `index.tsx` | 4507 | The plugin: settings, quest loop, server heartbeat, game modes, video handling, marathon mode, bar UI, skip UI, notifications, stats command, patches |
| `native.ts` | 445 | Electron main-process helpers reached through `VencordNative.pluginHelpers.Adventurer`: script injection into quest iframes, HTTP to the companion server, CDN attachment fetch, recipe file CRUD |
| `focusSpoof.ts` | 97 | Makes `document.hasFocus()`, `visibilityState`, `hidden`, blur listeners and three Flux actions report "focused and visible" |
| `experiences/volume.tsx` | 424 | Volume slider UI in the activity header, plus the script injected into the activity iframe |
| `experiences/graph.ts` | 3007 | Event-graph analysis of a PlayCanvas quest scene, injected as a script; guesses recipes |
| `experiences/menu.ts` | 829 | In-activity button and menu (ESP, minimap, auto-complete toggles, recipe recording) |
| `experiences/minimap.ts` | 1551 | Top-down minimap for "camera POI" activities, injected |
| `experiences/completion.ts` | 1764 | Recipe runner that completes a quest from inside the activity, injected |
| `experiences/recorder.ts` | 657 | Records quest events inside the activity for recipe learning, injected |
| `experiences/recipe.ts` | 541 | `.advrecipe` data model, validation, sanitising |
| `experiences/storage.ts` | 354 | Recipe file persistence |
| `experiences/recipes.json` | 68 | Bundled recipes |
| `sharing/community.ts` | 983 | Guild membership check and join, REST upload of a recipe to the community channel |
| `sharing/forwardModal.tsx` | 624 | "Also share with the community" checkbox in Discord's forward dialog |
| `components/RecipeAccessory.tsx` | 762 | Card under messages that carry an `.advrecipe` attachment (import, run) |
| `server.py` (repo) | 1185 | Flask companion server: stub launching, quest state, stats |
| `server_state.py`, `stats_manager.py`, `gui.py` | | State per account, statistics, desktop GUI |

`*.bak` files and `*.test.mjs` files sit beside them; ignore the backups, the tests document the
injected scripts' behaviour.

### 4.2 Runtime model on Electron

- Flux stores: `QuestStore`, `RunningGameStore`, `GameStore`, `PictureInPictureStore`,
  `AuthenticationStore`. Events: `QUESTS_FETCH_CURRENT_QUESTS_SUCCESS`,
  `QUESTS_SEND_HEARTBEAT_SUCCESS`, `QUESTS_ENROLL_SUCCESS`, `QUESTS_USER_STATUS_UPDATE`,
  `QUESTS_USER_COMPLETION_UPDATE`, `RUNNING_GAMES_CHANGE`, `QUEST_UPDATE`.
- The renderer talks to the companion server at `http://127.0.0.1:<port>` (default 5000), by
  preference through `Native.sendServerRequest` (Electron main process), else `fetch`.
- Quest objects are camelCase (`config.taskConfigV2.tasks`, `userStatus.completedAt`).
- Quest mini-games ("activities", "experiences") are web pages in a cross-origin
  `<appid>.discordsays.com` iframe (PlayCanvas). The plugin cannot touch them from the renderer;
  `native.ts` injects scripts through Electron's `webFrameMain.executeJavaScript`, and re-injects
  on `did-frame-finish-load`. Settings reach the injected code through `window.postMessage`
  with the tag `__adventurerOverlay`, in both directions.

### 4.3 Feature inventory

| Feature | Settings | Mechanism today |
|---|---|---|
| Server heartbeat | `serverPort` | `sendHeartbeat` POSTs `/heartbeat` with all quests every 3 s (backoff to 30 s offline). Response can set a priority quest, `multi_stub_mode`, `auto_complete_enabled`, `skipped_quest_ids` |
| Game quests, Safe mode | `gameTrackingMode = "server"` | POST `/run {id, quest, userId}`; the server places a stub under the game's real exe name in `~/.Adventurer/fake_games/<game>/` and launches it; Discord's own process scanner detects it; the plugin polls quest progress every 5 s; POST `/stop` when done |
| Game quests, Risky mode | `gameTrackingMode = "debug"`, `questStartDelayMin/Max` | `launchGameDebug`: hooks `RunningGameStore.getRunningGames`, rewrites `RUNNING_GAMES_CHANGE`, dispatches `RUNNING_GAME_SET_DEBUG_GAME` with a fake game (random pid, `C:\Program Files\<app>\<exe>`); starts and stops after a random 15 to 180 s delay |
| Fallback when the server finds no executable | none | Server answers 400 with `requires_confirmation` and `fallback_exe`; a modal offers "Push Fake Executable": `patchGameStoreForApp` (patches `GameStore.getDetectableGame`, `getGameByExecutable`, `findGame`) plus Risky mode. Being replaced in the parent session by an injection into the client's detectables list |
| Queue | none | `processQuests` queues accepted, incomplete, unexpired game quests sorted by progress then expiry; `runQueue` runs them one by one with a 20 to 60 s buffer after each |
| Enrol and claim | `autoClaimRewards` | `fetchAndProcess`: REST `POST /quests/{id}/claim-reward {platform:0, location:11}` (fallback `/reward-code`), `POST /quests/{id}/enroll {location:11}` |
| Video tab-out | `enableVideoTabOut`, `videoSelectorMode` (testid, questid, duration, permissive), `enableFocusSpoof` | Finds the `<video>` element, replaces its `pause` with a no-op, installs the focus spoof, rewrites the "We paused the video" overlay text |
| Mobile video quests on desktop | none | `normalizeQuest` copies `WATCH_VIDEO_ON_MOBILE` to `WATCH_VIDEO` in the store |
| Marathon mode | `videoMarathonMode` (default off) | On the video's `ended`: countdown overlay with a random 3 to 5 s gap, `closeAllModals()`, opens the next orb video quest through a webpack-found opener (`autoplay: true`) or by clicking the tile's Play button; a checkbox is injected into the video modal |
| Idle reset | `idlePoke` (default on, "Recommended") | Dispatches a synthetic `wheel` event once per video or game start |
| Progress bar | `barHidden` | React patches replace Discord's quest bar with `AdventurerBar`: ring progress interpolated between heartbeats, Auto Complete / Claim Reward / Force kill button, three-dot menu (Switch Risky/Safe, Skip quest, Kill game stub, Hide This) |
| Skip quests | `skippedQuestsData` | Greys out quest tiles and adds a "SKIPPED" pill; adds "Skip quest" to the tile's menu; synced with the server (`/skip`, `/unskip`) |
| New quest notifications | `notifyNewQuests`, `notifyOrbsOnly`, `notifyMinOrbs`, `notifyVideoQuests` | Diffs quest ids, `showNotification` |
| Experiences: ESP | `experiencesHack`, three colour settings | Injected overlay draws boxes around interactables |
| Experiences: minimap | `experiencesMinimap`, size, corner | Injected minimap with POI travel through the game's own navigation |
| Experiences: auto-complete | `experiencesAutoComplete` | Injected recipe runner (bundled, local and guessed recipes) |
| Experiences: volume | `experiencesVolumeControl`, `experiencesVolume`, `experiencesMuted` | Injected audio scaling, plus a React slider in the activity header |
| Recipes: record and share | none | In-activity recorder; `Native.saveRecipe` writes `~/.adventurer/recipes/<app>__<scene>.advrecipe`; forward-dialog checkbox uploads to the community channel; message accessory imports and runs recipes |
| Stats command | none | `/stats` slash command: gets a signed token from the server, finds the Adventurer Bot command, invokes it through `POST /interactions`, with the OAuth2 authorize modal on first use |

---

## 5. Companion server contract

[code] Routes in `server.py`: `/run`, `/stop`, `/start`, `/start_quest`, `/stop_quest`, `/skip`,
`/unskip`, `/reset`, `/active`, `/heartbeat`, `/stats`, `/assist`, `/detectable`, `/users`,
`/select_user`, `/status`, `/log`. CORS is allowed for `https://discord.com`, `canary.`, `ptb.`.

What matters for the port:

- The server reads quest objects in camelCase: `userStatus`, `taskConfigV2`, `expiresAt`,
  `completedAt`, `claimedAt`, `questName`, `gameTitle`, `rewardsConfig`, `orbQuantity`
  (grep in `server.py`, `server_state.py`, `stats_manager.py`). Phoenix hands out snake_case.
  See 7.2. The plugin must convert before sending.
- `/heartbeat` body: `{quests, userId, username, avatar, skippedQuests, assistedQuestIds,
  pluginVersion}`. Response: `{priority_seq, priority_quest_id, multi_stub_mode,
  auto_complete_enabled, skipped_quest_ids}`.
- `/run` body: `{id, quest, userId, forceExe?}`. Launches the stub. 400 with
  `{requires_confirmation: true, fallback_exe}` when no executable is known.
- `/stop` body: `{userId, pauseAutoComplete}`. `/active`: `{questId, quest, statusData, userId}`.
- `/stats?userId=&scope=` returns `{token}`.
- The server is multi-account (state per `userId`).
- The stub: `stub.c` is compiled by `build_stub.py` (Zig) into `~/.Adventurer/stub.exe`; each
  game folder gets a personalised copy (`stub_identity.py`): different PE timestamp, image size
  and appended padding, so copies do not share a fingerprint. On Linux the stub is hard-linked
  and shows an X11 window when libX11 is available.

Stub and detection facts established in the parent session (all [code] or verified on the
Electron client; Phoenix imports the same Win32 APIs [binary], so the same behaviour is
expected but has not been verified in the Rust binary):

- Discord's native scanner only reports a process whose exe name matches a known game and
  which owns a visible top-level window that is not a tool window. The stub creates such a
  window ("Game Running").
- The fingerprint is computed from the file on disk, never from process memory: SHA-256 of the
  DOS + PE headers and of the section table, plus file size, PE timestamp, image size, signed
  flag, PE32+ flag, a hash of the machine GUID, and a signer key hash. Serialised to 146 bytes,
  XORed with a hash of `account id + "https://discord.com/careers"`, base64 (196 characters).
  The same salt string and the same field names exist in the Phoenix binary [binary].
- Steam attribution needs the exe to sit under a registered Steam library folder; a stub
  elsewhere is detected by exe name but without a distributor. Faking Steam was judged too
  intrusive and is not planned.

---

## 6. Sunbird platform facts

### 6.1 What Sunbird is

[code] `sunbird-tools/sunbird` (GitHub, public): "Unlock phoenix on android/ios/windows discord
along with plugins". `sunbird.exe` starts `Discord.exe` suspended, queues
`LoadLibraryW(phoenix.dll)` on its main thread and resumes it. The DLL carries a QuickJS runtime;
each plugin is a small JavaScript bundle with a global `phoenix` object. Plugins are thin
TypeScript; the real work (UI ops, HTTP, stores, hooks) lives in Rust crates.

Site: https://sunbird.tools . Repo: https://github.com/sunbird-tools/sunbird .

### 6.2 Plugin format and lifecycle

[code, from the repo and installed plugins]

- A plugin is one JavaScript file in `%LOCALAPPDATA%\DiscordPhoenix\sunbird\plugins\`, opened
  by header lines that the runtime and the site read without running the code:
  `// @description`, `// @version`, `// @author`, optional `// @enabled false`,
  `// @warning`, `// @unlisted`, `// @min-sunbird <dotted loader version>`,
  `// @permissions <list>`. Example from an installed plugin:
  `// @permissions gateway discord`.
- Permissions: `gateway` (every hook point and `stores`), `discord` (requests, `me`,
  `authorize`, interceptors), `http` (`fetch` to any host, loopback included), `messages`,
  `hooks` (`bridge`, raw view tree, `gateway.onSend`, plus all of the above). Anything not
  granted is missing or refused.
- Authoring: `plugins/<name>/src/index.ts` plus `manifest.ts` (default export of
  `Phoenix.Manifest`). CI bundles with esbuild as an IIFE targeting es2023 and writes the
  header from the manifest (`web/tools/bundle-plugins.ts`). For a plugin outside that repo the
  same bundling works with any esbuild, or the header lines can be written by hand.
- `phoenix.settings.define(schema)` shows the settings on the plugin's page in Settings.
- `phoenix.onUnload(cb)` runs when the plugin is turned off, reloaded or removed. Hooks and
  settings go away on their own.
- After a "Reload All" an old copy's async loops can still be alive; guard with a generation
  counter in `phoenix.storage` (the public quest gist does this).
- Install for development: copy the `.js` into the plugins folder, then Settings, Sunbird,
  "Reload plugins", or `POST /plugins/reload-all` on the dev tools, or
  `PUT /plugins/<name>` with the code. `plugins.json` holds `disabled`, `enabled`, `settings`.
- Distribution: plugins in the Sunbird repo's `plugins/` folder are bundled by CI into
  `web/plugins/index.json` and served from `https://assets.sunbird.tools/`; users install from
  Settings or by URL ("install plugins from a URL or a file"). Updates are checked against
  CRC-32s in `version.json`.

### 6.3 API surface

The authoritative reference is `crates/runtime/phoenix.d.ts` in the Sunbird repo (62 KB,
downloaded to `scratch\sunbird_new\repo_dl\phoenix.d.ts` under the investigation folder). Read it
in full before designing anything; the first 900 lines are Discord data structures.

[live] Names present on the installed build (through `POST /complete`):

- `phoenix`: `gateway, on, hook, dispatch, enqueue, commands, fonts, themes, spotify, ui,
  messages, platform, log, storage, settings, onUnload, stores, discord, fetch, sleep, native`.
- `phoenix.ui`: `toast, copy, openUrl, notify, hideCount, disableCallIdle, addUserPanel,
  patchView, unlockAvatarViewer, addMessageAccessory, addMemberDecoration,
  addMessageHeaderDecoration, addChannelDecoration, addServerTooltip, addServerListButton,
  addMessageAction, openPage, addProfileTab, hide, collapseChannels, stayAfterForward,
  addShortcut, onEvent, addHeaderButton, addComposerButton, addProfileSection, patchProps,
  onNode, mount, dispatch, update, disableHaptics, find, findDown, node, root, choose,
  showSheet`.
- `phoenix.discord`: `onRequest, onResponse, authorize, me, command, request, get, delete, post,
  put, patch`.
- `phoenix.messages`: `addLocal, updateLocal, deleteLocal, onSend, onEmojiPick, onStickerPick`.
- `phoenix.commands`: `register, list`. `phoenix.stores`: `sql`.
- `phoenix.native`: `base, scan, strings, refs, fn, dis, read, readU64, readStr, hook, unhook,
  hooks` (console only, "never plugins" per the Sunbird agent guide; not in `phoenix.d.ts`).
- `phoenix.themes`, `phoenix.fonts`, `phoenix.spotify`: desktop-only extras.
- `phoenix.gateway`: one handle per entry of the client's gateway registry, keyed by event
  name (`ready`, `messageCreate`, `embeddedActivityUpdateV2`, `activityStart`,
  `virtualCurrencyBalanceUpdate`, `userDiscordAchievementStateUpdate`, and so on).

Methods vary per build: "Each method is absent when this build's code for it was not found."
Feature-detect every optional call (`if (phoenix.ui.addUserPanel) ...`).

Signatures that matter for the port [code]:

- `phoenix.discord.command(name, args)`: runs one of the client's own named commands against
  its live stores and resolves to its result. Desktop only. Commands that wait on Discord's
  async runtime reject. Many commands act as the account.
- `phoenix.discord.get/post/put/patch/delete/request(path, body?)`: Discord's API through the
  app's own HTTP client with the app's session headers. Returns `{status, ok, text(), json()}`.
  Rejects until the app has made a request of its own.
- `phoenix.discord.onRequest(filter, handler)`: filter `{method?, pathPrefix?, pathSuffix?,
  pathIncludes?}`; handler gets `{method, path, body, json()}` and may return `false` or
  `{body}`. `onResponse(filter, handler)`: may return `{body}` or `{status, body}`.
  Session headers are never exposed.
- `phoenix.discord.me()`: the signed-in user.
- `phoenix.fetch(url, init)`: external HTTP, `{status, ok, text(), json()}`.
- `phoenix.sleep(ms)`: at most an hour. `phoenix.storage.get/set/delete/keys`: per-plugin JSON.
- `phoenix.stores.sql(query, ...args)`: read-only SQL over the cache, at most 10000 rows.
- `phoenix.settings.define(schema)`: types `switch`, `text` (`multiline`), `secret`, `select`
  (`options: [{value, label}]`), `number`, `button`. No slider type, no hidden settings.
- `phoenix.ui.addUserPanel({title, subtitle?, progress?: {value, start?, end?}, buttons?})`:
  a panel above the account row at the foot of the channel list; returns
  `{update(panel | null)}`. Only Desktop Phoenix draws it.
- `phoenix.ui.addHeaderButton({icon, label, tint?, priority?, onPress})` and
  `addComposerButton(...)`: return `{update({icon?, label?, tint?})}`. `addServerListButton`.
- `phoenix.ui.addMessageAccessory({placement?, priority?, render(ctx)})`,
  `addMessageAction({label, icon?, danger?, visible?, onPress?, children?})`.
- `phoenix.ui.choose({title?, message?, options?})` and `showSheet({title?, text, options?})`:
  resolve to the picked index or -1. `openPage({title, sections})` with `code`, `text` and
  `buttons` sections.
- `phoenix.ui.notify({title, body?, icon?, accent?, durationMs?, onPress?})`,
  `toast(text)`, `copy(text)`, `openUrl(url)` (https, http, `discord://`).
- `phoenix.ui.addShortcut({key, ctrl?, shift?, alt?, run})`.
- `phoenix.ui.hide(accessibilityId)`: desktop "only knows `composer.gift`".
- `phoenix.ui.patchView(name, {before, after, hidden})`: draws rows above and below a view
  found by its Rust type name. Desktop Phoenix on x86-64 only.
- Raw view tree: `root, node, find, findDown, onNode, onEvent, dispatch, update, mount,
  patchProps`. [live] On this Windows desktop build the mirror is empty: `root()` is `null`
  and `find("composer.gift")` returns `[]`. Treat these as unavailable on desktop.

### 6.4 Runtime environment

[live] Checked in the console of the installed build:

- Absent: `setTimeout`, `setInterval`, `URLSearchParams`, `URL`, `TextEncoder`, `TextDecoder`,
  `structuredClone`, `crypto`, `console`, `fetch`, `XMLHttpRequest`, `WebSocket`, `document`,
  `window`. Present: `queueMicrotask`, `BigInt`, `WeakRef`, `atob`, `btoa`.
- Use `phoenix.sleep` for every timer. Parsing attachment URLs needs string code, not `URL`.
  Building binary bodies is not possible as a string body; text bodies are fine.
- `globalThis` was extensible in the console; the public quest gist reports it frozen for
  plugins. Do not rely on global variables; keep state in closure scope or `phoenix.storage`.
- `phoenix.platform` is `"windows"` here. Other values: android, ios, linux, macos.
- [code] Plugin callbacks run off the UI threads, so drawn results land a moment after the
  screen they belong to.
- [code] A replacement payload returned from a gateway hook is re-serialised with
  `JSON.stringify`, so integers above 2^53 lose precision. Snowflakes are strings in Phoenix.
- [code] Inline hooks run in unique mode; a second hook on one function is refused.
- [code] Phoenix's HTTP requests carry the user's authorization header. Never log request
  headers or intercepted frames that hold a token.

### 6.5 Dev tools

[live] HTTP server on `127.0.0.1:4242`; starts when DevTools first opens or at launch with
`SUNBIRD_DEVTOOLS` set. Every request needs the debug shell cookie, obtained from
`GET /?token=<token>`; the token is in `debug-shell-token`. Without it the server answers
`403 missing debug shell token`.

Endpoints [binary]: `GET /status`, `GET /plugins`, `POST /plugins/reload-all`,
`GET|PUT|DELETE /plugins/<name>`, `POST /plugins/<name>/{reload,enable,disable,setting,press}`,
`GET /catalog`, `POST /catalog/{refresh,install}`, `GET /update`,
`POST /update/{check,apply}`, `POST /eval`, `POST /complete`, `GET /logs`,
`GET /events[?match=&limit=]`, `GET /http[/<id>]`, `POST /clear`, `GET /ui`,
`POST /ui/devtools`, `POST /ui/{choose,sheet}`, `GET /health`, `POST /commands`,
`GET /themes/tokens`, `POST /themes/reload`, `GET /themes/quick-css`.

Eval flow [binary, from the embedded console page]: `POST /eval` with the script as the body.
The runtime echoes the code as a log entry starting with `> `, then logs results. Results reach
the caller only through `GET /logs` (a ring buffer of `<time> [<level>] <text>` lines, prefixed
with the source such as `[console]`). `POST /complete` with a dotted path lists property names
along the prototype chain. `GET /http` lists Discord's API requests with path, status, timing,
bodies and masked headers: the tool for watching quest heartbeats and video progress posts.

Helper written this session: `C:\Users\Serenity\AppData\Local\Temp\adventurer-inv\scripts\sunbird_eval.py`.

```
set MSYS_NO_PATHCONV=1
python -I -B sunbird_eval.py keys /status            (top level keys only)
python -I -B sunbird_eval.py complete phoenix.ui
python -I -B sunbird_eval.py eval <file.js>          (runs the script, prints only its own log entry)
```

It reads the token from its file, exchanges it for the cookie, never prints it, and returns only
the log entry that carries its marker. `eval` scripts must log their result with
`phoenix.log.info("ADVEVALMARK " + JSON.stringify(out))`. Git Bash rewrites `/status` into a
path unless `MSYS_NO_PATHCONV=1` is set.

Probe scripts from this session, all read-only, in the same `scripts` folder:
`sb_commands.js` (command table), `sb_shapes.js` (argument names), `sb_stores.js` (cache tables,
quest shape), `sb_env.js` (globals, loopback fetch, sleep), `sb_find.js` (view tree mirror).

---

## 7. Phoenix facts relevant to quests

### 7.1 Named commands

[live] `await phoenix.discord.command("hello")` returns
`{capabilities, commands, library_version: "0.1.0", protocol_version: 12}` where `commands` is
an array of 1398 names. Capabilities: observers, pins, lifecycle, zstd_stream. The full list is
saved in `scratch\sunbird_new\command_names.txt` under the investigation folder.

Quest and game related names: `quests`, `quests_fetch`, `quest_enroll`, `quest_claim_reward`,
`quest_reward_code`, `quest_dismiss`, `quest_app_store_metadata`, `orb_balance`,
`redeem_with_orbs`, `running_games`, `registered_games`, `game_candidates`, `add_game`,
`remove_game`, `rename_game`, `refresh_detectable_games`, `toggle_game_detection`,
`update_processes`, `set_focused`, `set_idle`, `set_main_window_visible`, `set_video_focus`,
`set_video_pip_open`, `set_video_view`, `local_video_disabled`, `set_local_video_disabled`,
`video_playback_speed_control`, `video_playback_speed_enabled`, `get_local_presence`,
`get_presence`, `publish_presence`, `set_activity`, `self_activity`, `launch_activity`,
`join_activity`, `leave_activity`, `activity_launchability`, `set_focus_mode`, and many
`track_*` analytics commands. There is no named command for the quest heartbeat or for opening
a quest video.

[live] Argument names, from calling with empty arguments and reading the "invalid type" message
(each of these calls failed and changed nothing):

| Command | Arguments |
|---|---|
| `update_processes` | `processes`: a sequence |
| `toggle_game_detection` | `key`: string |
| `quest_enroll`, `quest_claim_reward` | `quest_id`: snowflake as string or integer |
| `set_focused` | `focused`: boolean |
| `set_idle` | `idle`: boolean |
| `set_main_window_visible` | `visible`: boolean |
| `launch_activity` | `channel_id`: snowflake |
| `local_video_disabled` | `user_id`: snowflake |

[live] Readable without arguments: `quests` (array), `running_games` (array, empty when
nothing runs), `registered_games` (array), `game_candidates` (array of `{exe_path, name, pid}`:
processes with windows), `get_local_presence` (`{activities, afk, since, status}`),
`video_playback_speed_enabled` (boolean).

[live] `refresh_detectable_games` answers: "waits on Discord's async runtime, which plugins
cannot run yet". `set_video_focus` and `self_activity` accepted empty arguments and returned
null; no video or activity was open, and the local presence was identical before and after
(one custom status activity). Do not call them again without arguments.

Mutating commands (never call for testing): `quest_enroll`, `quest_claim_reward`,
`quest_dismiss`, `quest_reward_code`, `quests_fetch`, `set_*`, `toggle_*`, `add_game`,
`remove_game`, `update_processes`, `launch_activity`, `track_*`.

### 7.2 Quest data

[live] `command("quests")` returns every quest targeted at the account, enrolled or not (87 at
the time, 15 enrolled and incomplete). Field names are snake_case:

| Electron (camelCase) | Phoenix (snake_case) |
|---|---|
| `config.taskConfigV2.tasks` | `config.task_config_v2.tasks` |
| `config.expiresAt` | `config.expires_at` (ISO 8601 with offset) |
| `config.messages.questName`, `gameTitle` | `config.messages.quest_name`, `game_title` |
| `config.rewardsConfig.rewards[].orbQuantity` | `config.rewards_config.rewards[].orb_quantity` |
| `userStatus` | `user_status` |
| `userStatus.enrolledAt`, `completedAt`, `claimedAt` | `enrolled_at`, `completed_at`, `claimed_at` |
| `userStatus.progress` | `progress` |
| `userStatus.lastHeartbeatAt`, `streamProgressSeconds`, `orbQuantityClaimed` | `last_stream_heartbeat_at`, `stream_progress_seconds`, `orb_quantity_claimed` |

Quest-level fields: `id` (string), `config` (`assets, colors, config_version,
cosponsor_metadata, cta_config, expires_at, features, id, messages, rewards_config,
share_policy, starts_at, task_config_v2`), `preview`, `targeted_content`,
`traffic_metadata_sealed`, `user_status` (also `claimed_tier`, `dismissed_quest_content`,
`quest_id`, `user_id`). Task fields: `type`, `target`, `applications`, `assets`, `messages`,
`event_name`, `external_ids`, `account_link_instructions`. Task keys seen: `WATCH_VIDEO`,
`WATCH_VIDEO_ON_MOBILE`, `PLAY_ON_DESKTOP`, `PLAY_ON_PLAYSTATION`, `PLAY_ON_XBOX`.

[inferred] A deep key converter for keys matching `^[a-z][a-z0-9]*(_[a-z0-9]+)+$` (leaving
`PLAY_ON_DESKTOP` style keys alone) turns a Phoenix quest into the shape the companion server
expects. Test it against `server.get_queued_quests` and `stats_manager` before relying on it.

Phoenix keeps quests in memory: [live] the cache database has tables `analytics,
channel_access, channel_hashes, channel_overwrites, channel_stubs, channel_topics, channels,
drafts, guild_emojis, guild_stickers, guild_versions, guilds, members, message_channels,
messages, meta, non_guild_versions, prefs, read_states, relationships, user_guild_settings,
user_settings_proto, users` and no quest table. Poll `command("quests")` instead.

### 7.3 REST routes and the heartbeat

[binary] `libdiscord/crates/http/src/routes/quests.rs` holds `/quests/{id}/enroll`,
`/quests/{id}/preview`, `/quests/@me/claimed`, `/quests/decision`, `/quests/{id}/heartbeat`,
`/quests/{id}/reward-code`, `/quests/{id}/claim-reward`, `/quests/{id}/console/start`,
`/quests/{id}/console/stop`, `/quests/get-decisions`,
`/quests/special-events/{id}/enroll`, `/quests/{id}/video-progress`,
`/quests/creatives/{id}/claim-reward`, `/quests/{id}/dismissible-content/{...}`.
`libdiscord/crates/ops-quests/src/quests/heartbeat.rs` sends the heartbeat; its body type is
`{stream_key, terminal, executable_path, executable_fingerprint}`.

[inferred] On Phoenix the client itself sends the game quest heartbeat while libdiscord's
`running_games` holds the quest's application. `running_games` is fed by the UI through
`update_processes { processes }` from the Rust scanner (`libdiscord/crates/games-scan`:
`launchable.rs`, `game_stores.rs` with the Steam registry, `libraryfolders.vdf` and
`steamapps`; Epic, Origin, Xbox, GOG; `crates/games/stores.rs`). The scanner imports the same
Win32 functions as the Electron module: `EnumWindows`, `QueryFullProcessImageNameW`,
`NtQueryInformationProcess`, `ReadProcessMemory`, `CryptHashPublicKeyInfo`, `RegGetValueW`.
It fetches the same `games-v1` and `non-games-v1` lists.

[unverified] Whether a running stub appears in `running_games` on Phoenix, with which fields
(path, fingerprint, detection method), is the first thing to test. Section 11, step V1.

### 7.4 Game detection

[binary] `discord_desktop_quests` crate with `quest_home.rs`, `quest_video_modal.rs`,
`video_quest.rs`, `quest_claim.rs`, `quest_surface.rs`, `quest_preview.rs`,
`quest_game_sheet.rs`, `quest_in_game_modal.rs`, `quest_call_header.rs`, `quest_bar_parts.rs`,
`quest_bar_bounty.rs`, `quest_activity_header.rs`, `quest_embed.rs`, `quests_entrypoint.rs`,
`quests-model`. Accessibility ids seen as strings: `quest_bar`, `quest_bar_bounty`,
`quest_home`, `quest_home_desktop`, `quest_video_modal`, `quest_activity_header`,
`quest_preview`, `quests_entrypoint`. The settings page has `registered-game-verified`.

[inferred] Phoenix draws its own quest bar (`quest_bar`). Whether `phoenix.ui.hide("quest_bar")`
works on desktop is unverified; the declarations say desktop only knows `composer.gift`.

### 7.5 Video player

[binary] The player is native. Pause reasons: `PAUSE_BUTTON`, `LOST_FOCUS`, `MODAL_CLOSED`,
`ANOTHER_MODAL_OPENED`, `PICTURE_IN_PICTURE`; analytics `VideoPlayer.DVP_PAUSED_WINDOW_NOT_VISIBLE`
("Video paused because the window is not visible") and `VideoPlayer.DVP_PAUSED_WINDOW_LOST_FOCUS`
("Video paused because the window lost focus"). Quest analytics names include
`client_ad_heartbeat`, `network_action_quest_heartbeat`, `video_quest_player`.
There is an internal quest preview tool with "Start heartbeat (cheatmode)".

[inferred] libdiscord's `set_focused { focused }` and `set_main_window_visible { visible }`
are how the host reports window state to the client, and the player may read that state. A
plugin cannot see window events, so the spoof would have to re-assert `focused` and `visible`
after each change. Section 11, step V3 decides this.

### 7.6 Activities

[binary] A WebView2 loader is present; activities are web content, as on Electron.
[code] `phoenix.d.ts` has no method that injects script into a web view. `phoenix.native` is
console only. Related gateway events exist: `embeddedActivityUpdateV2`, `activityStart`.
Commands: `launch_activity`, `join_activity`, `leave_activity`, `activity_launchability`.

### 7.7 Public example

A public Sunbird plugin completes quests through REST only (no video, no process): video tasks
by posting `/quests/{id}/video-progress { timestamp }` paced by the time since enrolment with a
10 s leeway, activity tasks by `/quests/{id}/heartbeat` with
`stream_key: "call:<dm channel id>:1"`, and desktop tasks by `/quests/{id}/heartbeat` with
`{ application_id }` only, described there as "Experimental: Discord may not accept them".
It also documents that Discord sometimes answers a progress POST with a spurious 403 "user is
not enrolled in this quest" mid-quest, to be handled by re-reading `/quests/@me`.
Saved at `scratch\sunbird_new\gist_dl\quest_plugin.txt`. It is a useful reference for error
handling, not a model for safety: it sends progress without playing anything.

---

## 8. Port plan, feature by feature

Difficulty: easy (typed API covers it), medium (typed API with design work or verification
first), hard (no plugin API; needs the companion server or a Sunbird change), decision (the
user must choose between options with different risk).

### 8.1 Foundation: skeleton, server channel, heartbeat loop (easy)

- Bundle: esbuild IIFE, header lines with `// @permissions gateway discord http`.
- Server channel: `phoenix.fetch("http://127.0.0.1:<port>/...")`. [live] `phoenix.fetch` to
  `http://127.0.0.1:8765/probe.txt` answered 200 with the body in 47 ms from the console.
  No CORS applies: the request is made by Rust, not a browser.
- Loop: `while (alive) { await tick(); await phoenix.sleep(3000); }` with a generation counter
  in `phoenix.storage` so a reloaded copy stops.
- Quest source: `command("quests")` plus the snake_case to camelCase converter (7.2), sent to
  the server as today. Identity: `phoenix.discord.me()` for `userId`, `username`; there is no
  avatar URL helper, build it from `avatar` and `id` or send null (check what `gui.py` does
  with a missing avatar).
- Heartbeat response handling identical to `sendHeartbeat` in `index.tsx`.
- Settings: one `phoenix.settings.define` schema mirroring the Vencord settings that apply.
  Numbers replace sliders; internal state moves to `phoenix.storage`.
- Verify: server log shows heartbeats; GUI shows the account; toggling `auto_complete` from the
  GUI reaches the plugin.

### 8.2 Game quests, Safe mode (easy, after V1 confirms detection)

1. Pick quests with a `PLAY_ON_DESKTOP` (or `STREAM_ON_DESKTOP`) task that are enrolled,
   incomplete and unexpired; skip the ones in the skip list.
2. Enrol when needed: `command("quest_enroll", { quest_id })` or
   `phoenix.discord.post("/quests/<id>/enroll", { location: 11 })`.
3. `phoenix.fetch("/run", { method: "POST", body: { id, quest: camelQuest, userId } })`.
4. Poll `command("quests")` every 5 s for `user_status.progress` and `completed_at`.
5. `phoenix.fetch("/stop", ...)`, then the 20 to 60 s buffer, then claim (8.3).
6. Handle the server's 400 `requires_confirmation` by showing `phoenix.ui.choose` with
   Skip or Cancel only (no fake executable on Phoenix unless a mechanism is found).

Verify: `command("running_games")` lists the stub's application while it runs; `GET /http` on
the dev tools shows `/quests/<id>/heartbeat` posts with a non-empty
`executable_path` and `executable_fingerprint`; progress rises by about a minute per minute.

### 8.3 Enrol, claim, notifications, idle reset (easy)

- Claim: `command("quest_claim_reward", { quest_id })`; fallback REST `/claim-reward` then
  `/reward-code` as in `fetchAndProcess`. A 403 with a captcha key must stop, not retry.
- New quest notifications: diff quest ids on each poll; `phoenix.ui.notify({ title, body,
  durationMs })`. Orbs come from `rewards_config.rewards[].orb_quantity`.
- Idle reset: `command("set_idle", { idle: false })` once per quest start.
  [unverified] whether that also restarts the idle timer; check with `get_local_presence`
  (`afk`, `since`) over ten minutes.

### 8.4 User interface (medium)

- Progress: `phoenix.ui.addUserPanel` with `progress: { value, start, end }` and buttons
  (Auto Complete, Claim, Skip, Stop, Risky/Safe switch, Hide). `update()` on every change.
  The 1 s interpolation between heartbeats carries over as is, driven by `phoenix.sleep`.
- Entry points: `addHeaderButton` (channel toolbar, a Mana icon such as
  `res://ic_mana_trophy`) and `addShortcut` (Ctrl+Alt+A). `choose` and `showSheet` replace
  the DOM modals; `openPage` replaces log views.
- Skip list: stored in `phoenix.storage` and synced with the server as today. Quest tiles
  cannot be restyled on desktop; offer "Skip quest" from a `choose` list of active quests.
- Discord's own quest bar: try `phoenix.ui.hide("quest_bar")`. If it does nothing, leave it.

### 8.5 Video quests (decision)

Two very different routes:

- Route A, parity with Vencord: play the video in the native player and defeat the pause.
  Depends on V3. If `set_focused(true)` and `set_main_window_visible(true)` keep it playing
  while unfocused, the plugin needs a trigger to re-send them (a poll of some readable focus
  state; `get_local_presence` only shows idle). If the player reads the GPUI window directly,
  Route A is impossible from a plugin and would need a Sunbird runtime change.
- Route B, REST only: post `video-progress` like the public gist, with no player. It works
  without any UI and makes marathon mode trivial, but Discord's server sees progress with no
  stream and no ad heartbeat analytics, which is a different risk profile from Adventurer's
  current one. Present it to the user as "Risky" and keep it off by default, or leave video
  quests on the Electron client.

Marathon mode needs "open the next video quest". On desktop Phoenix there is no view tree to
click with, and no command opens a quest video (a `discord://` deep link was not searched for).
With Route B it needs no UI. With Route A it needs either a deep link or a Sunbird change.

Mobile video quests on desktop (`WATCH_VIDEO_ON_MOBILE`): the quest list carries them on
Phoenix; whether the desktop player accepts them is unverified.

### 8.6 Experiences: ESP, minimap, auto-complete, volume, recorder (hard, decision)

All of these are scripts that run inside the `*.discordsays.com` web view. The script sources
in `experiences/*.ts` are plain JavaScript strings and are reusable unchanged; only the
transport changes. The plugin API cannot inject into the web view (7.6). Options:

- Option A: the companion server injects through the WebView2 DevTools protocol. Phoenix's
  web view would need `--remote-debugging-port`, which WebView2 takes from the
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` environment variable unless the host overrides it.
  Then the server does what `native.ts` does today: attach to `discordsays.com` frames, run the
  script on load and on demand. The `postMessage` channel between the Discord window and the
  frame becomes server calls from the plugin. Everything stays in the existing server, shared
  by both plugins.
  [unverified] that the variable is honoured and that a CDP endpoint appears.
  Test: set the variable for the user, start Discord through Sunbird, request
  `http://127.0.0.1:<port>/json/version`.
- Option B: a Sunbird runtime change adding a web view injection API. It means building
  `phoenix.dll` from source and keeping a custom loader up to date against an alpha client
  that updates daily; the launcher's auto-update would fight it.
- Option C: not on Phoenix; these features stay on the Electron client.

Recommendation: prototype Option A first; it is the only one that reuses every existing script
and the server. It needs the user's decision because it changes how Discord is started.

### 8.7 Recipes: accessory, import, share (medium, partly depends on 8.6)

- Accessory: `addMessageAccessory` renders a line under a message whose attachments end in
  `.advrecipe`. `addMessageAction` adds "Import recipe" and "Run recipe"; the context has the
  message with attachment URLs.
- Storage: the plugin has no file system. Add recipe endpoints to the companion server (list,
  save, delete under `~/.adventurer/recipes`) and proxy them with `phoenix.fetch`.
- Share to the community: `addMessageAction("Share with the Adventurer community")`, a
  `choose` confirmation, guild membership through `phoenix.stores.sql` on the `guilds` table
  or `phoenix.discord.get("/users/@me/guilds")`, join through
  `phoenix.discord.post("/invites/2XhF3r4Avg", {})`, then the upload. A `.advrecipe` is JSON
  text, so a multipart body can be built as a string for `phoenix.discord.post` with an
  explicit `Content-Type`. The forward-dialog checkbox cannot be ported (no view tree); the
  message action replaces it.
- Running a recipe needs 8.6.

### 8.8 Stats command (medium)

`phoenix.commands.register({ name: "stats", execute(args, ctx) })`. The server token comes
from `/stats` through `phoenix.fetch`. The bot command lookup is
`phoenix.discord.get("/users/@me/application-command-index")`. The invocation is
`phoenix.discord.post("/interactions", {...})` with `session_id` from the `ready` gateway
payload. First-time authorisation: `phoenix.discord.authorize({ clientId, redirectUri, scopes:
["applications.commands"] })` or `phoenix.ui.openUrl(install url)`.
[unverified] that Phoenix's HTTP client accepts a POST to `/interactions` with that body.

### 8.9 Game quests, Risky mode (not portable through the plugin API)

The Risky mode patches stores and dispatches Flux actions; Phoenix has neither for plugins.
Lead, unverified and not recommended for a first version: `command("update_processes",
{ processes })` is the entry the Rust scanner uses to feed libdiscord, so a synthetic process
entry might make the client treat a game as running with no process at all. The entry shape
is unknown beyond `{exe_path, name, pid}`.

### 8.10 Two clients at once

The user runs the Electron client (Vencord) and Phoenix side by side on the same account. Both
detect a running stub and both would drive the same companion server with the same `userId`.
Send a `client` field in the heartbeat (for example `"sunbird"`) and agree a rule in the server
so only one client runs quests at a time. Decide with the user which one wins.

---

## 9. Suggested order

1. V1 and V2 of Section 11 (detection of the stub on Phoenix, the real heartbeat body).
   Nothing in 8.2 should be built before V1.
2. 8.1 foundation, then 8.2 game quests, 8.3 enrol and claim. This is the core value and is
   all typed API.
3. 8.4 interface.
4. V3 for video, then the user's decision in 8.5.
5. 8.7 recipes without running them, 8.8 stats.
6. The user's decision in 8.6 for experiences.

---

## 10. Open questions for the user

1. Video quests: Route A only if it can be made to work, Route B behind a "Risky" label, or
   leave videos on the Electron client?
2. Experiences: may the companion server inject into the WebView2 through the DevTools
   protocol (needs a `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` environment variable when Discord
   is started)? Or should they stay on the Electron client?
3. When both clients run, which one drives quests?
4. Should the Sunbird plugin live in this repository (for example `sunbird/`), and should it be
   published to the Sunbird catalog or installed from a URL?
5. Is a Phoenix mobile port wanted later? The same bundle runs on Android and iOS, but the
   desktop-only parts (`command`, `addUserPanel`) differ there.

---

## 11. Verification checklist

All steps are read-only unless marked. Do not enrol in or start a quest on the user's account
without their explicit go-ahead for that step.

- V1, stub detection on Phoenix. Launch a native stub under a game's real exe name (the parent
  session's real-name test does this for the Electron client; repeat while Phoenix runs):
  `command("running_games")` and `command("game_candidates")` before, during and after;
  `GET /http` filtered on `/science` and `/quests`. Record which fields the running game
  carries and whether a `launch_game` style event is sent.
- V2, heartbeat body. With an enrolled desktop quest and the stub running, read
  `/quests/<id>/heartbeat` in `GET /http`: expect `executable_path` and
  `executable_fingerprint` (196 characters).
- V3, video pause. Needs a video quest the user agrees to spend. Open the video, then with the
  window unfocused call `command("set_focused", { focused: true })` and
  `command("set_main_window_visible", { visible: true })` from the console and watch
  `video-progress` posts in `GET /http`. These two calls change state, so they need the user's
  go-ahead.
- V4, `hide("quest_bar")`, `addUserPanel` drawing, `addHeaderButton` placement: write a throwaway
  plugin, load it with `PUT /plugins/<name>`, then remove it.
- V5, loopback fetch from inside a plugin (not only the console) with the `http` permission.
- V6, snake_case to camelCase converter against the server's readers.
- V7, WebView2 DevTools endpoint (only after the user's decision in 8.6).

Regression: after every Sunbird update, re-run `sb_commands.js` and `POST /complete phoenix.ui`;
both change between builds.

---

## 12. References

- Sunbird repo: https://github.com/sunbird-tools/sunbird (plugin API: `crates/runtime/phoenix.d.ts`;
  host facts and agent guide: `AGENTS.md`; WIT definitions: `wit/`; bundler:
  `web/tools/bundle-plugins.ts`; bundled plugins: `plugins/*/src/index.ts`).
- Sunbird site: https://sunbird.tools (plugin host: `https://assets.sunbird.tools/`).
- Public quest plugin for Phoenix (REST only): https://gist.github.com/DahriNawfel/73823e6d5a9fa7431378ca30676c8be8
- Installed example plugins: `%LOCALAPPDATA%\DiscordPhoenix\sunbird\plugins\` (`member-count.js`,
  `relationship-notifier.js`, `message-logger.js`, `who-reacted.js`, `reviewdb.js`,
  `platform-indicators.js`, `text-replace.js`, `hide-composer-buttons.js`,
  `disable-call-idle.js`, `clear-urls.js`).
- Local copies: `scratch\sunbird_new\repo_dl\` (declarations, docs, WIT, bundler, agent guide),
  `scratch\sunbird_new\gist_dl\quest_plugin.txt`, `scratch\sunbird_new\command_names.txt`,
  `scratch\sunbird_new\devtools_page.html`, all under `C:\Users\Serenity\AppData\Local\Temp\adventurer-inv\`.
- Phoenix strings dump: `scratch\phoenix\discord_strings.txt` (43 MB).
- Electron-side detection findings, scripts and disassembly: same folder (`disasm\`, `scripts\`).
