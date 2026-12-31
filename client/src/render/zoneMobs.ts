import type { Species } from "../../../shared/src/catalog/expedition";
import type { BodyColors, MobBody } from "./mobParts";

export type ZoneMobBuilder = (action: string, color: number) => MobBody;

/** Lazy-loaded expedition mob artwork supplied by `zones.<hash>.js`. */
export interface ZoneMobArt {
    readonly builders: Readonly<Partial<Record<Species, ZoneMobBuilder>>>;
    readonly looks: Readonly<Partial<Record<Species, readonly string[]>>>;
    readonly rounds: Readonly<Record<string, () => MobBody>>;
    readonly drawAnthillUnderlay: (
        ctx: CanvasRenderingContext2D,
        kind: string,
        action: string,
        key: number,
        x: number,
        y: number,
        size: number,
        border: number,
        now: number,
        colors: BodyColors,
        calm: boolean
    ) => void;
    readonly drawAnthillStaticUnderlay: (
        ctx: CanvasRenderingContext2D,
        kind: string,
        border: number,
        colors: BodyColors
    ) => void;
    readonly drawAntEggCracks: (
        ctx: CanvasRenderingContext2D,
        action: string,
        progress: number,
        border: number,
        colors: BodyColors,
        now: number,
        calm: boolean
    ) => void;
    readonly drawPyramidMobState: (
        ctx: CanvasRenderingContext2D,
        entityKey: number,
        kind: string,
        action: string,
        rarity: number,
        border: number,
        now: number,
        calm: boolean,
        overrideFrac?: number
    ) => void;
    readonly frozenIceTrail: (length: number, width: number) => MobBody;
    readonly drawStormCharge: (
        ctx: CanvasRenderingContext2D,
        kind: "rodder" | "capacitor",
        charge: number,
        border: number,
        calm: boolean,
        now: number
    ) => void;
    readonly drawStormDizzy: (
        ctx: CanvasRenderingContext2D,
        border: number,
        now: number,
        colors: BodyColors,
        calm: boolean
    ) => void;
    readonly forgeSlab?: () => MobBody;
    readonly forgeSlagTrail?: (length: number, width: number) => MobBody;
    readonly forgePourTrail?: (length: number, width: number) => MobBody;
    readonly drawPitWarning?: (
        ctx: CanvasRenderingContext2D,
        name: string,
        length: number,
        age: number,
        colors: BodyColors,
        now?: number,
        calm?: boolean,
        frozen?: boolean,
        forge?: boolean,
        anthill?: boolean,
        pyramid?: boolean,
        scale?: number
    ) => void;
}

const ANTHILL_KINDS: ReadonlySet<string> = new Set([
    "workerant",
    "soldierant",
    "antegg",
    "acidant",
    "leafcutter",
    "nesthole",
    "antqueen",
]);

const ANTHILL_LEGGED: ReadonlySet<string> = new Set([
    "workerant",
    "soldierant",
    "acidant",
    "leafcutter",
    "antqueen",
]);

const PYRAMID_KINDS: ReadonlySet<string> = new Set([
    "scarab",
    "mummy",
    "sarcophagus",
    "obelisk",
    "jackal",
    "sandglass",
    "pharaoh",
]);

let registered: ZoneMobArt | null = null;
let revision = 0;

/** Registers expedition mob artwork once `zones.<hash>.js` has loaded. */
export function registerZoneMobs(art: ZoneMobArt): void {
    registered = art;
    revision++;
}

/** Clears registered zone mob artwork (for isolated unit tests). */
export function clearZoneMobsForTest(): void {
    if (registered === null) return;
    registered = null;
    revision++;
}

/** Monotonic counter incremented whenever zone mob artwork becomes available or resets. */
export function zoneMobsRevision(): number {
    return revision;
}

export function hasZoneMobs(): boolean {
    return registered !== null;
}

export function zoneMobBuilder(kind: Species): ZoneMobBuilder | undefined {
    return registered?.builders[kind];
}

export function zoneMobLooks(kind: Species): readonly string[] | undefined {
    return registered?.looks[kind];
}

export function zoneMobRound(action: string): (() => MobBody) | undefined {
    return registered && Object.prototype.hasOwnProperty.call(registered.rounds, action)
        ? registered.rounds[action]
        : undefined;
}

export function isAnthillKind(kind: string): boolean {
    return ANTHILL_KINDS.has(kind);
}

export function isAnthillLegged(kind: string): boolean {
    return ANTHILL_LEGGED.has(kind);
}

export function isPyramidMob(kind: string): boolean {
    return PYRAMID_KINDS.has(kind);
}

export function drawZoneAnthillUnderlay(
    ctx: CanvasRenderingContext2D,
    kind: string,
    action: string,
    key: number,
    x: number,
    y: number,
    size: number,
    border: number,
    now: number,
    colors: BodyColors,
    calm: boolean
): void {
    registered?.drawAnthillUnderlay(ctx, kind, action, key, x, y, size, border, now, colors, calm);
}

export function drawZoneAnthillStaticUnderlay(
    ctx: CanvasRenderingContext2D,
    kind: string,
    border: number,
    colors: BodyColors
): void {
    registered?.drawAnthillStaticUnderlay(ctx, kind, border, colors);
}

export function drawZoneAntEggCracks(
    ctx: CanvasRenderingContext2D,
    action: string,
    progress: number,
    border: number,
    colors: BodyColors,
    now: number,
    calm: boolean
): void {
    registered?.drawAntEggCracks(ctx, action, progress, border, colors, now, calm);
}

export function drawZonePyramidMobState(
    ctx: CanvasRenderingContext2D,
    entityKey: number,
    kind: string,
    action: string,
    rarity: number,
    border: number,
    now: number,
    calm: boolean,
    overrideFrac?: number
): void {
    registered?.drawPyramidMobState(ctx, entityKey, kind, action, rarity, border, now, calm, overrideFrac);
}

export function zoneFrozenIceTrail(length: number, width: number): MobBody | null {
    return registered ? registered.frozenIceTrail(length, width) : null;
}

export function drawZoneStormCharge(
    ctx: CanvasRenderingContext2D,
    kind: "rodder" | "capacitor",
    charge: number,
    border: number,
    calm: boolean,
    now: number
): void {
    registered?.drawStormCharge(ctx, kind, charge, border, calm, now);
}

export function drawZoneStormDizzy(
    ctx: CanvasRenderingContext2D,
    border: number,
    now: number,
    colors: BodyColors,
    calm: boolean
): boolean {
    if (!registered) return false;
    registered.drawStormDizzy(ctx, border, now, colors, calm);
    return true;
}

export function zoneForgeSlab(): MobBody | null {
    return registered?.forgeSlab ? registered.forgeSlab() : null;
}

export function zoneForgeSlagTrail(length: number, width: number): MobBody | null {
    return registered?.forgeSlagTrail ? registered.forgeSlagTrail(length, width) : null;
}

export function zoneForgePourTrail(length: number, width: number): MobBody | null {
    return registered?.forgePourTrail ? registered.forgePourTrail(length, width) : null;
}

/**
 * Draws an expedition ground warning telegraph using `zones.<hash>.js` once loaded,
 * falling back to a simple flat red outline footprint while the chunk is still loading.
 */
export function drawZonePitWarning(
    ctx: CanvasRenderingContext2D,
    name: string,
    length: number,
    age: number,
    colors: BodyColors,
    now = 0,
    calm = false,
    frozen = false,
    forge = false,
    anthill = false,
    pyramid = false,
    scale = 0.38
): void {
    if (registered?.drawPitWarning) {
        registered.drawPitWarning(ctx, name, length, age, colors, now, calm, frozen, forge, anthill, pyramid, scale);
        return;
    }
    const [, , kind, widthStr] = name.split(":");
    const width = Number(widthStr);
    if (kind === "lane" || kind === "dash" || kind === "spear" || kind === "shadow") {
        if (!(width > 0) || !(length > 0)) return;
        ctx.fillStyle = "rgba(241, 78, 84, 0.22)";
        ctx.fillRect(0, -width / 2, length, width);
        ctx.strokeStyle = "#f14e54";
        ctx.lineWidth = 3;
        ctx.strokeRect(0, -width / 2, length, width);
    } else if (kind === "circle" || kind === "ring" || kind === "bash" || kind === "wave" || kind === "net" || kind === "band") {
        if (!(length > 0)) return;
        ctx.beginPath();
        ctx.arc(0, 0, length, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(241, 78, 84, 0.2)";
        ctx.fill();
        ctx.strokeStyle = "#f14e54";
        ctx.lineWidth = 3;
        ctx.stroke();
    }
}
