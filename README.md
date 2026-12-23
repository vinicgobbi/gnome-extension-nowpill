# Now Pill for GNOME

**Now Pill** brings a Samsung-style Now Bar to the GNOME top bar. One pill
shows what is going on right now: music, the weather, or anything your own
scripts send. Scroll over it to switch between activities, and click it for
the details and controls.

What GNOME already shows by itself (screen recording, screenshots, camera and
microphone, Do Not Disturb, night light, battery) is left to its own
indicators.

## Activities

| Activity | Source |
| --- | --- |
| Media player: cover behind the card, scrolling "title • artist", wavy seek bar, shuffle, previous, play/pause, next, repeat, volume (10 s back/forward on `[` and `]`) | MPRIS (D-Bus) |
| Weather: now, next hours, 3 days; "Rain likely soon" | GNOME Weather (GWeather), like the calendar menu |
| Anything a script sends | D-Bus (`Push`) |

## Install

```bash
make install
gnome-extensions enable nowpill@vinicgobbi.dev.br
```

On Wayland, log out and back in after the first install so the shell finds
the extension.

The popup follows the shell's light or dark style, and the pill adapts to a
light or dark top bar.

**Weather** uses GNOME's own weather, so the place is the one picked in the
GNOME Weather app (`sudo apt install gnome-weather`, or the Flathub app). With
no place picked there, there is no weather card.

## Usage

| Action | Effect |
| --- | --- |
| Left click | Open/close the popup |
| Scroll | Next / previous activity |
| Middle click | Main action (play/pause; dismiss, for a script's activity) |
| Right click | Hide the activity until it changes; the eye in the popup brings it back (a script's activity is removed instead; the weather stays) |

Popup keys: ←/→ (h/l) switch, Enter main action, ↑/↓ volume and `[` / `]`
seek on a media card, `x` hide, `u` show hidden, `c` options, `q`/Esc close.

### Lock screen

A bigger pill sits at the top of the lock screen. Click it to open the cards
under it (the clock steps aside), scroll over it to switch activities; a click
anywhere else brings up the password prompt as usual. Anything that would
open an app (the player, GNOME Weather) is off until you unlock. Scripts'
activities only show there while GNOME's Settings → Notifications → Lock
Screen Notifications is on. Turn the pill off in Options → Look → Lock screen.

## Scripts and shortcuts

The extension answers on the session bus as `br.dev.vinicgobbi.NowPill`
(object `/br/dev/vinicgobbi/NowPill`). With `gdbus`, which comes with GLib:

```bash
nowpill() {
  gdbus call --session --dest br.dev.vinicgobbi.NowPill \
    --object-path /br/dev/vinicgobbi/NowPill --method br.dev.vinicgobbi.NowPill."$@"
}

nowpill Next                     # also Prev, Toggle, Primary, Dismiss, Unhide, Weather, Settings
nowpill Focus media
nowpill Act media next
nowpill Push build '{"title":"Build #42","subtitle":"Compiling","progress":0.4,"pill":"Build 40%"}'
nowpill Push build '{"title":"Build #42","state":"success","ttl":30}'
nowpill Push backup '{"title":"Backup","icon":"drive-harddisk-symbolic","elapsed":true}'
nowpill Remove build
nowpill Status
```

`Focus` and `Act` take an activity's id, its module (`media`, `weather`,
`push`) or the id it was pushed with, and return `false` when there is no such
activity or action. `Status` returns the current activities as JSON, with
their ids and actions.

### Push

`Push <id> <json>` shows an activity, or replaces the one with the same id. It
returns `ok`, or what is wrong with the request. The id has 1 to 32 letters,
digits, `.`, `_` or `-`, and starts with a letter or a digit. The JSON is an
object of up to 4096 characters with these fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `title` | string, required | The card's title (up to 80 characters) |
| `subtitle` | string | The line under it (up to 120) |
| `pill` | string | The text in the pill (up to 40); the title if missing |
| `icon` | string | A symbolic icon of the theme, by name, such as `folder-download-symbolic`: lowercase letters, digits and hyphens, up to 64 characters, ending in `-symbolic`. Anything else is ignored and the state's icon is used |
| `progress` | number | From 0 to 1: a progress bar on the card |
| `state` | string | `running`, `success` or `error`: picks the default icon; `error` also makes it urgent |
| `priority` | string | `high` goes before playing music, `normal` (the default) after it, `low` after the others, before paused music |
| `urgent` | boolean | Red, and the pill pulses when it shows up |
| `elapsed` | boolean | Shows the time since the first push with this id; send it on every push |
| `ttl` | number | Seconds until it goes away by itself, up to 86400; without it, it stays until removed |

At most 8 pushed activities are kept: past that, the one updated longest ago
goes away. They are text only (nothing in them is run or opened) and don't
survive a restart of the shell.

For keyboard shortcuts, add custom shortcuts in Settings → Keyboard running
the `gdbus call` above (for example with `...NowPill.Toggle`).

## Development

- `lib/model.js` holds the logic that doesn't depend on the shell (activities,
  their order and focus, Push validation, colors, preferences).
- `make test` runs its tests under GJS.
- `make styles` rebuilds `stylesheet-light.css` and `stylesheet-dark.css` from
  `stylesheet.css`: edit only the last one.
- `make nested` runs a GNOME Shell in a window with the extension installed
  (it needs mutter's development kit).
- `make pack` builds the zip for extensions.gnome.org.

Commits follow Conventional Commits. On each push to `main` with a `feat`,
`fix` or breaking change since the last release, the release workflow raises
the extension's version by one, as GNOME extensions do (`version-name` in
`metadata.json`, release `vN`), updates `CHANGELOG.md` with commitizen and
publishes `nowpill@vinicgobbi.dev.br.shell-extension.zip` as a GitHub release.

## License

MIT
