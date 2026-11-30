# Changelog

All notable changes to **mudra-skills** are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Versioning is driven by `mudra-plugin/package.json` — the single source of truth. See
[RELEASING.md](./RELEASING.md) for how a release is cut.

## [Unreleased]

### Added

- `mudra-preview` and `mudra-xr` name the Mudra MCP tools for SDK wiring. When the Mudra Studio MCP server is connected and the prompt asks for `ios`, `flutter`, `java`, or `python`, call `connection`, `licensing`, `streams`, `gesture_and_pressure`, or `navigation` and follow the reply. The local server is `http://127.0.0.1:8000/mcp`. HTML previews keep the WebSocket instructions.
- `.github/mcp-mudra.json` connects Claude Code to that local server.
- `mudra-preview` and `mudra-xr` call `plan` once for an SDK app. A conflict returns both recipes and how to switch. `studio_protocol` describes the Studio WebSocket.

### Changed

- `mudra-preview` and `mudra-xr`: every generated app, HTML or native (`ios`, `flutter`, `java`, `python`), is a client of Mudra Link. With the Mudra Studio MCP server connected, call `link_app` once and `studio_protocol`. Do not add a `mudra_sdk` dependency. Mudra Link must be open, the user signed in, and the band license set. This replaces the paragraph that called `plan` for a native app.
- `mudra-preview` and `mudra-xr` keep a short **Standalone SDK (disabled)** section: call `plan` and the panel tools only when `tools/list` lists them. A standalone app links SDK binaries, never SDK source, and must not run while Mudra Link holds the band. Turning on standalone on the server needs no new skill release. On that path the EMG feature is `snc` on the wire and "EMG" on screen. Never send `emg`.
- A second WebSocket client is a read-only observer (same frames, no commands), not rejected.
- `.github/mcp-mudra.json` still attaches only the local server, `http://127.0.0.1:8000/mcp`. A comment records the release URL that the Mudra Studio MCP row shows.
- `mudra-preview` keeps full example apps in `assets/` only. `references/prompt.md` no longer pastes them.
- `mudra-xr` reads `references/prompt.md` and follows Section 8 for signal rules. Section 9 and Section 18 are read only when the app uses Gemini or another LLM.
- README and the master skill now point at `references/prompt.md`. The old `promt.md` path was not a file.

## [3.3.0] - 2026-11-30

### Changed

- `compatibility.valid_combinations` adds `navigation + gesture`, `nav_direction + gesture`,
  `nav_direction + direct_pressure`, `direct_pressure`, and `pinch_pressure`. Every example
  app now subscribes to a listed combination.
- **`nav_direction` is documented as a stream, not discrete events.** MudraLink streams it at
  ~100 Hz: `'None'` at rest, and one swipe is a ~300 ms burst of ~30 frames with the same
  direction, so apps that acted per frame fired ~30 times per swipe. `agent_protocol.json`
  (both skills) describes the stream and adds a `debounce` block and a common-mistakes entry.
  Both `prompt.md` files, all three `SKILL.md` files, and the Gemini Gem prompts add a
  required pattern: every `nav_direction` app routes each frame through `swipeFromFrame`
  (fires on the first non-`None` frame, locks for 400 ms, re-arms after 150 ms of `'None'`,
  timed by `data.timestamp`), so there is one action per swipe. Simulated swipes use `simSwipe`,
  which streams the burst plus trailing `'None'` frames.
- Examples that handle `nav_direction` (`drum-machine`, `mudra-monitor`, the ultimate template
  in the skill and the 2D Gem, the dispatch-switch and XR menu snippets) now debounce with
  `swipeFromFrame`. The mocks stream `nav_direction` like the band instead of emitting one
  frame every 2.5 s. `mudra-monitor` still shows the live stream in its arrow grid and counts
  swipes separately.

### Fixed

- **EMG now subscribes with its wire name, `snc`.** The 3.1.2 SNC→EMG rename replaced the
  wire name too, so generated apps sent `{signal: 'emg'}` (rejected by MudraLink) and
  listened for `type: 'emg'` frames that never arrive. "EMG" is now the display name only:
  - `agent_protocol.json` (both skills): the signal entry is `snc` with
    `display_name: "EMG"` and `aliases`; `data_format.type`, the `get_status` subscriptions
    key, compatibility groups/rules/combinations, and signal inference all use `snc`. The
    self-referential "EMG … and EMG refer to the same signal" note now reads "SNC (Sensorized
    Neuromusculature Complex) is the wire name for the EMG signal".
  - New hard rule in both `prompt.md` files and all three `SKILL.md` files: subscribe with
    `snc`, frames arrive as `snc`, UI text says "EMG", never send `emg`. Generated code
    declares `const SIGNAL_EMG = 'snc'; // shown to users as EMG` once and uses it for every
    wire reference.
  - Example code (`prompt.md` templates and `assets/*.html`) uses `SIGNAL_EMG` for subscribes,
    `msg.type` checks, `case` labels, subscription keys, signal arrays, and `on()`/`emit()`
    keys. Display text, CSS classes, and function names are unchanged.
- **No example subscribes to the retired `pressure` signal.** Examples now use
  `direct_pressure`, and examples that paired `gesture` with pressure (mutually exclusive)
  keep only the signal they demonstrate. Gesture-driven apps keep their pressure-controlled
  value as a local `[`/`]` keyboard control.
- `mudra-monitor` and `space-invaders` no longer subscribe to `battery`, which is read from
  `get_status`, not subscribed.
- EMG parsers in `emg-visualizer` and `mudra-monitor` read the per-channel sample lists
  MudraLink actually sends (`[[ch1…], [ch2…], [ch3…]]`) instead of one number per channel.
- **Examples no longer wait for `connection_status`.** The server never sends it, so 17
  examples showed "Waiting for Mudra Band…" / "Device: Not Found" / "Connecting…" forever
  (in the embedded copies the handler had been deleted without a replacement). They now send
  `get_status` on open, poll it every 2 s, and treat the band as connected when the
  response's `device.firmware` and `device.serial_number` are both set. `drum-machine`'s mock
  answers `get_status` instead of pushing `connection_status`.
- `runner` subscribes the full IMU+Biometric bundle (`imu_acc` + `imu_gyro` + `snc`)
  instead of EMG alone.
- The "CORRECT" subscribe examples in both `prompt.md` files subscribed `gesture` and
  `direct_pressure` together, which the XOR rule forbids.
- `mudra-xr` and `mudra-master` `SKILL.md` pointed at `references/promt.md`; the file is
  `references/prompt.md`.
- **Gemini Gem prompts** (`gemini-gem/*.prompt.md`) get the same fixes: EMG is `snc` with
  the `SIGNAL_EMG` hard rule, `pressure` is replaced by `direct_pressure` / `pinch_pressure`
  in the rules, tables, and examples, embedded examples use valid combinations and
  `get_status`, and the 2D Gem's `document-scroller` example no longer has a syntax error
  that stopped its script from running.

### Added

- `validate.mjs` fails when any subscribe signal, `msg.type` comparison, `switch` case,
  `on()`/`emit()` key, `data-signal`/`data-sub` attribute, or signal array in
  `.claude/skills` or `gemini-gem/` names something other than the ten MudraLink signals.
  It also checks the protocol JSON structurally, including that the `get_status`
  subscriptions keys match the server exactly. `// WRONG` examples are exempt.
- `validate.mjs` fails when an example subscribes to a `cannot_combine` pair or to part of
  the IMU+Biometric bundle. `node scripts/validate.mjs --sets` prints every example's
  subscription set and whether `valid_combinations` lists it.
- `validate.mjs` fails any example that subscribes to or handles `nav_direction` without
  calling `swipeFromFrame`, or with an equivalent lock that re-arms on `'None'`. Complete apps
  must also define the function.

## [3.2.0] - 2026-09-08

### Added

- **Hand Orientation (`imu_quaternion`).** Absolute, drift-free orientation as a list of
  `[w, x, y, z]` unit-quaternion samples. Standalone: it belongs to no bundle and is exempt
  from the Pointer/Direction/IMU motion-mode XOR, so it combines with `navigation` and
  `nav_direction`. Includes inference synonyms, simulator controls, a mock emitter, reset
  value, and the three.js `Quaternion(x, y, z, w)` argument-order note. Requires firmware
  6.0.12.11 and above.

### Changed

- **Pressure is now two mutually exclusive modes.** `direct_pressure` is the new continuous
  ungated stream and the default (requires firmware 6.0.12.11 and above); `pinch_pressure` is
  the original tap-to-release stream, used only for commit-then-modulate interactions.
  `pressure` is no longer a valid signal name.
- The `get_status` subscriptions map grows from 8 to 10 keys; XOR and valid-combination
  tables, the dispatch switch, the reset table, and the onboarding `mode` list are updated to
  match.

## [3.1.0] - 2026-06-07

### Added

- Release tooling: `mudra-plugin/scripts/sync-skills.mjs` regenerates every derived
  artifact from the canonical `.claude/skills/` source, and the `npm version` lifecycle
  now stamps the version everywhere and rebuilds the skill ZIPs automatically.
- CI: `validate.yml` (version-consistency + drift gate on every PR/push) and `release.yml`
  (one-click `workflow_dispatch` release — bump, tag, `npm publish` with OIDC provenance,
  GitHub Release with ZIPs, gated by a required-reviewer environment), plus
  `mudra-plugin/scripts/validate.mjs`.
- `CHANGELOG.md` and `RELEASING.md`.

### Changed

- **Single source of truth for the version.** `package.json` now propagates to all three
  `SKILL.md` frontmatters and to `.claude-plugin/marketplace.json` (which gains a `version`
  field). These had drifted (`3.0.8` / `3.0.1` / `3.0.0` / none).
- Skills are now authored only in `.claude/skills/`; `mudra-plugin/skills/`, the nested
  `mudra-master/{mudra-preview,mudra-xr}` copies, and the `Skill download/*.zip` files are
  generated outputs.

### Fixed

- Reconciled the previously drifted `references/agent_protocol.json` between the canonical
  and shipped skill trees.
- `Skill download/*.zip` are now built deterministically without macOS `__MACOSX/`/`._*` junk.

## [3.0.8] - 2026-06-07

### Fixed

- `mudra-xr` skill and Gem aligned with the new agent protocol; corrected a routing-table
  corruption and a battery signal that was listed incorrectly.
- `mudra-preview` updated for the new protocol; master-skill prompt fixes.

## [3.0.0] - 2026-06-03

### Added

- npm package `mudra-skills` with the `bin/cli.js` installer (Claude, Codex, Antigravity)
  and the Claude Code plugin marketplace manifest.

### Changed

- Major restructure consolidating the 2D, 3D/XR, and master-router skills.

## [1.0.0] - 2026-05-24

### Added

- Initial public release of the Mudra Band skills (2D preview, 3D/XR, master router).

[Unreleased]: https://github.com/wearable-devices/mudra-skills/compare/v3.3.0...HEAD
[3.3.0]: https://github.com/wearable-devices/mudra-skills/compare/v3.2.0...v3.3.0
[3.2.0]: https://github.com/wearable-devices/mudra-skills/compare/v3.1.2...v3.2.0
[3.1.0]: https://github.com/wearable-devices/mudra-skills/compare/v3.0.0...v3.1.0
[3.0.8]: https://github.com/wearable-devices/mudra-skills/compare/v3.0.0...v3.0.8
[3.0.0]: https://github.com/wearable-devices/mudra-skills/compare/v1.0.0...v3.0.0
[1.0.0]: https://github.com/wearable-devices/mudra-skills/releases/tag/v1.0.0
