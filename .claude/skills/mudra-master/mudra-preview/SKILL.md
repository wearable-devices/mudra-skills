---
name: mudra-preview
version: 3.3.0
description: Generate a working Mudra Band interactive app preview as a single-file HTML. Use when the user describes a Mudra-controlled experience (gesture, pressure, navigation, IMU, EMG), wants to prototype a Mudra Link app, or asks to build/preview a Mudra app.
---

# Mudra Preview

Generate a complete, working single-file HTML app controlled by Mudra Band signals.

**Mandatory feature :** Every generated app MUST
include a Manual/Mudra **Mode toggle** as defined in `references/prompt.md`
§ "Mode Toggle (Manual / Mudra) — Required". Manual is the default; Mudra
opens a single WebSocket lazily and disables the simulator panel so signals
come only from the band.

**No disconnect overlay:** Do **not** render a "Band disconnected" overlay,
toast, or any other separate disconnect alert. Connection state is
communicated **only** through the existing connection-status pill (which
shows "Connecting…" / "Connected" / "Disconnected"). No extra notice,
no banner, no modal.

**Branding:** The footer/badge text MUST be exactly
**"Created by Mudra"** — never "Created with Mudra Studio" or any
other variant.

**Hard rule — EMG is `snc` on the wire.** The signal users know as
"EMG" has the wire name `snc` (SNC — Sensorized Neuromusculature
Complex). Subscribe with `snc`; frames arrive as `type: "snc"`;
`get_status` reports it under `subscriptions.snc`. All UI text says
"EMG". **Never send `emg`** — it is not a signal name and the server
rejects it. Generated code defines, once:

```js
const SIGNAL_EMG = 'snc'; // shown to users as EMG
```

and uses `SIGNAL_EMG` everywhere the wire name appears — subscribe
commands, `msg.type` checks and `case` labels, subscription keys, and
signal arrays. Never write a bare `'emg'` or `'snc'` string for it.

**Required pattern — debounce `nav_direction` with `swipeFromFrame`.** `nav_direction` is
**not** a discrete event. MudraLink streams it at ~100 Hz while subscribed:
`direction` is `'None'` at rest, and one swipe is a ~300 ms burst of ~30
frames carrying the same direction. Acting on every non-`'None'` frame fires
~30 actions per swipe. Every app that subscribes to `nav_direction` includes
this function unchanged and routes **every** frame through it — one action per
swipe, never per frame:

```js
// nav_direction streams ~100 Hz: 'None' at rest, a burst of one direction per swipe (~300 ms).
const SWIPE_LOCK_MS  = 400;  // after a swipe, ignore everything (return swing, flicker)
const SWIPE_REARM_MS = 150;  // 'None' must hold this long before the next swipe can fire
let swipeArmed = true, lockedUntil = 0, noneSince = null;

function swipeFromFrame(data) {
  const dir = data.direction;
  const now = data.timestamp ?? Date.now();   // server clock, unaffected by WebSocket batching
  if (dir === 'None') {
    noneSince ??= now;
    if (!swipeArmed && now >= lockedUntil && now - noneSince >= SWIPE_REARM_MS) swipeArmed = true;
    return null;
  }
  noneSince = null;
  if (!swipeArmed || now < lockedUntil) return null;
  swipeArmed = false;
  lockedUntil = now + SWIPE_LOCK_MS;
  return dir;  // fires exactly once per swipe
}

// in ws.onmessage — one action per swipe, never per frame
if (msg.type === 'nav_direction') {
  const swipe = swipeFromFrame(msg.data);   // null for every frame but the first of a swipe
  if (swipe) onSwipe(swipe);                // 'Right' | 'Left' | 'Up' | 'Down' | 'Roll Left' | 'Roll Right'
}
```

Sim-panel buttons and keyboard fallbacks either call `onSwipe(direction)`
directly (one click is one swipe) or, when they must use the same path as
real frames, inject a **whole** swipe — the direction burst and the trailing
`'None'` frames — because `swipeFromFrame` re-arms only after `'None'` has
held for 150 ms. A single synthetic frame fires once and then locks forever:

```js
// Sim panel / keyboard: inject one swipe the way the band streams it — 300 ms of the
// direction, then 300 ms of 'None' (enough to pass SWIPE_LOCK_MS and re-arm swipeFromFrame).
function simSwipe(direction, emitFrame) {
  const t0 = Date.now();
  for (let i = 0; i < 60; i++) {
    setTimeout(() => emitFrame({ direction: i < 30 ? direction : 'None', timestamp: t0 + i * 10 }), i * 10);
  }
}
```

Mocks stream `nav_direction` the same way (`'None'` at rest, a ~300 ms burst
per swipe). `validate.mjs` fails any example that subscribes to
`nav_direction` without `swipeFromFrame`.

**Mandatory feature :** Connection state MUST reflect
the **band**, not the WebSocket. The Link service accepts socket
connections even when no band is paired. Every generated app MUST:
1. Send `{command:"get_status"}` immediately in `ws.onopen` (no waiting for any
   server-initiated frame — the new server sends none).
2. Poll `get_status` every 2 s while in Mudra mode.
3. Use the rule **`device.firmware && device.serial_number` both non-null** to
   determine band-connected (not `device.state` alone).
4. Display a **6-state connection label**: `Connecting…` / `Mudra connected`
   (with hand chip LEFT/RIGHT) / `WebSocket only` (orange `#eab308`, hand
   `None`) / `Reconnecting…` / `Already in use by another tab` (terminal).
5. Auto-reconnect with backoff [1, 2, 5, 10]s on non-conflict WebSocket drops.
   Do NOT retry after `client_already_connected` — show the terminal message.

The canonical protocol is in `references/agent_protocol.json`.

**SDK wiring.** Every app this skill generates is a client of Mudra Link, for HTML and for every native language (ios, flutter, java, python). The app connects to the Mudra Link WebSocket and reads the band through it: Mudra Link already holds the band with its own SDK. Do not add a `mudra_sdk` dependency. Sentences below that say `navigation` and `nav_direction` are mutually exclusive are the rule for that page: pick one motion mode. When the Mudra Studio MCP server is connected, call `link_app` once with the language (`html`, `flutter`, `ios`, `java`, or `python`) and the wire names the app needs, and call `studio_protocol` for the frame shapes. `link_app` returns the socket address, the commands, the pairs the socket refuses with `signal_conflict`, `max_hz` and `on_change` for subscribe, and a client snippet. For HTML, the layout, the mode toggle, and the onboarding still come from this skill. Before any band frame arrives, Mudra Link must be open, the user signed in, and the band license set; otherwise subscribe answers `not_signed_in` or `license_required`. A second client stays connected as a read-only observer: it receives the same frames and cannot send commands. `ping` only shows the signed-in account. If that connection is absent, keep the WebSocket instructions in this skill.

**Standalone SDK (disabled).** The MCP server does not list these tools yet. Call `plan` and the panel tools (`navigation_axis`, `gesture`, `hand_orientation`, `pressure`, `signals`, `air_touch`, `connection`, `licensing`) only when `tools/list` actually contains them. A standalone app owns the band itself: it links the SDK binaries that `plan` names, never SDK source, and it must not run while Mudra Link holds the band. Feature names on that path are `connection`, `licensing`, `gesture`, `continuous_gesture` (wire name `button`), `pointer` (wire `navigation`), `direction` (wire `nav_direction`), `quaternion` (wire `imu_quaternion`), `direct_pressure`, `pinch_pressure`, `snc` (wire `snc`, shown to users as EMG), `acc` (wire `imu_acc`), `gyr` (wire `imu_gyro`), and `air_touch`. On the SDK, pointer and direction can both be on. Do not invent SDK method names.

## Steps

1. **Read the rules** from `references/prompt.md` inside the skill base directory. That file is the protocol contract, signal compatibility rules, the Mode Toggle architecture (mandatory), build defaults, and the sample catalog. Follow all of it. Then open **one** file from `assets/` using the Sample Catalog (motion mode, then interaction pattern, then signal overlap). That file is the layout to adapt. Connection behavior comes from the Mode Toggle scaffold in `references/prompt.md`, not from the asset. Do not open every asset.

2. **Infer intent** from the user's description (or the args passed to this skill). Fill gaps with smart defaults. Ask only if there is genuine ambiguity (e.g., `gesture` vs pressure, `navigation` vs `nav_direction`, or directional motion vs IMU+Biometric bundle). Choosing between `direct_pressure` and `pinch_pressure` is **not** an ambiguity — default to `direct_pressure` and state the choice in one clause.

3. **Select the best-matching template** from `assets/` inside the skill base directory. Use the selection rule from `references/prompt.md` (motion mode → interaction pattern → signal overlap).

4. **Generate the app** as a single self-contained HTML file:
   - Follow every rule in `references/prompt.md` (protocol contract, signal compatibility, mock WebSocket, theme, fallbacks)
   - Choose a color palette that matches the concept — never default to dark unless the concept calls for it
   - Include the Mudra badge, connection indicator, telemetry HUD, simulator panel (see below), and keyboard fallbacks

### Simulator Panel (Required)

Every generated app MUST include a **compact, always-visible simulator panel** with one button set per subscribed signal. The user must be able to trigger every signal with a click — so they can test without the band, or alongside it.

**Layout rules**
- One thin horizontal strip (usually in or just below the header, or pinned to the bottom edge).
- **Always visible** — do NOT hide when the band is connected.
- Group by signal. Use short labels so it stays compact (e.g., `Tap`, `2Tap`, `Twist`, `↑`, `↓`, `Roll L`).
- Reuse the existing `.btn` style from the chosen template.
- No drawers, no collapse, no accordion — one click to fire.

**Buttons per signal** (only render the groups for signals the app actually subscribes to)

| Signal | Buttons |
|---|---|
| `gesture` | `Tap`, `2Tap`, `Twist`, `2Twist` |
| `nav_direction` | `↑`, `↓`, `←`, `→`, `Roll L`, `Roll R` |
| `navigation` | `↑`, `↓`, `←`, `→` (each click emits one delta event of ±8) |
| `direct_pressure` | Slider `0–100%` (or `−` / `+` buttons if horizontal space is tight) |
| `pinch_pressure` | Slider `0–100%` plus a `Release` button that returns it to 0 — mirrors the pinch-hold-release arc |
| `button` | `Press`, `Release` |
| `imu_acc` | `Tilt X`, `Tilt Y`, `Tilt Z` (each fires a 5-frame burst at ±2 m/s²) |
| `imu_gyro` | `Rot X`, `Rot Y`, `Rot Z` (each fires a 5-frame burst at ±10 deg/s) |
| `imu_quaternion` | `Yaw ±`, `Pitch ±`, `Roll ±`, `Reset` — each click rotates a held Euler state by 15°, converts to a unit quaternion, and emits it as a one-sample frame `{ values: [[w,x,y,z]] }` |
| `snc` (`SIGNAL_EMG`, labelled "EMG") | `Spike` (injects a burst of elevated samples on all 3 channels) |

**How each button must fire**
- `gesture` buttons → `ws.send(JSON.stringify({ command: 'trigger_gesture', data: { type: '<name>' } }))`. This works both when connected to the real band (round-trips through the service) and when the mock is active (mock echoes it back).
- **All other signals** → emit locally by calling the same handler `ws.onmessage` would dispatch. Example:
  ```js
  function simDir(direction) {
    // same path the real signal would take — a whole swipe (burst + 'None'), see simSwipe
    simSwipe(direction, handleNavDirection);
    hudDir.textContent = direction;
  }
  ```
  Always update the telemetry HUD from the sim button, same as the real signal would.

5. **Save the output** to `preview/<concept-name>.html` in the project root (create the `preview/` directory if it doesn't exist). Use a short kebab-case name derived from the concept (e.g., `preview/drum-machine.html`).

6. **Report the file path** so the user can open it in a browser immediately.

## Default Signal Set 

Unless the user explicitly asks for a different signal, every generated
app MUST restrict itself to **at most these signals** (subject to the
exclusivity rules below):

1. **One** pressure signal **or** `gesture` — never both. `gesture` and
   pressure are mutually exclusive.
   - **Pressure mode rule**: there is no signal named `pressure`. Pick
     **one** of `direct_pressure` or `pinch_pressure` — never both.
     - `direct_pressure` → Finger pressure 0–100, normalized 0–1.
       **New** continuous ungated stream — always on, no tap/release
       gating. **Default.** Requires firmware 6.0.12.11 and above. Use
       it whenever the user just says "pressure" or names an analog
       synonym (volume, brush, throttle, zoom, intensity).
     - `pinch_pressure` → Finger pressure 0–100, normalized 0–1. The
       **original** tap-to-release filtered stream (formerly named
       `pressure`). Values stream only between tap and release: streaming
       starts on tap, the value falls off on release, and streaming
       stops until the next tap. Works on older firmware. Use it only
       when the interaction is explicitly commit-then-modulate:
       grab-and-scale, pinch-to-zoom, pinch-and-hold-to-charge.
   - **Tap exclusivity rule** (within `gesture`): use `tap` OR `double_tap`
     — **never both together** unless the user explicitly names both (e.g.,
     "use single tap for X and double tap for Y").
     - `tap` → frequent/lightweight: counter increment, navigation step,
       toggle, next/back, select, trigger. **Default choice.**
     - `double_tap` → only when the user explicitly requests it by name.
       Never pair it with `tap` as a default two-action scheme.
     - Generic synonyms ("tap", "click", "press") → `tap`.
     - When an app needs **two distinct gesture actions** (e.g., forward +
       backward), pair `tap` with `twist` — not with `double_tap`.
       `double_tap` is reserved for explicit user requests only.
2. **One** directional signal — either `nav_direction` **or**
   `navigation`, never both.

Rules:

- Drop any of the above if the concept does not need it (e.g., a pure
  tap-counter subscribes to `gesture` only and skips the directional
  signal).
- **`gesture` and pressure are mutually exclusive** — pick one
  interaction model per app. Tap/twist concepts → `gesture`. Analog
  concepts (volume, brush, throttle) → `direct_pressure`.
- **`imu_quaternion` (Hand Orientation) is standalone and free-combining.**
  It streams absolute, drift-free orientation as unit quaternions and
  belongs to no bundle — it combines with `navigation`, `nav_direction`,
  `gesture`, `button`, and the pressure modes alike. Reach for it whenever
  the concept needs aiming, heading, pose gating, or 1:1 rotation, instead
  of subscribing to the IMU+Biometric bundle just to derive an angle.
  Requires firmware 6.0.12.11 and above. **Its payload shape differs
  from the other IMU signals** — `data.values` is a *list of samples*,
  each `[w, x, y, z]`, not three per-axis arrays. Read the latest with
  `values.at(-1)`.
- `nav_direction` and `navigation` are **mutually exclusive per app** —
  pick the one that fits the interaction (one action per swipe →
  `nav_direction`, debounced with `swipeFromFrame`; continuous cursor/scroll → `navigation`). Never wire
  both into the same app.
- **IMU+Biometric bundle (`imu_acc` + `imu_gyro` + `snc`) is
  inseparable.** If the concept needs any one of them, subscribe to all
  three. The bundle is **mutually exclusive** with `navigation` and
  `nav_direction` — pick directional motion OR the IMU+Biometric bundle,
  never both.
- Other gesture subtypes (`twist`, `double_twist`, etc.) and other
  signals (`button`, `imu_acc`, `imu_gyro`, `snc`, `imu_quaternion`) are
  **off by default**. Only include them when the user's prompt names them,
  names a synonym from the Signal Inference table in
  `references/prompt.md` § "Signal Inference Reference", or describes
  an interaction that genuinely cannot be expressed with the defaults
  (e.g., "tilt to steer" → IMU+Biometric bundle; "hold to charge" →
  `button`).
- Battery level and charging state are available via `device.battery` / `device.charging` in the
  `get_status` / `get_device_info` response.
- The simulator panel must mirror whichever subset the app actually
  subscribes to — do not render buttons for signals that are not wired.

## Quick Reference

- WebSocket endpoint: `ws://127.0.0.1:8766` (bare URL — NOT `/events`)
- Mode toggle (Manual / Mudra) is **mandatory** in every generated app — see `references/prompt.md` § "Mode Toggle (Manual / Mudra) — Required"
- Lazy WS lifecycle: open on Manual→Mudra, close on Mudra→Manual. Manual mode opens NO WebSocket.
- Subscribe one signal per command: `{ "command": "subscribe", "signal": "<name>" }` — singular `signal`, never `signals`, never an array
- Motion modes are mutually exclusive: Pointer (`navigation`+`button`) / Direction (`nav_direction`) / IMU+Biometric (`imu_acc`+`imu_gyro`+`snc`, always all three together)
- IMU+Biometric bundle: `imu_acc`, `imu_gyro`, `snc` always subscribed together — never partially. The bundle is mutually exclusive with `navigation` and `nav_direction`.
- Hand Orientation (`imu_quaternion`) is **outside** every motion-mode XOR — it is standalone and combines with any other signal, including `navigation` and `nav_direction`. Requires firmware 6.0.12.11 and above. Payload is `data.values` = list of `[w, x, y, z]` samples; read the latest with `values.at(-1)`.
- Pressure: pick exactly one. Both are Finger pressure 0–100, normalized 0–1. `direct_pressure` is the **new** continuous ungated stream (default). Requires firmware 6.0.12.11 and above. `pinch_pressure` is the **original** tap-to-release filtered stream and works on older firmware. There is no bare `pressure` signal.
- `gesture` and pressure are mutually exclusive — never combine them
- `button` combines freely with `gesture`, either pressure mode, `snc`, `imu_acc`, `imu_gyro`, `imu_quaternion` (subject to the Pointer/Direction/IMU motion-mode XOR — `button` belongs to Pointer mode and never combines with `nav_direction`).
- **Navigation sensitivity is gentle by default**: keyboard `step = 3`, sim button `±3`, cursor multiplier `0.002`. Raise only when the prompt explicitly asks for fast/snappy movement. See `references/prompt.md` § "Navigation sensitivity defaults".
- EMG wire name is `snc`: subscribe with `SIGNAL_EMG` (`const SIGNAL_EMG = 'snc'; // shown to users as EMG`), match `msg.type === SIGNAL_EMG`, never send `emg`
- Canonical protocol JSON: `references/agent_protocol.json`
