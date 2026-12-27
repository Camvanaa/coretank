import type { ClientEntity, WorldState } from "../protocol/state";
import type { EntityBounds, EntityDrawTarget } from "../render/entitySurfaces";
import type { TextCache } from "../render/textCache";
import type { Element, Reaction } from "./catalog";
import {
    FROZEN_STATUS_BORDER,
    FROZEN_STATUS_FILL,
    drawCrystalShieldBadgeCanvas,
    drawElementBadgeCanvas,
    drawFrozenBadgeCanvas,
    drawSuperconductBadgeCanvas,
    elementBorder,
    elementFill,
    reactionColor,
    reactionTextColor,
} from "./icons";
import {
    CRYSTAL_SHIELD_STEPS,
    ELEMENT_STATUS_FROZEN,
    MAX_REACTION_POPUPS_CALM,
    collectElementStatusItems,
    type ElementShieldState,
    type ReactionBurst,
} from "./state";
import { reactionName } from "./text";

const PI2 = Math.PI * 2;
const f32 = Math.fround;
const DARK_INK = "#181d24";

function clamp01(v: number): number {
    return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function project(pos: number, scale: number, origin: number): number {
    return f32(f32(f32(pos) * scale) + f32(origin));
}

function entityScreenRadius(e: ClientEntity, scale: number): number {
    return (e.sides >= 3 ? e.renderSize * Math.SQRT2 : e.renderSize) * scale;
}

/**
 * Draws lightweight flat geometric body-level elemental cues outside an entity:
 * - Rotating segmented aura arcs (skipped in low-effects / calm mode, during Phase, or while Frozen hex is shown).
 * - Static flat hexagonal Frozen immobilize shell (always visible, including low-effects mode).
 * - Flat element-colored Crystallize Shield arc ring reflecting rough remaining amount (1/8..8/8, always visible
 *   including low-effects mode and Phase, which preserves Crystal Shield).
 */
export function drawEntityElementRim(
    target: EntityDrawTarget,
    e: ClientEntity,
    auras: readonly Element[] | undefined,
    flags: number,
    shield: ElementShieldState | undefined,
    now: number,
    calm: boolean,
    phased = false
): void {
    if (e.renderOpacity <= 0.04 || e.sides === 0 || e.sides === 2) return;
    const isFrozen = !phased && (flags & ELEMENT_STATUS_FROZEN) !== 0;
    const hasAuras = !phased && !calm && !isFrozen && Boolean(auras && auras.length > 0);
    if (!hasAuras && !isFrozen && !shield) return;

    const { ctx, style, scale, originX, originY } = target;
    const baseR = entityScreenRadius(e, scale);
    if (baseR <= 4) return;

    const sx = project(e.worldX, scale, originX);
    const sy = project(e.worldY, scale, originY);
    const baseAlpha = clamp01(e.renderOpacity);

    if (!style.identity) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        style.identity = true;
    }
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (hasAuras && auras) {
        const ringR = baseR + Math.max(4, 9 * scale);
        const strokeW = Math.max(2, Math.min(4.5, 4.2 * scale));
        const segments = auras.length === 1 ? 3 : Math.min(4, auras.length * 2);
        const step = PI2 / segments;
        const arcSpan = Math.min(0.62, step * 0.44);
        const rot = now * 0.00085 + (e.key & 15) * 0.4;
        ctx.globalAlpha = baseAlpha * 0.78;

        // Batch all arc segments sharing the same element into one path (2 strokes instead of 2 * segments).
        const uniqueCount = Math.min(auras.length, segments);
        for (let u = 0; u < uniqueCount; u++) {
            const el = auras[u];
            ctx.beginPath();
            for (let i = u; i < segments; i += auras.length) {
                const a0 = rot + i * step;
                ctx.moveTo(sx + Math.cos(a0) * ringR, sy + Math.sin(a0) * ringR);
                ctx.arc(sx, sy, ringR, a0, a0 + arcSpan);
            }
            ctx.lineWidth = strokeW + 2;
            ctx.strokeStyle = elementBorder(el);
            ctx.stroke();

            ctx.lineWidth = strokeW;
            ctx.strokeStyle = elementFill(el);
            ctx.stroke();
        }
    }

    if (isFrozen) {
        const freezeR = baseR + Math.max(3.5, 7 * scale);
        const strokeW = Math.max(2, Math.min(4.6, 4 * scale));
        drawRegularPolygon(ctx, sx, sy, freezeR, 6, Math.PI / 6);
        ctx.globalAlpha = baseAlpha * 0.24;
        ctx.fillStyle = FROZEN_STATUS_FILL;
        ctx.fill();
        ctx.globalAlpha = baseAlpha * 0.92;
        ctx.lineWidth = strokeW + 2.2;
        ctx.strokeStyle = FROZEN_STATUS_BORDER;
        ctx.stroke();
        ctx.lineWidth = strokeW;
        ctx.strokeStyle = "#7be0f2";
        ctx.stroke();
    }

    if (shield) {
        const shieldR = baseR + Math.max(6.5, 13 * scale);
        const strokeW = Math.max(2.4, Math.min(5, 4.2 * scale));
        const frac = clamp01(shield.level / CRYSTAL_SHIELD_STEPS);
        const fill = elementFill(shield.element);
        const startA = -Math.PI * 0.5;
        const full = shield.level >= CRYSTAL_SHIELD_STEPS;

        ctx.globalAlpha = baseAlpha * (phased ? 0.58 : 0.88);
        if (!full) {
            ctx.beginPath();
            ctx.arc(sx, sy, shieldR, 0, PI2);
            ctx.lineWidth = strokeW + 1.2;
            ctx.strokeStyle = "rgba(24, 29, 36, 0.34)";
            ctx.stroke();
        }

        ctx.lineCap = full ? "round" : "butt";
        ctx.beginPath();
        ctx.arc(sx, sy, shieldR, startA, startA + PI2 * frac);
        ctx.lineWidth = strokeW + 2.2;
        ctx.strokeStyle = DARK_INK;
        ctx.stroke();
        ctx.lineWidth = strokeW;
        ctx.strokeStyle = fill;
        ctx.stroke();
        if (!full) ctx.lineCap = "round";

        const gemR = Math.max(3, Math.min(6.4, 5.4 * scale));
        drawRegularPolygon(ctx, sx, sy - shieldR, gemR, 4, 0);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = Math.max(1.4, 1.8 * scale);
        ctx.strokeStyle = DARK_INK;
        ctx.stroke();
    }

    ctx.globalAlpha = 1;
    style.fill = style.stroke = "";
    style.lineWidth = -1;
    style.alpha = 1;
}

/** Backwards-compatible wrapper for aura-only callers. */
export function drawEntityAuraRim(
    target: EntityDrawTarget,
    e: ClientEntity,
    auras: readonly Element[],
    now: number,
    calm: boolean
): void {
    drawEntityElementRim(target, e, auras, 0, undefined, now, calm, false);
}

type BurstArchetype = "amp" | "blast" | "shatter" | "freeze" | "spark" | "swirl" | "crystal" | "pulse";

function burstArchetype(reaction: Reaction): BurstArchetype {
    switch (reaction) {
        case "vaporize":
        case "melt":
            return "amp";
        case "overload":
        case "burgeon":
        case "bloom":
            return "blast";
        case "shatter":
            return "shatter";
        case "freeze":
            return "freeze";
        case "charged":
        case "superconduct":
        case "hyperbloom":
            return "spark";
        case "swirl":
            return "swirl";
        case "crystal":
            return "crystal";
        default:
            return "pulse";
    }
}

function drawRegularPolygon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, sides: number, rot: number): void {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
        const a = rot + (i * PI2) / sides;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
    }
    ctx.closePath();
}

function drawSingleReactionBurst(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    baseR: number,
    burst: ReactionBurst,
    t: number,
    scale: number
): void {
    const color = reactionColor(burst.reaction);
    const fade = 1 - t * t;
    const ease = 1 - (1 - t) * (1 - t);
    const strokeW = Math.max(2, Math.min(5, 4.4 * scale));
    const kind = burstArchetype(burst.reaction);

    ctx.globalAlpha = clamp01(fade * 0.9);

    switch (kind) {
        case "amp": {
            // Flat expanding 4-point diamond ring with crisp outer border
            const r = baseR * (1.06 + 0.56 * ease);
            drawRegularPolygon(ctx, sx, sy, r, 4, 0);
            ctx.lineWidth = strokeW + 2.2;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            ctx.lineWidth = strokeW;
            ctx.strokeStyle = color;
            ctx.stroke();
            break;
        }
        case "blast": {
            // Flat expanding octagon shockwave + 4 short cardinal ticks
            const r = baseR * (1.05 + 0.72 * ease);
            drawRegularPolygon(ctx, sx, sy, r, 8, Math.PI / 8);
            ctx.lineWidth = strokeW + 2;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            ctx.lineWidth = strokeW;
            ctx.strokeStyle = color;
            ctx.stroke();

            const tickIn = r + 3;
            const tickOut = r + Math.max(6, 14 * scale) * (1 - 0.35 * t);
            ctx.beginPath();
            for (let i = 0; i < 4; i++) {
                const a = (i * Math.PI) / 2 + Math.PI * 0.25;
                ctx.moveTo(sx + Math.cos(a) * tickIn, sy + Math.sin(a) * tickIn);
                ctx.lineTo(sx + Math.cos(a) * tickOut, sy + Math.sin(a) * tickOut);
            }
            ctx.lineWidth = strokeW + 1.5;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            ctx.lineWidth = strokeW * 0.85;
            ctx.strokeStyle = color;
            ctx.stroke();
            break;
        }
        case "shatter": {
            // Four crisp faceted crystal shards moving outward (batched in one path)
            const dist = baseR * (0.98 + 0.68 * ease);
            const shardR = Math.max(4, Math.min(11, 10 * scale)) * (1 - 0.3 * t);
            ctx.beginPath();
            for (let i = 0; i < 4; i++) {
                const a = i * (Math.PI / 2) + 0.42;
                const cx = sx + Math.cos(a) * dist;
                const cy = sy + Math.sin(a) * dist;
                for (let k = 0; k < 3; k++) {
                    const va = a + (k * PI2) / 3;
                    const px = cx + Math.cos(va) * shardR;
                    const py = cy + Math.sin(va) * shardR;
                    if (k === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
            }
            ctx.fillStyle = color;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            break;
        }
        case "freeze": {
            // Flat hexagonal frost clamp tightening slightly around the hull
            const r = baseR * (1.26 - 0.14 * ease);
            drawRegularPolygon(ctx, sx, sy, r, 6, Math.PI / 6);
            ctx.lineWidth = strokeW + 2.2;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            ctx.lineWidth = strokeW;
            ctx.strokeStyle = color;
            ctx.stroke();
            break;
        }
        case "spark": {
            // Three angular flat lightning ticks batched into one path
            const r = baseR * (1.06 + 0.42 * ease);
            const jag = Math.max(5, 11 * scale);
            ctx.beginPath();
            for (let i = 0; i < 3; i++) {
                const a = (i * PI2) / 3 + 0.35 + (burst.seq & 3) * 0.4;
                const ca = Math.cos(a), sa = Math.sin(a);
                const tx = -sa, ty = ca;
                ctx.moveTo(sx + ca * (r - jag * 0.35), sy + sa * (r - jag * 0.35));
                ctx.lineTo(sx + ca * (r + jag * 0.35) + tx * jag * 0.45, sy + sa * (r + jag * 0.35) + ty * jag * 0.45);
                ctx.lineTo(sx + ca * (r + jag * 0.55) - tx * jag * 0.35, sy + sa * (r + jag * 0.55) - ty * jag * 0.35);
                ctx.lineTo(sx + ca * (r + jag * 1.15), sy + sa * (r + jag * 1.15));
            }
            ctx.lineWidth = strokeW + 2;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            ctx.lineWidth = strokeW * 0.85;
            ctx.strokeStyle = color;
            ctx.stroke();
            break;
        }
        case "swirl": {
            // Twin flat swept aerodynamic wind arcs batched into one path
            const r = baseR * (1.08 + 0.72 * ease);
            const spin = ease * 0.75 + (burst.seq & 7) * 0.5;
            ctx.beginPath();
            for (let i = 0; i < 2; i++) {
                const a0 = spin + i * Math.PI;
                ctx.moveTo(sx + Math.cos(a0) * r, sy + Math.sin(a0) * r);
                ctx.arc(sx, sy, r, a0, a0 + 1.15);
            }
            ctx.lineWidth = strokeW + 2;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            ctx.lineWidth = strokeW;
            ctx.strokeStyle = color;
            ctx.stroke();
            break;
        }
        case "crystal": {
            // Expanding flat hexagonal shield ring
            const r = baseR * (1.04 + 0.48 * ease);
            drawRegularPolygon(ctx, sx, sy, r, 6, 0);
            ctx.lineWidth = strokeW + 2;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            ctx.lineWidth = strokeW;
            ctx.strokeStyle = color;
            ctx.stroke();
            break;
        }
        case "pulse": {
            // Restrained compact tri-chevron pulse batched into one path
            const r = baseR * (1.02 + 0.36 * ease);
            const span = 0.42;
            const rot = (burst.seq & 7) * 0.45;
            ctx.beginPath();
            for (let i = 0; i < 3; i++) {
                const a0 = rot + (i * PI2) / 3;
                ctx.moveTo(sx + Math.cos(a0) * r, sy + Math.sin(a0) * r);
                ctx.arc(sx, sy, r, a0, a0 + span);
            }
            ctx.lineWidth = strokeW + 1.8;
            ctx.strokeStyle = DARK_INK;
            ctx.stroke();
            ctx.lineWidth = strokeW * 0.85;
            ctx.strokeStyle = color;
            ctx.stroke();
            break;
        }
    }
}

/**
 * Draws lightweight flat geometric reaction cues around triggered targets.
 * Skipped completely in low-effects / reduced-motion mode.
 */
export function drawReactionBursts(
    target: EntityDrawTarget,
    state: WorldState,
    viewW: number,
    viewH: number,
    now: number,
    calm: boolean,
    filter?: { readonly set: ReadonlySet<number>; readonly include: boolean },
    maxCount = Infinity
): void {
    state.elements.prune(now, state.entities);
    const bursts = state.elements.bursts;
    if (calm || bursts.length === 0 || maxCount <= 0) return;

    const { ctx, scale, originX, originY } = target;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    let drawn = 0;

    for (let i = bursts.length - 1; i >= 0 && drawn < maxCount; i--) {
        const b = bursts[i];
        if (filter && filter.set.has(b.entityKey) !== filter.include) continue;
        const e = b.detached ? undefined : state.entities.get(b.entityKey);
        if (e && e.sides > 0) {
            b.x = e.worldX;
            b.y = e.worldY;
            b.radius = e.sides >= 3 ? e.renderSize * Math.SQRT2 : e.renderSize;
            b.hasPos = true;
        }
        if (!b.hasPos) continue;
        const sx = project(b.x, scale, originX);
        const sy = project(b.y, scale, originY);
        const baseR = Math.max(12, b.radius * scale);
        const margin = baseR * 2 + 24;
        if (sx < -margin || sx > viewW + margin || sy < -margin || sy > viewH + margin) continue;

        const dur = Math.max(1, b.expiresAt - b.createdAt);
        const t = clamp01((now - b.createdAt) / dur);
        drawSingleReactionBurst(ctx, sx, sy, baseR, b, t, scale);
        drawn++;
    }

    ctx.restore();
}

/**
 * Draws compact elemental aura, persistent status (Frozen, Superconduct, Quicken, Burning),
 * and Crystallize Shield badges above non-self entities in the world overlay pass.
 * Deduplicates status icons in place (e.g. Frozen replaces Ice) with zero text sprawl,
 * participating in `nameTopY` stacking cleanly above names and native effect icons.
 */
export function drawEntityAuraBadges(
    target: EntityDrawTarget,
    roots: readonly ClientEntity[],
    state: WorldState,
    selfKey: number,
    nameTopY: Map<number, number>,
    bounds: EntityBounds,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    allow: (key: number) => boolean,
    dpr = 1
): void {
    if (!state.elements.hasAnyPersistent) return;
    const { ctx, originX, originY } = target;
    const scale = f32(target.scale);

    for (let r = 0; r < roots.length; r++) {
        const e = roots[r];
        if (e.key === selfKey || !allow(e.key)) continue;
        const auras = state.elements.getAuras(e.key);
        const flags = state.elements.getStatusFlags(e.key);
        const shield = state.elements.getShield(e.key);
        if ((!auras || auras.length === 0) && flags === 0 && !shield) continue;
        const alpha = e.overlayOpacity;
        if (alpha < 0.01) continue;
        const reach = e.renderSize * 2.4;
        if (e.worldX + reach < minX || e.worldX - reach > maxX || e.worldY + reach < minY || e.worldY - reach > maxY) continue;
        const b = bounds.measure(e);
        if (b.right < minX || b.left > maxX || b.bottom < minY || b.top > maxY) continue;

        const items = collectElementStatusItems(auras, flags, shield);
        if (items.length === 0) continue;

        const radius = e.sides === 1 ? e.renderSize : f32(e.renderSize * Math.SQRT2);
        const safeScale = scale > 1e-4 ? scale : 1;
        const badgeSize = Math.max(Math.round(15 * dpr), Math.min(Math.round(26 * dpr), Math.round(25 * safeScale)));
        const borderPad = Math.max(1.5, badgeSize * 0.11) * 0.5;
        const prevTop = nameTopY.get(e.key);
        const anchorWorldY = prevTop !== undefined
            ? prevTop - Math.max(10, (5 * dpr + borderPad) / safeScale)
            : f32(e.worldY - 1.35 * radius) - Math.max(18, (8 * dpr + borderPad) / safeScale);
        const gap = Math.max(Math.round(3 * dpr), Math.round(badgeSize * 0.2));
        const totalW = items.length * badgeSize + (items.length - 1) * gap;
        const centerX = project(e.worldX, scale, originX);
        const centerY = project(anchorWorldY, scale, originY) - badgeSize * 0.5;
        nameTopY.set(e.key, f32(anchorWorldY - (badgeSize + borderPad) / safeScale));

        let curX = centerX - totalW * 0.5 + badgeSize * 0.5;
        ctx.globalAlpha = alpha;
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.kind === "shield") {
                drawCrystalShieldBadgeCanvas(ctx, item.element, item.level, CRYSTAL_SHIELD_STEPS, curX, centerY, badgeSize);
            } else if (item.kind === "frozen") {
                drawFrozenBadgeCanvas(ctx, curX, centerY, badgeSize);
            } else if (item.kind === "superconduct") {
                drawSuperconductBadgeCanvas(ctx, curX, centerY, badgeSize);
            } else {
                drawElementBadgeCanvas(ctx, item.element, curX, centerY, badgeSize, item.accent);
            }
            curX += badgeSize + gap;
        }
    }
    ctx.globalAlpha = 1;
}

interface PopupBox {
    readonly l: number;
    readonly r: number;
    readonly t: number;
    readonly b: number;
}

function boxesOverlap(a: PopupBox, b: PopupBox): boolean {
    return a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
}

/**
 * Draws concise outlined floating reaction labels above triggered entities (e.g. "蒸发", "超载 ×2").
 * Uses `TextCache.getOutlined`, respects top-right clip, coalescing counts, screen-space anti-overlap,
 * center-aim clearance, and low-effects caps so rapid fire never produces an obscuring wall of text.
 */
export function drawReactionPopups(
    target: EntityDrawTarget,
    textCache: TextCache,
    state: WorldState,
    now: number,
    dpr: number,
    nameTopY: Map<number, number>,
    width: number,
    height: number,
    allow: (key: number) => boolean,
    calm: boolean,
    maxPopups?: number
): void {
    const popups = state.elements.popups;
    if (popups.length === 0) return;

    const { ctx, originX, originY } = target;
    const scale = f32(target.scale);
    const selfKey = state.camera?.playerKey ?? 0;
    const baseMax = calm ? MAX_REACTION_POPUPS_CALM : popups.length;
    const maxDraw = maxPopups !== undefined ? Math.min(baseMax, maxPopups) : baseMax;
    const slotByEntity = new Map<number, number>();
    const taken: PopupBox[] = [];
    const centerX = width * 0.5;
    const centerY = height * 0.5;
    const aimClear = 42 * dpr;
    let drawn = 0;

    // Draw newest reactions first so the latest combat cue wins screen-space priority under fast fire
    for (let i = popups.length - 1; i >= 0 && drawn < maxDraw; i--) {
        const pop = popups[i];
        if (!allow(pop.entityKey)) continue;

        const e = pop.detached ? undefined : state.entities.get(pop.entityKey);
        if (e && e.sides > 0) {
            pop.x = e.worldX;
            pop.y = e.worldY;
            pop.radius = e.sides >= 3 ? e.renderSize * Math.SQRT2 : e.renderSize;
            pop.hasPos = true;
        }
        if (!pop.hasPos) continue;

        const dur = Math.max(1, pop.expiresAt - pop.createdAt);
        const progress = clamp01((now - pop.createdAt) / dur);
        const alpha = progress > 0.66 ? clamp01((1 - progress) / 0.34) : 1;
        if (alpha < 0.01) continue;

        const slot = slotByEntity.get(pop.entityKey) ?? 0;
        const isSelf = selfKey !== 0 && pop.entityKey === selfKey && !pop.detached;
        if (slot >= (calm || isSelf ? 1 : 2)) continue;

        const sx = project(pop.x, scale, originX);
        if (sx < -120 * dpr || sx > width + 120 * dpr) continue;

        const name = reactionName(pop.reaction);
        const label = pop.count > 1 ? `${name} ×${pop.count}` : name;
        const baseFontPx = Math.max(12, Math.round(15 * dpr));
        // Even font size matches TextCache quantization
        const fontPx = (baseFontPx + 1) & ~1;
        const fill = reactionTextColor(pop.reaction);
        const tex = textCache.getOutlined(label, fontPx, fill, DARK_INK, 0.25);

        const diamondR = Math.max(3.2, 4 * dpr);
        const textW = tex.width - tex.pad * 2;
        const gap = 4.5 * dpr;
        const totalW = diamondR * 2 + gap + textW;
        const halfW = totalW * 0.5 + 3 * dpr;
        const halfH = Math.max(10 * dpr, fontPx * 0.65);

        // `nameTopY` is stored in world coordinates; project to canvas pixels and reserve a minimum
        // screen-pixel gap above the target's aura icon / nameplate so labels never overlap icons at small scales.
        const baseTop = (e ? nameTopY.get(e.key) : undefined) ?? f32(pop.y - (isSelf ? 1.65 : 1.48) * pop.radius);
        const baseTopPx = project(baseTop, scale, originY);
        const minGapPx = 6 * dpr;
        const minOffsetPx = halfH + minGapPx + (calm ? 0 : progress * 18 * dpr);
        const worldOffsetPx = (calm ? 12 : 12 + progress * 34) * scale;
        const offsetPx = Math.max(minOffsetPx, worldOffsetPx);
        const slotStepPx = Math.max(20 * dpr, halfH * 2 + 4 * dpr);
        let sy = baseTopPx - offsetPx - slot * slotStepPx;

        if (sy < -50 * dpr || sy > height + 50 * dpr) continue;

        // Keep non-self labels from drifting across the player's central hull / aim sightline (only nudge upward)
        if (!isSelf && Math.abs(sx - centerX) < halfW + aimClear && Math.abs(sy - centerY) < halfH + aimClear) {
            sy = Math.min(sy, centerY - aimClear - halfH - 4 * dpr);
        }

        // Prevent overlapping text walls when clustered mobs trigger AoE reactions simultaneously
        let box: PopupBox = { l: sx - halfW, r: sx + halfW, t: sy - halfH, b: sy + halfH };
        if (taken.some((other) => boxesOverlap(other, box))) {
            sy -= slotStepPx;
            box = { l: sx - halfW, r: sx + halfW, t: sy - halfH, b: sy + halfH };
            if (taken.some((other) => boxesOverlap(other, box))) continue;
        }
        taken.push(box);
        slotByEntity.set(pop.entityKey, slot + 1);
        drawn++;

        // Brief subtle pop-in only on initial spawn (disabled in calm mode and on rapid coalesced repeats)
        const sinceCreate = Math.max(0, now - pop.createdAt);
        const popScale = !calm && pop.count === 1 && sinceCreate < 110 ? 1 + 0.09 * Math.sin((sinceCreate / 110) * Math.PI) : 1;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(sx, sy);
        if (popScale !== 1) ctx.scale(popScale, popScale);

        // Small flat geometric diamond accent to the left of the reaction label
        const dx = -totalW * 0.5 + diamondR;
        ctx.beginPath();
        ctx.moveTo(dx, -diamondR);
        ctx.lineTo(dx + diamondR, 0);
        ctx.lineTo(dx, diamondR);
        ctx.lineTo(dx - diamondR, 0);
        ctx.closePath();
        ctx.fillStyle = reactionColor(pop.reaction);
        ctx.fill();
        ctx.lineWidth = Math.max(1.5, 1.8 * dpr);
        ctx.strokeStyle = DARK_INK;
        ctx.stroke();

        const drawX = Math.round(dx + diamondR + gap - tex.pad);
        const drawY = Math.round(-tex.baselineY);
        ctx.drawImage(tex.canvas, drawX, drawY);
        ctx.restore();
    }
    ctx.globalAlpha = 1;
}
