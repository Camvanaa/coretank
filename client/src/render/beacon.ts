import type { BeaconState, SquadUpdate } from "../../../shared/src/expedition";
import type { ClientEntity } from "../protocol/state";

export const BEACON_CIRCLE_COLOR = "#d9a21b";
export const BEACON_CIRCLE_ALPHA = 0.55;
export const BEACON_CIRCLE_WIDTH = 3;
export const BEACON_HOMECOMING_COLOR = 0xffe28a;

const PI2 = Math.PI * 2;
const MATE_MATCH_RADIUS = 320;
const DEFAULT_TANK_RADIUS = 48;
const DASH_PATTERN = [18, 14];
const EMPTY_DASH: number[] = [];

export type MateMarker = Pick<SquadUpdate["markers"][number], "name" | "x" | "y">;
export type EntityPose = Pick<ClientEntity, "key" | "name" | "worldX" | "worldY" | "renderOpacity">;
export type BeaconEntityPose = EntityPose & Partial<Pick<ClientEntity, "renderSize" | "health" | "maxHealth" | "lastDamageMs">>;

export interface BeaconBearerInput {
    id: number;
    x: number;
    y: number;
    radius: number;
    range: number;
    flags: number;
    ready?: number;
}

export interface BeaconAllyInput {
    id: number;
    x: number;
    y: number;
    radius: number;
    health: number;
    lastDamageMs: number;
}

export interface BeaconFrameInput {
    readonly bearers: readonly BeaconBearerInput[];
    readonly allies: readonly BeaconAllyInput[];
    readonly scale: number;
    readonly originX: number;
    readonly originY: number;
    readonly canvasW: number;
    readonly canvasH: number;
    readonly now: number;
    readonly reducedMotion: boolean;
    readonly lowQuality: boolean;
    readonly dark: boolean;
}

export interface BeaconArtImpl {
    drawField(ctx: CanvasRenderingContext2D, frame: BeaconFrameInput): void;
    drawMarks(ctx: CanvasRenderingContext2D): boolean;
    drawHomecoming(
        ctx: CanvasRenderingContext2D,
        sx: number,
        sy: number,
        radiusPx: number,
        scale: number,
        t: number,
        reducedMotion: boolean
    ): void;
    reset(): void;
}

export interface BeaconSquadInput {
    readonly active: boolean;
    readonly beacon?: BeaconState;
    readonly markers: readonly SquadUpdate["markers"][number][];
}

let makeBeaconArt: (() => BeaconArtImpl) | null = null;

/** Registers the full Beacon talent visual renderer once `zones.<hash>.js` has loaded. */
export function registerBeaconArt(factory: () => BeaconArtImpl): void {
    makeBeaconArt = factory;
}

/** Clears the registered Beacon art factory (for isolated unit tests). */
export function clearBeaconArtForTest(): void {
    makeBeaconArt = null;
}

function findMateEntity(
    mate: MateMarker,
    roots: readonly BeaconEntityPose[],
    selfPlayerKey: number,
    includeFading = false
): BeaconEntityPose | null {
    let best: BeaconEntityPose | null = null;
    let bestDist = MATE_MATCH_RADIUS;
    for (let i = 0; i < roots.length; i++) {
        const r = roots[i];
        if (r.key === selfPlayerKey || (!includeFading && r.renderOpacity <= 0.02) || r.name !== mate.name || r.name.startsWith("mob:")) continue;
        const d = Math.hypot(r.worldX - mate.x, r.worldY - mate.y);
        if (d < bestDist) {
            bestDist = d;
            best = r;
        }
    }
    return best;
}

/** Uses the visible entity's drawn position so the range circle moves smoothly without marker jitter. */
export function resolveMateBeaconPos(
    mate: MateMarker,
    roots: readonly EntityPose[],
    selfPlayerKey: number,
    out?: { x: number; y: number }
): { x: number; y: number } {
    const best = findMateEntity(mate, roots, selfPlayerKey);
    const bestX = best ? best.worldX : mate.x;
    const bestY = best ? best.worldY : mate.y;
    if (out) {
        out.x = bestX;
        out.y = bestY;
        return out;
    }
    return { x: bestX, y: bestY };
}

/** Draws a single flat, static dashed Beacon range circle on the ground (no fill, no animation, no glow). */
export function drawBeaconCircle(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    radiusPx: number,
    scalePx: number
): void {
    if (radiusPx <= 1) return;
    DASH_PATTERN[0] = Math.max(4, 18 * scalePx);
    DASH_PATTERN[1] = Math.max(3, 14 * scalePx);
    ctx.globalAlpha = BEACON_CIRCLE_ALPHA;
    ctx.strokeStyle = BEACON_CIRCLE_COLOR;
    ctx.lineWidth = Math.max(1.5, BEACON_CIRCLE_WIDTH * scalePx);
    ctx.lineCap = "butt";
    ctx.setLineDash(DASH_PATTERN);
    ctx.beginPath();
    ctx.arc(sx, sy, radiusPx, 0, PI2);
    ctx.stroke();
    ctx.setLineDash(EMPTY_DASH);
    ctx.globalAlpha = 1;
}

/** Lightweight `app.<hash>.js` facade that delegates Beacon effects to `zones.<hash>.js` when loaded. */
export class BeaconFieldLayer {
    private impl: BeaconArtImpl | null = null;
    private readonly bearerPool: BeaconBearerInput[] = [];
    private readonly allyPool: BeaconAllyInput[] = [];
    private readonly bearers: BeaconBearerInput[] = [];
    private readonly allies: BeaconAllyInput[] = [];
    private lastScene = "";

    private nextBearer(id: number, x: number, y: number, radius: number, range: number, flags: number, ready?: number): BeaconBearerInput {
        const idx = this.bearers.length;
        let slot = this.bearerPool[idx];
        if (!slot) {
            slot = { id, x, y, radius, range, flags, ready };
            this.bearerPool.push(slot);
        } else {
            slot.id = id;
            slot.x = x;
            slot.y = y;
            slot.radius = radius;
            slot.range = range;
            slot.flags = flags;
            slot.ready = ready;
        }
        this.bearers.push(slot);
        return slot;
    }

    private nextAlly(id: number, x: number, y: number, radius: number, health: number, lastDamageMs: number): BeaconAllyInput {
        const idx = this.allies.length;
        let slot = this.allyPool[idx];
        if (!slot) {
            slot = { id, x, y, radius, health, lastDamageMs };
            this.allyPool.push(slot);
        } else {
            slot.id = id;
            slot.x = x;
            slot.y = y;
            slot.radius = radius;
            slot.health = health;
            slot.lastDamageMs = lastDamageMs;
        }
        this.allies.push(slot);
        return slot;
    }

    public reset(): void {
        this.lastScene = "";
        this.impl?.reset();
    }

    public draw(
        ctx: CanvasRenderingContext2D,
        squad: BeaconSquadInput | null | undefined,
        self: BeaconEntityPose | null,
        selfAlive: boolean,
        selfHasBeaconTalent: boolean,
        selfKey: number,
        roots: readonly BeaconEntityPose[],
        scale: number,
        originX: number,
        originY: number,
        canvasW: number,
        canvasH: number,
        now: number,
        reducedMotion: boolean,
        lowQuality: boolean,
        dark: boolean,
        sceneKey: string
    ): boolean {
        if (!squad || !squad.active) {
            this.reset();
            return false;
        }
        if (sceneKey !== this.lastScene) {
            this.impl?.reset();
            this.lastScene = sceneKey;
        }
        this.bearers.length = 0;
        this.allies.length = 0;

        if (self && selfAlive && self.renderOpacity > 0.02) {
            const selfR = self.renderSize && self.renderSize > 0 ? self.renderSize : DEFAULT_TANK_RADIUS;
            const selfHp = self.maxHealth && self.maxHealth > 0 ? (self.health ?? self.maxHealth) / self.maxHealth : 1;
            this.nextAlly(0, self.worldX, self.worldY, selfR, selfHp, self.lastDamageMs ?? -1e9);
            if (selfHasBeaconTalent && squad.beacon && squad.beacon.range > 0) {
                this.nextBearer(0, self.worldX, self.worldY, selfR, squad.beacon.range, squad.beacon.flags ?? 0, squad.beacon.ready);
            }
        }

        const markers = squad.markers;
        for (let i = 0; i < markers.length; i++) {
            const mate = markers[i];
            if (mate.health <= 0) continue;
            const ent = findMateEntity(mate, roots, selfKey, true);
            if (ent && ent.renderOpacity <= 0.02) continue;
            const mx = ent ? ent.worldX : mate.x;
            const my = ent ? ent.worldY : mate.y;
            const mr = ent && ent.renderSize && ent.renderSize > 0 ? ent.renderSize : DEFAULT_TANK_RADIUS;
            const hp = ent && ent.maxHealth && ent.maxHealth > 0 ? (ent.health ?? ent.maxHealth) / ent.maxHealth : mate.health;
            if (hp <= 0) continue;
            this.nextAlly(mate.id, mx, my, mr, hp, ent?.lastDamageMs ?? -1e9);
            if (mate.beacon && mate.beacon.range > 0) {
                this.nextBearer(mate.id, mx, my, mr, mate.beacon.range, mate.beacon.flags ?? 0, mate.beacon.ready);
            }
        }

        if (this.bearers.length === 0) {
            this.impl?.reset();
            return false;
        }

        if (!this.impl && makeBeaconArt) this.impl = makeBeaconArt();
        if (this.impl) {
            this.impl.drawField(ctx, {
                bearers: this.bearers,
                allies: this.allies,
                scale,
                originX,
                originY,
                canvasW,
                canvasH,
                now,
                reducedMotion,
                lowQuality,
                dark,
            });
            return true;
        }

        let started = false;
        for (let i = 0; i < this.bearers.length; i++) {
            const b = this.bearers[i];
            const sx = b.x * scale + originX;
            const sy = b.y * scale + originY;
            const r = b.range * scale;
            if (sx + r < -8 || sx - r > canvasW + 8 || sy + r < -8 || sy - r > canvasH + 8) continue;
            if (!started) {
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                started = true;
            }
            drawBeaconCircle(ctx, sx, sy, r, scale);
        }
        if (started) ctx.restore();
        return started;
    }

    public drawMarks(ctx: CanvasRenderingContext2D): boolean {
        return this.impl ? this.impl.drawMarks(ctx) : false;
    }

    public drawHomecoming(
        ctx: CanvasRenderingContext2D,
        sx: number,
        sy: number,
        radiusPx: number,
        scale: number,
        t: number,
        reducedMotion: boolean
    ): void {
        if (!this.impl && makeBeaconArt) this.impl = makeBeaconArt();
        if (this.impl) {
            this.impl.drawHomecoming(ctx, sx, sy, radiusPx, scale, t, reducedMotion);
            return;
        }
        const fade = Math.max(0, 1 - t);
        const curR = radiusPx * (reducedMotion ? 1.05 : 0.35 + 1.05 * (1 - (1 - t) * (1 - t)));
        ctx.beginPath();
        ctx.arc(sx, sy, curR, 0, PI2);
        ctx.lineWidth = Math.max(2.5, 9 * scale * fade);
        ctx.strokeStyle = BEACON_CIRCLE_COLOR;
        ctx.globalAlpha = 0.85 * fade;
        ctx.stroke();
        ctx.globalAlpha = 1;
    }
}

/** Draws a compact flat lighthouse mark beside a Homecoming squad mate on the big map and minimap. */
export function drawMapBeaconMark(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
    ready: boolean
): void {
    const s = size * 0.5;
    const fill = ready ? "#ffffff" : "#b2bac4";
    const glow = ready ? "#ffe869" : "#9ba3ae";
    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Flat lighthouse silhouette (base + tapered tower + top cap) with crisp dark outline
    ctx.beginPath();
    ctx.moveTo(-s * 0.62, s * 0.92);
    ctx.lineTo(s * 0.62, s * 0.92);
    ctx.lineTo(s * 0.62, s * 0.62);
    ctx.lineTo(s * 0.44, s * 0.62);
    ctx.lineTo(s * 0.3, -s * 0.25);
    ctx.lineTo(s * 0.44, -s * 0.25);
    ctx.lineTo(s * 0.44, -s * 0.45);
    ctx.lineTo(s * 0.32, -s * 0.45);
    ctx.lineTo(s * 0.32, -s * 0.68);
    ctx.lineTo(0, -s * 0.98);
    ctx.lineTo(-s * 0.32, -s * 0.68);
    ctx.lineTo(-s * 0.32, -s * 0.45);
    ctx.lineTo(-s * 0.44, -s * 0.45);
    ctx.lineTo(-s * 0.44, -s * 0.25);
    ctx.lineTo(-s * 0.3, -s * 0.25);
    ctx.lineTo(-s * 0.44, s * 0.62);
    ctx.lineTo(-s * 0.62, s * 0.62);
    ctx.closePath();

    ctx.lineWidth = Math.max(2.2, s * 0.46);
    ctx.strokeStyle = "#14181e";
    ctx.stroke();
    ctx.fillStyle = fill;
    ctx.fill();

    // Short flat horizontal light beams from the lantern
    ctx.beginPath();
    ctx.moveTo(-s * 1.0, -s * 0.56);
    ctx.lineTo(-s * 0.5, -s * 0.56);
    ctx.moveTo(s * 0.5, -s * 0.56);
    ctx.lineTo(s * 1.0, -s * 0.56);
    ctx.lineWidth = Math.max(2.4, s * 0.4);
    ctx.strokeStyle = "#14181e";
    ctx.stroke();
    ctx.lineWidth = Math.max(1.3, s * 0.22);
    ctx.strokeStyle = glow;
    ctx.stroke();

    ctx.restore();
}
