import {
    BASE_BODY_RADIUS,
    CORE_BY_ID,
    WEAPON_BY_ID,
    computeBarrelParts,
    computePlateArm,
    computePlateSectors,
    computeTurretPlacement,
    computeWeaponBarrels,
    effectiveGuardScale,
    effectivePlateRadius,
    hasLook,
    wearVisualCode,
    type BuildInfoRecord,
    type CoreId,
    type LookId,
} from "../../../shared/src";
import { bakeSurface, canvasEpoch, releaseSurface, type CachedSurface } from "./canvasGuard";
import { drawMobBody } from "./mobBodies";
import { LOOK_REACH, TRAPEZOID_FLARE, barrelLook, shieldPlateLook } from "./weaponLooks";
import { ColorId, TankDef } from "../protocol/constants";
import { ColorPalette } from "./colors";

export type TankPreviewSource = TankDef | BuildInfoRecord;

export function isBuildInfoRecord(source: TankPreviewSource): source is BuildInfoRecord {
    return "buildId" in source && "core" in source;
}

const SQRT2 = Math.SQRT2;
const PI2 = Math.PI * 2;
export { TRAPEZOID_FLARE };
const f32 = Math.fround;
const STAR_INNER_RATIO = f32(0.4); // f200: an f32 radius multiplier on even vertices

/**
 * Pre-computed unit polygon vertex tables (Float32Array of interleaved x, y)
 * matching WASM Func 200 ops 3425..3970:
 * The effective vertex count includes the doubled points of a star.
 */
const polygonTable = new Map<number, Float32Array>();
function getPolygonVertices(count: number): Float32Array {
    let verts = polygonTable.get(count);
    if (verts) return verts;
    verts = new Float32Array(count * 2);
    const step = f32(PI2 / count), offset = count === 4 ? f32(Math.PI * .25) : 0;
    for (let i = 0; i < count; i++) {
        const a = f32(offset + f32(i * step));
        verts[i * 2] = Math.cos(a);
        verts[i * 2 + 1] = Math.sin(a);
    }
    polygonTable.set(count, verts);
    return verts;
}

// Pre-warm common polygon counts
for (let s = 3; s <= 16; s++) {
    getPolygonVertices(s);
}

/** How far a body reaches from its middle in a direction of the world. */
export function hullReach(body: { sides: number; renderSize: number; worldAngle: number }, angle: number): number {
    const { sides, renderSize } = body;
    if (sides < 3) return renderSize;
    const half = Math.PI / sides, turn = angle - body.worldAngle - (sides === 4 ? half : 0);
    return renderSize * SQRT2 * Math.cos(half) / Math.cos(turn - Math.floor(turn / (2 * half)) * 2 * half - half);
}

export interface CanvasStyleState {
    fill: string;
    stroke: string;
    lineWidth: number;
    alpha: number;
    identity?: boolean;
}

/** As a fill: the inside of the shape is cut out of everything drawn before, so that only outlines are left. For a layer of its own. */
export const HOLLOW = "";

function fillShape(ctx: CanvasRenderingContext2D, hollow: boolean): void {
    if (hollow) ctx.globalCompositeOperation = "destination-out";
    ctx.fill();
    if (hollow) ctx.globalCompositeOperation = "source-over";
}

/**
 * Draws a single diep.io entity shape in its local coordinate space (already transformed & rotated).
 * Optionally tracks style state to avoid redundant WebIDL CSS color string parsing in hot loops.
 */
export function drawEntityShape(
    ctx: CanvasRenderingContext2D,
    sides: number,
    size: number,
    width: number,
    isTrapezoid: boolean,
    isStar: boolean,
    fillStyle: string,
    strokeStyle: string,
    borderWidth: number,
    styleState?: CanvasStyleState
): void {
    if (sides <= 0 || size <= 0) return;

    const hollow = fillStyle === HOLLOW;
    if (hollow) fillStyle = strokeStyle;
    const hasStroke = borderWidth > 0; // f200 does not discard positive subpixel borders.

    if (sides === 1) {
        // f200 paints the outline and fill as two concentric discs, without a stroked path.
        if (hasStroke) {
            const halfBw = borderWidth * 0.5;
            if (styleState) {
                if (styleState.fill !== strokeStyle) {
                    ctx.fillStyle = strokeStyle;
                    styleState.fill = strokeStyle;
                }
            } else {
                ctx.fillStyle = strokeStyle;
            }
            ctx.beginPath();
            ctx.arc(0, 0, size + halfBw, 0, PI2);
            ctx.fill();

            const innerR = size - halfBw;
            if (innerR > 0) {
                if (styleState) {
                    if (styleState.fill !== fillStyle) {
                        ctx.fillStyle = fillStyle;
                        styleState.fill = fillStyle;
                    }
                } else {
                    ctx.fillStyle = fillStyle;
                }
                ctx.beginPath();
                ctx.arc(0, 0, innerR, 0, PI2);
                fillShape(ctx, hollow);
            }
        } else {
            if (styleState) {
                if (styleState.fill !== fillStyle) {
                    ctx.fillStyle = fillStyle;
                    styleState.fill = fillStyle;
                }
            } else {
                ctx.fillStyle = fillStyle;
            }
            ctx.beginPath();
            ctx.arc(0, 0, size, 0, PI2);
            fillShape(ctx, hollow);
        }
        return;
    }

    if (styleState) {
        if (styleState.fill !== fillStyle) {
            ctx.fillStyle = fillStyle;
            styleState.fill = fillStyle;
        }
        if (hasStroke) {
            if (styleState.stroke !== strokeStyle) {
                ctx.strokeStyle = strokeStyle;
                styleState.stroke = strokeStyle;
            }
            if (styleState.lineWidth !== borderWidth) {
                ctx.lineWidth = borderWidth;
                styleState.lineWidth = borderWidth;
            }
        }
    } else {
        ctx.fillStyle = fillStyle;
        if (hasStroke) {
            ctx.strokeStyle = strokeStyle;
            ctx.lineWidth = borderWidth;
        }
    }

    if (sides === 2) {
        const hx = size * 0.5;
        const hy = width * 0.5;
        if (!isTrapezoid) {
            ctx.beginPath();
            ctx.rect(-hx, -hy, size, width);
            fillShape(ctx, hollow);
            if (hasStroke) ctx.stroke();
        } else {
            const hyWide = hy * TRAPEZOID_FLARE;
            ctx.beginPath();
            ctx.moveTo(-hx, -hy);
            ctx.lineTo(hx, -hyWide);
            ctx.lineTo(hx, hyWide);
            ctx.lineTo(-hx, hy);
            ctx.closePath();
            fillShape(ctx, hollow);
            if (hasStroke) ctx.stroke();
        }
        return;
    }

    // Polygon or star: diep.io circumradius = size * SQRT2
    const r = f32(size * SQRT2), inner = isStar ? f32(r * STAR_INNER_RATIO) : r;
    const verts = getPolygonVertices(isStar ? sides * 2 : sides);
    ctx.beginPath();
    ctx.moveTo(f32(verts[0] * inner), f32(verts[1] * inner));
    for (let i = 2; i < verts.length; i += 2) {
        const radius = (i & 2) !== 0 ? r : inner;
        ctx.lineTo(f32(verts[i] * radius), f32(verts[i + 1] * radius));
    }
    ctx.closePath();
    fillShape(ctx, hollow);
    if (hasStroke) ctx.stroke();
}

/** The arc of a shield around the origin, as wide as `band`: a rim, the arc itself and a sheen on it unless it flashes. */
export function drawArcShield(ctx: CanvasRenderingContext2D, radius: number, halfArc: number, band: number, border: number, fill: string, stroke: string, sheen: boolean): void {
    const layers: [string, number][] = [[stroke, band + border], [fill, band]];
    if (sheen) layers.push(["rgba(255,255,255,0.42)", band * 0.34]);
    ctx.lineCap = "round";
    for (const [color, width] of layers) {
        ctx.beginPath();
        ctx.arc(0, 0, radius, -halfArc, halfArc);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
    }
}

/** How wide the arc of a Shield Plate is, on a tank whose hull has the base radius. */
const PLATE_BAND = 13;

export interface PreviewPart {
    x: number;
    y: number;
    angle: number;
    sides: number;
    size: number;
    width: number;
    isTrapezoid: boolean;
    isStar: boolean;
    color: number;
    above: boolean;
    borderWidth?: number;
    /** The arc of a Shield Plate with this half angle, in radians; `size` is its radius. */
    halfArc?: number;
    /** The weapon whose picture this barrel has, instead of a plain shape. */
    look?: LookId;
    /** Optional CS wear visual tier code (`0..5`) rendered onto barrel previews. */
    wearCode?: 0 | 1 | 2 | 3 | 4 | 5;
    etchCode?: number;
}

/** Draws a part around the origin, already turned; one unit of it is `scale` pixels. */
export function drawPreviewPart(ctx: CanvasRenderingContext2D, p: PreviewPart, palette: ColorPalette, scale: number): void {
    const border = p.borderWidth ?? 7.5, body = p.halfArc ? shieldPlateLook(p.size, p.halfArc) : p.look && barrelLook(p.look, p, true, p.wearCode, p.etchCode);
    if (!body) {
        const { fill, stroke } = palette.get(p.color);
        return drawEntityShape(ctx, p.sides, p.size * scale, p.width * scale, p.isTrapezoid, p.isStar, fill, stroke, border * scale);
    }
    ctx.save();
    ctx.scale(scale, scale);
    ctx.lineCap = ctx.lineJoin = "round";
    drawMobBody(ctx, body, border, {
        fill: (color) => palette.ofHex(color).fill,
        outline: (color, outline) => outline === "shade" ? palette.ofHex(color).stroke : palette.ofHex(outline).fill,
    });
    ctx.restore();
}

/** The corners of a part with two sides. */
export function partCorners({ x, y, angle, size, width, isTrapezoid, look }: PreviewPart): { x: number; y: number }[] {
    const [ahead, aside] = look ? LOOK_REACH[look] : [0, 0.5], cos = Math.cos(angle), sin = Math.sin(angle);
    const back = width * aside, front = !look && isTrapezoid ? back * TRAPEZOID_FLARE : back, tip = size / 2 + ahead * width;
    return [[-size / 2, -back], [-size / 2, back], [tip, -front], [tip, front]]
        .map(([u, v]) => ({ x: x + u * cos - v * sin, y: y + u * sin + v * cos }));
}

/** Points on the outline of a plate's arc, for its bounds. */
export function plateOutline({ x, y, angle, size, halfArc = 0 }: PreviewPart): { x: number; y: number }[] {
    return Array.from({ length: 9 }, (_, i) => {
        const a = angle + halfArc * (i / 4 - 1), r = size + PLATE_BAND / 2;
        return { x: x + r * Math.cos(a), y: y + r * Math.sin(a) };
    });
}

function appendAddonPreviewParts(
    addon: string | null | undefined,
    bodySize: number,
    parts: PreviewPart[],
    coreId?: CoreId | null
): void {
    if (!addon) return;
    const addGuard = (sides: number, scaleRatio: number, angle = 0) => {
        parts.push({
            x: 0,
            y: 0,
            angle,
            sides,
            size: bodySize * scaleRatio * Math.SQRT1_2,
            width: 0,
            isTrapezoid: false,
            isStar: false,
            color: ColorId.Border,
            above: false,
        });
    };
    const addAutoTurret = (x: number, y: number, angle: number, above: boolean, baseSize = 25, bSize = 55, bWidth = 42 * 0.7) => {
        const bx = x + Math.cos(angle) * (bSize * 0.5);
        const by = y + Math.sin(angle) * (bSize * 0.5);
        parts.push({
            x: bx,
            y: by,
            angle,
            sides: 2,
            size: bSize,
            width: bWidth,
            isTrapezoid: false,
            isStar: false,
            color: ColorId.Barrel,
            above,
        });
        parts.push({
            x,
            y,
            angle,
            sides: 1,
            size: baseSize,
            width: 0,
            isTrapezoid: false,
            isStar: false,
            color: ColorId.Barrel,
            above,
        });
    };

    switch (addon) {
        case "smasher":
            addGuard(6, effectiveGuardScale("smasher", coreId), 1); // preview initialization steps the guard, independent of icon spin
            break;
        case "megasmasher":
            addGuard(6, 1.45, 0);
            break;
        case "landmine":
            addGuard(6, 1.15, 0);
            addGuard(6, 1.15, Math.PI / 6);
            break;
        case "spike": {
            const spikeScale = effectiveGuardScale("spike", coreId);
            addGuard(3, spikeScale, 0);
            addGuard(3, spikeScale, Math.PI / 3);
            addGuard(3, spikeScale, Math.PI / 6);
            addGuard(3, spikeScale, Math.PI / 2);
            break;
        }
        case "weirdspike":
            addGuard(3, 1.5, 0);
            addGuard(3, 1.5, Math.PI / 3);
            break;
        case "spiesk":
            addGuard(4, 1.3, 0);
            addGuard(4, 1.3, Math.PI / 6);
            addGuard(4, 1.3, (2 * Math.PI) / 6);
            break;
        case "cell":
            for (const step of [0, 1, 2, 3, 4, 6]) {
                addGuard(6, 1.15, (step * Math.PI) / 12);
            }
            break;
        case "dombase":
            addGuard(6, 1.24, 0);
            break;
        case "autoturret":
            addAutoTurret(0, 0, 0, true);
            break;
        case "autosmasher":
            addGuard(6, 1.15, 0);
            addAutoTurret(0, 0, 0, true);
            break;
        case "autotwinsmasher": {
            addGuard(6, 1.15, 0);
            for (const offset of [-12, 12]) {
                parts.push({
                    x: 22.5,
                    y: offset,
                    angle: 0,
                    sides: 2,
                    size: 45,
                    width: 21,
                    isTrapezoid: false,
                    isStar: false,
                    color: ColorId.Barrel,
                    above: true,
                });
            }
            parts.push({
                x: 0,
                y: 0,
                angle: 0,
                sides: 1,
                size: 25,
                width: 0,
                isTrapezoid: false,
                isStar: false,
                color: ColorId.Barrel,
                above: true,
            });
            break;
        }
        case "auto2":
        case "auto3":
        case "auto5":
        case "auto7": {
            const count = addon === "auto2" ? 2 : addon === "auto3" ? 3 : addon === "auto5" ? 5 : 7;
            for (let i = 0; i < count; i++) {
                const a = (i * PI2) / count;
                addAutoTurret(Math.cos(a) * bodySize * 0.8, Math.sin(a) * bodySize * 0.8, a, false);
            }
            break;
        }
        case "pronounced":
            parts.push({
                x: 40,
                y: 0,
                angle: Math.PI,
                sides: 2,
                size: 50,
                width: 42,
                isTrapezoid: true,
                isStar: false,
                color: ColorId.Barrel,
                above: false,
            });
            break;
        case "dompronounced":
            parts.push({
                x: 50,
                y: 0,
                angle: Math.PI,
                sides: 2,
                size: 22,
                width: 35,
                isTrapezoid: true,
                isStar: false,
                color: ColorId.Barrel,
                above: false,
            });
            break;
        case "launcher": {
            const sz = 65.5 * SQRT2;
            parts.push({
                x: sz * 0.5,
                y: 0,
                angle: 0,
                sides: 2,
                size: sz,
                width: 33.6,
                isTrapezoid: true,
                isStar: false,
                color: ColorId.Barrel,
                above: false,
            });
            break;
        }
    }
}

function buildInfoPreviewParts(build: BuildInfoRecord, bodyColorId: number): PreviewPart[] {
    const core = CORE_BY_ID[build.core];
    if (!core) {
        return [{
            x: 0, y: 0, angle: 0, sides: 1, size: BASE_BODY_RADIUS, width: 0,
            isTrapezoid: false, isStar: false, color: bodyColorId, above: false, borderWidth: 7.5,
        }];
    }

    const bodySize = BASE_BODY_RADIUS * core.sizeMul;
    const parts: PreviewPart[] = [];
    let postAddon: string | null = null;
    const sectors = computePlateSectors(build.weapons);

    for (const [weaponIndex, weapon] of build.weapons.entries()) {
        const def = WEAPON_BY_ID[weapon.kind];
        if (!def) continue;
        const rarityDef = def.rarities[weapon.rarity];
        if (!rarityDef) continue;

        if (def.mountType === "body") {
            if (rarityDef.special?.shellVisual) postAddon = rarityDef.special.shellVisual;
            continue;
        }

        if (def.plate) {
            if (weapon.mount === undefined) continue;
            const { middle, size, width } = computePlateArm(def.plate, core.sizeMul, core.id), angle = (weapon.mount * Math.PI) / 180;
            const flat = { isTrapezoid: false, isStar: false, above: false, borderWidth: 7.5 };
            parts.push({ ...flat, x: middle * Math.cos(angle), y: middle * Math.sin(angle), angle, sides: 2, size, width, color: ColorId.Barrel, look: "shieldplate" });
            const sector = sectors.find((s) => s.weaponIndex === weaponIndex);
            if (sector) {
                parts.push({ ...flat, above: true, x: 0, y: 0, angle: (sector.centerDeg * Math.PI) / 180, sides: 1, size: bodySize * effectivePlateRadius(def.plate, core.id), width: 0,
                    halfArc: (sector.halfDeg * Math.PI) / 180, color: def.color ?? ColorId.Barrel });
            }
            continue;
        }

        if (def.mountType === "turret") {
            const layer = rarityDef.barrels[0];
            if (!layer || weapon.mount === undefined) continue;
            const placement = computeTurretPlacement(weapon.mount, core.sizeMul);
            const bx = placement.x + Math.cos(placement.angleRad) * (layer.size * 0.5);
            const by = placement.y + Math.sin(placement.angleRad) * (layer.size * 0.5);
            parts.push({
                x: bx,
                y: by,
                angle: placement.angleRad,
                sides: 2,
                size: layer.size,
                width: layer.width,
                isTrapezoid: false,
                isStar: false,
                color: def.color ?? ColorId.Barrel,
                above: false,
                borderWidth: 7.5,
                ...(hasLook(def.id) ? { look: def.id } : {}),
            });
            for (const { def: { sides, color }, x, size, width } of hasLook(def.id) ? [] : computeBarrelParts(def.parts, layer.size, layer.width)) {
                parts.push({
                    x: bx + Math.cos(placement.angleRad) * x,
                    y: by + Math.sin(placement.angleRad) * x,
                    angle: placement.angleRad, sides, size, width, color,
                    isTrapezoid: false, isStar: false, above: false, borderWidth: sides === 2 ? 0 : 7.5,
                });
            }
            parts.push({
                x: placement.x,
                y: placement.y,
                angle: placement.angleRad,
                sides: 1,
                size: 25,
                width: 0,
                isTrapezoid: false,
                isStar: false,
                color: ColorId.Barrel,
                above: false,
                borderWidth: 7.5,
            });
            continue;
        }

        const placedLayers = computeWeaponBarrels(weapon, core.sizeMul);
        if (placedLayers.length === 0) continue;

        if (def.barrelAddon === "launcher") {
            const p = placedLayers[0].placement;
            const sz = 65.5 * SQRT2;
            const w = 33.6;
            parts.push({
                x: Math.cos(p.angleRad) * (sz * 0.5 + p.distance) - Math.sin(p.angleRad) * p.offset,
                y: Math.sin(p.angleRad) * (sz * 0.5 + p.distance) + Math.cos(p.angleRad) * p.offset,
                angle: p.angleRad,
                sides: 2,
                size: sz,
                width: w,
                isTrapezoid: true,
                isStar: false,
                color: ColorId.Barrel,
                above: false,
                borderWidth: 7.5,
            });
        }

        for (const { placement, layer } of placedLayers) {
            const bx = Math.cos(placement.angleRad) * (layer.size * 0.5 + placement.distance) - Math.sin(placement.angleRad) * placement.offset;
            const by = Math.sin(placement.angleRad) * (layer.size * 0.5 + placement.distance) + Math.cos(placement.angleRad) * placement.offset;
            if (hasLook(def.id)) {
                const wearCode = wearVisualCode(weapon.wear);
                parts.push({
                    x: bx, y: by, angle: placement.angleRad, sides: 2, size: layer.size, width: layer.width, isTrapezoid: Boolean(def.trapezoid),
                    isStar: false, color: def.color ?? ColorId.Barrel, above: false, borderWidth: 7.5, look: def.id,
                    ...(wearCode ? { wearCode } : {}),
                    ...(weapon.etchCode ? { etchCode: weapon.etchCode } : {}),
                });
                continue;
            }
            const bAngle = placement.angleRad + (def.trapezoidDirection ?? 0);
            const fixed = computeBarrelParts(def.parts, layer.size, layer.width).map(({ def: { sides, color, behind }, x, size, width }) => ({
                behind,
                part: {
                    x: bx + Math.cos(bAngle) * x,
                    y: by + Math.sin(bAngle) * x,
                    angle: bAngle, sides, size, width, color,
                    isTrapezoid: false, isStar: false, above: false, borderWidth: 7.5,
                },
            }));
            parts.push(...fixed.filter((f) => f.behind).map((f) => f.part));
            parts.push({
                x: bx,
                y: by,
                angle: bAngle,
                sides: 2,
                size: layer.size,
                width: layer.width,
                isTrapezoid: Boolean(def.trapezoid),
                isStar: false,
                color: def.color ?? ColorId.Barrel,
                above: false,
                borderWidth: 7.5,
            });
            parts.push(...fixed.filter((f) => !f.behind).map((f) => f.part));
        }
    }

    appendAddonPreviewParts(postAddon, bodySize, parts, core.id);

    for (const shape of core.emblem.shapes) {
        parts.push({
            x: (shape.x ?? 0) * bodySize,
            y: (shape.y ?? 0) * bodySize,
            angle: ((shape.angleDeg ?? 0) * Math.PI) / 180,
            sides: shape.sides,
            size: shape.size * bodySize,
            width: (shape.width ?? 0) * bodySize,
            isTrapezoid: Boolean(shape.isTrapezoid),
            isStar: Boolean(shape.isStar),
            color: shape.colorId,
            above: true,
            borderWidth: shape.borderWidth ?? 5,
        });
    }

    return [
        ...parts.filter((p) => !p.above),
        {
            x: 0,
            y: 0,
            angle: 0,
            sides: 1,
            size: bodySize,
            width: 0,
            isTrapezoid: false,
            isStar: false,
            color: bodyColorId,
            above: false,
            borderWidth: 7.5,
        },
        ...parts.filter((p) => p.above),
    ];
}

export function previewParts(source: TankPreviewSource, bodyColorId: number): PreviewPart[] {
    if (isBuildInfoRecord(source)) {
        return buildInfoPreviewParts(source, bodyColorId);
    }
    const tank = source;
    const sides = tank.sides || 1;
    const bodySize =
        tank.baseSizeOverride ??
        (sides === 4 ? SQRT2 * 32.5 : sides === 16 ? SQRT2 * 25 : 50);

    const parts: PreviewPart[] = [];
    appendAddonPreviewParts(tank.preAddon, bodySize, parts);

    for (const b of tank.barrels || []) {
        const dist = b.distance ?? 0;
        const bx = Math.cos(b.angle) * (b.size * 0.5 + dist) - Math.sin(b.angle) * b.offset;
        const by = Math.sin(b.angle) * (b.size * 0.5 + dist) + Math.cos(b.angle) * b.offset;
        const bAngle = b.angle + (b.trapezoidDirection || 0);
        const bColor = b.color ?? ColorId.Barrel;

        if (b.addon === "trapLauncher") {
            const tSize = b.width * (20 / 42);
            const tDist = (b.size + tSize) * 0.5;
            parts.push({
                x: bx + Math.cos(bAngle) * tDist,
                y: by + Math.sin(bAngle) * tDist,
                angle: bAngle,
                sides: 2,
                size: tSize,
                width: b.width,
                isTrapezoid: true,
                isStar: false,
                color: ColorId.Barrel,
                above: false,
            });
        }
        parts.push({
            x: bx, y: by, angle: bAngle, sides: 2, size: b.size, width: b.width,
            isTrapezoid: !!b.isTrapezoid, isStar: false, color: bColor, above: false,
        });
    }

    appendAddonPreviewParts(tank.postAddon, bodySize, parts);
    return [...parts.filter(p => !p.above), {
        x: 0, y: 0, angle: 0, sides, size: bodySize, width: sides === 2 ? bodySize * (tank.widthRatio ?? 1) : 0,
        isTrapezoid: !!tank.flags?.displayAsTrapezoid, isStar: !!tank.flags?.displayAsStar, color: bodyColorId, above: false,
    }, ...parts.filter(p => p.above)];
}

interface TankSprite {
    canvas: CachedSurface;
    midX: number;
    midY: number;
    scale: number;
}

function rasterPreview(tank: TankPreviewSource, palette: ColorPalette, color: number, scale: number): TankSprite {
    const parts = previewParts(tank, color);
    // f145/f230: use the union of the unrotated subtree, padded by ten world units.
    let left = 0, top = 0, right = 0, bottom = 0;
    for (const p of parts) {
        if (p.halfArc || p.sides === 2) {
            for (const { x, y } of p.halfArc ? plateOutline(p) : partCorners(p)) {
                left = Math.min(left, x); right = Math.max(right, x);
                top = Math.min(top, y); bottom = Math.max(bottom, y);
            }
        } else {
            const r = p.size * (p.sides === 1 ? 1 : SQRT2);
            left = Math.min(left, p.x - r); right = Math.max(right, p.x + r);
            top = Math.min(top, p.y - r); bottom = Math.max(bottom, p.y + r);
        }
    }
    const pad = 10;
    const w = f32(f32(right - left) + pad * 2), h = f32(f32(bottom - top) + pad * 2);
    const rasterScale = Math.min(scale, 1024 / Math.max(w, h));
    const cw = Math.max(1, Math.trunc(w * rasterScale));
    const ch = Math.max(1, Math.trunc(h * rasterScale));
    const canvas = bakeSurface(cw, ch, true, (ctx) => {
        ctx.lineCap = ctx.lineJoin = "round";
        for (const p of parts) {
            const x = f32((p.x - f32(left - pad)) * rasterScale), y = f32((p.y - f32(top - pad)) * rasterScale);
            const round = p.sides === 1 && !p.halfArc;
            const c = round ? rasterScale : f32(Math.cos(p.angle) * rasterScale);
            const s = round ? 0 : f32(Math.sin(p.angle) * rasterScale);
            ctx.setTransform(c, s, -s, c, x, y);
            drawPreviewPart(ctx, p, palette, 1);
        }
    });
    return { canvas, midX: f32((left + right) * .5 * rasterScale), midY: f32((top + bottom) * .5 * rasterScale), scale: rasterScale };
}

/** Cache the actual backing-pixel crop, without scaling or repainting it during rotation. */
export class TankSpriteCache {
    private sprites = new WeakMap<TankPreviewSource, Map<string, TankSprite>>();
    private readonly allocated: CachedSurface[] = [];
    private lastPaletteVersion = -1;
    private lastCanvasEpoch = -1;
    private plate = WEAPON_BY_ID.shieldplate.plate;
    private plateHealth = WEAPON_BY_ID.shieldplate.rarities;

    public draw(
        ctx: CanvasRenderingContext2D,
        tank: TankPreviewSource,
        palette: ColorPalette,
        cx: number,
        cy: number,
        scale: number,
        dpr: number,
        angle: number,
        centerCrop: boolean,
        bodyColorId: number = ColorId.Tank,
        maxFit?: { w: number; h: number },
        maxRadius?: number
    ): void {
        const { plate, rarities } = WEAPON_BY_ID.shieldplate;
        const ep = canvasEpoch();
        if (
            palette.version !== this.lastPaletteVersion ||
            this.lastCanvasEpoch !== ep ||
            this.plate !== plate ||
            this.plateHealth !== rarities
        ) {
            this.clear();
            this.lastPaletteVersion = palette.version;
            this.lastCanvasEpoch = ep;
            this.plate = plate;
            this.plateHealth = rarities;
        }
        let sizes = this.sprites.get(tank);
        if (!sizes) this.sprites.set(tank, sizes = new Map());
        const cacheKey = `${scale}:${bodyColorId}`;
        let sprite = sizes.get(cacheKey);
        if (!sprite) {
            sprite = rasterPreview(tank, palette, bodyColorId, scale);
            this.allocated.push(sprite.canvas);
            sizes.set(cacheKey, sprite);
        }
        const { canvas } = sprite;
        let unit = scale / (sprite.scale * dpr);
        if (maxFit && maxFit.w > 0 && maxFit.h > 0) {
            const absCos = Math.abs(Math.cos(angle));
            const absSin = Math.abs(Math.sin(angle));
            const rotW = (canvas.width * absCos + canvas.height * absSin) * unit;
            const rotH = (canvas.width * absSin + canvas.height * absCos) * unit;
            const fit = Math.min(1, maxFit.w / Math.max(1, rotW), maxFit.h / Math.max(1, rotH));
            unit *= fit;
        }
        const rawX = (centerCrop ? 0 : sprite.midX) - Math.floor(canvas.width / 2);
        const rawY = (centerCrop ? 0 : sprite.midY) - Math.floor(canvas.height / 2);
        if (maxRadius && maxRadius > 0) {
            const padPx = 8 * sprite.scale;
            const reachX = Math.max(0, Math.max(Math.abs(rawX), Math.abs(rawX + canvas.width)) - padPx);
            const reachY = Math.max(0, Math.max(Math.abs(rawY), Math.abs(rawY + canvas.height)) - padPx);
            const cornerR = Math.hypot(reachX, reachY) * unit;
            if (cornerR > maxRadius) unit *= maxRadius / cornerR;
        }
        const x = rawX * unit;
        const y = rawY * unit;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.drawImage(canvas, x, y, canvas.width * unit, canvas.height * unit);
        ctx.restore();
    }

    public clear(): void {
        for (let i = 0; i < this.allocated.length; i++) releaseSurface(this.allocated[i]);
        this.allocated.length = 0;
        this.sprites = new WeakMap();
    }
}
