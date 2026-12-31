import { EFFECT_BY_ID, type EffectId } from "../../../shared/src";

/**
 * Diep-styled geometric vector icons for the status row.
 * Rendered identically as inline SVG (bottom-left status effect bar) and Canvas 2D paths (enemy overhead markers).
 */

const SVG_GLYPHS: Readonly<Record<EffectId, string>> = {
    frenzy: "",
    // Buffs
    stealth:
        '<circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-dasharray="3.2 2.4"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>',
    invisibility:
        '<polygon points="12,3.5 20.5,12 12,20.5 3.5,12" fill="none" stroke="currentColor" stroke-width="2.3" stroke-dasharray="3.5 2.2"/><circle cx="12" cy="12" r="2.3" fill="currentColor"/>',
    speed:
        '<polyline points="5.5,6.5 11.5,12 5.5,17.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><polyline points="12.5,6.5 18.5,12 12.5,17.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
    damage_boost:
        '<polygon points="12,3.5 19.5,13 15,13 15,20.5 9,20.5 9,13 4.5,13" fill="currentColor"/>',
    defense:
        '<polygon points="12,3.2 19.5,6.6 18.2,15.2 12,20.8 5.8,15.2 4.5,6.6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><polygon points="12,7.2 16,9.2 15.2,14.2 12,17.2 8.8,14.2 8,9.2" fill="currentColor"/>',
    phase:
        '<circle cx="9.2" cy="12" r="5.4" fill="none" stroke="currentColor" stroke-width="2.2" opacity="0.6"/><circle cx="14.8" cy="12" r="5.4" fill="none" stroke="currentColor" stroke-width="2.4"/>',
    shieldbreaker:
        '<polygon points="12,3.6 19,6.8 17.8,15 12,20.4 6.2,15 5,6.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><line x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>',
    hunter:
        '<polygon points="12,3 14.4,9.6 21,12 14.4,14.4 12,21 9.6,14.4 3,12 9.6,9.6" fill="currentColor"/>',

    // Debuffs
    cracked:
        '<polygon points="10.4,3.8 4.6,6.8 5.8,15.2 10.6,20.2 8.8,14 11.4,10.6 9.6,7.2" fill="currentColor"/><polygon points="13.6,3.8 19.4,6.8 18.2,15.2 13.4,20.2 15.2,13.6 12.6,10.4 14.4,7.2" fill="currentColor"/>',
    ember:
        '<path d="M12,2.8 L14.6,9.4 L18.4,6.4 L17.6,12.2 C19.1,14.8 18.2,18.2 15.6,19.7 C13.6,20.8 10.4,20.8 8.4,19.7 C5.8,18.2 4.9,14.8 6.4,12.2 L5.6,6.4 L9.4,9.4 Z M12,11.6 L14.1,15 L12,17.4 L9.9,15 Z" fill-rule="evenodd" fill="currentColor"/>',
    jammed:
        '<circle cx="12" cy="12" r="2.1" fill="currentColor"/><path d="M8.4,8.6 A5,5 0 0,0 8.4,15.4 M15.6,8.6 A5,5 0 0,1 15.6,15.4 M5.8,6.2 A8.4,8.4 0 0,0 5.8,17.8 M18.2,6.2 A8.4,8.4 0 0,1 18.2,17.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><line x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>',
    silence:
        '<polygon points="4.5,9.4 8.2,9.4 13.4,5.4 13.4,18.6 8.2,14.6 4.5,14.6" fill="currentColor"/><path d="M16.2,8.5 A5,5 0 0,1 16.2,15.5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><line x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>',
    blind:
        '<path d="M3.5,12 Q12,5 20.5,12 Q12,19 3.5,12 Z" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/><line x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>',
    levitate:
        '<circle cx="12" cy="8.5" r="4.2" fill="currentColor"/><line x1="5" y1="19" x2="19" y2="19" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><polyline points="8.5,15.5 12,12.5 15.5,15.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
    lockdown:
        '<rect x="6" y="10.5" width="12" height="9" rx="1.8" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M8.5,10.5 V7.8 A3.5,3.5 0 0,1 15.5,7.8 V10.5" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="15" r="1.7" fill="currentColor"/>',
    suppression:
        '<polyline points="6,6.5 12,12 18,6.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/><polyline points="6,12.5 12,18 18,12.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
    emp:
        '<polygon points="13.8,3 5.8,13 11.4,13 9.8,21 18.4,10.8 12.8,10.8" fill="currentColor"/>',
    slow:
        '<polygon points="12,20 5,11 9.5,11 9.5,4.5 14.5,4.5 14.5,11 19,11" fill="currentColor"/>',
    freeze:
        '<g stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="3.5" x2="12" y2="20.5"/><line x1="4.6" y1="7.8" x2="19.4" y2="16.2"/><line x1="19.4" y1="7.8" x2="4.6" y2="16.2"/></g><circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
    rust:
        '<path d="M10,4 H14 V10 H20 V14 H14 V20 H10 V14 H4 V10 H10 Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><line x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>',
    poison:
        '<path d="M12,3.5 C12,3.5 18.2,10.8 18.2,14.6 A6.2,6.2 0 1,1 5.8,14.6 C5.8,10.8 12,3.5 12,3.5 Z" fill="currentColor"/>',
    track:
        '<circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="2.2"/><g stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="12" y1="2.8" x2="12" y2="6.2"/><line x1="12" y1="17.8" x2="12" y2="21.2"/><line x1="2.8" y1="12" x2="6.2" y2="12"/><line x1="17.8" y1="12" x2="21.2" y2="12"/></g><circle cx="12" cy="12" r="2" fill="currentColor"/>',
    deathmark:
        '<polygon points="12,3.5 20.5,12 12,20.5 3.5,12" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/><line x1="8.5" y1="8.5" x2="15.5" y2="15.5" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><line x1="15.5" y1="8.5" x2="8.5" y2="15.5" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
    elem_vuln:
        '<polygon points="12,3 15.2,9.2 21,12 15.2,14.8 12,21 8.8,14.8 3,12 8.8,9.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><polyline points="8.5,10.5 12,14.5 15.5,10.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>',
    frostbite:
        '<g stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="3.5" x2="12" y2="20.5"/><line x1="4.8" y1="7.8" x2="19.2" y2="16.2"/><line x1="19.2" y1="7.8" x2="4.8" y2="16.2"/></g><polygon points="12,7.5 16,12 12,16.5 8,12" fill="currentColor"/><line x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="#18324a" stroke-width="3.6" stroke-linecap="round"/><line x1="4.5" y1="19.5" x2="19.5" y2="4.5" stroke="#ffe07a" stroke-width="2" stroke-linecap="round"/>',
};

export function getEffectIconSvg(id: EffectId): string {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${SVG_GLYPHS[id] ?? ""}</svg>`;
}

/** Accent colors for badge fills (buff blue, debuff red, with icy cyan accent for freeze). */
export function getEffectBadgeColors(id: EffectId): { fill: string; border: string; fg: string } {
    const def = EFFECT_BY_ID[id];
    if (id === "freeze") {
        return { fill: "#4cc9f0", border: "#2a7da0", fg: "#ffffff" };
    }
    if (id === "frostbite") {
        return { fill: "#1f78c8", border: "#0d3a66", fg: "#c8f7ff" };
    }
    if (id === "elem_vuln") {
        return { fill: "#2892e6", border: "#104c80", fg: "#fff2a6" };
    }
    if (id === "poison") {
        return { fill: "#d94a52", border: "#982d33", fg: "#c8ff75" };
    }
    if (id === "ember") {
        return { fill: "#d9602b", border: "#6e2410", fg: "#ffe07a" };
    }
    if (def?.kind === "buff") {
        return { fill: "#00b2e1", border: "#007ea0", fg: "#ffffff" };
    }
    return { fill: "#f14e54", border: "#a82d32", fg: "#ffffff" };
}

/**
 * Draw a single diep-style rounded geometric status badge centered at (cx, cy) with side `size` px.
 * Used for enemy overhead markers in EntityOverlays.
 */
export function drawEffectBadgeCanvas(
    ctx: CanvasRenderingContext2D,
    id: EffectId,
    cx: number,
    cy: number,
    size: number
): void {
    const { fill, border, fg } = getEffectBadgeColors(id);
    const half = size * 0.5;
    const radius = Math.max(2, size * 0.22);

    ctx.save();
    ctx.translate(cx, cy);

    // Rounded square badge with diep dark border
    ctx.beginPath();
    ctx.moveTo(-half + radius, -half);
    ctx.lineTo(half - radius, -half);
    ctx.quadraticCurveTo(half, -half, half, -half + radius);
    ctx.lineTo(half, half - radius);
    ctx.quadraticCurveTo(half, half, half - radius, half);
    ctx.lineTo(-half + radius, half);
    ctx.quadraticCurveTo(-half, half, -half, half - radius);
    ctx.lineTo(-half, -half + radius);
    ctx.quadraticCurveTo(-half, -half, -half + radius, -half);
    ctx.closePath();

    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, size * 0.11);
    ctx.strokeStyle = border;
    ctx.stroke();

    // Scale normalized [-10..10] icon space to inner badge area
    const s = size / 24;
    ctx.scale(s, s);
    ctx.translate(-12, -12);
    ctx.fillStyle = fg;
    ctx.strokeStyle = fg;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    drawGlyph24(ctx, id);
    ctx.restore();
}

function drawGlyph24(ctx: CanvasRenderingContext2D, id: EffectId): void {
    switch (id) {
        case "stealth":
            ctx.lineWidth = 2.4;
            ctx.setLineDash([3.2, 2.4]);
            ctx.beginPath();
            ctx.arc(12, 12, 6.5, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(12, 12, 2.3, 0, Math.PI * 2);
            ctx.fill();
            break;
        case "invisibility":
            ctx.lineWidth = 2.3;
            ctx.setLineDash([3.5, 2.2]);
            ctx.beginPath();
            ctx.moveTo(12, 3.8);
            ctx.lineTo(20.2, 12);
            ctx.lineTo(12, 20.2);
            ctx.lineTo(3.8, 12);
            ctx.closePath();
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(12, 12, 2.3, 0, Math.PI * 2);
            ctx.fill();
            break;
        case "speed":
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(5.5, 6.5);
            ctx.lineTo(11.5, 12);
            ctx.lineTo(5.5, 17.5);
            ctx.moveTo(12.5, 6.5);
            ctx.lineTo(18.5, 12);
            ctx.lineTo(12.5, 17.5);
            ctx.stroke();
            break;
        case "damage_boost":
            ctx.beginPath();
            ctx.moveTo(12, 3.8);
            ctx.lineTo(19.2, 13);
            ctx.lineTo(14.8, 13);
            ctx.lineTo(14.8, 20.2);
            ctx.lineTo(9.2, 20.2);
            ctx.lineTo(9.2, 13);
            ctx.lineTo(4.8, 13);
            ctx.closePath();
            ctx.fill();
            break;
        case "defense":
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(12, 3.5);
            ctx.lineTo(19.2, 6.8);
            ctx.lineTo(18, 15.2);
            ctx.lineTo(12, 20.5);
            ctx.lineTo(6, 15.2);
            ctx.lineTo(4.8, 6.8);
            ctx.closePath();
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(12, 7.6);
            ctx.lineTo(15.8, 9.4);
            ctx.lineTo(15, 14.2);
            ctx.lineTo(12, 17);
            ctx.lineTo(9, 14.2);
            ctx.lineTo(8.2, 9.4);
            ctx.closePath();
            ctx.fill();
            break;
        case "phase":
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(9.4, 12, 5.2, 0, Math.PI * 2);
            ctx.stroke();
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(14.6, 12, 5.2, 0, Math.PI * 2);
            ctx.stroke();
            break;
        case "shieldbreaker":
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(12, 3.8);
            ctx.lineTo(18.8, 6.9);
            ctx.lineTo(17.6, 15);
            ctx.lineTo(12, 20.2);
            ctx.lineTo(6.4, 15);
            ctx.lineTo(5.2, 6.9);
            ctx.closePath();
            ctx.stroke();
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(4.6, 19.4);
            ctx.lineTo(19.4, 4.6);
            ctx.stroke();
            break;
        case "hunter":
            ctx.beginPath();
            ctx.moveTo(12, 3.2);
            ctx.lineTo(14.4, 9.6);
            ctx.lineTo(20.8, 12);
            ctx.lineTo(14.4, 14.4);
            ctx.lineTo(12, 20.8);
            ctx.lineTo(9.6, 14.4);
            ctx.lineTo(3.2, 12);
            ctx.lineTo(9.6, 9.6);
            ctx.closePath();
            ctx.fill();
            break;
        case "blind":
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(3.8, 12);
            ctx.quadraticCurveTo(12, 5.2, 20.2, 12);
            ctx.quadraticCurveTo(12, 18.8, 3.8, 12);
            ctx.closePath();
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(12, 12, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(4.6, 19.4);
            ctx.lineTo(19.4, 4.6);
            ctx.stroke();
            break;
        case "levitate":
            ctx.beginPath();
            ctx.arc(12, 8.5, 4.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(5, 19);
            ctx.lineTo(19, 19);
            ctx.moveTo(8.5, 15.5);
            ctx.lineTo(12, 12.6);
            ctx.lineTo(15.5, 15.5);
            ctx.stroke();
            break;
        case "lockdown":
            ctx.lineWidth = 2.4;
            ctx.strokeRect(6.2, 10.6, 11.6, 8.8);
            ctx.beginPath();
            ctx.arc(12, 8.4, 3.4, Math.PI, 0);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(12, 15, 1.8, 0, Math.PI * 2);
            ctx.fill();
            break;
        case "suppression":
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(6, 6.5);
            ctx.lineTo(12, 12);
            ctx.lineTo(18, 6.5);
            ctx.moveTo(6, 12.5);
            ctx.lineTo(12, 18);
            ctx.lineTo(18, 12.5);
            ctx.stroke();
            break;
        case "cracked":
            // Split armor shield halves separated by a bold jagged center crack (distinct from EMP lightning)
            ctx.beginPath();
            ctx.moveTo(10.4, 3.8);
            ctx.lineTo(4.6, 6.8);
            ctx.lineTo(5.8, 15.2);
            ctx.lineTo(10.6, 20.2);
            ctx.lineTo(8.8, 14);
            ctx.lineTo(11.4, 10.6);
            ctx.lineTo(9.6, 7.2);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(13.6, 3.8);
            ctx.lineTo(19.4, 6.8);
            ctx.lineTo(18.2, 15.2);
            ctx.lineTo(13.4, 20.2);
            ctx.lineTo(15.2, 13.6);
            ctx.lineTo(12.6, 10.4);
            ctx.lineTo(14.4, 7.2);
            ctx.closePath();
            ctx.fill();
            break;
        case "ember":
            // Crisp 3-tongue geometric ember flame with a hollowed diamond core (distinct from smooth poison droplet & stars)
            ctx.beginPath();
            ctx.moveTo(12, 2.8);
            ctx.lineTo(14.6, 9.4);
            ctx.lineTo(18.4, 6.4);
            ctx.lineTo(17.6, 12.2);
            ctx.bezierCurveTo(19.1, 14.8, 18.2, 18.2, 15.6, 19.7);
            ctx.bezierCurveTo(13.6, 20.8, 10.4, 20.8, 8.4, 19.7);
            ctx.bezierCurveTo(5.8, 18.2, 4.9, 14.8, 6.4, 12.2);
            ctx.lineTo(5.6, 6.4);
            ctx.lineTo(9.4, 9.4);
            ctx.closePath();
            ctx.moveTo(12, 11.6);
            ctx.lineTo(14.1, 15);
            ctx.lineTo(12, 17.4);
            ctx.lineTo(9.9, 15);
            ctx.closePath();
            ctx.fill("evenodd");
            break;
        case "jammed":
            ctx.beginPath();
            ctx.arc(12, 12, 2.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(12, 12, 5, Math.PI * 0.75, Math.PI * 1.25);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(12, 12, 5, -Math.PI * 0.25, Math.PI * 0.25);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(12, 12, 8.4, Math.PI * 0.76, Math.PI * 1.24);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(12, 12, 8.4, -Math.PI * 0.24, Math.PI * 0.24);
            ctx.stroke();
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(4.5, 19.5);
            ctx.lineTo(19.5, 4.5);
            ctx.stroke();
            break;
        case "silence":
            ctx.beginPath();
            ctx.moveTo(4.5, 9.4);
            ctx.lineTo(8.2, 9.4);
            ctx.lineTo(13.4, 5.4);
            ctx.lineTo(13.4, 18.6);
            ctx.lineTo(8.2, 14.6);
            ctx.lineTo(4.5, 14.6);
            ctx.closePath();
            ctx.fill();
            ctx.lineWidth = 2.3;
            ctx.beginPath();
            ctx.arc(12.6, 12, 5, -Math.PI * 0.24, Math.PI * 0.24);
            ctx.stroke();
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(4.5, 19.5);
            ctx.lineTo(19.5, 4.5);
            ctx.stroke();
            break;
        case "emp":
            ctx.beginPath();
            ctx.moveTo(13.8, 3.2);
            ctx.lineTo(5.8, 13);
            ctx.lineTo(11.4, 13);
            ctx.lineTo(9.8, 20.8);
            ctx.lineTo(18.4, 10.8);
            ctx.lineTo(12.8, 10.8);
            ctx.closePath();
            ctx.fill();
            break;
        case "slow":
            ctx.beginPath();
            ctx.moveTo(12, 20);
            ctx.lineTo(5.2, 11);
            ctx.lineTo(9.4, 11);
            ctx.lineTo(9.4, 4.5);
            ctx.lineTo(14.6, 4.5);
            ctx.lineTo(14.6, 11);
            ctx.lineTo(18.8, 11);
            ctx.closePath();
            ctx.fill();
            break;
        case "freeze":
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(12, 3.6);
            ctx.lineTo(12, 20.4);
            ctx.moveTo(4.7, 7.8);
            ctx.lineTo(19.3, 16.2);
            ctx.moveTo(19.3, 7.8);
            ctx.lineTo(4.7, 16.2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(12, 12, 2.6, 0, Math.PI * 2);
            ctx.fill();
            break;
        case "rust":
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(10, 4.4);
            ctx.lineTo(14, 4.4);
            ctx.lineTo(14, 10);
            ctx.lineTo(19.6, 10);
            ctx.lineTo(19.6, 14);
            ctx.lineTo(14, 14);
            ctx.lineTo(14, 19.6);
            ctx.lineTo(10, 19.6);
            ctx.lineTo(10, 14);
            ctx.lineTo(4.4, 14);
            ctx.lineTo(4.4, 10);
            ctx.lineTo(10, 10);
            ctx.closePath();
            ctx.stroke();
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(4.6, 19.4);
            ctx.lineTo(19.4, 4.6);
            ctx.stroke();
            break;
        case "poison":
            ctx.beginPath();
            ctx.moveTo(12, 3.8);
            ctx.bezierCurveTo(14.5, 7.5, 18, 11.4, 18, 14.6);
            ctx.arc(12, 14.6, 6, 0, Math.PI, false);
            ctx.bezierCurveTo(6, 11.4, 9.5, 7.5, 12, 3.8);
            ctx.closePath();
            ctx.fill();
            break;
        case "track":
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(12, 12, 5.8, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(12, 3);
            ctx.lineTo(12, 6.2);
            ctx.moveTo(12, 17.8);
            ctx.lineTo(12, 21);
            ctx.moveTo(3, 12);
            ctx.lineTo(6.2, 12);
            ctx.moveTo(17.8, 12);
            ctx.lineTo(21, 12);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(12, 12, 2, 0, Math.PI * 2);
            ctx.fill();
            break;
        case "deathmark":
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(12, 3.8);
            ctx.lineTo(20.2, 12);
            ctx.lineTo(12, 20.2);
            ctx.lineTo(3.8, 12);
            ctx.closePath();
            ctx.stroke();
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(8.5, 8.5);
            ctx.lineTo(15.5, 15.5);
            ctx.moveTo(15.5, 8.5);
            ctx.lineTo(8.5, 15.5);
            ctx.stroke();
            break;
        case "elem_vuln":
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(12, 3.2);
            ctx.lineTo(15.2, 9.2);
            ctx.lineTo(20.8, 12);
            ctx.lineTo(15.2, 14.8);
            ctx.lineTo(12, 20.8);
            ctx.lineTo(8.8, 14.8);
            ctx.lineTo(3.2, 12);
            ctx.lineTo(8.8, 9.2);
            ctx.closePath();
            ctx.stroke();
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(8.5, 10.5);
            ctx.lineTo(12, 14.5);
            ctx.lineTo(15.5, 10.5);
            ctx.stroke();
            break;
        case "frostbite":
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(12, 3.6);
            ctx.lineTo(12, 20.4);
            ctx.moveTo(4.8, 7.8);
            ctx.lineTo(19.2, 16.2);
            ctx.moveTo(19.2, 7.8);
            ctx.lineTo(4.8, 16.2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(12, 7.5);
            ctx.lineTo(16, 12);
            ctx.lineTo(12, 16.5);
            ctx.lineTo(8, 12);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = "#18324a";
            ctx.lineWidth = 3.6;
            ctx.beginPath();
            ctx.moveTo(4.6, 19.4);
            ctx.lineTo(19.4, 4.6);
            ctx.stroke();
            ctx.strokeStyle = "#ffe07a";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(4.6, 19.4);
            ctx.lineTo(19.4, 4.6);
            ctx.stroke();
            break;
    }
}
