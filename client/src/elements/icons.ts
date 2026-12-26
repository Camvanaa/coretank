import { shade } from "../ui/arena/dom";
import { ELEMENTS, REACTIONS, type Element, type Reaction } from "./catalog";

const FALLBACK_ELEMENT_COLORS: Readonly<Record<Element, string>> = {
    fire: "#f05a3a",
    water: "#2d9cff",
    ice: "#6ad8f5",
    lightning: "#b16cf7",
    wind: "#3ed6a4",
    earth: "#d8a43b",
    grass: "#6fcf3e",
};

export const PHYSICAL_COLOR = "#8e99a6";
export const BLUNT_COLOR = "#c98b4b";
export const FROZEN_STATUS_FILL = "#42bfe6";
export const FROZEN_STATUS_BORDER = "#1c5d73";
export const SUPERCONDUCT_STATUS_FILL = "#6d8be0";
export const SUPERCONDUCT_STATUS_BORDER = "#32457a";
export const QUICKEN_STATUS_FILL = "#8fd13c";
export const QUICKEN_STATUS_BORDER = "#5a8a21";
export const BURNING_STATUS_FILL = "#f06428";
export const BURNING_STATUS_BORDER = "#782b0c";

export type AuraBadgeAccent = "burn" | "quicken";

function parseHex(hex: string): [number, number, number] {
    const clean = hex.replace("#", "");
    const full = clean.length === 3
        ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
        : clean.slice(0, 6);
    const n = parseInt(full, 16);
    if (!Number.isFinite(n)) return [160, 168, 178];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: readonly [number, number, number]): string {
    const c = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    return `#${((1 << 24) | (c(r) << 16) | (c(g) << 8) | c(b)).toString(16).slice(1)}`;
}

function relLuminance(hex: string): number {
    const [r, g, b] = parseHex(hex).map((v) => v / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Lift dark hues so they remain legible on dark tooltip panels and dark outlines. */
export function readableOnDark(hex: string): string {
    const lum = relLuminance(hex);
    if (lum >= 0.42) return hex;
    const boost = Math.min(0.45, (0.46 - lum) * 1.15);
    const [r, g, b] = parseHex(hex);
    return toHex([r + (255 - r) * boost, g + (255 - g) * boost, b + (255 - b) * boost]);
}

export function elementFill(el: Element): string {
    const c = ELEMENTS[el]?.color;
    return typeof c === "string" && c.startsWith("#") ? c : FALLBACK_ELEMENT_COLORS[el];
}

export function elementBorder(el: Element): string {
    return shade(elementFill(el));
}

export function elementTextColor(el: Element): string {
    return readableOnDark(elementFill(el));
}

export function reactionColor(reaction: Reaction): string {
    const c = REACTIONS[reaction]?.color;
    return typeof c === "string" && c.startsWith("#") ? c : "#ffe869";
}

export function reactionTextColor(reaction: Reaction): string {
    return readableOnDark(reactionColor(reaction));
}

/** High-contrast foreground for an element glyph inside a flat filled badge. */
export function badgeGlyphColor(bgHex: string): string {
    return relLuminance(bgHex) > 0.72 ? "#1e242c" : "#ffffff";
}

/**
 * Original geometric flat icons on a 24x24 grid matching CoreTank's diep/florr vector language.
 * All silhouettes are kept bold and simple so they remain sharp at 12px-26px.
 */
const SVG_GLYPHS: Readonly<Record<Element | "physical" | "blunt", string>> = {
    // Angular twin-crest geometric flame with inner diamond cutout
    fire:
        '<path fill="currentColor" fill-rule="evenodd" d="M12 2.4L15.4 8.2L18.6 6.6L18.8 13.6L15.5 20.6H8.5L5.2 13.6L5.4 6.6L8.6 8.2ZM12 10.6L14.5 14.8L12 18.2L9.5 14.8Z"/>',
    // Bold geometric droplet with an internal wave-eye cutout
    water:
        '<path fill="currentColor" fill-rule="evenodd" d="M12 2.6C12 2.6 18.6 10.2 18.6 14.7A6.6 6.6 0 1 1 5.4 14.7C5.4 10.2 12 2.6 12 2.6ZM8.3 15.1Q12 12.1 15.7 15.1Q12 18 8.3 15.1Z"/>',
    // Faceted 6-point hexagonal crystal prism with inner hexagonal core cutout
    ice:
        '<path fill="currentColor" fill-rule="evenodd" d="M12 2.4L14.3 7.9L20.3 7.2L16.6 12L20.3 16.8L14.3 16.1L12 21.6L9.7 16.1L3.7 16.8L7.4 12L3.7 7.2L9.7 7.9ZM12 9.4L14.3 10.7V13.3L12 14.6L9.7 13.3V10.7Z"/>',
    // Crisp stepped twin-edge bolt with small corner spark pips
    lightning:
        '<polygon fill="currentColor" points="14.9,2.4 5.8,12.5 11.4,12.5 8.8,21.6 18.4,10.8 12.8,10.8"/><polygon fill="currentColor" points="5.5,5.6 7.4,7.4 5.5,9.2 3.6,7.4"/><polygon fill="currentColor" points="18.6,15.2 20.4,17 18.6,18.8 16.8,17"/>',
    // Three stacked aerodynamic flat wind-vane arcs
    wind:
        '<g fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 8.8H14.4A2.3 2.3 0 1 0 14.4 4.2"/><path d="M3.4 12.8H17.6A2.3 2.3 0 1 1 17.6 17.4"/><path d="M5.6 16.8H11.8A1.9 1.9 0 1 1 11.8 20.4"/></g>',
    // Stepped hexagonal monolith crystal with diamond facet cutout and central core
    earth:
        '<path fill="currentColor" fill-rule="evenodd" d="M7.4 4.2H16.6L20.6 11.8L17.2 19.8H6.8L3.4 11.8ZM12 7.5L16.2 12L12 16.5L7.8 12Z"/><polygon fill="currentColor" points="12,10.1 13.8,12 12,13.9 10.2,12"/>',
    // Symmetric geometric triple-blade botanical sprout
    grass:
        '<polygon fill="currentColor" points="12,2.8 14.6,9 12,15.4 9.4,9"/><polygon fill="currentColor" points="11.2,20.2 4.6,15.4 4.2,8.4 10.4,11.6"/><polygon fill="currentColor" points="12.8,20.2 19.4,15.4 19.8,8.4 13.6,11.6"/>',
    // Neutral geometric shell reticle for Physical
    physical:
        '<circle cx="12" cy="12" r="6.2" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><g stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="3" x2="12" y2="5.4"/><line x1="12" y1="18.6" x2="12" y2="21"/><line x1="3" y1="12" x2="5.4" y2="12"/><line x1="18.6" y1="12" x2="21" y2="12"/></g>',
    // Flat geometric heavy impact hammer wedge for Blunt
    blunt:
        '<polygon fill="currentColor" points="5.2,5.6 18.8,5.6 20.4,11.2 15.2,13 14.2,20.2 9.8,20.2 8.8,13 3.6,11.2"/>',
};

const FROZEN_GLYPH_SVG =
    '<path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M8.2 10.6V7.6A3.8 3.8 0 0 1 15.8 7.6V10.6"/>' +
    '<path fill="currentColor" fill-rule="evenodd" d="M5.4 10.6H18.6L19.6 14.8L16.8 20.6H7.2L4.4 14.8ZM12 12.6L14.4 15.5L12 18.4L9.6 15.5Z"/>';

const SUPERCONDUCT_GLYPH_SVG =
    '<polygon fill="currentColor" points="5.2,6.4 10.2,4.2 8.8,10.4 5.2,12.6"/>' +
    '<polygon fill="currentColor" points="18.8,6.4 13.8,4.2 15.2,10.4 18.8,12.6"/>' +
    '<polygon fill="currentColor" points="12,21.2 6.4,14.2 10,14.2 10,9.2 14,9.2 14,14.2 17.6,14.2"/>';

export function getElementIconSvg(el: Element | null): string {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${SVG_GLYPHS[el ?? "physical"]}</svg>`;
}

export function getBluntIconSvg(): string {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${SVG_GLYPHS.blunt}</svg>`;
}

export function getFrozenStatusSvg(): string {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${FROZEN_GLYPH_SVG}</svg>`;
}

export function getSuperconductStatusSvg(): string {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${SUPERCONDUCT_GLYPH_SVG}</svg>`;
}

export function getCrystalShieldSvg(el: Element): string {
    const fill = elementFill(el);
    const border = elementBorder(el);
    const fg = badgeGlyphColor(fill);
    return (
        `<svg viewBox="0 0 24 24" aria-hidden="true">` +
        `<polygon points="12,1.6 21,5.6 19.4,15.6 12,22.4 4.6,15.6 3,5.6" fill="${fill}" stroke="${border}" stroke-width="2.1" stroke-linejoin="round"/>` +
        `<g transform="translate(5.4 5.4) scale(0.55)" style="color:${fg}">${SVG_GLYPHS[el]}</g>` +
        `</svg>`
    );
}

/**
 * Draws the exact same original 24x24 geometric element icon directly on Canvas 2D.
 * Assumes caller has translated/scaled context into [0..24] space and set fillStyle/strokeStyle.
 */
export function drawElementGlyph24(ctx: CanvasRenderingContext2D, el: Element): void {
    switch (el) {
        case "fire": {
            ctx.beginPath();
            ctx.moveTo(12, 2.4);
            ctx.lineTo(15.4, 8.2);
            ctx.lineTo(18.6, 6.6);
            ctx.lineTo(18.8, 13.6);
            ctx.lineTo(15.5, 20.6);
            ctx.lineTo(8.5, 20.6);
            ctx.lineTo(5.2, 13.6);
            ctx.lineTo(5.4, 6.6);
            ctx.lineTo(8.6, 8.2);
            ctx.closePath();
            ctx.moveTo(12, 10.6);
            ctx.lineTo(14.5, 14.8);
            ctx.lineTo(12, 18.2);
            ctx.lineTo(9.5, 14.8);
            ctx.closePath();
            ctx.fill("evenodd");
            break;
        }
        case "water": {
            ctx.beginPath();
            ctx.moveTo(12, 2.6);
            ctx.bezierCurveTo(14.6, 6.8, 18.6, 10.8, 18.6, 14.7);
            ctx.arc(12, 14.7, 6.6, 0, Math.PI, false);
            ctx.bezierCurveTo(5.4, 10.8, 9.4, 6.8, 12, 2.6);
            ctx.closePath();
            ctx.moveTo(8.3, 15.1);
            ctx.quadraticCurveTo(12, 12.1, 15.7, 15.1);
            ctx.quadraticCurveTo(12, 18, 8.3, 15.1);
            ctx.closePath();
            ctx.fill("evenodd");
            break;
        }
        case "ice": {
            ctx.beginPath();
            ctx.moveTo(12, 2.4);
            ctx.lineTo(14.3, 7.9);
            ctx.lineTo(20.3, 7.2);
            ctx.lineTo(16.6, 12);
            ctx.lineTo(20.3, 16.8);
            ctx.lineTo(14.3, 16.1);
            ctx.lineTo(12, 21.6);
            ctx.lineTo(9.7, 16.1);
            ctx.lineTo(3.7, 16.8);
            ctx.lineTo(7.4, 12);
            ctx.lineTo(3.7, 7.2);
            ctx.lineTo(9.7, 7.9);
            ctx.closePath();
            ctx.moveTo(12, 9.4);
            ctx.lineTo(14.3, 10.7);
            ctx.lineTo(14.3, 13.3);
            ctx.lineTo(12, 14.6);
            ctx.lineTo(9.7, 13.3);
            ctx.lineTo(9.7, 10.7);
            ctx.closePath();
            ctx.fill("evenodd");
            break;
        }
        case "lightning": {
            ctx.beginPath();
            ctx.moveTo(14.9, 2.4);
            ctx.lineTo(5.8, 12.5);
            ctx.lineTo(11.4, 12.5);
            ctx.lineTo(8.8, 21.6);
            ctx.lineTo(18.4, 10.8);
            ctx.lineTo(12.8, 10.8);
            ctx.closePath();
            ctx.fill();

            ctx.beginPath();
            ctx.moveTo(5.5, 5.6);
            ctx.lineTo(7.4, 7.4);
            ctx.lineTo(5.5, 9.2);
            ctx.lineTo(3.6, 7.4);
            ctx.closePath();
            ctx.moveTo(18.6, 15.2);
            ctx.lineTo(20.4, 17);
            ctx.lineTo(18.6, 18.8);
            ctx.lineTo(16.8, 17);
            ctx.closePath();
            ctx.fill();
            break;
        }
        case "wind": {
            ctx.lineWidth = 2.4;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.beginPath();
            ctx.moveTo(4.2, 8.8);
            ctx.lineTo(14.4, 8.8);
            ctx.arc(14.4, 6.5, 2.3, Math.PI * 0.5, -Math.PI * 0.5, true);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(3.4, 12.8);
            ctx.lineTo(17.6, 12.8);
            ctx.arc(17.6, 15.1, 2.3, -Math.PI * 0.5, Math.PI * 0.5, false);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(5.6, 16.8);
            ctx.lineTo(11.8, 16.8);
            ctx.arc(11.8, 18.6, 1.8, -Math.PI * 0.5, Math.PI * 0.5, false);
            ctx.stroke();
            break;
        }
        case "earth": {
            ctx.beginPath();
            ctx.moveTo(7.4, 4.2);
            ctx.lineTo(16.6, 4.2);
            ctx.lineTo(20.6, 11.8);
            ctx.lineTo(17.2, 19.8);
            ctx.lineTo(6.8, 19.8);
            ctx.lineTo(3.4, 11.8);
            ctx.closePath();
            ctx.moveTo(12, 7.5);
            ctx.lineTo(16.2, 12);
            ctx.lineTo(12, 16.5);
            ctx.lineTo(7.8, 12);
            ctx.closePath();
            ctx.fill("evenodd");

            ctx.beginPath();
            ctx.moveTo(12, 10.1);
            ctx.lineTo(13.8, 12);
            ctx.lineTo(12, 13.9);
            ctx.lineTo(10.2, 12);
            ctx.closePath();
            ctx.fill();
            break;
        }
        case "grass": {
            ctx.beginPath();
            ctx.moveTo(12, 2.8);
            ctx.lineTo(14.6, 9);
            ctx.lineTo(12, 15.4);
            ctx.lineTo(9.4, 9);
            ctx.closePath();
            ctx.fill();

            ctx.beginPath();
            ctx.moveTo(11.2, 20.2);
            ctx.lineTo(4.6, 15.4);
            ctx.lineTo(4.2, 8.4);
            ctx.lineTo(10.4, 11.6);
            ctx.closePath();
            ctx.fill();

            ctx.beginPath();
            ctx.moveTo(12.8, 20.2);
            ctx.lineTo(19.4, 15.4);
            ctx.lineTo(19.8, 8.4);
            ctx.lineTo(13.6, 11.6);
            ctx.closePath();
            ctx.fill();
            break;
        }
    }
}

/**
 * Draws a flat CoreTank-styled circular elemental aura badge centered at (cx, cy).
 * Circular silhouette cleanly distinguishes elemental auras from rounded-square status effect tiles.
 * Optional `accent` upgrades Fire -> Burning or Grass -> Quicken in place without adding a duplicate badge.
 */
export function drawElementBadgeCanvas(
    ctx: CanvasRenderingContext2D,
    el: Element,
    cx: number,
    cy: number,
    size: number,
    accent?: AuraBadgeAccent
): void {
    const fill =
        accent === "burn" ? BURNING_STATUS_FILL
        : accent === "quicken" ? QUICKEN_STATUS_FILL
        : elementFill(el);
    const border =
        accent === "burn" ? BURNING_STATUS_BORDER
        : accent === "quicken" ? QUICKEN_STATUS_BORDER
        : elementBorder(el);
    const fg = accent ? "#ffffff" : badgeGlyphColor(fill);
    const r = size * 0.5;
    const lineW = Math.max(1.5, size * 0.11);

    ctx.save();
    ctx.translate(cx, cy);

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = lineW;
    ctx.strokeStyle = border;
    ctx.stroke();

    if (accent === "burn") {
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(2, r - lineW * 1.15), 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1, size * 0.065);
        ctx.strokeStyle = "#ffdf59";
        ctx.stroke();
    }

    // Inner glyph
    ctx.save();
    const glyphScale = (size * 0.72) / 24;
    ctx.scale(glyphScale, glyphScale);
    ctx.translate(-12, -12);
    ctx.fillStyle = fg;
    ctx.strokeStyle = fg;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    drawElementGlyph24(ctx, el);
    ctx.restore();

    // Small crisp top-right corner pip for Quicken (violet spark) or Burning (gold ember diamond)
    if (accent) {
        const px = r * 0.68;
        const py = -r * 0.68;
        const pr = Math.max(2.6, r * 0.34);
        ctx.beginPath();
        if (accent === "burn") {
            ctx.moveTo(px, py - pr * 1.15);
            ctx.lineTo(px + pr * 1.15, py);
            ctx.lineTo(px, py + pr * 1.15);
            ctx.lineTo(px - pr * 1.15, py);
            ctx.closePath();
            ctx.fillStyle = "#ffdf59";
        } else {
            ctx.arc(px, py, pr, 0, Math.PI * 2);
            ctx.fillStyle = "#9b5de5";
        }
        ctx.fill();
        ctx.lineWidth = Math.max(1.1, size * 0.07);
        ctx.strokeStyle = "#181d24";
        ctx.stroke();
    }

    ctx.restore();
}

/** Draws a flat hexagonal Frozen immobilize badge (replaces plain circular Ice badge while Frozen). */
export function drawFrozenBadgeCanvas(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number
): void {
    const r = size * 0.54;
    const lineW = Math.max(1.5, size * 0.11);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const a = -Math.PI * 0.5 + (i * Math.PI) / 3;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = FROZEN_STATUS_FILL;
    ctx.fill();
    ctx.lineWidth = lineW;
    ctx.strokeStyle = FROZEN_STATUS_BORDER;
    ctx.stroke();

    const s = (size * 0.72) / 24;
    ctx.scale(s, s);
    ctx.translate(-12, -12);
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.beginPath();
    ctx.moveTo(8.2, 10.6);
    ctx.lineTo(8.2, 7.6);
    ctx.arc(12, 7.6, 3.8, Math.PI, 0, false);
    ctx.lineTo(15.8, 10.6);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(5.4, 10.6);
    ctx.lineTo(18.6, 10.6);
    ctx.lineTo(19.6, 14.8);
    ctx.lineTo(16.8, 20.6);
    ctx.lineTo(7.2, 20.6);
    ctx.lineTo(4.4, 14.8);
    ctx.closePath();
    ctx.moveTo(12, 12.6);
    ctx.lineTo(14.4, 15.5);
    ctx.lineTo(12, 18.4);
    ctx.lineTo(9.6, 15.5);
    ctx.closePath();
    ctx.fill("evenodd");
    ctx.restore();
}

/** Draws a beveled octagonal Superconduct (+40% physical shred) debuff badge. */
export function drawSuperconductBadgeCanvas(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number
): void {
    const h = size * 0.5;
    const c = h * 0.42;
    const lineW = Math.max(1.5, size * 0.11);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(-h + c, -h);
    ctx.lineTo(h - c, -h);
    ctx.lineTo(h, -h + c);
    ctx.lineTo(h, h - c);
    ctx.lineTo(h - c, h);
    ctx.lineTo(-h + c, h);
    ctx.lineTo(-h, h - c);
    ctx.lineTo(-h, -h + c);
    ctx.closePath();
    ctx.fillStyle = SUPERCONDUCT_STATUS_FILL;
    ctx.fill();
    ctx.lineWidth = lineW;
    ctx.strokeStyle = SUPERCONDUCT_STATUS_BORDER;
    ctx.stroke();

    const s = (size * 0.74) / 24;
    ctx.scale(s, s);
    ctx.translate(-12, -12);
    ctx.fillStyle = "#ffffff";

    ctx.beginPath();
    ctx.moveTo(5.2, 6.4);
    ctx.lineTo(10.2, 4.2);
    ctx.lineTo(8.8, 10.4);
    ctx.lineTo(5.2, 12.6);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(18.8, 6.4);
    ctx.lineTo(13.8, 4.2);
    ctx.lineTo(15.2, 10.4);
    ctx.lineTo(18.8, 12.6);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(12, 21.2);
    ctx.lineTo(6.4, 14.2);
    ctx.lineTo(10, 14.2);
    ctx.lineTo(10, 9.2);
    ctx.lineTo(14, 9.2);
    ctx.lineTo(14, 14.2);
    ctx.lineTo(17.6, 14.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

/** Draws a flat 6-point Crystallize Shield badge with element glyph and compact remaining-strength bar. */
export function drawCrystalShieldBadgeCanvas(
    ctx: CanvasRenderingContext2D,
    el: Element,
    level: number,
    maxLevel: number,
    cx: number,
    cy: number,
    size: number
): void {
    const fill = elementFill(el);
    const border = elementBorder(el);
    const fg = badgeGlyphColor(fill);
    const lineW = Math.max(1.5, size * 0.1);
    const shieldScale = (size * 0.86) / 24;

    ctx.save();
    ctx.translate(cx, cy - size * 0.08);
    ctx.save();
    ctx.scale(shieldScale, shieldScale);
    ctx.translate(-12, -12);
    ctx.beginPath();
    ctx.moveTo(12, 1.6);
    ctx.lineTo(21, 5.6);
    ctx.lineTo(19.4, 15.6);
    ctx.lineTo(12, 22.4);
    ctx.lineTo(4.6, 15.6);
    ctx.lineTo(3, 5.6);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = lineW / shieldScale;
    ctx.lineJoin = "round";
    ctx.strokeStyle = border;
    ctx.stroke();

    ctx.translate(5.4, 5.4);
    ctx.scale(0.55, 0.55);
    ctx.fillStyle = fg;
    ctx.strokeStyle = fg;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    drawElementGlyph24(ctx, el);
    ctx.restore();

    // Compact flat remaining-shield bar tucked directly below the shield badge
    const barW = size * 0.96;
    const barH = Math.max(2.6, size * 0.16);
    const bx = -barW * 0.5;
    const by = size * 0.44;
    const ratio = maxLevel > 0 ? Math.max(0, Math.min(1, level / maxLevel)) : 0;
    ctx.fillStyle = "#181d24";
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    if (ratio > 0) {
        ctx.fillStyle = elementTextColor(el);
        ctx.fillRect(bx, by, Math.max(2, barW * ratio), barH);
    }
    ctx.restore();
}
