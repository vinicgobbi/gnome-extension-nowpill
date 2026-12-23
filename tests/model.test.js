// Checks model.js under GJS.
//
//   gjs -m tests/model.test.js

import * as Model from '../nowpill@vinicgobbi.dev.br/lib/model.js';

let failed = 0;
function check(name, ok) {
    print(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok)
        failed++;
}

const now = new Date(2026, 9, 14, 12, 0, 0).getTime();

const p = Model.normalizePrefs({moduleWeather: false});
check('prefs modules', p.modules.weather === false && p.modules.media === true);

const push = Model.sanitizePush('build', '{"title":"Build","progress":0.5}', now);
check('push accepted', push.ok && Model.pushActivity(push.item, now).progress === 0.5);
check('push bad id refused', !Model.sanitizePush('../x', '{"title":"x"}', now).ok);

const media = Model.mediaActivity({key: 'p', title: 'Song', playing: true});
const list = Model.visibleActivities([media, Model.pushActivity(push.item, now)], p, {});
check('media before push', list[0].id === media.id);
check('focus goes to newcomer', Model.resolveFocus({list, focusId: 'push:build', knownIds: {'push:build': 65},
    autoFocus: true, manualUntil: 0, now}) === media.id);

const hist = '100: (200,40,40) #C82828\n900: (20,20,20) #141414';
check('accent from histogram', /^#[0-9a-f]{6}$/.test(Model.accentFromHistogram(hist)));
check('safeArtUrl refuses local network', Model.safeArtUrl('https://192.168.0.1/a.png') === '');

if (failed) {
    print(`${failed} failed`);
    imports.system.exit(1);
}
