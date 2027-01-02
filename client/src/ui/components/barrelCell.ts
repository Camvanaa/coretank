import {
    RARITIES,
    WEAPONS,
    WEAPON_BY_ID,
    etchedLookCode,
    wearTierOf,
    wearVisualCode,
    type BuildInfoWeapon,
    type EtchedBarrel,
    type EtchQuality,
    type Rarity,
    type WeaponId,
} from "../../../../shared/src";
import { createCellElementBadge } from "../../elements/ui";
import { formatBarrelName, formatCount, localizeText } from "../../i18n";
import { ETCH_QUALITY_COLOR } from "../../program/helpers";
import { ColorId } from "../../protocol/constants";
import {
    bakeSurface,
    canvasEpoch,
    releaseSurface,
    watchDomCanvas,
    type CachedSurface,
} from "../../render/canvasGuard";
import type { ColorPalette } from "../../render/colors";
import { PIT_MODULES } from "../../render/pitGear";
import { drawMobBody } from "../../render/mobBodies";
import {
    drawPreviewPart,
    partCorners,
    plateOutline,
    previewParts,
    type PreviewPart,
} from "../../render/geometry";
import { el, noFocus, shade } from "../arena/dom";
import { attachCellLabel, syncCellLabelNow, type CellLabelLines } from "./cellLabel";
import { weaponCellName } from "./cellNames";
import { drawWhenSeen } from "./pictures";
import { getUiRenderContext } from "./renderContext";

const weaponSpriteCache = new Map<string, CachedSurface>();
const barrelTileCache = new Map<string, CachedSurface>();
let lastPaletteVersion = -1;
let lastCanvasEpoch = -1;

function clearSpriteCaches(): void {
    for (const c of weaponSpriteCache.values()) releaseSurface(c);
    for (const c of barrelTileCache.values()) releaseSurface(c);
    weaponSpriteCache.clear();
    barrelTileCache.clear();
}

function syncCaches(palette: ColorPalette): void {
    const ep = canvasEpoch();
    if (palette.version !== lastPaletteVersion || lastCanvasEpoch !== ep) {
        clearSpriteCaches();
        lastPaletteVersion = palette.version;
        lastCanvasEpoch = ep;
    }
}

// Florr-petal style: muzzle tilted -30 deg (upper-right), weapon alone with no tank hull.
const ICON_ANGLE = -Math.PI / 6;
const TARGET_FILL = 0.78;

let cachedCommonBarrelSpan: number | null = null;

/** High-contrast rarity text color for dark grey/slate surfaces (cells still use raw RARITIES hex). */
export function rarityTextColor(rarity: Rarity): string {
    if (rarity === 2) return "#8f98ff"; // Rare: lighten deep indigo for dark-panel legibility
    if (rarity === 3) return "#cf8cff"; // Epic: lighten deep purple for dark-panel legibility
    return RARITIES[rarity]?.color ?? "#ffffff";
}

function weaponIconParts(kind: WeaponId, rarity: Rarity, wear?: number, etchCode = 0): PreviewPart[] {
    const def = WEAPON_BY_ID[kind];
    if (!def) return [];
    const sampleWeapon: BuildInfoWeapon =
        def.mountType === "body"
            ? { kind, rarity }
            : def.mountType === "turret"
              ? { kind, rarity, mount: 0 }
              : { kind, rarity, mount: 0, aim: 0, etchCode, ...(wear !== undefined ? { wear } : {}) };
    const rawIdx = WEAPONS.findIndex((w) => w.id === kind);
    const idx = rawIdx >= 0 ? rawIdx : WEAPONS.length;
    const wearCode = wearVisualCode(wear);
    const all = previewParts(
        { buildId: -8000 - idx * 10 - rarity - wearCode * 1000, core: "tick", weapons: [sampleWeapon] },
        ColorId.Tank
    );

    // Strip core emblem shapes (`above`) AND the tank hull circle so only the weapon itself is drawn.
    return all.filter((p) => !p.above && !(p.sides === 1 && p.x === 0 && p.y === 0 && p.color === ColorId.Tank));
}

interface Bounds2D {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

function measureRotatedBounds(parts: readonly PreviewPart[], angle: number): Bounds2D {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    const includePoint = (wx: number, wy: number, pad: number) => {
        const rx = wx * ca - wy * sa;
        const ry = wx * sa + wy * ca;
        if (rx - pad < minX) minX = rx - pad;
        if (rx + pad > maxX) maxX = rx + pad;
        if (ry - pad < minY) minY = ry - pad;
        if (ry + pad > maxY) maxY = ry + pad;
    };

    for (const p of parts) {
        const pad = (p.borderWidth ?? 7.5) * 0.55;
        if (p.halfArc || p.sides === 2) {
            for (const { x, y } of p.halfArc ? plateOutline(p) : partCorners(p)) includePoint(x, y, pad);
        } else {
            const rad = p.size * (p.sides === 1 ? 1 : Math.SQRT2);
            includePoint(p.x, p.y, rad + pad);
        }
    }
    return { minX, maxX, minY, maxY };
}

/**
 * Compute ONE common bounding span across all barrels (neither body modules nor plates) and all 8 rarities
 * at -30 deg tilt so relative lengths, widths, stacked layers, and rarity thickness read directly.
 */
function getCommonBarrelSpan(): number {
    if (cachedCommonBarrelSpan !== null) return cachedCommonBarrelSpan;
    let maxSpan = 1;
    for (const def of WEAPONS) {
        if (def.mountType === "body" || def.plate) continue;
        for (const r of RARITIES) {
            const parts = weaponIconParts(def.id, r.id);
            if (!parts.length) continue;
            const b = measureRotatedBounds(parts, ICON_ANGLE);
            const span = Math.max(b.maxX - b.minX, b.maxY - b.minY);
            if (span > maxSpan) maxSpan = span;
        }
    }
    cachedCommonBarrelSpan = maxSpan;
    return cachedCommonBarrelSpan;
}

export type IconLabelLines = CellLabelLines;

function resolveLabelLines(named: boolean | IconLabelLines): IconLabelLines {
    return typeof named === "number" ? named : named ? 1 : 0;
}

/** Standalone module pictures in a 40-unit cell. Neither has a tank attachment. */
function drawModule(
    ctx: CanvasRenderingContext2D,
    kind: "magnet" | "nanobots" | keyof typeof PIT_MODULES,
    size: number,
    palette: ColorPalette,
    named: boolean | IconLabelLines = false
): void {
    const lines = resolveLabelLines(named);
    if (kind !== "magnet" && kind !== "nanobots") {
        ctx.translate(size / 2, size * (lines === 2 ? 0.28 : lines === 1 ? 0.365 : 0.5));
        const s = size * (lines === 2 ? 0.27 : lines === 1 ? 0.34 : 0.44);
        ctx.scale(s, s);
        return drawMobBody(ctx, PIT_MODULES[kind](), .09, {
            fill: c => palette.ofHex(c).fill,
            outline: (c, line) => line === "shade" ? palette.ofHex(c).stroke : palette.ofHex(line).fill,
        });
    }
    ctx.scale(size / 40, size / 40);
    ctx.translate(20, lines === 2 ? 11.4 : lines === 1 ? 14.4 : 18.2);
    if (lines === 2) ctx.scale(0.65, 0.65);
    else if (lines === 1) ctx.scale(0.8, 0.8);
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.4;
    if (kind === "magnet") {
        ctx.rotate(Math.PI / 4);
        ctx.translate(0, 2);
        ctx.beginPath();
        ctx.moveTo(-12, -11);
        ctx.arc(0, 0, 12, Math.PI, 0, true);
        ctx.lineTo(12, -11);
        ctx.lineTo(4, -11);
        ctx.arc(0, 0, 4, 0, Math.PI);
        ctx.lineTo(-4, -11);
        ctx.closePath();
        ctx.fillStyle = "#f14e54";
        ctx.strokeStyle = "#6e1f24";
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#5c6066";
        for (const x of [-12, 4]) {
            ctx.fillRect(x, -17, 8, 6);
            ctx.strokeRect(x, -17, 8, 6);
        }
        return;
    }

    const hex = (x: number, y: number, r: number) => {
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const angle = i * Math.PI / 3;
            ctx.lineTo(x + r * Math.sin(angle), y + r * Math.cos(angle));
        }
        ctx.closePath();
        ctx.fillStyle = "#8dff8a";
        ctx.strokeStyle = "#2c6b36";
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x - r * .54, y - r * .16, r * 1.08, r * .32);
        ctx.fillRect(x - r * .16, y - r * .54, r * .32, r * 1.08);
    };
    hex(-7, 6.7, 8);
    hex(7, 6.7, 8);
    hex(0, -6, 8.8);
}

function renderWeaponSprite(
    kind: WeaponId,
    rarity: Rarity,
    palette: ColorPalette,
    sizePx: number,
    dpr: number,
    named: boolean | IconLabelLines = false,
    wear?: number,
    etchCode = 0
): CachedSurface {
    syncCaches(palette);
    const lines = resolveLabelLines(named);
    const bw = Math.max(1, Math.round(sizePx * dpr));
    const wearCode = wearVisualCode(wear);
    const cacheKey = `${kind}:${rarity}:${bw}:${lines}:${etchCode || wearCode}`;
    const cached = weaponSpriteCache.get(cacheKey);
    if (cached) return cached;
    if (weaponSpriteCache.size >= 640) {
        for (const c of weaponSpriteCache.values()) releaseSurface(c);
        weaponSpriteCache.clear();
    }

    if (kind === "magnet" || kind === "nanobots" || kind === "wardrum" || kind === "crest" || kind === "fang") {
        const surface = bakeSurface(bw, bw, true, (ctx) => {
            drawModule(ctx, kind, bw, palette, lines);
        });
        weaponSpriteCache.set(cacheKey, surface);
        return surface;
    }
    const parts = weaponIconParts(kind, rarity, wear, etchCode);
    if (!parts.length) return bakeSurface(bw, bw, true, () => {});

    const isBody = WEAPON_BY_ID[kind]?.mountType === "body", isPlate = WEAPON_BY_ID[kind]?.plate !== undefined;
    const angle = isBody ? 0 : ICON_ANGLE;
    const bounds = measureRotatedBounds(parts, angle);
    const bodySpan = Math.max(1, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
    const commonSpan = getCommonBarrelSpan();
    // Power-blend individual barrel span with global max span so short barrels stay bold & legible on compact florr tiles
    // while longer/multi-stage barrels still read visibly larger.
    const referenceSpan = isBody || isPlate
        ? bodySpan
        : Math.max(bodySpan * 1.06, Math.pow(bodySpan, 0.52) * Math.pow(commonSpan, 0.48));
    const fill = lines === 2 ? 0.56 : lines === 1 ? 0.69 : TARGET_FILL;
    const scale = (bw * fill) / referenceSpan;
    const minWorldBorder = (bw * 0.038) / Math.max(1e-4, scale);

    const midX = (bounds.minX + bounds.maxX) * 0.5;
    const midY = (bounds.minY + bounds.maxY) * 0.5;
    // Named cells reserve a clean bottom band for 1–2 line weapon names while keeping icons clear of corner badges.
    const centerX = bw * 0.5;
    const centerY = bw * (lines === 2 ? 0.305 : lines === 1 ? 0.405 : 0.485);

    const surface = bakeSurface(bw, bw, true, (ctx) => {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.save();
        ctx.translate(centerX - midX * scale, centerY - midY * scale);
        ctx.scale(scale, scale);
        ctx.rotate(angle);

        for (const p of parts) {
            const iconPart = (p.borderWidth ?? 7.5) < minWorldBorder ? { ...p, borderWidth: minWorldBorder } : p;
            ctx.save();
            ctx.translate(p.x, p.y);
            if (p.sides !== 1 || p.halfArc) ctx.rotate(p.angle);
            drawPreviewPart(ctx, iconPart, palette, 1);
            ctx.restore();
        }

        // Spiked Armor body mount: cut a hollow inner ring so the spike collar floats on its own with no tank hull.
        if (isBody) {
            const innerRadius = 36;
            ctx.save();
            ctx.globalCompositeOperation = "destination-out";
            ctx.beginPath();
            ctx.arc(0, 0, innerRadius, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            const { stroke } = palette.get(ColorId.Border);
            ctx.strokeStyle = stroke;
            ctx.lineWidth = Math.max(7.5, minWorldBorder);
            ctx.beginPath();
            ctx.arc(0, 0, innerRadius, 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.restore();
    });

    weaponSpriteCache.set(cacheKey, surface);
    return surface;
}

export function drawWeaponIcon(
    canvas: HTMLCanvasElement,
    kind: WeaponId,
    rarity: Rarity,
    sizePx = 76,
    dpr = window.devicePixelRatio || 1,
    named: boolean | IconLabelLines = false,
    wear?: number,
    etchCode = 0
): void {
    const { palette } = getUiRenderContext();
    const sprite = renderWeaponSprite(kind, rarity, palette, sizePx, dpr, named, wear, etchCode);
    if (canvas.width !== sprite.width) canvas.width = sprite.width;
    if (canvas.height !== sprite.height) canvas.height = sprite.height;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sprite, 0, 0);
    watchDomCanvas(canvas, (c) => drawWeaponIcon(c, kind, rarity, sizePx, dpr, named, wear, etchCode));
}

/**
 * Cached flat florr-style rounded square rarity tile (even border at 7.5% of the width) with the exact hull-free weapon icon inside.
 * Used for Expedition ground drops so pickups on the floor match inventory item cells 1:1.
 */
export function renderBarrelTileSprite(
    kind: WeaponId,
    rarity: Rarity,
    palette: ColorPalette,
    sizePx = 56,
    dpr = 1
): CachedSurface {
    syncCaches(palette);
    const bw = Math.max(16, Math.round(sizePx * dpr));
    const cacheKey = `${kind}:${rarity}:${bw}`;
    const cached = barrelTileCache.get(cacheKey);
    if (cached) return cached;

    // Resolve the inner weapon sprite before opening the tile baker surface.
    const weaponSprite = renderWeaponSprite(kind, rarity, palette, sizePx * 0.88, dpr);
    const rarityDef = RARITIES[rarity] ?? RARITIES[0];
    const fill = rarityDef.color;
    const stroke = shade(fill);
    const borderW = Math.max(3, Math.round(bw * 0.083));
    const radius = Math.max(2, Math.round(bw * 0.06));
    const pad = (bw - weaponSprite.width) * 0.5;

    const surface = bakeSurface(bw, bw, true, (ctx) => {
        // Two-fill florr plate: softly rounded darker outer frame with a crisp square inner face.
        ctx.beginPath();
        ctx.roundRect(0, 0, bw, bw, radius);
        ctx.fillStyle = stroke;
        ctx.fill();

        ctx.fillStyle = fill;
        ctx.fillRect(borderW, borderW, bw - borderW * 2, bw - borderW * 2);

        ctx.drawImage(weaponSprite, pad, pad + bw * 0.015);
    });

    if (barrelTileCache.size >= 256) {
        for (const c of barrelTileCache.values()) releaseSurface(c);
        barrelTileCache.clear();
    }
    barrelTileCache.set(cacheKey, surface);
    return surface;
}

export interface BarrelCellOptions {
    kind: WeaponId;
    rarity: Rarity;
    count?: number;
    /** The weapon's name at the foot. */
    named?: boolean;
    /** Can be clicked; what a click does is up to the panel. */
    pressable?: boolean;
    extraClass?: string;
    /** Optional CS float wear for Weapon Case instances. */
    wear?: number;
    /** Optional StatTrak™ kill counter badge. */
    statTrak?: boolean;
    /** Optional etching quality (1..6) for programmable barrel cells. */
    quality?: EtchQuality;
    etched?: EtchedBarrel;
}

/** ×4, tilted over the top right corner of a cell. */
export function createCountTag(count: number): HTMLElement {
    return el("span", "ct-cell-qty ol-thin", {}, [`×${formatCount(count)}`]);
}

/** A single one needs no number. */
export function setCellCount(cell: HTMLElement, count: number): void {
    const existing = cell.querySelector(".ct-cell-qty");
    if (count > 1) {
        const text = `×${formatCount(count)}`;
        if (existing) {
            if (existing.textContent !== text) existing.textContent = text;
        } else {
            cell.append(createCountTag(count));
        }
    } else if (existing) {
        existing.remove();
    }
    const name = formatBarrelName(cell.dataset.stack as WeaponId, Number(cell.dataset.rarity));
    const aria = count > 1 ? `${name} ×${count}` : name;
    if (cell.getAttribute("aria-label") !== aria) cell.setAttribute("aria-label", aria);
}

/** A square in the colours of a rarity. */
export function paintRarity(node: HTMLElement, rarity: Rarity): void {
    const { color } = RARITIES[rarity];
    node.style.setProperty("--rc", color);
    node.style.setProperty("--rd", shade(color));
}

/** A barrel as everywhere in the game: its picture on its rarity. The panels lay it out, and draw it once it is in sight. */
export function createBarrelCell({ kind, rarity, count = 1, named = false, pressable = false, extraClass = "", wear, statTrak, etched, quality = etched?.quality }: BarrelCellOptions): HTMLElement {
    const canvas = el("canvas", "ct-cell-canvas", { "aria-hidden": "true" });
    const etchCode = etched ? etchedLookCode(etched) : quality ?? 0;
    const elemBadge = createCellElementBadge(kind);
    const wearTag = wear !== undefined
        ? (() => {
            const tier = wearTierOf(wear);
            return el("span", "ct-cell-wear ol-thin", {
                style: `background:${tier.color};border-color:${shade(tier.color)}`,
            }, [localizeText(tier.shortName)]);
        })()
        : null;
    const stTag = statTrak ? el("span", "ct-cell-st ol-thin", {}, ["ST"]) : null;
    const lbl = named ? el("span", "ct-cell-lbl ol-thin") : null;
    const node = el(
        pressable ? "button" : "div",
        `ct-cell ${wear !== undefined ? "is-case-inst" : ""} ${extraClass}`.trim(),
        { ...(pressable ? { type: "button" } : { role: "img" }), "data-stack": kind, "data-rarity": rarity },
        [
            canvas,
            ...(elemBadge ? [elemBadge] : []),
            ...(wearTag ? [wearTag] : []),
            ...(stTag ? [stTag] : []),
            ...(lbl ? [lbl] : []),
        ]
    );
    let drawnSize = 0;
    let drawnLines: IconLabelLines = named ? 1 : 0;
    if (lbl) {
        attachCellLabel(node, lbl, {
            getText: () => weaponCellName(kind),
            onLinesChange: (lines) => {
                if (drawnSize > 0 && lines !== drawnLines) {
                    drawnLines = lines;
                    drawWeaponIcon(canvas, kind, rarity, drawnSize, undefined, lines, wear, etchCode);
                }
            },
        });
    }
    drawWhenSeen(canvas, (size) => {
        drawnSize = size;
        drawnLines = lbl ? syncCellLabelNow(node) : 0;
        drawWeaponIcon(canvas, kind, rarity, size, undefined, drawnLines, wear, etchCode);
    });
    setCellCount(node, count);
    if (quality !== undefined) {
        const qColor = ETCH_QUALITY_COLOR[quality];
        node.style.setProperty("--rc", qColor);
        node.style.setProperty("--rd", shade(qColor));
    } else {
        paintRarity(node, rarity);
    }
    if (pressable) noFocus(node);
    return node;
}
