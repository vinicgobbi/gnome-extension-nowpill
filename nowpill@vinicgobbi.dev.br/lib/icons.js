// Icons are symbolic ones from the theme, by name. An activity without one of
// its own falls back to its module's.

const MODULES = {
    media: 'folder-music-symbolic',
    push: 'view-refresh-symbolic',
    weather: 'weather-overcast-symbolic',
};

export const FALLBACK = 'view-reveal-symbolic';

// The pill with nothing going on.
export const IDLE = 'view-more-horizontal-symbolic';

export function iconFor(name, module) {
    return name || MODULES[module] || FALLBACK;
}
