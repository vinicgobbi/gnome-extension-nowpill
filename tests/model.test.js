// Tests for lib/model.js, the extension's pure logic, under GJS.
//
//   gjs -m tests/model.test.js

import System from 'system';

import * as M from '../nowpill@vinicgobbi.dev.br/lib/model.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed++;
        print(`ok   ${name}`);
    } catch (e) {
        failed++;
        printerr(`FAIL ${name}\n     ${e.message}\n${e.stack}`);
    }
}

function ok(value, message = 'expected a true value') {
    if (!value)
        throw new Error(message);
}

// Compares by value: plain objects, arrays and primitives.
function equal(actual, expected) {
    const [a, b] = [actual, expected].map(x => JSON.stringify(x) ?? String(x));
    ok(a === b, `got ${a}, expected ${b}`);
}

const ids = list => list.map(a => a.id);
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const lightness = hex => (Math.max(...rgb(hex)) + Math.min(...rgb(hex))) / 2 / 255;
const push = (data, now = 0, id = 'build') => M.sanitizePush(id, JSON.stringify(data), now);

// --- text ----------------------------------------------------------------------

test('clean strips control characters and caps length', () => {
    equal(M.clean('a\nb\u001b[31mc\u202ed'), 'a b [31mc d');
    equal(M.clean(null), '');
    equal(M.clean('x'.repeat(500)).length, 120);
    equal(M.clean('abcdef', 4), 'abc…');
});

test('clean cuts huge text before working on it', () => {
    const big = `${'a'.repeat(5e6)}\u001b[31m`;
    const t = Date.now();
    for (let i = 0; i < 20; i++)
        M.clean(big);
    ok(Date.now() - t < 500, 'too slow on a 5 MB title');
    equal(M.clean(big).length, 120);
    equal(M.clean(big, 10), 'aaaaaaaaa…');
});

test('formatDuration and clockAt', () => {
    equal(M.formatDuration(0), '0:00');
    equal(M.formatDuration(65000), '1:05');
    equal(M.formatDuration(3723000), '1:02:03');
    equal(M.formatDuration(-5), '0:00');
    equal(M.clockAt(new Date(2026, 9, 14, 9, 5).getTime()), '9:05');
});

test('tooltipLabel', () => {
    equal(M.tooltipLabel(null, 0, 0), 'Now Pill · nothing going on');
    equal(M.tooltipLabel({title: 'A', subtitle: 'B'}, 1, 3), 'A\nB\n2/3 · scroll to switch');
    equal(M.tooltipLabel({title: 'A'}, 0, 1), 'A');
});

// --- list and focus ------------------------------------------------------------

test('activities are sorted by importance', () => {
    const w = M.weatherActivity({temp: 20, unit: '°C', desc: '', days: []});
    const list = [
        w,
        M.mediaActivity({key: 'paused', title: 'B'}),
        M.pushActivity(push({title: 'low', priority: 'low'}, 0, 'low').item, 0),
        M.pushActivity(push({title: 'normal'}, 0, 'normal').item, 0),
        M.mediaActivity({key: 'playing', title: 'A', playing: true}),
        M.pushActivity(push({title: 'high', priority: 'high'}, 0, 'high').item, 0),
    ];
    equal(ids(M.visibleActivities(list, M.normalizePrefs({}), {})),
        ['push:high', 'media:playing', 'push:normal', 'push:low', 'media:paused', 'brief']);
});

test('visibleActivities filters modules and dismissed ones', () => {
    const list = [
        {id: 'song', module: 'media', priority: 60, signature: 'a'},
        {id: 'push:a', module: 'push', priority: 10, signature: 'm'},
        {id: 'push:b', module: 'push', priority: 40, signature: 'running'},
    ];
    const prefs = M.normalizePrefs({});
    equal(ids(M.visibleActivities(list, M.normalizePrefs({moduleMedia: false}), {})), ['push:a', 'push:b']);
    equal(ids(M.visibleActivities(list, prefs, {'push:b': 'running'})), ['push:a', 'song']);
    // It changed since it was dismissed: it's back.
    equal(ids(M.visibleActivities(list, prefs, {'push:b': 'paused'})), ['push:a', 'push:b', 'song']);
});

test('pruneDismissed forgets what is gone or changed', () => {
    const list = [{id: 'song', signature: 'a'}, {id: 'push:b', signature: 'running'}];
    equal(M.pruneDismissed({'push:b': 'paused', gone: 'x', song: 'a'}, list), {song: 'a'});
    const same = {song: 'a'};
    ok(M.pruneDismissed(same, list) === same, 'unchanged: the same object');
});

test('hiddenActivities lists what was dismissed and would show up', () => {
    const list = [
        {id: 'push:a', module: 'push', priority: 40, signature: 'running:1'},
        {id: 'song', module: 'media', priority: 60, signature: 'p:1'},
    ];
    const prefs = M.normalizePrefs({});
    equal(ids(M.hiddenActivities(list, prefs, {'push:a': 'running:1'})), ['push:a']);
    equal(M.hiddenActivities(list, prefs, {'push:a': 'paused:1'}), []);
    equal(M.hiddenActivities(list, M.normalizePrefs({modulePush: false}), {'push:a': 'running:1'}), []);
});

test('keepOrder holds the order while the popup is open', () => {
    const list = [{id: 'a', priority: 10}, {id: 'b', priority: 20}, {id: 'new', priority: 5}];
    equal(ids(M.keepOrder(list, ['b', 'a'])), ['b', 'a', 'new']);
    ok(M.keepOrder(list, []) === list, 'nothing held: the same list');
});

test('nextIndex wraps both ways, indexOfId finds', () => {
    equal(M.nextIndex(3, 2, 1), 0);
    equal(M.nextIndex(3, 0, -1), 2);
    equal(M.nextIndex(0, 0, 1), -1);
    equal(M.nextIndex(3, 9, 1), 1);
    equal(M.indexOfId([{id: 'a'}, {id: 'b'}], 'b'), 1);
    equal(M.indexOfId([{id: 'a'}], 'z'), -1);
});

test('resolveFocus: newcomers take focus unless less important or manual hold', () => {
    const list = [{id: 'high', priority: 35}, {id: 'song', priority: 60}, {id: 'push', priority: 65}];
    const base = {list, focusId: 'song', knownIds: {song: 60, push: 65}, autoFocus: true, manualUntil: 0, now: 100};
    equal(M.resolveFocus(base), 'high');
    equal(M.resolveFocus({...base, autoFocus: false}), 'song');
    equal(M.resolveFocus({...base, manualUntil: 200}), 'song');
    equal(M.resolveFocus({...base, focusId: 'high', knownIds: {high: 35, song: 60}}), 'high');
    equal(M.resolveFocus({...base, focusId: 'gone', knownIds: {high: 35, song: 60, push: 65}}), 'high');
    equal(M.resolveFocus({...base, list: []}), '');
});

test('resolveFocus: an activity that got more important counts as new', () => {
    // Paused media (95) starts playing (60) while a low push (85) has the pill.
    const list = [{id: 'song', priority: 60}, {id: 'low', priority: 85}];
    const base = {list, focusId: 'low', knownIds: {song: 95, low: 85}, autoFocus: true, manualUntil: 0, now: 100};
    equal(M.resolveFocus(base), 'song');
    equal(M.resolveFocus({...base, manualUntil: 200}), 'low');
    // Same importance as before, or less: no change.
    equal(M.resolveFocus({...base, knownIds: {song: 60, low: 85}}), 'low');
    equal(M.resolveFocus({...base, list: [{id: 'low', priority: 85}, {id: 'song', priority: 95}],
        knownIds: {song: 60, low: 85}}), 'low');
});

test('resolveFocus: with the popup open only urgent ones take the card', () => {
    const list = [{id: 'high', priority: 35}, {id: 'song', priority: 60}];
    const base = {list, focusId: 'song', knownIds: {song: 60}, autoFocus: true, manualUntil: 0, now: 100,
        onlyAlerts: true};
    equal(M.resolveFocus(base), 'song');
    equal(M.resolveFocus({...base, onlyAlerts: false}), 'high');
    equal(M.resolveFocus({...base, list: [{...list[0], urgent: true}, list[1]]}), 'high');
});

// --- media ---------------------------------------------------------------------

test('media activity', () => {
    equal(M.mediaActivity(null), null);
    equal(M.mediaActivity({title: '', artist: ''}), null);
    const a = M.mediaActivity({key: 'spotify', title: 'Song', artist: 'Band', player: 'Spotify', playing: true,
        canToggle: true, canNext: true, canPrevious: true, position: 30, length: 120});
    equal(a.subtitle, 'Band · Spotify');
    equal(a.progress, 0.25);
    equal(ids(a.actions), ['playPause', 'previous', 'next']);
    const live = M.mediaActivity({title: 'Radio', playing: false, length: 9.2e12});
    equal(live.progress, -1);
    ok(live.priority > a.priority, 'a paused player matters less');
});

test('one media activity per player, with seek and volume data', () => {
    const a = M.mediaActivity({key: 'org.mpris.MediaPlayer2.spotify', title: 'A', playing: true, canSeek: true,
        length: 200, position: 50, volumeSupported: true, volume: 0.7});
    const b = M.mediaActivity({key: 'org.mpris.MediaPlayer2.firefox.instance_1_2', title: 'B', playing: false});
    ok(a.id !== b.id);
    ok(/^media:[A-Za-z0-9._-]+$/.test(a.id), a.id);
    equal(a.target, 'org.mpris.MediaPlayer2.spotify');
    equal([a.seekable, a.length, a.volume], [true, 200, 0.7]);
    equal([b.seekable, b.volume], [false, -1]);
});

test('media card: album, long-form skips, shuffle, repeat, open player', () => {
    const base = {key: 'spotify', title: 'Song', artist: 'Band', album: 'Record', player: 'Spotify', playing: true,
        canToggle: true, canPrevious: true, canNext: true, canSeek: true, position: 30, length: 200};
    const a = M.mediaActivity(base);
    equal(a.details, ['Record']);
    equal([a.playing, a.position, a.long, a.shuffle, a.loop], [true, 30, false, null, '']);
    const full = M.mediaActivity({...base, length: 3600, shuffleSupported: true, shuffle: true,
        loopSupported: true, loop: 'track', canRaise: true});
    equal([full.long, full.shuffle, full.loop], [true, true, 'track']);
    equal(ids(full.actions), ['playPause', 'previous', 'next', 'back10', 'forward10', 'shuffle', 'loop', 'raise']);
    // Opening the player closes the popup first.
    equal(ids(full.actions.filter(x => x.opensApp)), ['raise']);
    // Not seekable: no skips, however long.
    equal(M.mediaActivity({...base, length: 3600, canSeek: false}).long, false);
    // An album named like the track isn't repeated.
    equal(M.mediaActivity({...base, album: 'Song'}).details, []);
    equal(['none', 'playlist', 'track'].map(M.nextLoop), ['playlist', 'track', 'none']);
});

test('ignored players', () => {
    const ignored = M.parseIgnoredPlayers(' Chromium, firefox,chromium,, ');
    equal(ignored, ['chromium', 'firefox']);
    equal(M.isIgnoredPlayer(ignored, ['Chromium']), true);
    equal(M.isIgnoredPlayer(ignored, ['', '', 'org.mpris.MediaPlayer2.firefox.instance_1_45']), true);
    equal(M.isIgnoredPlayer(ignored, ['Spotify', 'spotify', 'org.mpris.MediaPlayer2.spotify']), false);
    equal(M.isIgnoredPlayer([], ['Chromium']), false);
    equal(M.toggleIgnoredPlayer('chromium', 'Firefox', true), 'chromium,firefox');
    equal(M.toggleIgnoredPlayer('chromium,firefox', 'Chromium', false), 'firefox');
});

test('a paused player leaves the pill after a while', () => {
    const paused = {module: 'media', playing: false};
    const min = 60000;
    equal(M.staleMedia(paused, 1000, 1000 + 15 * min, 15), true);
    equal(M.staleMedia(paused, 1000, 1000 + 14 * min, 15), false);
    equal(M.staleMedia(paused, 1000, 1000 + 99 * min, 0), false);
    equal(M.staleMedia({module: 'media', playing: true}, 1000, 1e12, 15), false);
    equal(M.staleMedia({module: 'push'}, 1000, 1e12, 15), false);
});

// --- cover art and colors --------------------------------------------------------

test('safeArtUrl only allows https to public hosts and local files', () => {
    for (const url of ['https://i.scdn.co/image/abc', 'file:///tmp/cover.jpg', 'https://8.8.8.8/a.jpg'])
        equal(M.safeArtUrl(url), url);
    for (const url of ['http://example.com/a.jpg', 'https://127.1/a.jpg', 'https://0x7f.1/a.jpg',
        'https://192.168.0.1/a.jpg', 'https://router.lan/a.jpg', 'https://localhost/a.jpg', 'https://[::1]/a.jpg',
        'https://user@example.com/a.jpg', 'data:image/png;base64,AAAA', ''])
        equal(M.safeArtUrl(url), '');
});

test('isPrivateHost knows the local ranges', () => {
    for (const host of ['10.0.0.1', '172.16.0.1', '169.254.1.1', '100.64.0.1', '198.18.0.1', '2130706433', ''])
        equal(M.isPrivateHost(host), true);
    for (const host of ['172.32.0.1', '100.128.0.1', 'example.com'])
        equal(M.isPrivateHost(host), false);
});

test('isPublicIPv6: global unicast, without the tunnels that carry an IPv4', () => {
    for (const s of ['2002:7f00:1::', '2002:c0a8:1::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001::1',
        '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', 'fd00::1', 'fe80::1', '64:ff9b::808:808', '2::1', ''])
        ok(!M.isPublicIPv6(s), `accepted ${s}`);
    for (const s of ['2606:4700::1111', '2001:4860:4860::8888', '2001:db8::1', '2a00:1450:4001::1'])
        ok(M.isPublicIPv6(s), `refused ${s}`);
});

test('accentFromHistogram picks the vivid color and keeps it readable', () => {
    const accent = M.accentFromHistogram([
        '  5000: (10,10,12) #0A0A0C srgb(4%,4%,5%)',
        '  3000: (240,240,240) #F0F0F0 srgb(94%,94%,94%)',
        '   800: (200,30,60) #C81E3C srgb(78%,12%,24%)',
        '   900: (120,120,125) #78787D srgb(47%,47%,49%)',
    ].join('\n'));
    ok(/^#[0-9a-f]{6}$/.test(accent), accent);
    const [r, g, b] = rgb(accent);
    ok(r > g && r > b, `should stay red: ${accent}`);
    // Gray, black and white only: no accent, the theme's stays.
    equal(M.accentFromHistogram('  10: (0,0,0) #000000\n  10: (128,128,128) #808080\n  9: (255,255,255) #FFFFFF'), '');
    equal(M.accentFromHistogram('garbage'), '');
    // A dark navy is lifted to a readable lightness.
    const navy = M.accentFromHistogram('  50: (10,20,70) #0A1446');
    ok(lightness(navy) >= 0.49, navy);
});

test('histogram lines: 16-bit colors and an alpha suffix', () => {
    // #RRRRGGGGBBBBAAAA: the high bytes are kept.
    equal(M.baseFromHistogram('  860: (59705.5,27385.3,29691.9,65535) #E9396AF973FCFFFF'), '#e96a73');
    equal(M.baseFromHistogram('  4: (0,0,255,255) #0000FFFF'), '#0000ff');
});

test('cover base color and card surface tint', () => {
    equal(M.baseFromHistogram([
        '  6000: (20,40,120) #142878',
        '   500: (230,40,60) #E6283C',
        '  3000: (128,128,128) #808080',
    ].join('\n')), '#142878');
    equal(M.baseFromHistogram('junk'), '');
    const dark = M.surfaceTint('#142878', true);
    const light = M.surfaceTint('#142878', false);
    ok(Math.abs(lightness(dark) - 0.17) < 0.01, dark);
    ok(Math.abs(lightness(light) - 0.91) < 0.01, light);
    ok(rgb(dark)[2] > rgb(dark)[0], `keeps the blue hue: ${dark}`);
    equal(M.surfaceTint('nope', true), '');
});

test('rgbToHsl and hslToHex go back and forth', () => {
    for (const hex of ['#142878', '#e6283c', '#808080', '#ffffff', '#000000', '#2ec27e']) {
        const {h, s, l} = M.rgbToHsl(...rgb(hex).map(v => v / 255));
        equal(M.hslToHex(h, s, l), hex);
    }
});

test('metadataValue: text, numbers and short lists of them', () => {
    equal(M.metadataValue('Song'), 'Song');
    equal(M.metadataValue(180000000), 180000000);
    equal(M.metadataValue(['a', {}, 'b', ['c'], null]), ['a', 'b']);
    equal(M.metadataValue(Array(20).fill('a')).length, 8);
    for (const v of [{toString: 'x'}, {}, null, undefined, true, new Uint8Array(3)])
        ok(M.metadataValue(v) === undefined, `accepted ${JSON.stringify(v)}`);
});

test('plainMarkup: the text of a credit, without its tags', () => {
    equal(M.plainMarkup('Data from <a href="https://www.met.no/">MET Norway</a>.'), 'Data from MET Norway.');
    equal(M.plainMarkup('A &amp; B &lt;c&gt; &amp;lt;'), 'A & B <c> &lt;');
    for (const v of [null, undefined, ''])
        equal(M.plainMarkup(v), '');
});

// --- push ----------------------------------------------------------------------

test('sanitizePush validates id and payload', () => {
    for (const [id, payload] of [['bad id', '{"title":"a"}'], ['../x', '{"title":"a"}'], ['', '{"title":"a"}'],
        ['x'.repeat(33), '{"title":"a"}'], ['build', 'nope'], ['build', '[1]'], ['build', '{"subtitle":"no title"}'],
        ['build', JSON.stringify({title: 'x'.repeat(5000)})]]) {
        const r = M.sanitizePush(id, payload, 0);
        ok(!r.ok && r.error, `should refuse ${id} ${payload.slice(0, 40)}`);
    }
    const r = push({title: 'Build\u001b[2J\nok', progress: 7, ttl: 1e9, priority: 'high', command: 'rm -rf ~'}, 1000);
    ok(r.ok);
    equal(r.item.title, 'Build [2J ok');
    equal(r.item.progress, 1);
    equal(r.item.expiresAt, 1000 + 24 * 3600 * 1000);
    equal(r.item.priority, 'high');
    equal('command' in r.item, false);
    const a = M.pushActivity(r.item, 1000);
    equal([a.id, a.module, a.pillText], ['push:build', 'push', 'Build [2J ok']);
    equal(ids(a.actions), ['remove']);
});

test('push: defaults', () => {
    const {item} = push({title: 't', priority: 'weird', state: 'weird'});
    equal([item.progress, item.priority, item.state, item.urgent, item.expiresAt], [-1, 'normal', '', false, 0]);
    equal(push({title: 'Long title', pill: 'Short'}).item.pillText, 'Short');
});

test('push icon: only the name of a symbolic icon', () => {
    const icon = value => M.pushActivity(push({title: 't', icon: value}).item, 0).icon;
    const fallback = icon(undefined);
    equal(fallback, 'view-refresh-symbolic');
    const longest = `${'a'.repeat(55)}-symbolic`;
    equal(longest.length, 64);
    for (const name of ['folder-download-symbolic', 'battery-level-50-symbolic', longest])
        equal(icon(name), name);
    for (const value of ['\u{f0996}', 'abcdef', 'folder-download', '-symbolic', 'Folder-symbolic', 'a_b-symbolic',
        '/tmp/x-symbolic', '../x-symbolic', 'x-symbolic.svg', 'x-symbolic\n', ' x-symbolic', `a${longest}`,
        '', null, 5, true, ['x-symbolic'], {name: 'x-symbolic'}])
        equal(icon(value), fallback);
});

test('push icon: the default follows the state', () => {
    const icon = data => M.pushActivity(push({title: 't', ...data}).item, 0).icon;
    equal(icon({state: 'running'}), 'view-refresh-symbolic');
    equal(icon({state: 'success'}), 'object-select-symbolic');
    equal(icon({state: 'error'}), 'dialog-error-symbolic');
    equal(icon({state: 'error', icon: '\u{f0028}'}), 'dialog-error-symbolic');
    equal(icon({state: 'error', icon: 'computer-fail-symbolic'}), 'computer-fail-symbolic');
});

test('push with elapsed time and state', () => {
    const data = {title: 'make', elapsed: true, state: 'running'};
    let items = M.upsertPush({}, push(data, 1000, 'run-1').item);
    items = M.upsertPush(items, push({...data, subtitle: 'still'}, 5000, 'run-1').item);
    equal(items['run-1'].startedAt, 1000);
    const a = M.pushActivity(items['run-1'], 66000);
    equal(a.pillText, 'make · 1:05');
    equal(a.subtitle, 'still · 1:05');
    equal(push({title: 'make', state: 'error'}).item.urgent, true);
});

test('upsertPush: an id every object inherits is a push like any other', () => {
    let items = {};
    for (let i = 0; i < 8; i++)
        items = M.upsertPush(items, {id: `p${i}`, updatedAt: i, expiresAt: 0});
    items = M.upsertPush(items, {id: 'toString', updatedAt: 8, expiresAt: 0});
    equal(Object.keys(items), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'toString']);
});

test('upsertPush caps the list and prunePushes drops expired ones', () => {
    let items = {};
    for (let i = 0; i < 10; i++)
        items = M.upsertPush(items, {id: `p${i}`, updatedAt: i, expiresAt: i === 9 ? 50 : 0});
    equal(Object.keys(items), ['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
    const pruned = M.prunePushes(items, 100);
    equal('p9' in pruned, false);
    ok(M.prunePushes(pruned, 100) === pruned, 'nothing expired: the same object');
});

// --- weather -------------------------------------------------------------------

const reading = {temp: 23, unit: '°C', desc: 'Sunny', location: 'Testville', icon: 'weather-clear-symbolic',
    color: '#f2a33a', days: [{min: 17, max: 32}], hours: []};

test('weather card is ambient and never holds the pill against music', () => {
    equal(M.weatherActivity(null), null);
    const a = M.weatherActivity(reading);
    equal([a.id, a.module, a.ambient], ['brief', 'weather', true]);
    equal(a.icon, 'weather-clear-symbolic');
    equal(a.title, '23°C · Sunny');
    equal(a.pillText, '23° · Sunny');
    equal(a.subtitle, 'Testville · H 32° L 17°');
    const media = M.mediaActivity({key: 'p', title: 'Song', playing: true});
    const list = M.visibleActivities([a, media], M.normalizePrefs({}), {});
    equal(M.resolveFocus({list, focusId: 'brief', knownIds: {brief: a.priority}, autoFocus: true, manualUntil: 0,
        now: 1}), media.id);
});

test('weatherAge tells an old reading', () => {
    const at = new Date(2026, 9, 6, 12, 30).getTime();
    const hour = 3600000;
    equal(M.weatherAge(0, at), {stale: false, text: ''});
    equal(M.weatherAge(at, at + 60000), {stale: false, text: 'Updated 12:30'});
    equal(M.weatherAge(at, at + 3 * hour), {stale: true, text: 'Offline · updated 3 h ago'});
    equal(M.weatherAge(at, at + 50 * hour), {stale: true, text: 'Offline · updated 2 d ago'});
});

test('useImperial: the choice, then the country, then the locale', () => {
    equal(M.useImperial('imperial', 'pt_BR', 'Brazil'), true);
    equal(M.useImperial('metric', 'en_US', 'USA'), false);
    equal(M.useImperial('auto', 'pt_BR.UTF-8', 'United States of America'), true);
    equal(M.useImperial('auto', 'en_US.UTF-8', 'Brazil'), false);
    equal(M.useImperial('auto', 'en_US.UTF-8', ''), true);
    equal(M.useImperial('auto', 'pt_BR.UTF-8', ''), false);
});

// --- preferences -----------------------------------------------------------------

test('preferences: defaults and junk', () => {
    const d = M.normalizePrefs(null);
    equal(d.modules, {media: true, push: true, weather: true});
    equal([d.autoFocus, d.whenEmpty, d.showCount, d.coverAccent, d.animations], [true, 'brief', true, true, true]);
    equal([d.maxWidth, d.pillWidth, d.mediaPausedMinutes, d.ignoredPlayers], [220, 'fixed', 15, []]);
    const p = M.normalizePrefs({moduleWeather: false, autoFocus: 'yes', whenEmpty: 'icon', maxWidth: 5,
        pillWidth: 'fit', mediaIgnore: 'Chromium', mediaPausedMinutes: 5000, moduleRecording: true});
    equal(p.modules, {media: true, push: true, weather: false});
    equal([p.autoFocus, p.whenEmpty, p.maxWidth, p.pillWidth], [true, 'icon', 80, 'fit']);
    equal([p.ignoredPlayers, p.mediaPausedMinutes], [['chromium'], 1440]);
});

print(`${passed} passed, ${failed} failed`);
if (failed)
    System.exit(1);
