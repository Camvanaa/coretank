import type { BeaconAllyInput, BeaconArtImpl, BeaconBearerInput, BeaconFrameInput } from "./beacon";

const PI = Math.PI;
const PI2 = PI * 2;
const HALF_PI = PI * 0.5;

// Mirrors shared/src/expedition.ts BeaconFlags without pulling shared/src into zones.<hash>.js.
const FLAG_FARLIGHT = 1 << 0;
const FLAG_VIGIL = 1 << 1;
const FLAG_FELLOWSHIP = 1 << 2;
const FLAG_HOMECOMING = 1 << 3;
const FLAG_EVERLIGHT = 1 << 4;

const BASE_RANGE = 600;
const FELLOWSHIP_MAX_MATES = 3;
const HOMECOMING_CD_SEC = 60;
const EVERLIGHT_CD_SEC = 30;
const ENTRY_FLASH_MS = 480;
const VIGIL_FLASH_MS = 220;
const MAX_FLASHES = 24;
const FULL_HEALTH_EPS = 0.995;

// Flat florr palette: warm beacon gold + existing heal green; zero gradients, zero blur, zero shadows.
const COL_OUTLINE = "#4d3607";
const COL_DARK_INK = "#19140a";
const COL_GOLD = "#d9a21b";
const COL_GOLD_BRIGHT = "#f5c842";
const COL_GOLD_FARLIGHT = "#ffd64d";
const COL_GOLD_PALE = "#ffe28a";
const COL_FAN_LIGHT = "#fff9dc";
const COL_FAN_EDGE = "#e0ab1e";
const COL_GOLD_FLASH = "#fff6cc";
const COL_COOL_FILL = "#7d8590";
const COL_COOL_LINE = "#2e343d";
const COL_COOL_INNER = "#4b535f";
const COL_FLAME_OUT = "#f2941b";
const COL_FLAME_IN = "#ffe869";
const COL_FLAME_CORE = "#fffbe0";
const COL_HEAL_FILL = "#4fd16d";
const COL_HEAL_STROKE = "#1c5e2d";

const FAN_HALF_ARC = 0.24;
const STATIC_FAN_ANGLE = -0.45;
const VIGIL_ANGLES_4 = [PI * 0.25, PI * 0.75, PI * 1.25, PI * 1.75] as const;
const VIGIL_ANGLES_3 = [PI * 0.16, PI * 0.84, PI * 1.5] as const;
const PIP_ANGLES = [PI - 0.46, PI, PI + 0.46] as const;
const CROSS_OFFSETS_X = [-1.32, 1.32, -1.04] as const;

function clamp01(v: number): number {
    return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function hasFarlight(b: BeaconBearerInput): boolean {
    return (b.flags & FLAG_FARLIGHT) !== 0 || b.range > BASE_RANGE;
}

function hasVigil(b: BeaconBearerInput): boolean {
    return (b.flags & FLAG_VIGIL) !== 0 || b.ready !== undefined;
}

function hasFellowship(b: BeaconBearerInput): boolean {
    return (b.flags & FLAG_FELLOWSHIP) !== 0;
}

function hasHomecoming(b: BeaconBearerInput): boolean {
    return (b.flags & FLAG_HOMECOMING) !== 0 || b.ready !== undefined;
}

function hasEverlight(b: BeaconBearerInput): boolean {
    return (b.flags & FLAG_EVERLIGHT) !== 0;
}

interface EntryFlashSlot {
    active: boolean;
    bearerId: number;
    allyId: number;
    angle: number;
    startMs: number;
}

interface AllyMeta {
    regen: boolean;
    vigil: boolean;
    hitFlash: number;
}

interface BearerMeta {
    sx: number;
    sy: number;
    rPx: number;
    pedR: number;
    onScreen: boolean;
    bodyOnScreen: boolean;
    farlight: boolean;
    vigil: boolean;
    fellowship: boolean;
    homecoming: boolean;
    everlight: boolean;
    fellowCount: number;
    fellowIdx0: number;
    fellowIdx1: number;
    fellowIdx2: number;
    fellowD0: number;
    fellowD1: number;
    fellowD2: number;
}

export interface BeaconEvaluatedAlly {
    readonly id: number;
    readonly regen: boolean;
    readonly showCrosses: boolean;
    readonly vigil: boolean;
    readonly hitFlash: number;
}

export interface BeaconEvaluatedBearer {
    readonly id: number;
    readonly farlight: boolean;
    readonly vigil: boolean;
    readonly fellowship: boolean;
    readonly homecoming: boolean;
    readonly everlight: boolean;
    readonly fellowAllyIds: readonly number[];
    readonly ready?: number;
    readonly cooldownProgress: number;
}

export interface BeaconEvaluatedFlash {
    readonly bearerId: number;
    readonly allyId: number;
    readonly angle: number;
    readonly startMs: number;
}

export interface BeaconEvaluationSnapshot {
    readonly bearers: readonly BeaconEvaluatedBearer[];
    readonly allies: readonly BeaconEvaluatedAlly[];
    readonly flashes: readonly BeaconEvaluatedFlash[];
}

function makeBearerMeta(): BearerMeta {
    return {
        sx: 0,
        sy: 0,
        rPx: 0,
        pedR: 0,
        onScreen: false,
        bodyOnScreen: false,
        farlight: false,
        vigil: false,
        fellowship: false,
        homecoming: false,
        everlight: false,
        fellowCount: 0,
        fellowIdx0: -1,
        fellowIdx1: -1,
        fellowIdx2: -1,
        fellowD0: Infinity,
        fellowD1: Infinity,
        fellowD2: Infinity,
    };
}

/**
 * Flat florr-style Beacon talent visual renderer bundled into `zones.<hash>.js`.
 * Zero per-frame heap allocations, zero offscreen canvases, zero gradients or blurs.
 */
export class BeaconArt implements BeaconArtImpl {
    private readonly knownBearers = new Map<number, Map<number, number>>();
    private readonly activeBearerIds = new Set<number>();
    private readonly flashes: EntryFlashSlot[] = [];
    private readonly bearerMeta: BearerMeta[] = [];
    private readonly allyMeta: AllyMeta[] = [];
    private readonly markReady: (number | undefined)[] = [];
    private readonly markIds: number[] = [];
    private markCount = 0;
    private markScale = 1;
    private markNow = 0;
    private markReducedMotion = false;
    private markLowQuality = false;
    private frameStamp = 0;

    public constructor() {
        for (let i = 0; i < MAX_FLASHES; i++) {
            this.flashes.push({ active: false, bearerId: 0, allyId: 0, angle: 0, startMs: 0 });
        }
    }

    public reset(): void {
        this.knownBearers.clear();
        this.activeBearerIds.clear();
        for (let i = 0; i < this.flashes.length; i++) this.flashes[i].active = false;
        this.markCount = 0;
        this.frameStamp = 0;
    }

    private triggerFlash(bearerId: number, allyId: number, angle: number, now: number): void {
        let freeSlot: EntryFlashSlot | null = null;
        let oldestSlot = this.flashes[0];
        for (let i = 0; i < this.flashes.length; i++) {
            const s = this.flashes[i];
            if (s.active && s.bearerId === bearerId && s.allyId === allyId) {
                s.angle = angle;
                s.startMs = now;
                return;
            }
            if (!s.active && !freeSlot) freeSlot = s;
            if (s.startMs < oldestSlot.startMs) oldestSlot = s;
        }
        const target = freeSlot ?? oldestSlot;
        target.active = true;
        target.bearerId = bearerId;
        target.allyId = allyId;
        target.angle = angle;
        target.startMs = now;
    }

    private insertFellow(bm: BearerMeta, allyIdx: number, distSq: number, allies: readonly BeaconAllyInput[]): void {
        const allyId = allies[allyIdx].id;
        const less = (dA: number, idxA: number, dB: number, idxB: number): boolean => {
            if (idxB < 0) return true;
            if (Math.abs(dA - dB) > 1e-3) return dA < dB;
            return allies[idxA].id < allies[idxB].id;
        };
        if (less(distSq, allyIdx, bm.fellowD0, bm.fellowIdx0)) {
            bm.fellowD2 = bm.fellowD1;
            bm.fellowIdx2 = bm.fellowIdx1;
            bm.fellowD1 = bm.fellowD0;
            bm.fellowIdx1 = bm.fellowIdx0;
            bm.fellowD0 = distSq;
            bm.fellowIdx0 = allyIdx;
        } else if (less(distSq, allyIdx, bm.fellowD1, bm.fellowIdx1)) {
            bm.fellowD2 = bm.fellowD1;
            bm.fellowIdx2 = bm.fellowIdx1;
            bm.fellowD1 = distSq;
            bm.fellowIdx1 = allyIdx;
        } else if (less(distSq, allyIdx, bm.fellowD2, bm.fellowIdx2)) {
            bm.fellowD2 = distSq;
            bm.fellowIdx2 = allyIdx;
        }
        if (bm.fellowCount < FELLOWSHIP_MAX_MATES) bm.fellowCount++;
        void allyId;
    }

    /** Evaluates range membership, entry flashes, Fellowship selections, and deduplicated ally buffs. */
    public evaluate(frame: BeaconFrameInput): void {
        const { bearers, allies, scale, originX, originY, canvasW, canvasH, now } = frame;
        if (bearers.length === 0) {
            this.reset();
            return;
        }

        const prevStamp = this.frameStamp;
        const curStamp = prevStamp + 1;
        this.frameStamp = curStamp;
        this.activeBearerIds.clear();

        while (this.bearerMeta.length < bearers.length) this.bearerMeta.push(makeBearerMeta());
        while (this.allyMeta.length < allies.length) this.allyMeta.push({ regen: false, vigil: false, hitFlash: 0 });
        for (let j = 0; j < allies.length; j++) {
            const am = this.allyMeta[j];
            am.regen = false;
            am.vigil = false;
            am.hitFlash = 0;
        }

        for (let i = 0; i < bearers.length; i++) {
            const b = bearers[i];
            this.activeBearerIds.add(b.id);
            const bm = this.bearerMeta[i];
            const sx = b.x * scale + originX;
            const sy = b.y * scale + originY;
            const rPx = b.range * scale;
            const pedR = Math.max(b.radius * 1.46, 66) * scale;
            const rimPad = Math.max(32, 80 * scale);
            const bodyPad = pedR + Math.max(28, 56 * scale);

            bm.sx = sx;
            bm.sy = sy;
            bm.rPx = rPx;
            bm.pedR = pedR;
            bm.onScreen =
                rPx > 1 &&
                sx + rPx >= -rimPad &&
                sx - rPx <= canvasW + rimPad &&
                sy + rPx >= -rimPad &&
                sy - rPx <= canvasH + rimPad;
            bm.bodyOnScreen =
                sx + bodyPad >= 0 && sx - bodyPad <= canvasW && sy + bodyPad >= 0 && sy - bodyPad <= canvasH;
            bm.farlight = hasFarlight(b);
            bm.vigil = hasVigil(b);
            bm.fellowship = hasFellowship(b);
            bm.homecoming = hasHomecoming(b);
            bm.everlight = hasEverlight(b);
            bm.fellowCount = 0;
            bm.fellowIdx0 = -1;
            bm.fellowIdx1 = -1;
            bm.fellowIdx2 = -1;
            bm.fellowD0 = Infinity;
            bm.fellowD1 = Infinity;
            bm.fellowD2 = Infinity;

            let insideMap = this.knownBearers.get(b.id);
            const isNewBearer = !insideMap;
            if (!insideMap) {
                insideMap = new Map<number, number>();
                this.knownBearers.set(b.id, insideMap);
            }

            const rangeSq = b.range * b.range;
            for (let j = 0; j < allies.length; j++) {
                const a = allies[j];
                if (a.id === b.id) continue;
                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const distSq = dx * dx + dy * dy;
                if (distSq > rangeSq) continue;

                const wasInside = !isNewBearer && insideMap.get(a.id) === prevStamp;
                insideMap.set(a.id, curStamp);
                if (!isNewBearer && !wasInside) {
                    this.triggerFlash(b.id, a.id, Math.atan2(dy, dx), now);
                }

                const am = this.allyMeta[j];
                am.regen = true;
                if (bm.vigil) am.vigil = true;
                if (bm.fellowship) this.insertFellow(bm, j, distSq, allies);
            }
        }

        // Purge departed bearers immediately (death, squad leave, talent removal)
        for (const id of this.knownBearers.keys()) {
            if (!this.activeBearerIds.has(id)) this.knownBearers.delete(id);
        }

        // Expire old flashes and flashes whose bearer vanished
        for (let i = 0; i < this.flashes.length; i++) {
            const f = this.flashes[i];
            if (!f.active) continue;
            if (!this.activeBearerIds.has(f.bearerId) || now - f.startMs >= ENTRY_FLASH_MS || now < f.startMs) {
                f.active = false;
            }
        }

        // Resolve Vigil damage hit-flash once per deduplicated ally
        for (let j = 0; j < allies.length; j++) {
            const am = this.allyMeta[j];
            if (!am.vigil) continue;
            const age = now - allies[j].lastDamageMs;
            if (age >= 0 && age < VIGIL_FLASH_MS) {
                am.hitFlash = 1 - age / VIGIL_FLASH_MS;
            }
        }
    }

    /** Allocates a snapshot of the last evaluated frame (intended for unit tests, not the render loop). */
    public inspectSnapshot(frame: BeaconFrameInput): BeaconEvaluationSnapshot {
        const bearers: BeaconEvaluatedBearer[] = [];
        for (let i = 0; i < frame.bearers.length; i++) {
            const b = frame.bearers[i];
            const bm = this.bearerMeta[i];
            const fellowAllyIds: number[] = [];
            if (bm.fellowIdx0 >= 0) fellowAllyIds.push(frame.allies[bm.fellowIdx0].id);
            if (bm.fellowIdx1 >= 0) fellowAllyIds.push(frame.allies[bm.fellowIdx1].id);
            if (bm.fellowIdx2 >= 0) fellowAllyIds.push(frame.allies[bm.fellowIdx2].id);
            const totalCd = bm.everlight ? EVERLIGHT_CD_SEC : HOMECOMING_CD_SEC;
            const cooldownProgress = b.ready !== undefined && b.ready > 0 ? clamp01(1 - b.ready / totalCd) : b.ready === 0 ? 1 : 0;
            bearers.push({
                id: b.id,
                farlight: bm.farlight,
                vigil: bm.vigil,
                fellowship: bm.fellowship,
                homecoming: bm.homecoming,
                everlight: bm.everlight,
                fellowAllyIds,
                ready: b.ready,
                cooldownProgress,
            });
        }
        const allies: BeaconEvaluatedAlly[] = [];
        for (let j = 0; j < frame.allies.length; j++) {
            const a = frame.allies[j];
            const am = this.allyMeta[j];
            allies.push({
                id: a.id,
                regen: am.regen,
                showCrosses: am.regen && a.health > 0 && a.health < FULL_HEALTH_EPS,
                vigil: am.vigil,
                hitFlash: am.hitFlash,
            });
        }
        const flashes: BeaconEvaluatedFlash[] = [];
        for (let i = 0; i < this.flashes.length; i++) {
            const f = this.flashes[i];
            if (f.active) flashes.push({ bearerId: f.bearerId, allyId: f.allyId, angle: f.angle, startMs: f.startMs });
        }
        return { bearers, allies, flashes };
    }

    public drawField(ctx: CanvasRenderingContext2D, frame: BeaconFrameInput): void {
        this.evaluate(frame);
        const { bearers, allies, scale, originX, originY, canvasW, canvasH, now, reducedMotion, lowQuality, dark } = frame;
        this.markCount = 0;
        if (bearers.length === 0) return;

        let anyVisible = false;
        for (let i = 0; i < bearers.length; i++) {
            if (this.bearerMeta[i].onScreen || this.bearerMeta[i].bodyOnScreen) {
                anyVisible = true;
                break;
            }
        }
        if (!anyVisible) return;

        // Cache foreground mark inputs for Pass C `drawMarks()` above tanks & barrels.
        this.markCount = bearers.length;
        this.markScale = scale;
        this.markNow = now;
        this.markReducedMotion = reducedMotion;
        this.markLowQuality = lowQuality;
        for (let i = 0; i < bearers.length; i++) {
            this.markIds[i] = bearers[i].id;
            this.markReady[i] = bearers[i].ready;
        }

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.lineJoin = "round";

        // 1. Non-stacking ground range fill: single nonzero union fill across all visible bearers.
        let hasRange = false;
        ctx.beginPath();
        for (let i = 0; i < bearers.length; i++) {
            const bm = this.bearerMeta[i];
            if (!bm.onScreen) continue;
            ctx.moveTo(bm.sx + bm.rPx, bm.sy);
            ctx.arc(bm.sx, bm.sy, bm.rPx, 0, PI2);
            hasRange = true;
        }
        if (hasRange) {
            ctx.globalAlpha = dark ? 0.068 : 0.055;
            ctx.fillStyle = COL_GOLD_BRIGHT;
            ctx.fill("nonzero");

            // 2. Non-stacking twin rotating flat light fans: single nonzero union fill across all bearers.
            ctx.beginPath();
            for (let i = 0; i < bearers.length; i++) {
                const bm = this.bearerMeta[i];
                if (!bm.onScreen) continue;
                const b = bearers[i];
                const sweep = reducedMotion ? STATIC_FAN_ANGLE : now * 0.00052 + ((b.id * 1.6180339) % PI2);
                ctx.moveTo(bm.sx, bm.sy);
                ctx.arc(bm.sx, bm.sy, bm.rPx, sweep - FAN_HALF_ARC, sweep + FAN_HALF_ARC);
                ctx.closePath();
                const opp = sweep + PI;
                ctx.moveTo(bm.sx, bm.sy);
                ctx.arc(bm.sx, bm.sy, bm.rPx, opp - FAN_HALF_ARC, opp + FAN_HALF_ARC);
                ctx.closePath();
            }
            ctx.globalAlpha = dark ? 0.115 : 0.23;
            ctx.fillStyle = dark ? COL_GOLD_PALE : COL_FAN_LIGHT;
            ctx.fill("nonzero");

            // Crisp thin solid side edges on each fan (both edges on bright ground; unchanged subtle leading edge in dark).
            if (!lowQuality || !dark) {
                ctx.lineCap = "butt";
                ctx.beginPath();
                for (let i = 0; i < bearers.length; i++) {
                    const bm = this.bearerMeta[i];
                    if (!bm.onScreen) continue;
                    const b = bearers[i];
                    const sweep = reducedMotion ? STATIC_FAN_ANGLE : now * 0.00052 + ((b.id * 1.6180339) % PI2);
                    for (let side = 0; side < 2; side++) {
                        const center = sweep + side * PI;
                        const aLead = center + FAN_HALF_ARC;
                        ctx.moveTo(bm.sx + bm.pedR * Math.cos(aLead), bm.sy + bm.pedR * Math.sin(aLead));
                        ctx.lineTo(bm.sx + bm.rPx * Math.cos(aLead), bm.sy + bm.rPx * Math.sin(aLead));
                        if (!dark) {
                            const aTrail = center - FAN_HALF_ARC;
                            ctx.moveTo(bm.sx + bm.pedR * Math.cos(aTrail), bm.sy + bm.pedR * Math.sin(aTrail));
                            ctx.lineTo(bm.sx + bm.rPx * Math.cos(aTrail), bm.sy + bm.rPx * Math.sin(aTrail));
                        }
                    }
                }
                ctx.globalAlpha = dark ? 0.24 : 0.58;
                ctx.strokeStyle = dark ? COL_GOLD_PALE : COL_FAN_EDGE;
                ctx.lineWidth = dark ? Math.max(1.2, 2.6 * scale) : Math.max(1.5, 3.2 * scale);
                ctx.stroke();
            }
        }

        // 3. Individual range boundaries (single bold line for base, crisp double track for Farlight + rotating short arcs).
        const tickRot = reducedMotion ? 0 : now * 0.00022;
        for (let i = 0; i < bearers.length; i++) {
            const bm = this.bearerMeta[i];
            if (!bm.onScreen) continue;
            this.drawBoundary(ctx, bm, scale, tickRot, lowQuality, dark);
        }

        // 4. Entry rim flashes (teammate just stepped into range -> boundary brightens toward them).
        for (let fIdx = 0; fIdx < this.flashes.length; fIdx++) {
            const fl = this.flashes[fIdx];
            if (!fl.active) continue;
            const age = now - fl.startMs;
            if (age < 0 || age >= ENTRY_FLASH_MS) continue;
            for (let i = 0; i < bearers.length; i++) {
                if (bearers[i].id !== fl.bearerId) continue;
                const bm = this.bearerMeta[i];
                if (!bm.onScreen) break;
                this.drawEntryFlash(ctx, bm, fl.angle, age / ENTRY_FLASH_MS, scale, reducedMotion);
                break;
            }
        }

        // 5. Fellowship tether lines & flowing dots (bearer <-> up to 3 counted squad mates).
        for (let i = 0; i < bearers.length; i++) {
            const bm = this.bearerMeta[i];
            if (!bm.fellowship || bm.fellowCount === 0) continue;
            if (bm.fellowIdx0 >= 0) this.drawFellowshipLine(ctx, bm, allies[bm.fellowIdx0], scale, originX, originY, now, reducedMotion, lowQuality, dark);
            if (bm.fellowIdx1 >= 0) this.drawFellowshipLine(ctx, bm, allies[bm.fellowIdx1], scale, originX, originY, now, reducedMotion, lowQuality, dark);
            if (bm.fellowIdx2 >= 0) this.drawFellowshipLine(ctx, bm, allies[bm.fellowIdx2], scale, originX, originY, now, reducedMotion, lowQuality, dark);
        }

        // 6. Deduplicated ally effects (Vigil shield arcs + Regen rising crosses drawn at most once per ally).
        for (let j = 0; j < allies.length; j++) {
            const am = this.allyMeta[j];
            if (!am.regen && !am.vigil) continue;
            const a = allies[j];
            const asx = a.x * scale + originX;
            const asy = a.y * scale + originY;
            const aRPx = a.radius * scale;
            const pad = aRPx + Math.max(24, 48 * scale);
            if (asx + pad < 0 || asx - pad > canvasW || asy + pad < 0 || asy - pad > canvasH) continue;

            if (am.vigil) {
                this.drawVigilArcs(ctx, asx, asy, aRPx, am.hitFlash, scale, reducedMotion, lowQuality, dark);
            }
            if (am.regen && a.health > 0 && a.health < FULL_HEALTH_EPS) {
                this.drawRegenCrosses(ctx, a.id, asx, asy, aRPx, scale, now, reducedMotion, lowQuality);
            }
        }

        // 7. Bearer ground pedestal ring & Fellowship 1..3 pips below tanks (lighthouse mark draws above tanks in `drawMarks`).
        for (let i = 0; i < bearers.length; i++) {
            const bm = this.bearerMeta[i];
            if (!bm.bodyOnScreen) continue;
            this.drawBearerGround(ctx, bearers[i], bm, scale);
        }

        ctx.globalAlpha = 1;
        ctx.restore();
    }

    /** Draws the bearer lighthouse mark (medallion, Homecoming ready/cooldown arc, Everlight flame) above tanks & barrels. */
    public drawMarks(ctx: CanvasRenderingContext2D): boolean {
        if (this.markCount === 0) return false;
        let drew = false;
        for (let i = 0; i < this.markCount; i++) {
            const bm = this.bearerMeta[i];
            if (!bm.bodyOnScreen) continue;
            if (!drew) {
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.lineJoin = "round";
                drew = true;
            }
            this.drawBearerMarkOverlay(
                ctx,
                this.markIds[i],
                this.markReady[i],
                bm,
                this.markScale,
                this.markNow,
                this.markReducedMotion,
                this.markLowQuality
            );
        }
        if (drew) {
            ctx.globalAlpha = 1;
            ctx.restore();
        }
        return drew;
    }

    private drawBoundary(
        ctx: CanvasRenderingContext2D,
        bm: BearerMeta,
        scale: number,
        tickRot: number,
        lowQuality: boolean,
        dark: boolean
    ): void {
        const { sx, sy, rPx, farlight } = bm;
        ctx.lineCap = "butt";

        // Outer dark crisp outline (~1.5x bolder for clear readability on grass/light biomes)
        ctx.beginPath();
        ctx.arc(sx, sy, rPx, 0, PI2);
        ctx.globalAlpha = dark ? 0.56 : 0.46;
        ctx.strokeStyle = COL_OUTLINE;
        ctx.lineWidth = Math.max(4.8, 12.2 * scale);
        ctx.stroke();

        // Main outer warm-gold boundary line
        ctx.globalAlpha = dark ? 0.88 : 0.84;
        ctx.strokeStyle = farlight ? COL_GOLD_FARLIGHT : COL_GOLD_BRIGHT;
        ctx.lineWidth = Math.max(2.8, 6.6 * scale);
        ctx.stroke();

        // Farlight double track: inner parallel ring + crisp cardinal bridge ticks
        if (farlight) {
            const gap = Math.max(9.5, 30 * scale);
            const rIn = rPx - gap;
            if (rIn > 6) {
                ctx.beginPath();
                ctx.arc(sx, sy, rIn, 0, PI2);
                ctx.globalAlpha = dark ? 0.5 : 0.4;
                ctx.strokeStyle = COL_OUTLINE;
                ctx.lineWidth = Math.max(3.6, 9.2 * scale);
                ctx.stroke();

                ctx.globalAlpha = dark ? 0.8 : 0.74;
                ctx.strokeStyle = COL_GOLD_BRIGHT;
                ctx.lineWidth = Math.max(2.1, 5 * scale);
                ctx.stroke();

                if (!lowQuality) {
                    ctx.beginPath();
                    for (let k = 0; k < 4; k++) {
                        const a = k * HALF_PI;
                        const c = Math.cos(a);
                        const s = Math.sin(a);
                        ctx.moveTo(sx + rIn * c, sy + rIn * s);
                        ctx.lineTo(sx + rPx * c, sy + rPx * s);
                    }
                    ctx.globalAlpha = dark ? 0.76 : 0.66;
                    ctx.strokeStyle = COL_GOLD_PALE;
                    ctx.lineWidth = Math.max(1.8, 4 * scale);
                    ctx.stroke();
                }
            }
        }

        // Slowly rotating short accent segments: thicker, brighter, and cleanly separated outside the base ring
        const count = farlight ? (lowQuality ? 6 : 12) : lowQuality ? 4 : 8;
        const step = PI2 / count;
        const segHalf = farlight ? 0.08 : 0.105;
        const rTick = rPx + Math.max(4.5, 13 * scale);

        ctx.lineCap = "round";
        ctx.beginPath();
        for (let k = 0; k < count; k++) {
            const a = tickRot + k * step;
            const a0 = a - segHalf;
            const a1 = a + segHalf;
            ctx.moveTo(sx + rTick * Math.cos(a0), sy + rTick * Math.sin(a0));
            ctx.arc(sx, sy, rTick, a0, a1);
        }
        ctx.globalAlpha = dark ? 0.74 : 0.64;
        ctx.strokeStyle = COL_OUTLINE;
        ctx.lineWidth = Math.max(5.6, 14.5 * scale);
        ctx.stroke();

        ctx.globalAlpha = 0.96;
        ctx.strokeStyle = COL_GOLD_FLASH;
        ctx.lineWidth = Math.max(3.4, 8.4 * scale);
        ctx.stroke();
    }

    private drawEntryFlash(
        ctx: CanvasRenderingContext2D,
        bm: BearerMeta,
        angle: number,
        t: number,
        scale: number,
        reducedMotion: boolean
    ): void {
        const fade = clamp01(1 - t);
        const ease = 1 - (1 - t) * (1 - t);
        const halfArc = reducedMotion ? 0.34 : 0.22 + 0.3 * ease;
        const { sx, sy, rPx } = bm;

        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(sx, sy, rPx, angle - halfArc, angle + halfArc);
        ctx.globalAlpha = 0.72 * fade;
        ctx.strokeStyle = COL_OUTLINE;
        ctx.lineWidth = Math.max(6, 16 * scale);
        ctx.stroke();

        ctx.globalAlpha = 0.98 * fade;
        ctx.strokeStyle = COL_GOLD_FLASH;
        ctx.lineWidth = Math.max(3.6, 9.6 * scale);
        ctx.stroke();

        // Crisp outer pulse arc expanding slightly past the boundary toward the entering mate
        const echoR = rPx + Math.max(5, (10 + 18 * ease) * scale);
        ctx.beginPath();
        ctx.arc(sx, sy, echoR, angle - halfArc * 0.78, angle + halfArc * 0.78);
        ctx.globalAlpha = 0.75 * fade;
        ctx.strokeStyle = COL_FLAME_IN;
        ctx.lineWidth = Math.max(2, 4.8 * scale);
        ctx.stroke();

        // Inward-pointing flat chevron at the entry point on the boundary
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const depth = Math.max(8, 26 * scale);
        const wing = Math.max(5.5, 17 * scale);
        const tipR = Math.max(4, rPx - depth);
        const baseR = rPx + Math.max(2.5, 6 * scale);
        const tx = sx + tipR * cos;
        const ty = sy + tipR * sin;
        const bx = sx + baseR * cos;
        const by = sy + baseR * sin;
        const nx = -sin * wing;
        const ny = cos * wing;

        ctx.beginPath();
        ctx.moveTo(bx + nx, by + ny);
        ctx.lineTo(tx, ty);
        ctx.lineTo(bx - nx, by - ny);
        ctx.globalAlpha = 0.75 * fade;
        ctx.strokeStyle = COL_OUTLINE;
        ctx.lineWidth = Math.max(4, 9.5 * scale);
        ctx.stroke();

        ctx.globalAlpha = 0.98 * fade;
        ctx.strokeStyle = COL_GOLD_FLASH;
        ctx.lineWidth = Math.max(2.2, 5 * scale);
        ctx.stroke();
    }

    private drawFellowshipLine(
        ctx: CanvasRenderingContext2D,
        bm: BearerMeta,
        ally: BeaconAllyInput,
        scale: number,
        originX: number,
        originY: number,
        now: number,
        reducedMotion: boolean,
        lowQuality: boolean,
        dark: boolean
    ): void {
        const asx = ally.x * scale + originX;
        const asy = ally.y * scale + originY;
        const dx = bm.sx - asx;
        const dy = bm.sy - asy;
        const distPx = Math.hypot(dx, dy);
        const allyTrim = ally.radius * scale + Math.max(6, 18 * scale);
        const bearerTrim = bm.pedR + Math.max(2, 6 * scale);
        const span = distPx - allyTrim - bearerTrim;
        if (span <= 6) return;

        const ux = dx / distPx;
        const uy = dy / distPx;
        const x0 = asx + ux * allyTrim;
        const y0 = asy + uy * allyTrim;
        const x1 = bm.sx - ux * bearerTrim;
        const y1 = bm.sy - uy * bearerTrim;

        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.globalAlpha = dark ? 0.48 : 0.34;
        ctx.strokeStyle = COL_OUTLINE;
        ctx.lineWidth = Math.max(2.8, 6.8 * scale);
        ctx.stroke();

        ctx.globalAlpha = dark ? 0.78 : 0.66;
        ctx.strokeStyle = COL_GOLD_BRIGHT;
        ctx.lineWidth = Math.max(1.5, 3.4 * scale);
        ctx.stroke();

        // Flowing gold beads moving from counted ally toward the bearer
        const distWorld = distPx / Math.max(0.05, scale);
        const dots = lowQuality ? 1 : Math.max(1, Math.min(3, Math.floor(distWorld / 190) + 1));
        const dotR = Math.max(2.8, 6.8 * scale);
        const phase = reducedMotion ? 0 : (now * 0.00046) % 1;

        for (let k = 0; k < dots; k++) {
            const u = reducedMotion ? (k + 1) / (dots + 1) : (k / dots + phase) % 1;
            const edgeFade = Math.min(1, u * 5.5, (1 - u) * 5.5);
            if (edgeFade <= 0.05) continue;
            const px = x0 + (x1 - x0) * u;
            const py = y0 + (y1 - y0) * u;

            ctx.beginPath();
            ctx.arc(px, py, dotR, 0, PI2);
            ctx.globalAlpha = (dark ? 0.95 : 0.88) * edgeFade;
            ctx.fillStyle = COL_FLAME_IN;
            ctx.fill();
            ctx.strokeStyle = COL_OUTLINE;
            ctx.lineWidth = Math.max(1.3, 2.6 * scale);
            ctx.stroke();
        }
    }

    private drawVigilArcs(
        ctx: CanvasRenderingContext2D,
        sx: number,
        sy: number,
        allyRPx: number,
        hitFlash: number,
        scale: number,
        reducedMotion: boolean,
        lowQuality: boolean,
        dark: boolean
    ): void {
        const kick = reducedMotion ? 0 : hitFlash * Math.max(2.5, 7 * scale);
        const r = allyRPx + Math.max(6.5, 19 * scale) + kick;
        const angles = lowQuality ? VIGIL_ANGLES_3 : VIGIL_ANGLES_4;
        const halfSpan = lowQuality ? 0.44 : 0.37;

        ctx.lineCap = "round";
        ctx.beginPath();
        for (let k = 0; k < angles.length; k++) {
            const a0 = angles[k] - halfSpan;
            const a1 = angles[k] + halfSpan;
            ctx.moveTo(sx + r * Math.cos(a0), sy + r * Math.sin(a0));
            ctx.arc(sx, sy, r, a0, a1);
        }

        // Bold dark border
        ctx.globalAlpha = Math.min(1, (dark ? 0.85 : 0.72) + 0.22 * hitFlash);
        ctx.strokeStyle = hitFlash > 0.15 ? COL_GOLD : COL_OUTLINE;
        ctx.lineWidth = Math.max(4.4, (11.5 + 3.2 * hitFlash) * scale);
        ctx.stroke();

        // Main warm-gold protective arc (flashes cream-white on damage)
        ctx.globalAlpha = Math.min(1, (dark ? 0.92 : 0.84) + 0.16 * hitFlash);
        ctx.strokeStyle = hitFlash > 0.12 ? COL_GOLD_FLASH : COL_GOLD_BRIGHT;
        ctx.lineWidth = Math.max(2.4, (6.2 + 2.2 * hitFlash) * scale);
        ctx.stroke();

        // Crisp inner specular rim on hit or normal quality
        if (!lowQuality || hitFlash > 0.12) {
            ctx.globalAlpha = hitFlash > 0.12 ? 0.96 : 0.5;
            ctx.strokeStyle = COL_FLAME_CORE;
            ctx.lineWidth = Math.max(1, 2.2 * scale);
            ctx.stroke();
        }
    }

    private drawRegenCrosses(
        ctx: CanvasRenderingContext2D,
        allyId: number,
        sx: number,
        sy: number,
        allyRPx: number,
        scale: number,
        now: number,
        reducedMotion: boolean,
        lowQuality: boolean
    ): void {
        const arm = Math.max(4.6, 12.2 * scale);
        const halfT = Math.max(1.7, 4.3 * scale);
        const strokeW = Math.max(2.2, 4.4 * scale);

        if (reducedMotion) {
            this.paintCross(ctx, sx - allyRPx * 1.32, sy - allyRPx * 0.2, arm, halfT, strokeW, 0.9);
            this.paintCross(ctx, sx + allyRPx * 1.32, sy + allyRPx * 0.2, arm, halfT, strokeW, 0.9);
            return;
        }

        const count = lowQuality ? 2 : 3;
        const seed = ((allyId * 0.371) % 1 + 1) % 1;
        const yStart = allyRPx * 0.65;
        const yTravel = allyRPx * 1.8;

        for (let k = 0; k < count; k++) {
            const p = (now / 1400 + k / count + seed) % 1;
            const alpha = p < 0.16 ? p / 0.16 : p > 0.76 ? (1 - p) / 0.24 : 1;
            if (alpha <= 0.04) continue;
            const cx = sx + allyRPx * CROSS_OFFSETS_X[k];
            const cy = sy + yStart - yTravel * p;
            this.paintCross(ctx, cx, cy, arm, halfT, strokeW, 0.94 * alpha);
        }
    }

    private paintCross(
        ctx: CanvasRenderingContext2D,
        cx: number,
        cy: number,
        arm: number,
        halfT: number,
        strokeW: number,
        alpha: number
    ): void {
        ctx.beginPath();
        ctx.moveTo(cx - halfT, cy - arm);
        ctx.lineTo(cx + halfT, cy - arm);
        ctx.lineTo(cx + halfT, cy - halfT);
        ctx.lineTo(cx + arm, cy - halfT);
        ctx.lineTo(cx + arm, cy + halfT);
        ctx.lineTo(cx + halfT, cy + halfT);
        ctx.lineTo(cx + halfT, cy + arm);
        ctx.lineTo(cx - halfT, cy + arm);
        ctx.lineTo(cx - halfT, cy + halfT);
        ctx.lineTo(cx - arm, cy + halfT);
        ctx.lineTo(cx - arm, cy - halfT);
        ctx.lineTo(cx - halfT, cy - halfT);
        ctx.closePath();

        ctx.globalAlpha = alpha;
        ctx.strokeStyle = COL_HEAL_STROKE;
        ctx.lineWidth = strokeW;
        ctx.stroke();
        ctx.fillStyle = COL_HEAL_FILL;
        ctx.fill();
    }

    private drawBearerGround(
        ctx: CanvasRenderingContext2D,
        b: BeaconBearerInput,
        bm: BearerMeta,
        scale: number
    ): void {
        const { sx, sy, pedR, homecoming, fellowship, fellowCount } = bm;
        const isReady = b.ready === 0;
        const isDimmed = homecoming && !isReady;

        // 1. Flat pedestal disc & ring under holder's feet
        ctx.beginPath();
        ctx.arc(sx, sy, pedR, 0, PI2);
        ctx.globalAlpha = isReady ? 0.17 : isDimmed ? 0.09 : 0.11;
        ctx.fillStyle = isReady ? COL_GOLD_PALE : isDimmed ? COL_COOL_FILL : COL_GOLD_BRIGHT;
        ctx.fill();

        // 4 flat cardinal buttress notches sticking out of pedestal
        const lugOut = pedR + Math.max(4, 11 * scale);
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
            const a = k * HALF_PI;
            const c = Math.cos(a);
            const s = Math.sin(a);
            ctx.moveTo(sx + pedR * 0.9 * c, sy + pedR * 0.9 * s);
            ctx.lineTo(sx + lugOut * c, sy + lugOut * s);
        }
        ctx.globalAlpha = 0.82;
        ctx.strokeStyle = isDimmed ? COL_COOL_LINE : COL_OUTLINE;
        ctx.lineWidth = Math.max(4, 10 * scale);
        ctx.stroke();
        ctx.strokeStyle = isReady ? COL_FLAME_IN : isDimmed ? COL_COOL_FILL : COL_GOLD_BRIGHT;
        ctx.lineWidth = Math.max(2, 5.2 * scale);
        ctx.stroke();

        // Main pedestal collar ring
        ctx.beginPath();
        ctx.arc(sx, sy, pedR, 0, PI2);
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = isDimmed ? COL_COOL_LINE : COL_OUTLINE;
        ctx.lineWidth = Math.max(3.8, 9.6 * scale);
        ctx.stroke();
        ctx.globalAlpha = 0.92;
        ctx.strokeStyle = isReady ? COL_FLAME_IN : isDimmed ? COL_COOL_FILL : COL_GOLD_BRIGHT;
        ctx.lineWidth = Math.max(2, 5.2 * scale);
        ctx.stroke();

        // 2. Fellowship 1..3 lit pips along the left curve of the pedestal (clear of nameplate & health bar)
        if (fellowship) {
            const pipOrbit = pedR + Math.max(7, 17 * scale);
            for (let slot = 0; slot < FELLOWSHIP_MAX_MATES; slot++) {
                const a = PIP_ANGLES[slot];
                const px = sx + pipOrbit * Math.cos(a);
                const py = sy + pipOrbit * Math.sin(a);
                const lit = slot < fellowCount;
                const pr = lit ? Math.max(4.4, 10.2 * scale) : Math.max(3, 7 * scale);

                ctx.beginPath();
                ctx.arc(px, py, pr, 0, PI2);
                if (lit) {
                    ctx.globalAlpha = 0.98;
                    ctx.fillStyle = COL_FLAME_IN;
                    ctx.fill();
                    ctx.strokeStyle = COL_OUTLINE;
                    ctx.lineWidth = Math.max(2, 4.2 * scale);
                    ctx.stroke();

                    ctx.beginPath();
                    ctx.arc(px, py, pr * 0.44, 0, PI2);
                    ctx.fillStyle = COL_FLAME_CORE;
                    ctx.fill();
                } else {
                    ctx.globalAlpha = 0.65;
                    ctx.fillStyle = "#2b2009";
                    ctx.fill();
                    ctx.strokeStyle = COL_GOLD;
                    ctx.lineWidth = Math.max(1.4, 2.8 * scale);
                    ctx.stroke();
                }
            }
        }
    }

    /** Foreground Lighthouse mark (above tanks & barrels, same layer as nameplates), clear of name & HP bar. */
    private drawBearerMarkOverlay(
        ctx: CanvasRenderingContext2D,
        bearerId: number,
        ready: number | undefined,
        bm: BearerMeta,
        scale: number,
        now: number,
        reducedMotion: boolean,
        lowQuality: boolean
    ): void {
        const { sx, sy, pedR, homecoming, everlight } = bm;
        const isReady = ready === 0;
        const isCooling = ready !== undefined && ready > 0;
        const isDimmed = homecoming && !isReady;
        const totalCd = everlight ? EVERLIGHT_CD_SEC : HOMECOMING_CD_SEC;
        const progress = isCooling ? clamp01(1 - ready! / totalCd) : 0;

        // Positioned on the right shoulder cleanly outside the hull, clear of centered nameplate above and HP bar below.
        const badgeR = Math.max(13, 30 * scale);
        const ex = sx + pedR + badgeR * 0.78;
        const ey = sy + pedR * 0.08;

        // Homecoming ready: crisp outer sunlit accent halo around the medallion
        if (isReady && !lowQuality) {
            ctx.beginPath();
            ctx.arc(ex, ey, badgeR + Math.max(3.5, 8 * scale), 0, PI2);
            ctx.globalAlpha = 0.78;
            ctx.strokeStyle = COL_FLAME_IN;
            ctx.lineWidth = Math.max(1.8, 3.8 * scale);
            ctx.stroke();
        }

        // Flat circular medallion pad with crisp dark outer outline so it reads cleanly even over a tank barrel
        ctx.beginPath();
        ctx.arc(ex, ey, badgeR, 0, PI2);
        ctx.globalAlpha = 0.94;
        ctx.fillStyle = isDimmed ? "#1e232a" : "#2b210e";
        ctx.fill();
        ctx.globalAlpha = 0.96;
        ctx.strokeStyle = isDimmed ? COL_COOL_LINE : COL_OUTLINE;
        ctx.lineWidth = Math.max(4.4, 9.6 * scale);
        ctx.stroke();
        ctx.globalAlpha = 0.98;
        ctx.strokeStyle = isReady ? COL_FLAME_IN : isDimmed ? COL_COOL_FILL : COL_GOLD_BRIGHT;
        ctx.lineWidth = Math.max(2.4, 5.2 * scale);
        ctx.stroke();

        // Homecoming cooling: golden clockwise progress arc wrapping directly around the lighthouse medallion
        if (isCooling && progress > 0.005) {
            const ringR = badgeR + Math.max(2.2, 5 * scale);
            const startA = -HALF_PI;
            const endA = startA + PI2 * progress;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.arc(ex, ey, ringR, startA, endA);
            ctx.globalAlpha = 0.92;
            ctx.strokeStyle = COL_OUTLINE;
            ctx.lineWidth = Math.max(4.6, 10.6 * scale);
            ctx.stroke();

            ctx.globalAlpha = 1;
            ctx.strokeStyle = COL_GOLD_BRIGHT;
            ctx.lineWidth = Math.max(2.6, 6 * scale);
            ctx.stroke();

            const tipX = ex + ringR * Math.cos(endA);
            const tipY = ey + ringR * Math.sin(endA);
            ctx.beginPath();
            ctx.arc(tipX, tipY, Math.max(2.6, 5.6 * scale), 0, PI2);
            ctx.fillStyle = COL_GOLD_FLASH;
            ctx.fill();
            ctx.strokeStyle = COL_OUTLINE;
            ctx.lineWidth = Math.max(1.4, 2.8 * scale);
            ctx.stroke();
        }

        // Lighthouse silhouette inside medallion
        const s = badgeR * 0.72;
        ctx.save();
        ctx.translate(ex, ey + s * 0.08);
        ctx.beginPath();
        ctx.moveTo(-s * 0.62, s * 0.84);
        ctx.lineTo(s * 0.62, s * 0.84);
        ctx.lineTo(s * 0.62, s * 0.56);
        ctx.lineTo(s * 0.44, s * 0.56);
        ctx.lineTo(s * 0.3, -s * 0.22);
        ctx.lineTo(s * 0.46, -s * 0.22);
        ctx.lineTo(s * 0.46, -s * 0.4);
        ctx.lineTo(s * 0.32, -s * 0.4);
        ctx.lineTo(s * 0.32, -s * 0.64);
        ctx.lineTo(0, -s * 0.95);
        ctx.lineTo(-s * 0.32, -s * 0.64);
        ctx.lineTo(-s * 0.32, -s * 0.4);
        ctx.lineTo(-s * 0.46, -s * 0.4);
        ctx.lineTo(-s * 0.46, -s * 0.22);
        ctx.lineTo(-s * 0.3, -s * 0.22);
        ctx.lineTo(-s * 0.44, s * 0.56);
        ctx.lineTo(-s * 0.62, s * 0.56);
        ctx.closePath();

        ctx.globalAlpha = 1;
        ctx.lineWidth = Math.max(2.2, s * 0.32);
        ctx.strokeStyle = COL_DARK_INK;
        ctx.stroke();
        ctx.fillStyle = isReady ? COL_FLAME_CORE : isDimmed ? COL_COOL_FILL : COL_GOLD_PALE;
        ctx.fill();

        // Lantern room window band
        ctx.fillStyle = isReady ? COL_FLAME_IN : isDimmed ? COL_COOL_INNER : COL_GOLD_BRIGHT;
        ctx.fillRect(-s * 0.22, -s * 0.6, s * 0.44, s * 0.2);

        // Twin flat horizontal lantern beams (bright & longer when Homecoming ready; off when cooling/dimmed)
        if (!isDimmed) {
            const rayOut = isReady ? s * 1.18 : s * 0.96;
            const rayIn = s * 0.48;
            const ry = -s * 0.5;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(-rayOut, ry);
            ctx.lineTo(-rayIn, ry);
            ctx.moveTo(rayIn, ry);
            ctx.lineTo(rayOut, ry);
            ctx.lineWidth = Math.max(2.4, s * 0.34);
            ctx.strokeStyle = COL_DARK_INK;
            ctx.stroke();
            ctx.lineWidth = Math.max(1.3, s * 0.18);
            ctx.strokeStyle = isReady ? COL_FLAME_CORE : COL_FLAME_IN;
            ctx.stroke();
        }
        ctx.restore();

        // Everlight eternal flame sitting right atop the lighthouse mark (always lit, above tanks/barrels, clear of nameplate)
        if (everlight) {
            const fx = ex;
            const fy = ey - badgeR * 0.96;
            const fh = Math.max(15, 36 * scale);
            const fw = fh * 0.58;
            const sway = reducedMotion ? 0 : Math.sin(now * 0.0075 + bearerId * 1.7) * Math.max(1, 2.6 * scale);

            ctx.beginPath();
            ctx.moveTo(fx, fy);
            ctx.bezierCurveTo(fx - fw, fy - fh * 0.18, fx - fw * 0.85, fy - fh * 0.68, fx + sway, fy - fh);
            ctx.bezierCurveTo(fx + fw * 0.85, fy - fh * 0.68, fx + fw, fy - fh * 0.18, fx, fy);
            ctx.closePath();

            ctx.globalAlpha = 1;
            ctx.strokeStyle = "#422104";
            ctx.lineWidth = Math.max(2.6, 5.2 * scale);
            ctx.stroke();
            ctx.fillStyle = COL_FLAME_OUT;
            ctx.fill();

            // Inner bright golden flame tongue
            const ih = fh * 0.64;
            const iw = fw * 0.56;
            ctx.beginPath();
            ctx.moveTo(fx, fy - fh * 0.08);
            ctx.bezierCurveTo(fx - iw, fy - ih * 0.26, fx - iw * 0.75, fy - ih * 0.72, fx + sway * 0.65, fy - ih - fh * 0.08);
            ctx.bezierCurveTo(fx + iw * 0.75, fy - ih * 0.72, fx + iw, fy - ih * 0.26, fx, fy - fh * 0.08);
            ctx.closePath();
            ctx.fillStyle = COL_FLAME_IN;
            ctx.fill();

            // Tiny hot core spark
            ctx.beginPath();
            ctx.arc(fx, fy - fh * 0.28, Math.max(1.8, 3.8 * scale), 0, PI2);
            ctx.fillStyle = COL_FLAME_CORE;
            ctx.fill();
        }
    }

    /** Flat Homecoming arrival: converging vertical light column + expanding golden ground ring. */
    public drawHomecoming(
        ctx: CanvasRenderingContext2D,
        sx: number,
        sy: number,
        radiusPx: number,
        scale: number,
        t: number,
        reducedMotion: boolean
    ): void {
        const clamped = clamp01(t);
        const fade = 1 - clamped;
        const easeOut = 1 - fade * fade;
        const maxR = Math.max(18, radiusPx);

        ctx.save();
        ctx.lineJoin = "round";

        // 1. Expanding ground ring (flat double ring + 4 cardinal compass ticks)
        const curR = maxR * (reducedMotion ? 1.08 : 0.26 + 1.24 * easeOut);
        ctx.beginPath();
        ctx.arc(sx, sy, curR, 0, PI2);
        ctx.globalAlpha = 0.62 * fade;
        ctx.strokeStyle = COL_OUTLINE;
        ctx.lineWidth = Math.max(4.5, 14 * scale * (0.45 + 0.55 * fade));
        ctx.stroke();

        ctx.globalAlpha = 0.94 * fade;
        ctx.strokeStyle = COL_GOLD_PALE;
        ctx.lineWidth = Math.max(2.6, 8.6 * scale * (0.45 + 0.55 * fade));
        ctx.stroke();

        // Crisp inner shockwave ring
        ctx.beginPath();
        ctx.arc(sx, sy, curR * 0.82, 0, PI2);
        ctx.globalAlpha = 0.76 * fade;
        ctx.strokeStyle = COL_FLAME_CORE;
        ctx.lineWidth = Math.max(1.4, 4 * scale * fade);
        ctx.stroke();

        // 4 cardinal compass ticks riding outward along the expanding ring
        const tickLen = Math.max(6, 18 * scale * (0.5 + 0.5 * fade));
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
            const a = k * HALF_PI;
            const c = Math.cos(a);
            const s = Math.sin(a);
            ctx.moveTo(sx + (curR - tickLen * 0.35) * c, sy + (curR - tickLen * 0.35) * s);
            ctx.lineTo(sx + (curR + tickLen) * c, sy + (curR + tickLen) * s);
        }
        ctx.globalAlpha = 0.65 * fade;
        ctx.strokeStyle = COL_OUTLINE;
        ctx.lineWidth = Math.max(3.6, 8.2 * scale);
        ctx.stroke();
        ctx.globalAlpha = 0.94 * fade;
        ctx.strokeStyle = COL_GOLD_FLASH;
        ctx.lineWidth = Math.max(2, 4.4 * scale);
        ctx.stroke();

        // 2. Converging vertical light column descending onto the landing point
        if (clamped < 0.78) {
            const colT = clamped / 0.78;
            const colFade = colT < 0.12 ? colT / 0.12 : 1 - (colT - 0.12) / 0.88;
            const converge = reducedMotion ? 0.55 : 1 - Math.pow(1 - Math.min(1, colT * 1.15), 2);
            const halfW = maxR * (0.72 - 0.58 * converge);
            const colH = Math.max(190 * scale, maxR * 3.6);
            const topY = sy - colH;

            // Ground footplate ellipse matching converging column width
            ctx.beginPath();
            ctx.ellipse(sx, sy, Math.max(5, halfW * 1.25), Math.max(3.5, halfW * 0.45), 0, 0, PI2);
            ctx.globalAlpha = 0.5 * colFade;
            ctx.fillStyle = COL_GOLD_PALE;
            ctx.fill();
            ctx.globalAlpha = 0.82 * colFade;
            ctx.strokeStyle = COL_OUTLINE;
            ctx.lineWidth = Math.max(2, 4.4 * scale);
            ctx.stroke();

            // Outer flat light column band (trapezoid tapering cleanly into landing point)
            const topHalfW = halfW * (reducedMotion ? 1.15 : 1.38);
            ctx.beginPath();
            ctx.moveTo(sx - topHalfW, topY);
            ctx.lineTo(sx + topHalfW, topY);
            ctx.lineTo(sx + halfW, sy);
            ctx.lineTo(sx - halfW, sy);
            ctx.closePath();
            ctx.globalAlpha = 0.4 * colFade;
            ctx.fillStyle = COL_GOLD_PALE;
            ctx.fill();

            // Crisp inner core column
            const coreBot = Math.max(2.5, halfW * 0.44);
            const coreTop = coreBot * 1.28;
            ctx.beginPath();
            ctx.moveTo(sx - coreTop, topY);
            ctx.lineTo(sx + coreTop, topY);
            ctx.lineTo(sx + coreBot, sy);
            ctx.lineTo(sx - coreBot, sy);
            ctx.closePath();
            ctx.globalAlpha = 0.74 * colFade;
            ctx.fillStyle = COL_FLAME_CORE;
            ctx.fill();

            // Two crisp converging outer guide edges with dark outline for flat florr pop
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(sx - topHalfW, topY);
            ctx.lineTo(sx - halfW, sy);
            ctx.moveTo(sx + topHalfW, topY);
            ctx.lineTo(sx + halfW, sy);
            ctx.globalAlpha = 0.56 * colFade;
            ctx.strokeStyle = COL_OUTLINE;
            ctx.lineWidth = Math.max(3.2, 7 * scale);
            ctx.stroke();
            ctx.globalAlpha = 0.9 * colFade;
            ctx.strokeStyle = COL_GOLD_BRIGHT;
            ctx.lineWidth = Math.max(1.8, 3.8 * scale);
            ctx.stroke();
        }

        ctx.globalAlpha = 1;
        ctx.restore();
    }
}

export function createBeaconArt(): BeaconArtImpl {
    return new BeaconArt();
}
