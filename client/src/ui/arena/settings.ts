import type { MessageKey } from "../../i18n";

const KEY = "coretank-arena:v1";

export const DEFAULT_ABILITY_KEY = "KeyF";
export const DEFAULT_DASH_KEY = "ShiftLeft";
export const DEFAULT_AUTO_TURRET_KEY = "KeyR";
export const DEFAULT_MAP_KEY = "KeyM";

export type RebindTarget = "ability" | "dash" | "autoTurret" | "map";
export type MinimapTier = "small" | "medium";

/** Keys that cannot be changed and only work in an Expedition: what the buttons at the bottom left open. */
export const ZONE_KEYS = { bag: "KeyI", craft: "KeyG", gear: "KeyL", stats: "KeyU", book: "KeyJ" } as const;
export const PHRASES_KEY = "KeyV";

export interface Convars {
    get(name: string): string | null;
    set(name: string, value: string): void;
}

export interface UiPrefs {
    convars: Record<string, string>;
    motion: boolean;
    reduceEffects: boolean;
    hideAllyShots: boolean;
    chatBubbles: boolean;
    chat: boolean;
    scale: number;
    abilityKey: string;
    dashKey: string;
    autoTurretKey: string;
    mapKey: string;
    minimapTier: MinimapTier;
}

export function findKeybindConflict(
    target: RebindTarget,
    code: string,
    prefs: Pick<UiPrefs, "abilityKey" | "dashKey" | "autoTurretKey" | "mapKey" | "chat">
): MessageKey | null {
    const taken: Record<string, MessageKey> = {
        ...(prefs.chat ? { [PHRASES_KEY]: "controls.phrases" } : {}),
        [ZONE_KEYS.bag]: "inventory.title",
        [ZONE_KEYS.craft]: "panel.craft",
        [ZONE_KEYS.gear]: "gear.title",
        [ZONE_KEYS.stats]: "zone.statsTitle",
        [ZONE_KEYS.book]: "book.title",
    };
    if (target !== "ability") taken[prefs.abilityKey] = "settings.abilityKey";
    if (target !== "dash") taken[prefs.dashKey] = "settings.dashKey";
    if (target !== "autoTurret") taken[prefs.autoTurretKey] = "settings.autoTurretKey";
    if (target !== "map") taken[prefs.mapKey] = "settings.mapKey";
    return taken[code] ?? null;
}

export const SCALES = [.85, 1, 1.15] as const;

/** Human-readable short keycap label for a KeyboardEvent.code (e.g. KeyF -> F, Digit1 -> 1). */
export function formatKeyCode(code: string, fallback = "F"): string {
    if (!code) return fallback;
    if (code.startsWith("Key") && code.length === 4) return code.slice(3);
    if (code.startsWith("Digit") && code.length === 6) return code.slice(5);
    if (code.startsWith("Numpad")) return `Num${code.slice(6)}`;
    switch (code) {
        case "Space": return "Space";
        case "ShiftLeft":
        case "ShiftRight": return "Shift";
        case "ControlLeft":
        case "ControlRight": return "Ctrl";
        case "AltLeft":
        case "AltRight": return "Alt";
        case "Tab": return "Tab";
        case "Backquote": return "`";
        case "Minus": return "-";
        case "Equal": return "=";
        case "BracketLeft": return "[";
        case "BracketRight": return "]";
        case "Backslash": return "\\";
        case "Semicolon": return ";";
        case "Quote": return "'";
        case "Comma": return ",";
        case "Period": return ".";
        case "Slash": return "/";
        case "ArrowUp": return "↑";
        case "ArrowDown": return "↓";
        case "ArrowLeft": return "←";
        case "ArrowRight": return "→";
        default: return code;
    }
}

/** Each toggle drives an existing console variable; nothing here changes how the game plays. */
export const TOGGLES: readonly { convar: string; labelKey: MessageKey }[] = [
    { convar: "ren_grid", labelKey: "settings.toggle.ren_grid" },
    { convar: "ren_names", labelKey: "settings.toggle.ren_names" },
    { convar: "ren_health_bars", labelKey: "settings.toggle.ren_health_bars" },
    { convar: "ren_hitboxes", labelKey: "settings.toggle.ren_hitboxes" },
    { convar: "ren_minimap", labelKey: "settings.toggle.ren_minimap" },
    { convar: "ren_scoreboard", labelKey: "settings.toggle.ren_scoreboard" },
    { convar: "ren_fps", labelKey: "settings.toggle.ren_fps" },
    { convar: "ren_perf", labelKey: "settings.toggle.ren_perf" },
    { convar: "ren_fps_uncapped", labelKey: "settings.toggle.ren_fps_uncapped" },
    { convar: "no_retina", labelKey: "settings.toggle.no_retina" },
];

export function loadPrefs(): UiPrefs {
    const prefs: UiPrefs = {
        convars: {},
        motion: true,
        reduceEffects: false,
        hideAllyShots: false,
        chatBubbles: true,
        chat: true,
        scale: 1,
        abilityKey: DEFAULT_ABILITY_KEY,
        dashKey: DEFAULT_DASH_KEY,
        autoTurretKey: DEFAULT_AUTO_TURRET_KEY,
        mapKey: DEFAULT_MAP_KEY,
        minimapTier: "small",
    };
    try {
        const saved = JSON.parse(window.localStorage.getItem(KEY) || "{}");
        if (saved && typeof saved === "object") {
            if (saved.convars && typeof saved.convars === "object") {
                for (const { convar } of TOGGLES) {
                    if (convar === "no_retina") continue;
                    if (convar === "ren_fps_uncapped" && saved.uncappedV2 !== true) continue;
                    const value = saved.convars[convar];
                    if (value === "true" || value === "false") prefs.convars[convar] = value;
                }
            }
            if (saved.motion === false) prefs.motion = false;
            if (saved.reduceEffects === true) prefs.reduceEffects = true;
            if (saved.hideAllyShots === true) prefs.hideAllyShots = true;
            if (saved.chatBubbles === false) prefs.chatBubbles = false;
            if (saved.chat === false) prefs.chat = false;
            if (SCALES.includes(saved.scale)) prefs.scale = saved.scale;
            if (typeof saved.abilityKey === "string" && saved.abilityKey.length > 0 && saved.abilityKey.length <= 24) {
                prefs.abilityKey = saved.abilityKey;
            }
            if (typeof saved.dashKey === "string" && saved.dashKey.length > 0 && saved.dashKey.length <= 24) {
                prefs.dashKey = saved.dashKey;
            }
            if (typeof saved.autoTurretKey === "string" && saved.autoTurretKey.length > 0 && saved.autoTurretKey.length <= 24) {
                prefs.autoTurretKey = saved.autoTurretKey;
            }
            if (typeof saved.mapKey === "string" && saved.mapKey.length > 0 && saved.mapKey.length <= 24) {
                prefs.mapKey = saved.mapKey;
            }
            if (saved.minimapTier === "small" || saved.minimapTier === "medium") {
                prefs.minimapTier = saved.minimapTier;
            }
            if (prefs.autoTurretKey === prefs.abilityKey) {
                prefs.autoTurretKey =
                    prefs.abilityKey === DEFAULT_AUTO_TURRET_KEY ? DEFAULT_ABILITY_KEY : DEFAULT_AUTO_TURRET_KEY;
            }
            if (prefs.mapKey === prefs.abilityKey || prefs.mapKey === prefs.autoTurretKey) {
                prefs.mapKey =
                    [DEFAULT_MAP_KEY, "KeyN", "KeyK"].find(
                        (k) => k !== prefs.abilityKey && k !== prefs.autoTurretKey
                    ) ?? DEFAULT_MAP_KEY;
            }
            if (
                prefs.dashKey === prefs.abilityKey ||
                prefs.dashKey === prefs.autoTurretKey ||
                prefs.dashKey === prefs.mapKey
            ) {
                prefs.dashKey =
                    [DEFAULT_DASH_KEY, "ShiftRight", "KeyQ", "KeyX"].find(
                        (k) => k !== prefs.abilityKey && k !== prefs.autoTurretKey && k !== prefs.mapKey
                    ) ?? DEFAULT_DASH_KEY;
            }
        }
    } catch {}
    return prefs;
}

export function savePrefs(prefs: UiPrefs): void {
    try { window.localStorage.setItem(KEY, JSON.stringify({ ...prefs, uncappedV2: true })); } catch {}
}
