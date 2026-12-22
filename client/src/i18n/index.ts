import {
    ECONOMY,
    CORE_BY_ID,
    RARITIES, WEAPON_BY_ID, type WeaponId,
    SERVER_NOTIFICATION_IDS,
    type CoreId,
    type Locale,
    type LocalizedText,
    type WireLoadoutError,
} from "../../../shared/src";
import { EXPEDITION, type Species } from "../../../shared/src/catalog/expedition";
import { en } from "./en";
import { zhCN, type MessageKey } from "./zh-CN";

export type { MessageKey };
export { zhCN, en };

export type LocaleCode = "en" | "zh-CN";

export const DEFAULT_LOCALE: LocaleCode = "en";
export const LANG_STORAGE_KEY = "coretank:lang";

/** Supported UI locales, each labeled in its own native script. */
export const SUPPORTED_LOCALES: readonly { readonly code: LocaleCode; readonly nativeLabel: string }[] = [
    { code: "en", nativeLabel: "English" },
    { code: "zh-CN", nativeLabel: "中文" },
] as const;

const LOCALE_TABLES: Readonly<Record<LocaleCode, Readonly<Record<MessageKey, string>>>> = {
    en,
    "zh-CN": zhCN,
};

let currentLocale: LocaleCode = DEFAULT_LOCALE;
const localeListeners = new Set<(locale: LocaleCode) => void>();

function parseStoredLocale(raw: string | null | undefined): LocaleCode {
    if (raw === "zh-CN" || raw === "en") return raw;
    return DEFAULT_LOCALE;
}

function syncDocumentLang(): void {
    if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.lang = currentLocale;
    }
}

/**
 * Initialize active locale strictly from persisted `coretank:lang` (defaulting to English for everyone;
 * browser language detection is intentionally disabled per user decision).
 */
export function initLocale(): LocaleCode {
    let saved: string | null = null;
    try {
        if (typeof window !== "undefined" && window.localStorage) {
            saved = window.localStorage.getItem(LANG_STORAGE_KEY);
        }
    } catch {}
    currentLocale = parseStoredLocale(saved);
    syncDocumentLang();
    return currentLocale;
}

initLocale();

/** Return the active UI locale code ("en" or "zh-CN"). */
export function getLocale(): LocaleCode {
    return currentLocale;
}

/** Return the shared catalog locale key ("en" or "zh") corresponding to the active UI locale. */
export function getCatalogLocale(): Locale {
    return currentLocale === "zh-CN" ? "zh" : "en";
}

/** Select the active language string from a shared `LocalizedText` entry. */
export function localizeText(text: LocalizedText): string {
    return text[getCatalogLocale()];
}

/**
 * Format a barrel's localized rarity + weapon name with locale-appropriate spacing:
 * zh-CN: rarity first with no space ("普通主炮", "稀有重炮")
 * en:    rarity first with a space ("Common Cannon", "Rare Destroyer")
 */
export function formatBarrelName(kind: WeaponId, rarity: number): string {
    const rDef = RARITIES[rarity];
    const wDef = WEAPON_BY_ID[kind];
    const rName = rDef ? localizeText(rDef.name) : String(rarity);
    const wName = wDef ? localizeText(wDef.name) : kind;
    return getCatalogLocale() === "zh" ? `${rName}${wName}` : `${rName} ${wName}`;
}

/**
 * Format an Expedition mob's localized rarity + species name:
 * zh-CN: rarity first with no space ("史诗冲锋者", "稀有守卫")
 * en:    rarity first with a space ("Epic Charger", "Rare Guardian")
 */
export function formatMobName(kind: Species, rarity: number): string {
    const rDef = RARITIES[rarity];
    const rName = rDef ? localizeText(rDef.name) : String(rarity);
    const mName = t(`mob.${kind}` as MessageKey);
    return getCatalogLocale() === "zh" ? `${rName}${mName}` : `${rName} ${mName}`;
}

/** What to call a killer: mobs are sent by their internal name ("mob:pentagon:0"), players by their own. */
export function formatKillerName(name: string): string {
    const [, kind, rarity] = /^mob:(\w+):(\d)(?::|$)/.exec(name) ?? [];
    return kind && kind in EXPEDITION.species ? formatMobName(kind as Species, Number(rarity)) : name;
}

/** A chance in percent, with decimals only where they say something: 80%, 3.5%, 0.12%. */
export function formatPercent(percent: number): string {
    return `${Number(percent < 1 ? percent.toPrecision(2) : percent.toFixed(1))}%`;
}

/** Switch active UI locale, persist to `coretank:lang` (unless persist=false), and notify subscribers. */
export function setLocale(locale: LocaleCode, persist = true): boolean {
    const next: LocaleCode = locale === "zh-CN" ? "zh-CN" : "en";
    if (persist) {
        try {
            if (typeof window !== "undefined" && window.localStorage) {
                window.localStorage.setItem(LANG_STORAGE_KEY, next);
            }
        } catch {}
    }
    if (next === currentLocale) {
        syncDocumentLang();
        return false;
    }
    currentLocale = next;
    syncDocumentLang();
    for (const fn of localeListeners) fn(currentLocale);
    return true;
}

/** Subscribe to runtime locale changes (e.g. homepage language switcher). */
export function onLocaleChange(fn: (locale: LocaleCode) => void): () => void {
    localeListeners.add(fn);
    return () => localeListeners.delete(fn);
}

function activeTable(): Readonly<Record<MessageKey, string>> {
    return LOCALE_TABLES[currentLocale];
}

/** Look up a localized client message and interpolate `{param}` placeholders. */
export function t(key: MessageKey, params?: Readonly<Record<string, string | number>>): string {
    const template = activeTable()[key] ?? key;
    if (!params) return template;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, name: string) =>
        params[name] !== undefined ? String(params[name]) : `{${name}}`
    );
}

/** Map room gamemode ids to localized display names (FFA / 3v3 / Sandbox). */
export function modeLabel(gamemode: string, fallback?: string): string {
    switch (gamemode) {
        case "expedition/fields": return t("mode.expedition");
        case "expedition/wastes": return t("mode.wastes");
        case "expedition/ruins": return t("mode.ruins");
        case "expedition/citadel": return t("mode.citadel");
        case "ffa":
            return t("mode.ffa");
        case "ffa-novice":
            return t("mode.ffaNovice");
        case "3v3":
        case "teams":
            return t("mode.3v3");
        case "sandbox":
            return t("mode.sandbox");
        default:
            return fallback || gamemode;
    }
}

function resolveLoadoutErrorKey(
    error: WireLoadoutError,
    table: Readonly<Record<MessageKey, string>>
): MessageKey {
    if (
        error.code === "STATS_SUM_INVALID" &&
        typeof error.params.remaining === "number" &&
        error.params.remaining > 0
    ) {
        return "loadout.error.STATS_UNALLOCATED";
    }
    const specificKey = `loadout.error.${error.code}` as MessageKey;
    return specificKey in table ? specificKey : "loadout.error.UNKNOWN";
}

/** The limits of the Novice FFA room in words. The server sends its refusal without them. */
export function noviceLimits(): { level: number; rarity: string; over: string } {
    const { noviceLevel, noviceRarity } = ECONOMY.power;
    return { level: noviceLevel, rarity: localizeText(RARITIES[noviceRarity].name), over: localizeText(RARITIES[noviceRarity + 1].name) };
}

/** Format a structured server/shared loadout error into a localized user-facing string. */
export function formatLoadoutError(error: WireLoadoutError): string {
    if (error.code === "MISSING_BARREL" || error.code === "MISSING_UNIT") {
        return t("loadout.rejectedPrefix", { reason: formatValidationError(error) });
    }
    const table = activeTable();
    const params: Record<string, string | number> = { ...noviceLimits(), ...error.params, code: error.code };
    if (error.weaponIndex !== undefined) {
        params.weaponSlot = error.weaponIndex + 1;
    }
    if (error.otherWeaponIndex !== undefined) {
        params.otherWeaponSlot = error.otherWeaponIndex + 1;
    }
    if (error.statIndex !== undefined) {
        params.statSlot = error.statIndex + 1;
        const statKey = `stat.${error.statIndex}` as MessageKey;
        params.statName = table[statKey] ?? String(error.statIndex + 1);
    }

    const key = resolveLoadoutErrorKey(error, table);
    const reason = t(key, params);
    return t("loadout.rejectedPrefix", { reason });
}

/** Format a single structured validation error without the spawn-rejection prefix. */
export function formatValidationError(error: WireLoadoutError): string {
    const table = activeTable();
    const params: Record<string, string | number> = { ...error.params, code: error.code };
    if (error.code === "MISSING_UNIT") params.core = localizeText(CORE_BY_ID[params.core as CoreId].name);
    if (error.code === "MISSING_BARREL") {
        params.kind = localizeText(WEAPON_BY_ID[params.kind as WeaponId].name);
        params.rarity = localizeText(RARITIES[Number(params.rarity)].name);
    }
    if (error.weaponIndex !== undefined) params.weaponSlot = error.weaponIndex + 1;
    if (error.otherWeaponIndex !== undefined) params.otherWeaponSlot = error.otherWeaponIndex + 1;
    if (error.statIndex !== undefined) {
        params.statSlot = error.statIndex + 1;
        const statKey = `stat.${error.statIndex}` as MessageKey;
        params.statName = table[statKey] ?? String(error.statIndex + 1);
    }
    const key = resolveLoadoutErrorKey(error, table);
    return t(key, params);
}

function asInt(val: unknown, fallback = 0): number {
    return typeof val === "number" && Number.isFinite(val) ? Math.round(val) : fallback;
}

function asNum(val: unknown, fallback = 0): number {
    return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

/**
 * Format structured server Notification packets (identified by `id` + JSON payload) via i18n.
 * Returns null if `id` is unknown or payload is not structured JSON (allowing raw text passthrough).
 */
export function formatServerNotification(id: string, rawText: string): string | null {
    if (!id) return null;
    let payload: Record<string, unknown>;
    try {
        const parsed = JSON.parse(rawText);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
        payload = parsed as Record<string, unknown>;
    } catch {
        return null;
    }

    switch (id) {
        case SERVER_NOTIFICATION_IDS.KILL: {
            const victim = typeof payload.victim === "string" ? payload.victim.trim() : "";
            return victim ? t("notify.kill", { victim }) : t("notify.killUnnamed");
        }
        case SERVER_NOTIFICATION_IDS.MATCH_KILL: {
            const killer =
                typeof payload.killer === "string" && payload.killer.trim()
                    ? payload.killer.trim()
                    : t("hud.unnamed");
            const victim =
                typeof payload.victim === "string" && payload.victim.trim()
                    ? payload.victim.trim()
                    : t("hud.unnamed");
            return t("notify.matchKill", { killer, victim });
        }
        case SERVER_NOTIFICATION_IDS.AFK_KICK:
            return t("net.afkKicked");
        case SERVER_NOTIFICATION_IDS.GODMODE_TOGGLE:
        case SERVER_NOTIFICATION_IDS.SANDBOX_GOD:
            return payload.enabled ? t("notify.godmodeOn") : t("notify.godmodeOff");
        case SERVER_NOTIFICATION_IDS.SANDBOX_NOCD:
            return payload.enabled ? t("notify.sandboxNocdOn") : t("notify.sandboxNocdOff");
        case SERVER_NOTIFICATION_IDS.SANDBOX_CLEAR:
            return payload.ok ? t("notify.sandboxClearOk") : t("notify.sandboxClearNotAlive");
        case SERVER_NOTIFICATION_IDS.SANDBOX_SHAPES: {
            const action = typeof payload.action === "string" ? payload.action : "";
            if (action === "cleared") {
                return t("notify.sandboxShapesCleared", { removed: asInt(payload.removed) });
            }
            if (action === "spawned") {
                return t("notify.sandboxShapesSpawned", {
                    spawned: asInt(payload.spawned),
                    total: asInt(payload.total),
                    max: asInt(payload.max, 200),
                });
            }
            if (action === "full") {
                return t("notify.sandboxShapesFull", { max: asInt(payload.max, 200) });
            }
            if (action === "invalid_count") {
                return t("notify.sandboxShapesInvalidCount");
            }
            return t("notify.sandboxShapesUsage");
        }
        case SERVER_NOTIFICATION_IDS.SANDBOX_STATS: {
            if (payload.ok) {
                return t("notify.sandboxStatsOk", {
                    stats: typeof payload.stats === "string" ? payload.stats : "",
                });
            }
            const reason = typeof payload.reason === "string" ? payload.reason : "";
            if (reason === "usage") return t("notify.sandboxStatsUsage");
            if (reason === "invalid_format") return t("notify.sandboxStatsInvalidFormat");
            if (reason === "no_loadout") return t("notify.sandboxStatsNoLoadout");
            if (reason === "sum_invalid") {
                return t("notify.sandboxStatsSumInvalid", {
                    expected: asInt(payload.expected, 33),
                    sum: asInt(payload.sum),
                });
            }
            if (reason === "exceeds_cap") {
                const statIdx = asInt(payload.statIndex, 0);
                const statKey = `stat.${statIdx}` as MessageKey;
                const statName = activeTable()[statKey] ?? String(statIdx + 1);
                const coreId = typeof payload.core === "string" ? (payload.core as CoreId) : undefined;
                const coreDef = coreId ? CORE_BY_ID[coreId] : undefined;
                const coreName = coreDef ? localizeText(coreDef.name) : String(payload.core ?? "");
                return t("notify.sandboxStatsExceedsCap", {
                    statName,
                    core: coreName,
                    cap: asInt(payload.cap),
                    value: asInt(payload.value),
                });
            }
            return t("notify.sandboxStatsInvalid", {
                code: typeof payload.code === "string" ? payload.code : "INVALID",
            });
        }
        case SERVER_NOTIFICATION_IDS.SANDBOX_RESPAWN: {
            if (payload.ok) {
                return t("notify.sandboxRespawnOk", { x: asInt(payload.x), y: asInt(payload.y) });
            }
            const reason = typeof payload.reason === "string" ? payload.reason : "";
            if (reason === "already_alive") return t("notify.sandboxRespawnAlreadyAlive");
            if (reason === "no_death_pos") return t("notify.sandboxRespawnNoDeathPos");
            return t("notify.sandboxRespawnFailed");
        }
        case SERVER_NOTIFICATION_IDS.SANDBOX_DUMMY: {
            const action = typeof payload.action === "string" ? payload.action : "";
            if (action === "cleared") {
                return t("notify.sandboxDummyCleared", { removed: asInt(payload.removed) });
            }
            if (action === "invalid_hp") {
                return t("notify.sandboxDummyInvalidHp", {
                    min: asNum(payload.min, 0.1),
                    max: asNum(payload.max, 20),
                });
            }
            if (action === "invalid_dp") {
                return t("notify.sandboxDummyInvalidDp", {
                    min: asInt(payload.min, 0),
                    max: asInt(payload.max, 400),
                });
            }
            if (action === "invalid_move") return t("notify.sandboxDummyInvalidMove");
            if (action === "invalid_fx") return t("notify.sandboxDummyInvalidFx");
            if (action === "spawned") {
                const moveRaw = typeof payload.move === "string" ? payload.move : "static";
                const moveLabel =
                    moveRaw === "strafe"
                        ? t("sandbox.dummyMoveStrafe")
                        : moveRaw === "orbit"
                          ? t("sandbox.dummyMoveOrbit")
                          : t("sandbox.dummyMoveStatic");
                const fxLabel = payload.fx ? t("sandbox.dummyFxOn") : t("sandbox.dummyFxOff");
                return t("notify.sandboxDummySpawned", {
                    hp: asInt(payload.hp),
                    dp: asInt(payload.dp),
                    move: moveLabel,
                    fx: fxLabel,
                    total: asInt(payload.total),
                    max: asInt(payload.max, 8),
                });
            }
            return null;
        }
        case SERVER_NOTIFICATION_IDS.SANDBOX_METER: {
            if (!payload.ok) return t("notify.sandboxMeterUsage");
            return payload.enabled ? t("notify.sandboxMeterOn") : t("notify.sandboxMeterOff");
        }
        case SERVER_NOTIFICATION_IDS.ARENA_CLOSED:
            return t("notify.arenaClosed");
        case SERVER_NOTIFICATION_IDS.CANT_CLAIM:
            return t("notify.cantClaim");
        case SERVER_NOTIFICATION_IDS.SURRENDER_CONTROL:
            return t("notify.surrenderControl");
        case SERVER_NOTIFICATION_IDS.ROOM_NOT_FOUND:
            return t("net.roomNotFound");
        case SERVER_NOTIFICATION_IDS.SANDBOX_ONLY:
            return t("notify.sandboxOnly");
        case SERVER_NOTIFICATION_IDS.CHAT_RATE_LIMIT:
            return t("notify.chatRateLimit");
        case SERVER_NOTIFICATION_IDS.CHAT_MUTED:
            return t("notify.chatMuted", { minutes: asNum(payload.minutes) });
        case SERVER_NOTIFICATION_IDS.CHAT_MUTE_RESULT: {
            const name = typeof payload.name === "string" && payload.name ? payload.name : t("hud.unnamed");
            if (payload.result === "muted") return t("notify.mute", { name, minutes: asNum(payload.minutes) });
            if (payload.result === "unmuted") return t("notify.unmute", { name });
            return t(payload.result === "missing" ? "notify.muteMissing" : "notify.muteUsage");
        }
        case SERVER_NOTIFICATION_IDS.SANDBOX_RATE_LIMIT: {
            const limit =
                typeof payload.limit === "number" && Number.isFinite(payload.limit) && payload.limit > 0
                    ? Math.floor(payload.limit)
                    : 5;
            return t("notify.sandboxRateLimit", { limit });
        }
        case SERVER_NOTIFICATION_IDS.ROOM_FULL: {
            const mode =
                typeof payload.gamemode === "string" && payload.gamemode
                    ? modeLabel(payload.gamemode)
                    : t("mode.ffa");
            const max =
                typeof payload.maxPlayers === "number" && Number.isFinite(payload.maxPlayers) && payload.maxPlayers > 0
                    ? Math.floor(payload.maxPlayers)
                    : 0;
            return max > 0 ? t("net.roomFull", { mode, max }) : t("net.roomFullGeneric", { mode });
        }
        default:
            return null;
    }
}

/** Parse a raw JSON WireLoadoutError string sent by the server and format it for display. */
export function parseAndFormatLoadoutError(rawJson: string): string {
    try {
        const parsed = JSON.parse(rawJson) as Partial<WireLoadoutError>;
        if (parsed && typeof parsed.code === "string") {
            return formatLoadoutError({
                code: parsed.code,
                weaponIndex: typeof parsed.weaponIndex === "number" ? parsed.weaponIndex : undefined,
                otherWeaponIndex: typeof parsed.otherWeaponIndex === "number" ? parsed.otherWeaponIndex : undefined,
                statIndex: typeof parsed.statIndex === "number" ? parsed.statIndex : undefined,
                params: parsed.params && typeof parsed.params === "object" ? parsed.params : {},
            });
        }
    } catch {
        // Fall through to generic unknown error
    }
    return formatLoadoutError({ code: "UNKNOWN", params: {} });
}
