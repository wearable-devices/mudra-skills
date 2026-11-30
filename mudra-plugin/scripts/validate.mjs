#!/usr/bin/env node
// Read-only guardrail used by CI (and runnable locally as `npm run validate`).
// Asserts the single-source-of-truth invariants without touching the tree:
//   - package.json version is semver
//   - every SKILL.md (both trees) frontmatter version === package.json version
//   - .claude-plugin/marketplace.json is valid and its `mudra` entry version matches
//   - the three product skills exist and the CLI entry is present
//   - every wire-level signal name in the canonical skills and gemini-gem/ (subscribe
//     signals, msg.type checks, signal arrays, protocol JSON) is one MudraLink accepts
//   - every example subscribes to an allowed combination (cannot_combine, IMU+Biometric
//     bundle); `--sets` prints each example's set against valid_combinations
//   - every example that subscribes to or handles nav_direction debounces it with
//     swipeFromFrame (or an equivalent lock + re-arm on 'None')
// Exits non-zero with a consolidated list of problems.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const pkg = JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8'));
const VER = pkg.version;
const SKILLS = ['mudra-master', 'mudra-preview', 'mudra-xr'];
const errors = [];

if (!/^\d+\.\d+\.\d+([-+].+)?$/.test(VER ?? '')) {
  errors.push(`package.json version is not semver: ${VER}`);
}

const frontmatterVersion = (file) => {
  const m = readFileSync(file, 'utf8').match(/^version:\s*(.+)$/m);
  return m ? m[1].trim() : null;
};

const checkTree = (root, label) => {
  for (const s of SKILLS) {
    const dir = path.join(root, s);
    if (!existsSync(dir)) { errors.push(`${label}: missing skill directory ${s}`); continue; }
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name === 'SKILL.md') {
          const v = frontmatterVersion(p);
          if (v !== VER) errors.push(`${label}: ${path.relative(repo, p)} has version "${v}", expected "${VER}"`);
        }
      }
    };
    walk(dir);
  }
};
checkTree(path.join(repo, 'mudra-plugin', 'skills'), 'shipped');
checkTree(path.join(repo, '.claude', 'skills'), 'canonical');

const mktPath = path.join(repo, '.claude-plugin', 'marketplace.json');
try {
  const mkt = JSON.parse(readFileSync(mktPath, 'utf8'));
  const entry = mkt.plugins?.find((p) => p.name === 'mudra');
  if (!entry) errors.push('marketplace.json: no "mudra" plugin entry');
  else if (entry.version !== VER) errors.push(`marketplace.json: version "${entry.version}", expected "${VER}"`);
} catch (e) {
  errors.push(`marketplace.json is not valid JSON: ${e.message}`);
}

if (!existsSync(path.join(here, '..', 'bin', 'cli.js'))) errors.push('bin/cli.js is missing');

// ── Signal names ─────────────────────────────────────────────────────────────
// Every wire-level signal name in the canonical skills must be one the MudraLink
// server knows. Ground truth = the server's get_status `subscriptions` keys.
// Display names in prose ("EMG", "pressure") are fine; only code is checked:
// subscribe signals, msg.type comparisons / switch cases, on()/emit() keys,
// data-signal / data-sub attributes, and signal arrays. JSON protocol files are
// also checked structurally. Lines inside a `// WRONG` example are skipped.
const SIGNALS = ['snc', 'imu_acc', 'imu_gyro', 'imu_quaternion', 'direct_pressure',
  'pinch_pressure', 'gesture', 'navigation', 'nav_direction', 'button'];
const isSignal = (s) => SIGNALS.includes(s);
// Frame types that are not signals, plus gesture subtypes (handlers compare d.type to these).
const NON_SIGNAL_TYPES = new Set(['status', 'error', 'device_info', 'subscription_status',
  'subscriptions', 'airtouch_state', 'connection_status', '_status', '_hand',
  'tap', 'double_tap', 'twist', 'double_twist']);
// Names that look like signals but the server rejects (display names, retired names).
const RETIRED = new Set(['emg', 'EMG', 'SNC', 'pressure', 'battery']);
// Only HTML that actually talks to MudraLink is scanned (XR Blocks samples have their own .type values).
const TALKS_TO_MUDRA = /8766|MudraClient|MudraWebSocket|command:\s*['"]subscribe/;
const signalErrors = [];

const isWrongExample = (lines, i) => {
  // the line itself, or the nearest comment above it in the same paragraph, says WRONG
  for (let j = i; j >= 0 && j > i - 12; j--) {
    const l = lines[j];
    if (j < i && (l.trim() === '' || /^\s*```/.test(l))) return false;
    if (/WRONG|❌|"wrong"\s*:/.test(l)) return true;
  }
  return false;
};

const scanText = (file, text) => {
  const rel = path.relative(repo, file);
  const lines = text.split('\n');
  const lineOf = (idx) => text.slice(0, idx).split('\n').length - 1;
  const report = (idx, what, name) => {
    const i = lineOf(idx);
    if (!isWrongExample(lines, i)) signalErrors.push(`${rel}:${i + 1}: ${what} "${name}" is not a MudraLink signal`);
  };
  const scan = (re, what, ok, group = 2) => {
    for (const m of text.matchAll(re)) if (!ok(m[group])) report(m.index, what, m[group]);
  };
  const q = `(?<qt>['"\`])([\\w-]+)\\k<qt>`; // a quoted bare word (quote group, then word group)
  // subscribe signals: { command: 'subscribe', signal: 'x' } and mudra.subscribe('x')
  scan(new RegExp(`['"]?\\bsignal['"]?\\s*:\\s*${q}`, 'g'), 'subscribe signal', isSignal);
  scan(new RegExp(`\\b(?:un)?subscribe\\(\\s*${q}`, 'g'), 'subscribe signal', isSignal);
  // msg.type comparisons, either operand order. Only message-shaped receivers (msg.type,
  // data.type, t = msg.type, …) are held to the full list — other `.type` fields (this.type,
  // a recording buffer's d.type === 'acc') are only flagged for retired signal names.
  const typeOk = (s) => isSignal(s) || NON_SIGNAL_TYPES.has(s);
  const MSG_RECV = /^(?:(?:msg|message|m|data|payload|frame|packet|parsed|json|raw)\??\.type|t)$/;
  const recv = String.raw`(?<![\w$.])((?:[\w$]+\??\.)*type|t)`;
  const cmp = (re, recvGroup, valGroup) => {
    for (const m of text.matchAll(re)) {
      const r = m[recvGroup], v = m[valGroup];
      if (!typeOk(v) && (MSG_RECV.test(r) || RETIRED.has(v))) report(m.index, 'msg.type comparison', v);
    }
  };
  cmp(new RegExp(`${recv}\\s*[!=]==?\\s*${q}`, 'g'), 1, 3);
  cmp(new RegExp(`${q}\\s*[!=]==?\\s*${recv}(?![\\w$])`, 'g'), 3, 2);
  // case labels inside switch (msg.type) / switch (t)
  for (const m of text.matchAll(/switch\s*\(\s*((?:msg|message|m|data|payload|frame)\??\.type|t)\s*\)\s*\{/g)) {
    let depth = 0, end = m.index + m[0].length - 1;
    for (; end < text.length; end++) {
      if (text[end] === '{') depth++;
      else if (text[end] === '}' && --depth === 0) break;
    }
    const body = text.slice(m.index, end);
    for (const c of body.matchAll(/\bcase\s+(['"`])([\w-]+)\1\s*:/g)) {
      if (!typeOk(c[2])) report(m.index + c.index, 'switch case on msg.type', c[2]);
    }
  }
  // on()/emit() bus keys fed by msg.type, and the Mudra client's on()
  scan(new RegExp(`(?<![\\w$.])(?:on|emit|mudra\\.on|this\\._emit)\\(\\s*${q}`, 'g'), 'on()/emit() key', typeOk);
  // data-signal / data-sub attributes
  scan(/\bdata-(?:signal|sub)="([\w-]+)"/g, 'data-signal/data-sub attribute', isSignal, 1);
  // signal arrays: an array literal of quoted words that names a real signal and is mostly
  // signal-like (real or retired names). Skips possibleKeys, gesture subtypes, keyword tags.
  for (const m of text.matchAll(/\[((?:\s*(?:['"][\w-]+['"]|SIGNAL_EMG)\s*,)*\s*(?:['"][\w-]+['"]|SIGNAL_EMG)\s*,?\s*)\]/g)) {
    const words = [...m[1].matchAll(/['"]([\w-]+)['"]/g)].map((w) => w[1]);
    const signalLike = words.filter((w) => isSignal(w) || RETIRED.has(w)).length;
    if (!words.some(isSignal) || signalLike * 2 < words.length) continue;
    for (const w of words) if (!isSignal(w)) report(m.index, 'signal-array entry', w);
  }
  // the EMG constant must carry the wire name
  for (const m of text.matchAll(/\bSIGNAL_EMG\s*=\s*(['"`])([^'"`]*)\1/g)) {
    if (m[2] !== 'snc') report(m.index, 'SIGNAL_EMG value', m[2]);
  }
};

const scanProtocol = (file, proto) => {
  const rel = path.relative(repo, file);
  const bad = (where, name) => signalErrors.push(`${rel}: ${where} "${name}" is not a MudraLink signal`);
  const split = (s) => s.split('+').map((x) => x.trim()).filter(Boolean);
  for (const [k, v] of Object.entries(proto.signals ?? {})) {
    if (!isSignal(k)) bad('signals key', k);
    const t = v?.data_format?.type;
    if (t !== undefined && !isSignal(t)) bad(`signals.${k}.data_format.type`, t);
  }
  for (const k of Object.keys(proto.signal_inference?.mapping ?? {})) for (const s of split(k)) if (!isSignal(s)) bad('signal_inference key', s);
  const c = proto.compatibility ?? {};
  for (const [g, v] of Object.entries(c.signal_groups ?? {})) for (const s of (Array.isArray(v) ? v : v?.signals ?? [])) if (!isSignal(s)) bad(`signal_groups.${g}`, s);
  for (const r of c.cannot_combine ?? []) for (const s of r.signals ?? []) if (!isSignal(s)) bad('cannot_combine', s);
  for (const combo of c.valid_combinations ?? []) for (const s of split(combo)) if (!isSignal(s)) bad('valid_combinations', s);
  const subs = proto.websocket_api?.commands?.get_status?.response_shape?.data?.subscriptions;
  if (subs) {
    const keys = Object.keys(subs);
    for (const k of keys) if (!isSignal(k)) bad('get_status subscriptions key', k);
    for (const s of SIGNALS) if (!keys.includes(s)) signalErrors.push(`${rel}: get_status subscriptions is missing "${s}"`);
  }
};

// ── Signal combinations ──────────────────────────────────────────────────────
// Each example (an HTML file, or one fenced code block in a Markdown prompt) must subscribe
// to a combination the protocol allows: no cannot_combine pair (from both skills'
// agent_protocol.json) and the IMU+Biometric bundle (signal_groups.imu_biometric) all or
// nothing. Only unconditional subscriptions count: subscribe commands with a literal or
// SIGNAL_EMG, mudra.subscribe(...), arrays named *SIGNALS / signals / activeSubs / base,
// and array literals whose .forEach sends a subscribe. `// WRONG` examples are skipped.
// Run with --sets to print every example's set and whether valid_combinations lists it.
const canonicalRoot = path.join(repo, '.claude', 'skills');
const readProto = (s) => {
  try { return JSON.parse(readFileSync(path.join(canonicalRoot, s, 'references', 'agent_protocol.json'), 'utf8')); } catch { return {}; }
};
const preview = readProto('mudra-preview');
const PAIRS = [...new Map([preview, readProto('mudra-xr')]
  .flatMap((p) => (p.compatibility?.cannot_combine ?? []).map((r) => r.signals))
  .map((pair) => [[...pair].sort().join('|'), pair])).values()];
const BUNDLE = preview.compatibility?.signal_groups?.imu_biometric ?? [];
const VALID = (preview.compatibility?.valid_combinations ?? []).map((c) => c.split('+').map((s) => s.trim()).sort().join(' + '));
const SHOW_SETS = process.argv.includes('--sets');
const SET_ARRAY_NAME = /^(?:[A-Z_]*SIGNALS|signals|activeSubs|base)$/;

const subscriptionSet = (text) => {
  const lines = text.split('\n');
  const lineOf = (idx) => text.slice(0, idx).split('\n').length - 1;
  const set = new Set();
  const add = (idx, name) => { if (!isWrongExample(lines, lineOf(idx))) set.add(name === 'SIGNAL_EMG' ? 'snc' : name); };
  const words = (s) => [...s.matchAll(/['"]([\w-]+)['"]|\b(SIGNAL_EMG)\b/g)].map((w) => w[1] ?? w[2]);
  const v = String.raw`(?:(['"])([\w-]+)\1|(SIGNAL_EMG)\b)`;
  for (const m of text.matchAll(new RegExp(String.raw`['"]?command['"]?\s*:\s*['"]subscribe['"]\s*,\s*['"]?signal['"]?\s*:\s*${v}`, 'g'))) add(m.index, m[2] ?? m[3]);
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$])(?<!un)subscribe\(\s*${v}\s*\)`, 'g'))) add(m.index, m[2] ?? m[3]);
  for (const m of text.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:new Set\(\s*)?\[([^\[\]]*)\]/g)) {
    // a ternary inside the array (cond ? 'a' : 'b') picks one, not both — not a fixed set
    if (SET_ARRAY_NAME.test(m[1]) && !/^ALL_/.test(m[1]) && !/\?/.test(m[2])) for (const w of words(m[2])) add(m.index, w);
  }
  for (const m of text.matchAll(/\[([^\[\]]*)\]\s*\.forEach\(\s*\(?[\w$]+\)?\s*=>([\s\S]{0,240})/g)) {
    const body = m[2].split(/;\s*\n|\n\s*\}\)/)[0];
    if (/command:\s*['"]subscribe['"]/.test(body) && !/\bif\b|\?|&&/.test(body)) for (const w of words(m[1])) add(m.index, w);
  }
  return set;
};

const checkCombination = (rel, where, text) => {
  const set = subscriptionSet(text);
  if (!set.size) return;
  const label = `${rel}${where ? ` (${where})` : ''}`;
  for (const [a, b] of PAIRS) if (set.has(a) && set.has(b)) signalErrors.push(`${label}: subscribes ${a} + ${b}, which cannot_combine forbids`);
  const inBundle = BUNDLE.filter((s) => set.has(s));
  if (inBundle.length && inBundle.length < BUNDLE.length) {
    signalErrors.push(`${label}: subscribes ${inBundle.join(' + ')} without the rest of the IMU+Biometric bundle (${BUNDLE.join(' + ')})`);
  }
  if (SHOW_SETS) {
    const key = [...set].sort().join(' + ');
    console.log(`${VALID.includes(key) ? 'listed    ' : 'NOT LISTED'}  ${key.padEnd(48)} ${label}`);
  }
};

// ── nav_direction swipe debounce ─────────────────────────────────────────────
// nav_direction streams at ~100 Hz ('None' at rest, a ~300 ms burst of ~30 frames per swipe),
// so acting per frame fires ~30 times per swipe. Any example that subscribes to or handles
// nav_direction must route frames through swipeFromFrame(...) — and a complete app (an HTML
// file or an embedded HTML template) must also define it. An equivalent debounce counts if it
// compares against 'None' and assigns a lock/armed flag (set and cleared). `// WRONG` lines skipped.
const NAV_USE = /(?:\.type|(?<![\w$.])t)\s*[!=]==?\s*['"`]nav_direction['"`]|\bcase\s+['"`]nav_direction['"`]|\bon\(\s*['"`]nav_direction['"`]/g;
const checkSwipe = (rel, where, text, isApp) => {
  const lines = text.split('\n');
  const lineOf = (idx) => text.slice(0, idx).split('\n').length - 1;
  const handles = [...text.matchAll(NAV_USE)].some((m) => !isWrongExample(lines, lineOf(m.index)));
  if (!handles && !subscriptionSet(text).has('nav_direction')) return;
  const label = `${rel}${where ? ` (${where})` : ''}`;
  const calls = /(?<!function\s+)\bswipeFromFrame\(/.test(text);
  const defines = /\bfunction\s+swipeFromFrame\s*\(|\bswipeFromFrame\s*=\s*(?:function|\()/.test(text);
  const flags = [...text.matchAll(/(?<![\w$.])([\w$]*(?:[Aa]rmed|[Ll]ock(?:ed)?)[\w$]*)\s*=(?!=)/g)].map((m) => m[1]);
  const equivalent = /[!=]==?\s*['"`]None['"`]/.test(text) && flags.some((f, i) => flags.indexOf(f) !== i);
  // an app that has swipeFromFrame must call it (and define it); the lock + re-arm heuristic
  // only applies to code that does not use swipeFromFrame at all
  const problem = calls || defines
    ? (!calls ? 'defines swipeFromFrame but never calls it' : isApp && !defines ? 'calls swipeFromFrame but never defines it' : null)
    : (!equivalent ? 'route every frame through swipeFromFrame (one action per swipe, never per frame)' : null);
  if (problem) signalErrors.push(`${label}: handles nav_direction without the swipe debounce — ${problem}`);
};

const checkCombinations = (file, text) => {
  const rel = path.relative(repo, file);
  if (/\.html?$/.test(file)) { checkSwipe(rel, '', text, true); return checkCombination(rel, '', text); }
  // Markdown: every fenced code block is its own example; templates are named by their heading
  const lines = text.split('\n');
  let heading = '';
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^#{2,4}\s+(.*)/);
    if (h) heading = h[1].trim();
    if (!/^\s*```/.test(lines[i])) continue;
    let j = i + 1;
    while (j < lines.length && !/^\s*```\s*$/.test(lines[j])) j++;
    const block = lines.slice(i + 1, j).join('\n');
    checkCombination(rel, `${heading} @ line ${i + 1}`, block);
    checkSwipe(rel, `${heading} @ line ${i + 1}`, block, /<script\b|<html\b/i.test(block));
    i = j;
  }
};

const NESTED = ['mudra-preview', 'mudra-xr'];
const scanDir = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    // nested copies inside mudra-master are generated from the leaf skills — scan the source once
    if (e.isDirectory() && path.basename(d) === 'mudra-master' && NESTED.includes(e.name)) continue;
    if (e.isDirectory()) scanDir(p);
    else if (/\.(html?|md|m?js)$/.test(e.name)) {
      const text = readFileSync(p, 'utf8');
      if (!/\.html?$/.test(e.name) || TALKS_TO_MUDRA.test(text)) { scanText(p, text); checkCombinations(p, text); }
    }
    else if (e.name.endsWith('.json')) {
      const text = readFileSync(p, 'utf8');
      scanText(p, text);
      try { scanProtocol(p, JSON.parse(text)); } catch (err) { signalErrors.push(`${path.relative(repo, p)}: invalid JSON: ${err.message}`); }
    }
  }
};
for (const s of SKILLS) if (existsSync(path.join(canonicalRoot, s))) scanDir(path.join(canonicalRoot, s));
// The Gemini Gem prompts are hand-maintained (not generated by sync) and ship the same rules.
const GEM = path.join(repo, 'gemini-gem');
if (existsSync(GEM)) scanDir(GEM);
errors.push(...signalErrors);

if (errors.length) {
  console.error(`✗ validation failed (${errors.length}):\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}
console.log(`✓ validation passed — package, all SKILL.md, and marketplace.json are at v${VER}; all signal names match MudraLink; every nav_direction app debounces swipes`);
