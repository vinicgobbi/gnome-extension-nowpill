import GLib from 'gi://GLib';

export function cacheDir() {
    return GLib.build_filenamev([GLib.get_user_cache_dir(), 'nowpill-gnome']);
}

// A GLib timeout that is easy to restart and to clean up.
export class Timeout {
    constructor(ms, callback, repeat = false) {
        this._ms = ms;
        this._callback = callback;
        this._repeat = repeat;
        this._id = 0;
    }

    get running() {
        return this._id !== 0;
    }

    start() {
        if (this._id)
            return;
        this._id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._ms, () => {
            if (!this._repeat)
                this._id = 0;
            this._callback();
            return this._repeat ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
        });
    }

    restart() {
        this.stop();
        this.start();
    }

    stop() {
        if (this._id)
            GLib.source_remove(this._id);
        this._id = 0;
    }

    setRunning(on) {
        if (on)
            this.start();
        else
            this.stop();
    }
}
