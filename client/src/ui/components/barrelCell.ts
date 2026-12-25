import {
    RARITIES,
    WEAPONS,
    WEAPON_BY_ID,
    type LoadoutWeapon,
    type Rarity,
    type WeaponId,
} from "../../../../shared/src";
import { formatBarrelName, formatCount, getCatalogLocale, localizeText } from "../../i18n";
import { ColorId } from "../../protocol/constants";
import type { ColorPalette } from "../../render/colors";
import { PIT_MODULES } from "../../render/pitGear";
import { drawMobBody } from "../../render/mobBodies";
import {
    TRAPEZOID_FLARE,
    drawPreviewPart,
    plateOutline,
    previewParts,
    type PreviewPart,
} from "../../render/geometry";
import { el, noFocus, shade } from "../arena/dom";
import { drawWhenSeen } from "./pictures";
import { getUiRenderContext } from "./renderContext";

const weaponSpriteCache = new Map<string, HTMLCanvasElement>();
const barrelTileCache = new Map<string, HTMLCanvasElement>();
let lastPaletteVersion = -1;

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

function weaponIconParts(kind: WeaponId, rarity: Rarity): PreviewPart[] {
    const def = WEAPON_BY_ID[kind];
    if (!def) return [];
    const sampleWeapon: LoadoutWeapon =
        def.mountType === "body"
            ? { kind, rarity }
            : def.mountType === "turret"
              ? { kind, rarity, mount: 0 }
              : { kind, rarity, mount: 0, aim: 0 };
    const idx = WEAPONS.findIndex((w) => w.id === kind);
    const all = previewParts(
        { buildId: -8000 - idx * 10 - rarity, core: "tick", weapons: [sampleWeapon] },
        ColorId.Tank
    );

    // Strip core emblem shapes (`above`) AND the tank hull circle so only the weapon itself is drawn.
    const parts = all.filter((p) => {
        if (p.above) return false;
        if (p.sides === 1 && p.x === 0 && p.y === 0 && p.color === ColorId.Tank) return false;
        return true;
    });

    if (kind === "dronebay") {
        // Distinguish the three trapezoid spawners with a tiny silhouette of what they deploy.
        parts.push({
            x: 92,
            y: 0,
            angle: 0,
            sides: 3,
            size: 15,
            width: 0,
            isTrapezoid: false,
            isStar: false,
            color: 21,
            above: false,
            borderWidth: 6,
        });
    } else if (kind === "autodrone") {
        parts.push(
            {
                x: 92,
                y: 0,
                angle: 0,
                sides: 3,
                size: 15,
                width: 0,
                isTrapezoid: false,
                isStar: false,
                color: 21,
                above: false,
                borderWidth: 6,
            },
            {
                x: 92,
                y: 0,
                angle: 0,
                sides: 1,
                size: 5.5,
                width: 0,
                isTrapezoid: false,
                isStar: false,
                color: 23,
                above: false,
                borderWidth: 3.5,
            }
        );
    } else if (kind === "factory") {
        parts.push(
            {
                x: 108,
                y: 0,
                angle: 0,
                sides: 2,
                size: 17,
                width: 10.5,
                isTrapezoid: false,
                isStar: false,
                color: ColorId.Barrel,
                above: false,
                borderWidth: 5,
            },
            {
                x: 93,
                y: 0,
                angle: Math.PI / 4,
                sides: 4,
                size: 14,
                width: 0,
                isTrapezoid: false,
                isStar: false,
                color: 21,
                above: false,
                borderWidth: 6,
            }
        );
    } else if (kind === "thruster") {
        // Rear propulsion chevron distinguishes the shorter thruster barrel from Cannon.
        parts.push({
            x: 98,
            y: 0,
            angle: Math.PI,
            sides: 3,
            size: 14,
            width: 0,
            isTrapezoid: false,
            isStar: false,
            color: 25,
            above: false,
            borderWidth: 5.5,
        });
    }
    return parts;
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
        if (p.halfArc) {
            for (const { x, y } of plateOutline(p)) includePoint(x, y, pad);
        } else if (p.sides === 2) {
            const pc = Math.cos(p.angle);
            const ps = Math.sin(p.angle);
            const hx = p.size * 0.5;
            const hyBack = p.width * 0.5;
            const hyFront = p.isTrapezoid ? hyBack * TRAPEZOID_FLARE : hyBack;
            for (const [lx, ly] of [
                [-hx, -hyBack],
                [-hx, hyBack],
                [hx, -hyFront],
                [hx, hyFront],
            ] as const) {
                includePoint(p.x + lx * pc - ly * ps, p.y + lx * ps + ly * pc, pad);
            }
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

/** Standalone module pictures in a 40-unit cell. Neither has a tank attachment. */
function drawModule(ctx: CanvasRenderingContext2D, kind: "magnet" | "nanobots" | keyof typeof PIT_MODULES, size: number, palette: ColorPalette): void {
    if (kind !== "magnet" && kind !== "nanobots") {
        ctx.translate(size / 2, size / 2);
        ctx.scale(size * .44, size * .44);
        return drawMobBody(ctx, PIT_MODULES[kind](), .09, {
            fill: c => palette.ofHex(c).fill,
            outline: (c, line) => line === "shade" ? palette.ofHex(c).stroke : palette.ofHex(line).fill,
        });
    }
    ctx.scale(size / 40, size / 40);
    ctx.translate(20, 18.2);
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
    dpr: number
): HTMLCanvasElement {
    if (palette.version !== lastPaletteVersion) {
        weaponSpriteCache.clear();
        barrelTileCache.clear();
        lastPaletteVersion = palette.version;
    }
    const bw = Math.max(1, Math.round(sizePx * dpr));
    const cacheKey = `${kind}:${rarity}:${bw}`;
    const cached = weaponSpriteCache.get(cacheKey);
    if (cached) return cached;
    if (weaponSpriteCache.size >= 640) weaponSpriteCache.clear();

    const canvas = document.createElement("canvas");
    canvas.width = bw;
    canvas.height = bw;
    const ctx = canvas.getContext("2d")!;
    if (kind === "magnet" || kind === "nanobots" || kind === "wardrum" || kind === "crest" || kind === "fang") {
        drawModule(ctx, kind, bw, palette);
        weaponSpriteCache.set(cacheKey, canvas);
        return canvas;
    }
    const parts = weaponIconParts(kind, rarity);
    if (!parts.length) return canvas;

    const isBody = WEAPON_BY_ID[kind]?.mountType === "body", isPlate = WEAPON_BY_ID[kind]?.plate !== undefined;
    const angle = isBody ? 0 : ICON_ANGLE;
    const bounds = measureRotatedBounds(parts, angle);
    const bodySpan = Math.max(1, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
    const referenceSpan = isBody || isPlate ? bodySpan : getCommonBarrelSpan();
    const scale = (bw * TARGET_FILL) / referenceSpan;

    const midX = (bounds.minX + bounds.maxX) * 0.5;
    const midY = (bounds.minY + bounds.maxY) * 0.5;
    // Slight upward bias keeps icons cleanly clear of bottom rarity labels.
    const centerX = bw * 0.5;
    const centerY = bw * 0.455;

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.save();
    ctx.translate(centerX - midX * scale, centerY - midY * scale);
    ctx.scale(scale, scale);
    ctx.rotate(angle);

    for (const p of parts) {
        ctx.save();
        ctx.translate(p.x, p.y);
        if (p.sides !== 1 || p.halfArc) ctx.rotate(p.angle);
        drawPreviewPart(ctx, p, palette.get(p.color), 1);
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
        ctx.lineWidth = 7.5;
        ctx.beginPath();
        ctx.arc(0, 0, innerRadius, 0, Math.PI * 2);
        ctx.stroke();
    }
    ctx.restore();

    weaponSpriteCache.set(cacheKey, canvas);
    return canvas;
}

export function drawWeaponIcon(
    canvas: HTMLCanvasElement,
    kind: WeaponId,
    rarity: Rarity,
    sizePx = 76,
    dpr = window.devicePixelRatio || 1
): void {
    const { palette } = getUiRenderContext();
    const sprite = renderWeaponSprite(kind, rarity, palette, sizePx, dpr);
    if (canvas.width !== sprite.width) canvas.width = sprite.width;
    if (canvas.height !== sprite.height) canvas.height = sprite.height;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sprite, 0, 0);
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
): HTMLCanvasElement {
    if (palette.version !== lastPaletteVersion) {
        weaponSpriteCache.clear();
        barrelTileCache.clear();
        lastPaletteVersion = palette.version;
    }
    const bw = Math.max(16, Math.round(sizePx * dpr));
    const cacheKey = `${kind}:${rarity}:${bw}`;
    const cached = barrelTileCache.get(cacheKey);
    if (cached) return cached;

    const canvas = document.createElement("canvas");
    canvas.width = bw;
    canvas.height = bw;
    const ctx = canvas.getContext("2d")!;
    const rarityDef = RARITIES[rarity] ?? RARITIES[0];
    const fill = rarityDef.color;
    const borderW = Math.max(2, Math.round(bw * 0.075));
    const radius = Math.max(3, Math.round(bw * 0.095));
    const inset = borderW * 0.5;

    ctx.beginPath();
    ctx.roundRect(inset, inset, bw - borderW, bw - borderW, radius);
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.lineWidth = borderW;
    ctx.strokeStyle = shade(fill);
    ctx.beginPath();
    ctx.roundRect(inset, inset, bw - borderW, bw - borderW, radius);
    ctx.stroke();

    // Draw the exact hull-free weapon sprite centered slightly inside the frame
    const weaponSprite = renderWeaponSprite(kind, rarity, palette, sizePx * 0.88, dpr);
    const pad = (bw - weaponSprite.width) * 0.5;
    ctx.drawImage(weaponSprite, pad, pad + bw * 0.03);

    if (barrelTileCache.size >= 256) barrelTileCache.clear();
    barrelTileCache.set(cacheKey, canvas);
    return canvas;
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
}

/** ×4, tilted over the top right corner of a cell. */
export function createCountTag(count: number): HTMLElement {
    return el("span", "ct-cell-qty ol-thin", {}, [`×${formatCount(count)}`]);
}

/** A single one needs no number. */
export function setCellCount(cell: HTMLElement, count: number): void {
    cell.querySelector(".ct-cell-qty")?.remove();
    if (count > 1) cell.append(createCountTag(count));
    const name = formatBarrelName(cell.dataset.stack as WeaponId, Number(cell.dataset.rarity));
    cell.setAttribute("aria-label", count > 1 ? `${name} ×${count}` : name);
}

/** A square in the colours of a rarity. */
export function paintRarity(node: HTMLElement, rarity: Rarity): void {
    const { color } = RARITIES[rarity];
    node.style.setProperty("--rc", color);
    node.style.setProperty("--rd", shade(color));
}

/** The name with a place to break it: Chinese has none of its own, and two characters stand well alone. A long word like "Streamliner" may be broken in its middle. */
function cellName(kind: WeaponId): string {
    const name = localizeText(WEAPON_BY_ID[kind].name);
    if (getCatalogLocale() === "zh") return name.length > 4 ? `${name.slice(0, 2)}\u200b${name.slice(2)}` : name;
    return name.replace(/\w{9,}/, (word) => `${word.slice(0, Math.ceil(word.length / 2))}\u00ad${word.slice(Math.ceil(word.length / 2))}`);
}

/** A barrel as everywhere in the game: its picture on its rarity. The panels lay it out, and draw it once it is in sight. */
export function createBarrelCell({ kind, rarity, count = 1, named = false, pressable = false, extraClass = "" }: BarrelCellOptions): HTMLElement {
    const canvas = el("canvas", "ct-cell-canvas", { "aria-hidden": "true" });
    drawWhenSeen(canvas, (size) => drawWeaponIcon(canvas, kind, rarity, size));
    const node = el(
        pressable ? "button" : "div",
        `ct-cell ${extraClass}`.trim(),
        { ...(pressable ? { type: "button" } : { role: "img" }), "data-stack": kind, "data-rarity": rarity },
        [canvas, ...(named ? [el("span", "ct-cell-lbl ol-thin", {}, [cellName(kind)])] : [])]
    );
    setCellCount(node, count);
    paintRarity(node, rarity);
    if (pressable) noFocus(node);
    return node;
}
