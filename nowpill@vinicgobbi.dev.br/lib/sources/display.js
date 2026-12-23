import Gio from 'gi://Gio';

import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

// Whether the monitors are turned off (idle, or on the lock screen). What is
// on them stays mapped, and without a screen to keep the pace, an animation
// takes a whole CPU core. Emits 'changed'.

const NAME = 'org.gnome.Mutter.DisplayConfig';
const PATH = '/org/gnome/Mutter/DisplayConfig';
const DisplayProxy = Gio.DBusProxy.makeProxyWrapper(`
<node>
  <interface name="${NAME}">
    <property name="PowerSaveMode" type="i" access="readwrite"/>
  </interface>
</node>`);

export class DisplaySource extends EventEmitter {
    constructor() {
        super();
        this.off = false;
        this._cancellable = new Gio.Cancellable();
        this._init().catch(e => {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`Now Pill: monitor state: ${e.message}`);
        });
    }

    async _init() {
        this._proxy = await DisplayProxy.newAsync(Gio.DBus.session, NAME, PATH, this._cancellable,
            Gio.DBusProxyFlags.NONE);
        this._id = this._proxy.connect('g-properties-changed', () => this._sync());
        this._sync();
    }

    _sync() {
        // 0: on; 1 to 3: standby, suspend, off; -1: unknown.
        const off = this._proxy.PowerSaveMode > 0;
        if (off === this.off)
            return;
        this.off = off;
        this.emit('changed');
    }

    destroy() {
        this._cancellable.cancel();
        if (this._id)
            this._proxy.disconnect(this._id);
        this._id = 0;
    }
}
