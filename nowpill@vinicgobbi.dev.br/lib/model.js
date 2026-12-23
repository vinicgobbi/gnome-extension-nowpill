// Pure logic for the Now Pill: every live source (media, weather, scripts) is
// turned into an "activity" here, and the list of activities is sorted and
// focused here too. Nothing from the shell in this file, so the tests run it
// with plain GJS.
//
// An activity is:
//   { id, module, priority, icon, urgent, title, subtitle, pillText,
//     progress (0..1, or -1 for none), details: [string], actions: [{id, label, icon, opensApp?}],
//     signature }
// actions[0] is the primary action (middle click on the pill, Enter in the popup).
// An action with `opensApp` opens a window (the player): the popup closes
// first, so it isn't left open over the app, holding the keyboard.
// `signature` changes whenever the activity changes state; a dismissed
// activity comes back once its signature differs from the one dismissed.

// --- text --------------------------------------------------------------------

const MAX_FIELD_CHARS = 120

// Strips control characters (newlines, ANSI escapes, bidi overrides...) and
// caps the length, so text from outside (players, scripts) can't break the
// layout or spoof other lines.
export function clean(value, max) {
  var limit = max || MAX_FIELD_CHARS
  // Cut first: a player can send megabytes of title, and this runs every second.
  var t = String(value === undefined || value === null ? "" : value).slice(0, limit * 4 + 64)
  t = t.replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, " ")
  t = t.replace(/\s+/g, " ").trim()
  return t.length > limit ? t.slice(0, limit - 1) + "…" : t
}

function pad2(n) {
  return (n < 10 ? "0" : "") + n
}

// 65000 -> "1:05", 3723000 -> "1:02:03". Negative values count as zero.
export function formatDuration(ms) {
  var s = Math.max(0, Math.floor(Number(ms) / 1000) || 0)
  var h = Math.floor(s / 3600)
  var m = Math.floor((s % 3600) / 60)
  var sec = s % 60
  return h > 0 ? h + ":" + pad2(m) + ":" + pad2(sec) : m + ":" + pad2(sec)
}

// --- priorities --------------------------------------------------------------
// Lower comes first. A script's high-priority activity goes before the music;
// the weather is the least interesting thing to show.

const PRIORITY = {
  pushHigh: 35,
  mediaPlaying: 60,
  push: 65,
  pushLow: 85,
  mediaPaused: 95,
  brief: 99
}

// --- time and numbers --------------------------------------------------------

// "14:05", local time.
export function clockAt(ms) {
  var d = new Date(ms)
  return d.getHours() + ":" + pad2(d.getMinutes())
}

function num(v, fallback) {
  var n = Number(v)
  return isFinite(n) ? n : fallback
}

// --- media (MPRIS) --------------------------------------------------------------
// m = { key, title, artist, album, player, playing, canPrevious, canNext, canToggle,
//       position (s), length (s), canSeek, volumeSupported, volume (0..1),
//       shuffleSupported, shuffle, loopSupported, loop ("none" | "track" | "playlist"),
//       canRaise }
// One activity per player: "media:<key>".

// Long enough (podcasts, long videos) for the 10 s back / forward buttons.
const MEDIA_LONG_SECONDS = 600
const LOOP_STATES = ["none", "playlist", "track"]

// The repeat button cycles none -> playlist -> track -> none.
export function nextLoop(loop) {
  var i = LOOP_STATES.indexOf(loop)
  return LOOP_STATES[(i + 1) % LOOP_STATES.length]
}

function mediaId(key) {
  return "media:" + String(key || "player").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80)
}

// One value of a player's metadata, unpacked: text, a number, or a list with
// the first few of those. undefined for any other type, whatever the key.
export function metadataValue(v) {
  if (Array.isArray(v)) return v.slice(0, 8).filter(isPlain)
  return isPlain(v) ? v : undefined
}

function isPlain(v) {
  return typeof v === "string" || typeof v === "number"
}

export function mediaActivity(m) {
  if (!m || !(m.title || m.artist)) return null
  var title = clean(m.title || m.player || "Media")
  var artist = clean(m.artist)
  var player = clean(m.player, 40)
  var actions = []
  if (m.canToggle) actions.push({ id: "playPause", label: m.playing ? "Pause" : "Play", icon: m.playing ? "media-playback-pause-symbolic" : "media-playback-start-symbolic" })
  if (m.canPrevious) actions.push({ id: "previous", label: "Previous", icon: "media-skip-backward-symbolic" })
  if (m.canNext) actions.push({ id: "next", label: "Next", icon: "media-skip-forward-symbolic" })
  var len = num(m.length, 0)
  var pos = num(m.position, 0)
  var timed = len > 0 && len < 1e9
  var seekable = timed && !!m.canSeek
  var long = seekable && len >= MEDIA_LONG_SECONDS
  if (long) {
    actions.push({ id: "back10", label: "−10 s", icon: "media-seek-backward-symbolic" })
    actions.push({ id: "forward10", label: "+10 s", icon: "media-seek-forward-symbolic" })
  }
  var loop = m.loopSupported && LOOP_STATES.indexOf(m.loop) !== -1 ? m.loop : ""
  if (m.shuffleSupported) actions.push({ id: "shuffle", label: "Shuffle", icon: "media-playlist-shuffle-symbolic" })
  if (loop) actions.push({ id: "loop", label: "Repeat", icon: loop === "track" ? "media-playlist-repeat-song-symbolic" : "media-playlist-repeat-symbolic" })
  if (m.canRaise) actions.push({ id: "raise", label: "Open player", icon: "go-jump-symbolic", opensApp: true })
  var album = clean(m.album)
  return {
    id: mediaId(m.key),
    module: "media",
    target: String(m.key || ""),
    playing: !!m.playing,
    seekable: seekable,
    long: long,
    position: timed ? Math.max(0, Math.min(len, pos)) : 0,
    length: timed ? len : 0,
    // null when the player can't shuffle; "" when it can't repeat.
    shuffle: m.shuffleSupported ? !!m.shuffle : null,
    loop: loop,
    canRaise: !!m.canRaise,
    album: album,
    volume: m.volumeSupported ? Math.max(0, Math.min(1, num(m.volume, 0))) : -1,
    priority: m.playing ? PRIORITY.mediaPlaying : PRIORITY.mediaPaused,
    // The note either way: a pause glyph on a paused card reads like a
    // button. Paused, the pill dims it.
    icon: "folder-music-symbolic",
    urgent: false,
    title: title,
    subtitle: [artist, player].filter(function(x) { return x }).join(" · "),
    pillText: artist ? title + " · " + artist : title,
    progress: len > 0 && len < 1e9 ? Math.max(0, Math.min(1, pos / len)) : -1,
    // The times are shown on both sides of the bar instead.
    details: album && album !== title ? [album] : [],
    actions: actions,
    signature: (m.playing ? "p:" : "s:") + clean(m.key, 80) + ":" + title
  }
}

// Players hidden from the Now Pill, by name ("chromium, firefox"): matched
// without case against the player's name, desktop entry or bus name. The
// media keys still reach them.
export function parseIgnoredPlayers(text) {
  var out = []
  String(text || "").split(",").forEach(function(x) {
    var n = clean(x, 60).toLowerCase()
    if (n && out.indexOf(n) === -1) out.push(n)
  })
  return out.slice(0, 30)
}

export function isIgnoredPlayer(ignored, names) {
  if (!ignored || ignored.length === 0) return false
  for (var i = 0; i < (names || []).length; i++) {
    var n = String(names[i] || "").toLowerCase()
    if (!n) continue
    for (var j = 0; j < ignored.length; j++) if (n === ignored[j] || n.indexOf("." + ignored[j]) !== -1) return true
  }
  return false
}

// The list with `name` added or taken out, as stored in settings.
export function toggleIgnoredPlayer(text, name, ignore) {
  var list = parseIgnoredPlayers(text)
  var n = clean(name, 60).toLowerCase()
  if (!n) return list.join(",")
  var i = list.indexOf(n)
  if (ignore && i === -1) list.push(n)
  if (!ignore && i !== -1) list.splice(i, 1)
  return list.join(",")
}

// A paused player that has had the pill for `minutes` gives it up (it stays
// in the carousel). 0: never.
export function staleMedia(activity, pausedAt, now, minutes) {
  if (!activity || activity.module !== "media" || activity.playing) return false
  if (!(minutes > 0) || !(pausedAt > 0)) return false
  return now - pausedAt >= minutes * 60000
}

// --- cover art ---------------------------------------------------------------
// The URL comes from whatever is playing, so it is checked before any use.

// Host names that point at this machine or the local network.
export function isPrivateHost(host) {
  var h = String(host || "").toLowerCase().replace(/\.$/, "")
  if (h === "" || h === "localhost" || h.charAt(0) === "[") return true
  if (/\.(local|localhost|internal|lan|home|corp|intranet)$/.test(h)) return true
  // A host made only of numbers is an IP address. The resolver also takes
  // short, octal and hex spellings ("127.1", "2130706433", "0177.0.0.1",
  // "0x7f.1") that a dotted-quad check would wave through, so anything but
  // the plain four-decimals form counts as internal.
  if (h.split(".").every(function(part) { return /^(\d+|0x[0-9a-f]*)$/.test(part) })) {
    var m = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.exec(h)
    if (!m) return true
    var a = parseInt(m[1], 10), b = parseInt(m[2], 10)
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 198 && (b === 18 || b === 19))
  }
  return false
}

// An IPv6 address, as GLib writes it, on the public internet: global unicast
// (2000::/3). 6to4 (2002::/16) and Teredo (2001::/32) are left out, since
// they carry an IPv4 address that may be a local one.
export function isPublicIPv6(address) {
  var s = String(address || "").toLowerCase()
  return /^[23][0-9a-f]{3}:/.test(s) && !/^(2002:|2001:(0{0,4}):)/.test(s)
}

// Cover art URL that is safe to load: https to a public host, or
// a local file. Anything else (http, data:, internal hosts...) becomes "".
// Otherwise a web page playing audio could make the shell request any URL.
export function safeArtUrl(url) {
  var u = String(url || "")
  if (u === "" || u.length > 2048 || /[\s\u0000-\u001f]/.test(u)) return ""
  if (/^file:\/\/\//i.test(u)) return u
  var m = /^https:\/\/([^\/?#:@]+)(?::(\d{1,5}))?(?:[\/?#]|$)/i.exec(u)
  if (!m) return ""
  return isPrivateHost(m[1]) ? "" : u
}

// --- accent color from the cover ------------------------------------------------
// Input: a histogram of the (already validated) cover in ImageMagick's text
// format, one "count: (r,g,b) #RRGGBB ..." line per color (sources/art.js
// builds it). Output: "#rrggbb", or "" when the cover has no real color
// (black, white, gray), so the theme's accent stays.

function parseHistogram(text) {
  var out = []
  var lines = String(text || "").split("\n")
  for (var i = 0; i < lines.length && out.length < 64; i++) {
    // #RRGGBB[AA], or #RRRRGGGGBBBB[AAAA] for 16-bit images (high bytes kept).
    var m = /^\s*(\d+):\s*\([^)]*\)\s*#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8}|[0-9A-Fa-f]{12}|[0-9A-Fa-f]{16})\b/.exec(lines[i])
    if (!m) continue
    var hex = m[2]
    var step = hex.length >= 12 ? 4 : 2
    out.push({
      count: parseInt(m[1], 10),
      r: parseInt(hex.slice(0, 2), 16) / 255,
      g: parseInt(hex.slice(step, step + 2), 16) / 255,
      b: parseInt(hex.slice(2 * step, 2 * step + 2), 16) / 255
    })
  }
  return out
}

export function rgbToHsl(r, g, b) {
  var max = Math.max(r, g, b)
  var min = Math.min(r, g, b)
  var l = (max + min) / 2
  var d = max - min
  if (d === 0) return { h: 0, s: 0, l: l }
  var s = d / (1 - Math.abs(2 * l - 1))
  var h
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h = h * 60
  if (h < 0) h += 360
  return { h: h, s: Math.min(1, s), l: l }
}

export function hslToHex(h, s, l) {
  var c = (1 - Math.abs(2 * l - 1)) * s
  var x = c * (1 - Math.abs((h / 60) % 2 - 1))
  var m = l - c / 2
  var rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return "#" + rgb.map(function(v) {
    var n = Math.round((v + m) * 255)
    return (n < 16 ? "0" : "") + Math.max(0, Math.min(255, n)).toString(16)
  }).join("")
}

const ACCENT_MIN_SATURATION = 0.22

// The most "vivid" color weighted by how much of the cover it covers, then
// brought to a lightness/saturation that reads well on a dark or light bar.
export function accentFromHistogram(text) {
  var colors = parseHistogram(text)
  var best = null
  var bestScore = 0
  for (var i = 0; i < colors.length; i++) {
    var c = colors[i]
    var max = Math.max(c.r, c.g, c.b)
    var min = Math.min(c.r, c.g, c.b)
    var sat = max > 0 ? (max - min) / max   // HSV saturation
      : 0
    if (sat < ACCENT_MIN_SATURATION || max < 0.2 || (min > 0.92)) continue
    var score = c.count * sat * sat * max
    if (score > bestScore) { bestScore = score; best = c }
  }
  if (!best) return ""
  var hsl = rgbToHsl(best.r, best.g, best.b)
  return hslToHex(hsl.h, Math.max(0.45, hsl.s), Math.max(0.5, Math.min(0.7, hsl.l)))
}

// The cover's base color: the one covering most of it, a bit in favor of
// colored ones over gray. "" when the histogram is empty or unreadable.
export function baseFromHistogram(text) {
  var colors = parseHistogram(text)
  var best = null
  var bestScore = 0
  for (var i = 0; i < colors.length; i++) {
    var c = colors[i]
    var max = Math.max(c.r, c.g, c.b)
    var min = Math.min(c.r, c.g, c.b)
    var sat = max > 0 ? (max - min) / max : 0
    var score = c.count * (0.35 + sat)
    if (score > bestScore) { bestScore = score; best = c }
  }
  if (!best) return ""
  var hsl = rgbToHsl(best.r, best.g, best.b)
  return hslToHex(hsl.h, hsl.s, hsl.l)
}

// A popup background from the cover's base color: same hue, saturation kept
// moderate, and a lightness close to a dark (or light) theme's, so the
// theme's text color stays readable on it.
export function surfaceTint(hex, dark) {
  var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ""))
  if (!m) return ""
  var hsl = rgbToHsl(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255)
  return hslToHex(hsl.h, Math.min(0.55, hsl.s), dark ? 0.17 : 0.91)
}

// --- live updates pushed by scripts (the D-Bus method Push) --------------------
// Text only: nothing in a pushed activity is ever run, opened or rendered as
// markup. Ids are short slugs so they can't collide with built-in modules.

const MAX_PUSHED = 8
const MAX_PUSH_PAYLOAD = 4096
const MAX_PUSH_TTL = 24 * 3600

function validPushId(id) {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(String(id || ""))
}

// The name of a symbolic icon from the theme ("folder-download-symbolic").
// Anything else (a path, a glyph, a colored icon) is ignored, and the
// activity shows its state's icon.
function validPushIcon(icon) {
  return typeof icon === "string" && icon.length <= 64 && /^[a-z0-9-]+-symbolic$/.test(icon)
}

// Returns { ok: true, item } or { ok: false, error }. `item` is stored as is
// and turned into an activity by pushActivity().
export function sanitizePush(id, payload, now) {
  if (!validPushId(id)) return { ok: false, error: "invalid id (use 1-32 letters, digits, '.', '_' or '-')" }
  var raw = String(payload === undefined || payload === null ? "" : payload)
  if (raw.length > MAX_PUSH_PAYLOAD) return { ok: false, error: "payload too large" }
  var data
  try { data = JSON.parse(raw) } catch (e) { return { ok: false, error: "payload is not valid JSON" } }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "payload must be a JSON object" }
  var title = clean(data.title, 80)
  if (!title) return { ok: false, error: "title is required" }
  var progress = data.progress === undefined || data.progress === null ? -1 : num(data.progress, -1)
  if (progress !== -1) progress = Math.max(0, Math.min(1, progress))
  var ttl = Math.floor(num(data.ttl, 0))
  ttl = ttl > 0 ? Math.min(ttl, MAX_PUSH_TTL) : 0
  var priority = data.priority === "high" || data.priority === "low" ? data.priority : "normal"
  var icon = validPushIcon(data.icon) ? data.icon : ""
  var state = data.state === "success" || data.state === "error" || data.state === "running" ? data.state : ""
  return {
    ok: true,
    item: {
      id: String(id),
      title: title,
      subtitle: clean(data.subtitle, 120),
      pillText: clean(data.pill || data.title, 40),
      icon: icon,
      progress: progress,
      priority: priority,
      urgent: data.urgent === true || state === "error",
      state: state,
      // "elapsed": true shows the time since the first push with this id.
      startedAt: data.elapsed === true ? now : 0,
      expiresAt: ttl > 0 ? now + ttl * 1000 : 0,
      updatedAt: now
    }
  }
}

// Adds or replaces `item` in `items` (an object keyed by id), dropping the
// oldest entry when over the limit.
export function upsertPush(items, item) {
  var next = {}
  var keys = []
  for (var k in items) { next[k] = items[k]; keys.push(k) }
  // Not `in`: "toString" is a valid id, and every object inherits one.
  var prev = Object.hasOwn(items, item.id) ? items[item.id] : null
  if (prev && prev.startedAt > 0 && item.startedAt > 0) {
    var kept = {}
    for (var f in item) kept[f] = item[f]
    kept.startedAt = prev.startedAt
    item = kept
  }
  next[item.id] = item
  if (!Object.hasOwn(items, item.id)) keys.push(item.id)
  while (keys.length > MAX_PUSHED) {
    var oldest = keys[0]
    for (var i = 1; i < keys.length; i++) if (next[keys[i]].updatedAt < next[oldest].updatedAt) oldest = keys[i]
    delete next[oldest]
    keys.splice(keys.indexOf(oldest), 1)
  }
  return next
}

export function prunePushes(items, now) {
  var next = {}
  var changed = false
  for (var k in items) {
    var it = items[k]
    if (it.expiresAt > 0 && it.expiresAt <= now) changed = true
    else next[k] = it
  }
  return changed ? next : items
}

const PUSH_ICON = "view-refresh-symbolic"
const PUSH_STATE_ICON = { running: PUSH_ICON, success: "object-select-symbolic", error: "dialog-error-symbolic" }

export function pushActivity(item, now) {
  var elapsed = item.startedAt > 0 ? formatDuration(Math.max(0, (now || item.updatedAt) - item.startedAt)) : ""
  return {
    id: "push:" + item.id,
    module: "push",
    priority: item.priority === "high" ? PRIORITY.pushHigh : (item.priority === "low" ? PRIORITY.pushLow : PRIORITY.push),
    icon: item.icon || PUSH_STATE_ICON[item.state] || PUSH_ICON,
    urgent: item.urgent,
    title: item.title,
    subtitle: elapsed ? (item.subtitle ? item.subtitle + " \u00b7 " : "") + elapsed : item.subtitle,
    pillText: elapsed ? item.pillText + " \u00b7 " + elapsed : item.pillText,
    progress: item.progress,
    details: [],
    actions: [{ id: "remove", label: "Dismiss", icon: "window-close-symbolic" }],
    signature: String(item.updatedAt)
  }
}

// --- weather -----------------------------------------------------------------
// A card that is always in the carousel (when there is data) but never takes
// the pill from a live activity: it is "ambient". The pill shows it only when
// nothing else is going on.

// °C or °F: an explicit choice, else the country of the forecast, else the
// locale. Adapted from Omarchy's weather panel, under this license:
//
// MIT License
//
// Copyright (c) David Heinemeier Hansson
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
export function useImperial(unit, localeName, country) {
  if (unit === "imperial") return true
  if (unit === "metric") return false
  var c = String(country || "").trim().replace(/[._-]+/g, " ").toLowerCase()
  if (c) return ["us", "usa", "united states", "united states of america", "liberia", "myanmar", "burma"].indexOf(c) !== -1
  var name = String(localeName || "").replace(".", "_")
  return /^en[_-]US($|[_.-])/.test(name) || /^en[_-]LR($|[_.-])/.test(name) || /^my($|[_.-])/.test(name)
}

// A weather report older than this is shown as such ("Offline · updated 3 h
// ago"), and doesn't warn about rain anymore.
const WEATHER_STALE_MS = 3600000

// The line at the bottom of the weather card: { stale, text }.
export function weatherAge(fetchedAt, now) {
  if (!(fetchedAt > 0)) return { stale: false, text: "" }
  var age = Math.max(0, now - fetchedAt)
  if (age < WEATHER_STALE_MS) return { stale: false, text: "Updated " + clockAt(fetchedAt) }
  var h = Math.floor(age / 3600000)
  return { stale: true, text: "Offline \u00b7 updated " + (h >= 24 ? Math.floor(h / 24) + " d" : h + " h") + " ago" }
}

// Pango markup as plain text (the weather provider's credit comes with a link).
export function plainMarkup(markup) {
  var t = String(markup || "").replace(/<[^>]*>/g, "")
  var named = { lt: "<", gt: ">", quot: "\"", apos: "'", "#39": "'", amp: "&" }
  return clean(t.replace(/&(lt|gt|quot|apos|#39|amp);/g, function(m, name) { return named[name] }), 200)
}

// The weather card (ambient). w: the reading (see WeatherSource.weather in
// sources/weather.js) or null.
export function weatherActivity(w) {
  if (!w) return null
  var today = w.days.length ? w.days[0] : null
  return {
    id: "brief",
    module: "weather",
    ambient: true,
    priority: PRIORITY.brief,
    icon: w.icon,
    color: w.color,
    urgent: false,
    weather: w,
    title: w.temp + w.unit + (w.desc ? " · " + w.desc : ""),
    subtitle: [w.location, today ? "H " + today.max + "° L " + today.min + "°" : ""].filter(function(x) { return x }).join(" · "),
    pillText: w.temp + "°" + (w.desc ? " · " + w.desc : ""),
    progress: -1,
    details: [],
    actions: [],
    signature: "weather"
  }
}

// --- list & focus -----------------------------------------------------------------

function sortActivities(list) {
  var out = (list || []).filter(function(a) { return !!a })
  out.sort(function(a, b) {
    if (a.priority !== b.priority) return a.priority - b.priority
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)
  })
  return out
}

// Drops activities whose module is turned off, and dismissed ones whose state
// hasn't changed since. `dismissed` is { activityId: signature }.
export function visibleActivities(list, prefs, dismissed) {
  var out = []
  for (var i = 0; i < (list || []).length; i++) {
    var a = list[i]
    if (!a) continue
    if (prefs && prefs.modules && prefs.modules[a.module] === false) continue
    if (dismissed && dismissed[a.id] !== undefined && dismissed[a.id] === a.signature) continue
    out.push(a)
  }
  return sortActivities(out)
}

// Forget dismissals of activities that are gone or changed state, so a new
// song or a new update from a script shows up again.
export function pruneDismissed(dismissed, list) {
  var sig = {}
  for (var i = 0; i < (list || []).length; i++) if (list[i]) sig[list[i].id] = list[i].signature
  var next = {}
  var changed = false
  for (var k in dismissed) {
    if (sig[k] !== undefined && sig[k] === dismissed[k]) next[k] = dismissed[k]
    else changed = true
  }
  return changed ? next : dismissed
}

// The same list in the order `ids` had (while the popup is open, so the dots
// don't move under the pointer); ones not in `ids` come after, by priority.
export function keepOrder(list, ids) {
  if (!ids || ids.length === 0) return list
  var rank = {}
  for (var i = 0; i < ids.length; i++) rank[ids[i]] = i
  var kept = []
  var rest = []
  for (var j = 0; j < (list || []).length; j++) (rank[list[j].id] !== undefined ? kept : rest).push(list[j])
  kept.sort(function(a, b) { return rank[a.id] - rank[b.id] })
  return kept.concat(rest)
}

// Activities hidden by hand that would show up otherwise (module on, same
// state as when hidden).
export function hiddenActivities(list, prefs, dismissed) {
  var out = []
  for (var i = 0; i < (list || []).length; i++) {
    var a = list[i]
    if (!a || !dismissed || dismissed[a.id] === undefined || dismissed[a.id] !== a.signature) continue
    if (prefs && prefs.modules && prefs.modules[a.module] === false) continue
    out.push(a)
  }
  return sortActivities(out)
}

export function indexOfId(list, id) {
  for (var i = 0; i < (list || []).length; i++) if (list[i].id === id) return i
  return -1
}

export function nextIndex(length, index, delta) {
  if (!(length > 0)) return -1
  var i = index >= 0 && index < length ? index : 0
  return ((i + delta) % length + length) % length
}

// Which activity has the focus after the list changed.
//   s = { list, focusId, knownIds: {id: priority}, autoFocus, manualUntil, now }
// A newcomer takes the focus when autoFocus is on and the user hasn't switched
// by hand in the last few seconds, as long as it is at least as important as
// the current one. A newcomer is an id not in knownIds, or one that got more
// important since (paused media that starts playing).
// Otherwise the focus stays on the same id; if that one is gone, it goes to
// the most important activity. With `onlyAlerts` (the popup is open), only an
// urgent newcomer takes it: the rest wait for their dot, without moving the card being read.
export function resolveFocus(s) {
  var list = s.list || []
  if (list.length === 0) return ""
  var current = indexOfId(list, s.focusId)
  if (s.autoFocus && !(s.now < s.manualUntil)) {
    for (var i = 0; i < list.length; i++) {
      var a = list[i]
      var known = s.knownIds ? s.knownIds[a.id] : undefined
      if (known !== undefined && !(a.priority < known)) continue
      if (s.onlyAlerts && !a.urgent) continue
      if (current === -1 || a.priority <= list[current].priority) return a.id
    }
  }
  return current === -1 ? list[0].id : s.focusId
}

// --- preferences -------------------------------------------------------------

const MODULES = ["media", "push", "weather"]

function defaultPrefs() {
  return {
    moduleMedia: true,
    modulePush: true,
    moduleWeather: true,
    autoFocus: true,        // a new activity takes the pill
    whenEmpty: "brief",     // "brief": the weather; "icon": empty pill; "hide": no pill
    showCount: true,        // "2/4" when there is more than one activity
    coverAccent: true,      // colors taken from the cover art and the sky
    mediaPausedMinutes: 15, // a paused player leaves the pill after this long (0: never)
    mediaIgnore: "",        // players kept out of the Now Pill, comma separated
    animations: true,       // the popup unfolds from the pill, cards and sections slide in
    maxWidth: 220,          // width of the text area: the pill always has this size (or at most, with "fit")
    pillWidth: "fixed"      // "fixed": always maxWidth; "fit": as wide as the text, up to maxWidth
  }
}

function moduleKey(module) {
  return "module" + module.charAt(0).toUpperCase() + module.slice(1)
}

function clampInt(value, min, max, fallback) {
  var n = parseInt(value, 10)
  if (isNaN(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

export function normalizePrefs(input) {
  var d = defaultPrefs()
  var src = input && typeof input === "object" ? input : {}
  var out = {}
  for (var k in d) if (typeof d[k] === "boolean") out[k] = typeof src[k] === "boolean" ? src[k] : d[k]
  out.whenEmpty = src.whenEmpty === "hide" || src.whenEmpty === "icon" ? src.whenEmpty : "brief"
  out.pillWidth = src.pillWidth === "fit" ? "fit" : "fixed"
  out.maxWidth = clampInt(src.maxWidth, 80, 600, d.maxWidth)
  out.mediaPausedMinutes = clampInt(src.mediaPausedMinutes, 0, 1440, d.mediaPausedMinutes)
  out.ignoredPlayers = parseIgnoredPlayers(src.mediaIgnore)
  out.modules = {}
  for (var i = 0; i < MODULES.length; i++) out.modules[MODULES[i]] = out[moduleKey(MODULES[i])]
  return out
}

export function tooltipLabel(activity, index, count) {
  if (!activity) return "Now Pill · nothing going on"
  var lines = [activity.title]
  if (activity.subtitle) lines.push(activity.subtitle)
  if (count > 1) lines.push((index + 1) + "/" + count + " · scroll to switch")
  return lines.join("\n")
}
