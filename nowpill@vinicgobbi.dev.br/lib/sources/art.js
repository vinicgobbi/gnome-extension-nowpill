import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import * as Model from '../model.js';
import {fetchBytes} from '../net.js';
import {Timeout, cacheDir} from '../util.js';

// Cover art for the media cards, and the colors taken from it. The URL comes
// from whatever is playing (a web page, through the browser), so it is
// not trusted: https to a public host or a local file only
// (Model.safeArtUrl), at most 8 MB and 4096 px, a real PNG/JPEG/GIF/WebP
// by its first bytes, and no redirects. What the cards draw is a smaller
// copy of it, made by coverHelper.js in a process of its own: decoding
// would freeze the shell. Everything that touches the disk is async.

Gio._promisify(Gio.Resolver.prototype, 'lookup_by_name_async');
Gio._promisify(Gio.ProxyResolver.prototype, 'lookup_async');
Gio._promisify(Gio.File.prototype, 'query_info_async');
Gio._promisify(Gio.File.prototype, 'read_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async');
Gio._promisify(Gio.InputStream.prototype, 'close_async');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_DIMENSION = 4096;
// The copy the cards draw: as big as the biggest card (the lock screen's) on
// the monitor with the largest scale, up to 2x.
const DRAWN_SIZE = 600;
const MAX_SCALE = 2;
const HELPER = GLib.filename_from_uri(GLib.Uri.resolve_relative(import.meta.url, '../coverHelper.js', GLib.UriFlags.NONE))[0];
const HELPER_TIMEOUT_MS = 10 * 1000;
const KEEP = 6;
// A cover that failed (offline, say) is tried again after this long.
const RETRY_MS = 60 * 1000;

function imageKind(bytes) {
    const b = bytes.slice(0, 12);
    const hex = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    if (hex.startsWith('89504e470d0a1a0a'))
        return 'png';
    if (hex.startsWith('ffd8ff'))
        return 'jpeg';
    if (hex.startsWith('474946383761') || hex.startsWith('474946383961'))
        return 'gif';
    if (hex.startsWith('52494646') && hex.slice(16, 24) === '57454250')
        return 'webp';
    return '';
}

function isPublicAddress(addr) {
    if (addr.is_loopback || addr.is_link_local || addr.is_site_local || addr.is_multicast || addr.is_any)
        return false;
    const s = addr.to_string();
    // Model.isPrivateHost knows the IPv4 ranges GLib doesn't flag (CGNAT,
    // benchmarking); IPv6 must be global unicast.
    if (addr.get_family() === Gio.SocketFamily.IPV4)
        return !Model.isPrivateHost(s);
    return /^[23]/.test(s) && !s.startsWith('::ffff:');
}

function cancelled() {
    return new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'cancelled');
}

export class ArtSource extends EventEmitter {
    constructor() {
        super();
        this._cache = new Map(); // url -> {path, accent, base} | {failed, retryAt}
        this._pending = new Map(); // url -> its Gio.Cancellable
        this._jobs = []; // covers waiting for the helper, which takes one at a time
        this._helper = null;
        this._cancellable = new Gio.Cancellable();
        this._dir = GLib.build_filenamev([cacheDir(), 'covers']);
        // Anything left behind by a previous session.
        this._clearDir();
        GLib.mkdir_with_parents(this._dir, 0o700);
    }

    // {path, accent, base} for `url` when it is ready, else null (and the
    // fetch starts; 'changed' is emitted when it lands).
    get(url) {
        const safe = Model.safeArtUrl(url);
        if (!safe)
            return null;
        const hit = this._cache.get(safe);
        if (hit && !hit.failed) {
            // Last used goes last: what is on screen is never the one dropped.
            this._cache.delete(safe);
            this._cache.set(safe, hit);
            return hit;
        }
        if (hit && Date.now() < hit.retryAt)
            return null;
        if (!this._pending.has(safe)) {
            const c = new Gio.Cancellable();
            this._pending.set(safe, c);
            this._load(safe, c).then(entry => this._store(safe, entry)).catch(e => {
                if (!c.is_cancelled() && !e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) {
                    console.debug(`Now Pill: cover ${safe}: ${e.message}`);
                    this._store(safe, {failed: true, retryAt: Date.now() + RETRY_MS});
                }
            }).finally(() => {
                if (this._pending.get(safe) === c)
                    this._pending.delete(safe);
            });
        }
        return null;
    }

    // Drops the covers on their way that none of `urls` asks for anymore.
    keepOnly(urls) {
        const wanted = new Set(urls.map(Model.safeArtUrl));
        for (const [url, c] of this._pending) {
            if (!wanted.has(url)) {
                this._pending.delete(url);
                c.cancel();
            }
        }
    }

    _store(url, entry) {
        // Landed after destroy(): nobody will show it, or delete it.
        if (this._cancellable.is_cancelled()) {
            if (entry?.path)
                GLib.unlink(entry.path);
            return;
        }
        this._cache.delete(url);
        this._cache.set(url, entry);
        while (this._cache.size > KEEP) {
            const [oldUrl, old] = this._cache.entries().next().value;
            this._cache.delete(oldUrl);
            if (old?.path)
                GLib.unlink(old.path);
        }
        this.emit('changed');
    }

    async _load(url, c) {
        let file, remote = false;
        if (/^file:\/\/\//i.test(url)) {
            file = Gio.File.new_for_uri(url);
            const info = await file.query_info_async('standard::type,standard::size',
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, c);
            if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > MAX_BYTES)
                throw new Error('not a regular file, or too large');
            const stream = await file.read_async(GLib.PRIORITY_LOW, c);
            let head;
            try {
                head = (await stream.read_bytes_async(12, GLib.PRIORITY_LOW, c)).toArray();
            } finally {
                stream.close_async(GLib.PRIORITY_LOW, null).catch(() => {});
            }
            if (!imageKind(head))
                throw new Error('not an image');
        } else {
            const host = GLib.Uri.parse(url, GLib.UriFlags.NONE).get_host();
            // A public name pointing into the local network: every address
            // it resolves to now must be public, and so must the one the
            // request connects to (the name may resolve differently then).
            // Through a proxy, the proxy picks the address.
            const addrs = await Gio.Resolver.get_default().lookup_by_name_async(host, c);
            if (!addrs.length || !addrs.every(isPublicAddress))
                throw new Error('host resolves to a local address');
            const [proxy] = await Gio.ProxyResolver.get_default().lookup_async(url, c);
            const bytes = await fetchBytes(url, {
                maxBytes: MAX_BYTES, noRedirect: true, cancellable: c,
                checkAddress: proxy === 'direct://' ? isPublicAddress : null,
            });
            const kind = imageKind(bytes.toArray());
            if (!kind)
                throw new Error('not an image');
            file = this._newFile(kind);
            try {
                await file.replace_contents_bytes_async(bytes, null, false, Gio.FileCreateFlags.PRIVATE, c);
            } catch (e) {
                GLib.unlink(file.get_path());
                throw e;
            }
            remote = true;
        }
        const drawn = this._newFile('png').get_path();
        try {
            const hist = await this._shrink(file.get_path(), drawn);
            if (c.is_cancelled())
                throw cancelled();
            const accent = Model.accentFromHistogram(hist);
            return {path: drawn, accent, base: accent ? Model.baseFromHistogram(hist) : ''};
        } catch (e) {
            GLib.unlink(drawn);
            throw e;
        } finally {
            if (remote)
                GLib.unlink(file.get_path());
        }
    }

    // The copy of `image` the cards draw goes to `copy`; resolves to its
    // histogram.
    _shrink(image, copy) {
        return new Promise((resolve, reject) => {
            this._jobs.push({image, copy, resolve, reject});
            // A player changing covers faster than they decode: the oldest
            // are off the screen by now (and asked for again if they aren't).
            while (this._jobs.length > KEEP)
                this._jobs.shift().reject(cancelled());
            this._nextJob();
        });
    }

    _nextJob() {
        if (this._helper || !this._jobs.length)
            return;
        // The newest is the one on the screen.
        const {image, copy, resolve, reject} = this._jobs.pop();
        this._runHelper(image, copy).then(resolve, reject).finally(() => {
            this._helper = null;
            this._nextJob();
        });
    }

    async _runHelper(image, copy) {
        const scale = Math.max(1, ...Array.from({length: global.display.get_n_monitors()},
            (_, i) => global.display.get_monitor_scale(i)));
        const size = Math.ceil(DRAWN_SIZE * Math.min(scale, MAX_SCALE));
        // (INHERIT_FDS lets GLib start it without a fork, which takes some 8 ms
        // of the shell's thread.)
        const helper = this._helper = Gio.Subprocess.new(
            ['gjs', '-m', HELPER, image, copy, `${size}`, `${MAX_DIMENSION}`],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE | Gio.SubprocessFlags.INHERIT_FDS);
        const timeout = new Timeout(HELPER_TIMEOUT_MS, () => helper.force_exit());
        timeout.start();
        try {
            const [stdout] = await helper.communicate_utf8_async(null, null);
            if (this._cancellable.is_cancelled())
                throw cancelled();
            if (!helper.get_successful())
                throw new Error('unsupported or oversized image');
            return stdout;
        } finally {
            timeout.stop();
        }
    }

    _newFile(extension) {
        return Gio.File.new_for_path(GLib.build_filenamev([this._dir, `${GLib.uuid_string_random()}.${extension}`]));
    }

    _clearDir() {
        try {
            const dir = GLib.Dir.open(this._dir, 0);
            let name;
            while ((name = dir.read_name()) !== null)
                GLib.unlink(GLib.build_filenamev([this._dir, name]));
            dir.close();
        } catch {}
    }

    destroy() {
        this._cancellable.cancel();
        this.keepOnly([]);
        this._jobs.splice(0).forEach(job => job.reject(cancelled()));
        this._helper?.force_exit();
        this._clearDir();
        this._cache.clear();
    }
}
