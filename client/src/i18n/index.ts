import {
    CORE_BY_ID,
    RARITIES, WEAPON_BY_ID, type WeaponId,
    SERVER_NOTIFICATION_IDS,
    formatAlloyAmount,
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
    const [, kind, rarity, look] = /^mob:(\w+):(\d)(?::(\w*)|$)/.exec(name) ?? [];
    if (kind === "shell") {
        const source =
            look === "windblade"
                ? "windvane"
                : look === "railbolt"
                  ? "railgunner"
                  : look === "signal"
                    ? "herald"
                    : look === "acidshot"
                      ? "antqueen"
                      : look === "acidglob"
                        ? "acidant"
                        : look === "leafshield" || look === "leafshard"
                          ? "leafcutter"
                          : look === "bandage"
                            ? "mummy"
                            : look === "sundisk"
                              ? "pharaoh"
                              : undefined;
        if (source) return formatMobName(source, Number(rarity));
    }
    if (kind === "stone" && look === "acidglob") {
        return formatMobName("antqueen", Number(rarity));
    }
    return kind && kind in EXPEDITION.species ? formatMobName(kind as Species, Number(rarity)) : name;
}

/** A chance in percent, with decimals only where they say something: 80%, 3.5%, 0.12%. */
/** A number that has to fit on a cell: 9999, then 3.1万 or 31k. */
export function formatCount(count: number, combat = false): string {
    if (count < 10_000) return String(count);
    if (combat) return count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : `${(count / 1e3).toFixed(1)}k`;
    const zh = getCatalogLocale() === "zh";
    const units: [number, string][] = zh ? [[1e8, "亿"], [1e4, "万"]] : [[1e6, "m"], [1e3, "k"]];
    const [size, unit] = units.find(([size]) => count >= size)!;
    const value = count / size;
    // Cut, not rounded, so that it never claims more than there is
    return `${value < 100 && (zh || value < 10) ? Math.floor(value * 10) / 10 : Math.floor(value)}${unit}`;
}

export function formatCombat(n: number, digits = 1): string {
    return n >= 10_000 ? formatCount(n, true) : n.toFixed(digits).replace(/\.0+$/, "");
}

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

/** True when the Chinese message dictionary is populated in memory (synchronous in Node tests, lazy in browser builds). */
export function isZhLocaleReady(): boolean {
    return Object.prototype.hasOwnProperty.call(zhCN, "app.loading");
}

/** Hydrates the lazy-loaded Chinese dictionary chunk and refreshes active `zh-CN` UI listeners. */
export function registerZhLocale(table: Readonly<Record<string, string>>): void {
    if (isZhLocaleReady()) return;
    Object.assign(zhCN as unknown as Record<string, string>, table);
    if (currentLocale === "zh-CN") {
        for (const fn of localeListeners) fn(currentLocale);
    }
}

/** True when `key` is defined in the active i18n message table. */
export function hasMessage(key: string): key is MessageKey {
    return Object.prototype.hasOwnProperty.call(activeTable(), key) || Object.prototype.hasOwnProperty.call(en, key);
}

/** Look up a localized client message and interpolate `{param}` placeholders. */
export function t(key: MessageKey, params?: Readonly<Record<string, string | number>>): string {
    const template = activeTable()[key] ?? en[key] ?? key;
    if (!params) return template;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, name: string) =>
        params[name] !== undefined ? String(params[name]) : `{${name}}`
    );
}

export function modeLabel(gamemode: string, fallback?: string): string {
    if (gamemode === "sandbox") return t("mode.sandbox");
    if (gamemode === "expedition/fields") return t("mode.expedition");
    const zone = EXPEDITION.enabled.find(id => gamemode === `expedition/${id}`);
    return zone ? t(`mode.${zone}`) : fallback || gamemode;
}

function resolveLoadoutErrorKey(error: WireLoadoutError, table: Readonly<Record<MessageKey, string>>): MessageKey {
    const specificKey = `loadout.error.${error.code}` as MessageKey;
    return specificKey in table || specificKey in en ? specificKey : "loadout.error.UNKNOWN";
}

/** Format a structured server/shared loadout error into a localized user-facing string. */
export function formatLoadoutError(error: WireLoadoutError): string {
    if (error.code === "MISSING_BARREL" || error.code === "MISSING_UNIT") {
        return t("loadout.rejectedPrefix", { reason: formatValidationError(error) });
    }
    const table = activeTable();
    const params: Record<string, string | number> = { ...error.params, code: error.code };
    if (error.weaponIndex !== undefined) {
        params.weaponSlot = error.weaponIndex + 1;
    }
    if (error.otherWeaponIndex !== undefined) {
        params.otherWeaponSlot = error.otherWeaponIndex + 1;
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
    const key = resolveLoadoutErrorKey(error, table);
    return t(key, params);
}

function asInt(val: unknown, fallback = 0): number {
    return typeof val === "number" && Number.isFinite(val) ? Math.round(val) : fallback;
}

function asNum(val: unknown, fallback = 0): number {
    return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function formatGiveUsageLine(kind: unknown): string | null {
    switch (kind) {
        case "weapon": return t("notify.giveLineWeapon");
        case "case_weapon": return t("notify.giveLineCaseWeapon");
        case "random_weapon": return t("notify.giveLineRandomWeapon");
        case "core": return t("notify.giveLineCore");
        case "random_core": return t("notify.giveLineRandomCore");
        case "alloy": return t("notify.giveLineAlloy");
        case "essence": return t("notify.giveLineEssence");
        default: return null;
    }
}

function formatGiveSuggestion(entry: unknown): string {
    if (!entry || typeof entry !== "object") return String(entry ?? "");
    const e = entry as { t?: unknown; id?: unknown };
    const id = String(e.id ?? "");
    if (e.t === "w") {
        const w = WEAPON_BY_ID[id as WeaponId];
        return w ? localizeText(w.name) : id;
    }
    if (e.t === "c") {
        const c = CORE_BY_ID[id as CoreId];
        return c ? localizeText(c.name) : id;
    }
    if (e.t === "k") {
        if (id === "alloy") return t("notify.giveKeyAlloy");
        if (id === "essence") return t("notify.giveKeyEssence");
        if (id === "random_weapon") return t("notify.giveKeyRandomWeapon");
        if (id === "random_core") return t("notify.giveKeyRandomCore");
    }
    return id;
}

function formatGiveItems(rawItems: unknown, rawMore: unknown): string {
    const list = Array.isArray(rawItems) ? rawItems : [];
    const comma = t("notify.giveComma");
    const parts = list.map((raw) => {
        if (!raw || typeof raw !== "object") return "";
        const item = raw as Record<string, unknown>;
        if (item.t === "b") {
            return t("notify.giveBarrelItem", {
                barrel: formatBarrelName(item.kind as WeaponId, asInt(item.rarity)),
                count: formatAlloyAmount(asInt(item.count)),
            });
        }
        if (item.t === "a") {
            return t("notify.giveAlloy", { amount: formatAlloyAmount(asInt(item.amount)) });
        }
        if (item.t === "e") {
            return t("notify.giveEssence", { amount: formatAlloyAmount(asInt(item.amount)) });
        }
        if (item.t === "c") {
            const coreId = String(item.core ?? "") as CoreId;
            const coreDef = CORE_BY_ID[coreId];
            const coreName = coreDef ? localizeText(coreDef.name) : coreId;
            const count = asInt(item.count, 1);
            const details: string[] = [];
            if (item.unlocked) details.push(t("notify.giveCoreUnlocked"));
            const hasTemper = typeof item.temperTo === "number" && Number.isFinite(item.temperTo);
            if (hasTemper) details.push(t("notify.giveCoreTemper", { level: asInt(item.temperTo) }));
            const alloy = asInt(item.alloy);
            const essence = asInt(item.essence);
            if (alloy > 0) {
                details.push(t(hasTemper ? "notify.giveCoreTemperOverflowAlloy" : "notify.giveCoreOverflowAlloy", {
                    amount: formatAlloyAmount(alloy),
                }));
            }
            if (essence > 0) {
                details.push(t(hasTemper ? "notify.giveCoreTemperOverflowEssence" : "notify.giveCoreOverflowEssence", {
                    amount: formatAlloyAmount(essence),
                }));
            }
            const detail = details.join(comma);
            return count > 1
                ? t("notify.giveCoreItemCount", { core: coreName, count: formatAlloyAmount(count), detail })
                : t("notify.giveCoreItem", { core: coreName, detail });
        }
        return "";
    }).filter(Boolean);
    const joined = parts.join(comma);
    const more = asInt(rawMore);
    return more > 0 ? t("notify.giveMore", { items: joined, more: formatAlloyAmount(more) }) : joined;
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
        case SERVER_NOTIFICATION_IDS.FIRSTFORGE_LOCKED:
            return t("map.firstForgeRequirement");
        case SERVER_NOTIFICATION_IDS.INSIDE_ONLY: {
            const zone = typeof payload.zone === "string" ? payload.zone : "";
            if (zone === "anthill") return t("notify.insideOnlyAnthill");
            if (zone === "pyramid") return t("notify.insideOnlyPyramid");
            return t("map.insideOnly");
        }
        case SERVER_NOTIFICATION_IDS.MAZE_SHIFT: {
            const minutes = typeof payload.minutes === "number" && Number.isFinite(payload.minutes) ? Math.round(payload.minutes) : 0;
            if (minutes <= 0) return t("notify.mazeShiftNow");
            if (minutes === 5) return t("notify.mazeShift5");
            if (minutes === 1) return t("notify.mazeShift1");
            return t("notify.mazeShiftMin", { minutes });
        }
        case SERVER_NOTIFICATION_IDS.KILL: {
            const victim = typeof payload.victim === "string" ? payload.victim.trim() : "";
            return victim ? t("notify.kill", { victim }) : t("notify.killUnnamed");
        }
        case SERVER_NOTIFICATION_IDS.BEACON_USED: {
            const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : t("hud.unnamed");
            return t("notify.beaconUsed", { name });
        }
        case SERVER_NOTIFICATION_IDS.BOUNTY: {
            const victim = String(payload.victim || t("hud.unnamed")), count = asInt(payload.count);
            return t(count ? "notify.bounty" : payload.repeat ? "notify.bountyRepeat" : "notify.bountyNone", { victim, count, tier: asInt(payload.tier) });
        }
        case SERVER_NOTIFICATION_IDS.SANDBOX_ADMIN:
            return t("net.sandboxAdmin");
        case SERVER_NOTIFICATION_IDS.UPDATE_PENDING:
            return t("notify.updatePending");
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
            if (action === "invalid_rarity") return t("notify.sandboxDummyInvalidRarity");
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
                    rarity: localizeText((RARITIES[asInt(payload.rarity, 6)] ?? RARITIES[6]).name),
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
        case SERVER_NOTIFICATION_IDS.GIVE_RESULT: {
            const { result } = payload as { result?: string };
            const name = String(payload.name ?? ""), text = String(payload.text ?? "");
            switch (result) {
                case "given": return t("notify.giveDone", { name, items: formatGiveItems(payload.items, payload.more) });
                case "received": return t("notify.giveReceived", { items: formatGiveItems(payload.items, payload.more) });
                case "missing": return t("notify.giveMissing", {
                    name,
                    names: (Array.isArray(payload.names) ? payload.names as string[] : []).join(t("notify.giveComma")),
                });
                case "several": {
                    const players = Array.isArray(payload.players)
                        ? payload.players as { id: number; name: string; distance: number }[]
                        : [];
                    return t("notify.giveSeveral", {
                        name,
                        count: players.length,
                        players: players.map(p => t("notify.givePlayer", p)).join(t("notify.giveComma")),
                    });
                }
                case "item": {
                    const similar = Array.isArray(payload.similar)
                        ? payload.similar.map(formatGiveSuggestion).filter(Boolean)
                        : [];
                    return similar.length > 0
                        ? t("notify.giveItemSimilar", { text, names: similar.join(t("notify.giveComma")) })
                        : t("notify.giveItem", { text });
                }
                case "random_category": return t("notify.giveRandomCategory", { text });
                case "rarity": return t("notify.giveRarity", { text });
                case "case_super": {
                    const w = WEAPON_BY_ID[String(payload.kind ?? "") as WeaponId];
                    return t("notify.giveCaseSuper", { weapon: w ? localizeText(w.name) : String(payload.kind ?? ""), text });
                }
                case "count": return t("notify.giveCount", { text, max: formatAlloyAmount(asInt(payload.max, 100)) });
                case "extra": {
                    const usage = formatGiveUsageLine(payload.kind);
                    return usage ? t("notify.giveExtraLine", { usage }) : t("notify.giveExtra");
                }
                case "overflow": return t("notify.giveOverflow");
                case "failed": return t("notify.giveFailed");
                default: {
                    const usage = formatGiveUsageLine(payload.kind);
                    return usage ? t("notify.giveUsageLine", { usage }) : t("notify.giveUsage");
                }
            }
        }
        case SERVER_NOTIFICATION_IDS.COMMAND_ERROR: {
            const cmd = String(payload.cmd ?? "");
            if (payload.reason === "denied") return t("notify.cmdDenied", { cmd });
            const similar = Array.isArray(payload.similar)
                ? payload.similar.map(String).filter(Boolean)
                : [];
            return similar.length > 0
                ? t("notify.cmdUnknownSimilar", { cmd, commands: similar.join(t("notify.giveComma")) })
                : t("notify.cmdUnknown", { cmd });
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
                    : t("mode.expedition");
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
