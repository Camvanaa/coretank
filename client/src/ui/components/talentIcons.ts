import type { CoreId } from "../../../../shared/src";
import type { TalentLineId, TalentTreeNode } from "../../../../shared/src/catalog/talentTree";
import { getActiveSkillIconSvg, getPassiveSkillIconSvg } from "../../hud/abilityIcons";

// White silhouettes for the talent tree. Cuts inside a shape take `--face`, the colour of the node behind it.

const svg = (body: string, size = 32) => `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true" focusable="false">${body}</svg>`;
const shape = (d: string) => `<path fill="#fff" stroke="#fff" stroke-width="1.2" stroke-linejoin="round" d="${d}"/>`;
const stroke = (d: string, width: number, color = "#fff") =>
    `<path fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;
const cut = (d: string) => `<path fill="var(--face)" d="${d}"/>`;

const points = (n: number, at: (i: number) => readonly [radius: number, turn: number], cx = 16, cy = 16) =>
    "M" + Array.from({ length: n }, (_, i) => {
        const [r, turn] = at(i);
        const a = (turn - 0.25) * Math.PI * 2;
        return `${(cx + Math.cos(a) * r).toFixed(2)} ${(cy + Math.sin(a) * r).toFixed(2)}`;
    }).join("L") + "Z";
const star = (tips: number, outer: number, inner: number, cx = 16, cy = 16) =>
    points(tips * 2, (i) => [i % 2 ? inner : outer, i / (tips * 2)], cx, cy);
const hexagon = (cx: number, cy: number, r: number) => points(6, (i) => [r, i / 6], cx, cy);

const HEART = "M16 27C8.2 21.2 4.6 17.2 4.6 12.4a6 6 0 0 1 6-6c2.3 0 4.2 1.2 5.4 3 1.2-1.8 3.1-3 5.4-3a6 6 0 0 1 6 6c0 4.8-3.6 8.8-11.4 14.6Z";
const SHIELD = "M16 3.8 26.2 8v7.6c0 6.2-4 10.4-10.2 12.6C9.8 26 5.8 21.8 5.8 15.6V8Z";
const plus = (cx: number, cy: number, r: number, w: number) =>
    `M${cx - w} ${cy - r}h${2 * w}v${r - w}h${r - w}v${2 * w}h${w - r}v${r - w}h${-2 * w}v${w - r}h${w - r}v${-2 * w}h${r - w}Z`;

// An arrow through the line that is the limit
const OVERLOAD = stroke("M3.6 18.4h5.2M23.2 18.4h5.2", 4) + shape("M16 3 25 13h-5v15h-8V13H7Z");
// A round body cut in two halves that have slipped apart
const EDGERUNNER = shape("M3.6 14.6a10.4 10.4 0 0 1 20.8 0Z") + shape("M7.6 18.4h20.8a10.4 10.4 0 0 1-20.8 0Z");

const OVERLOAD_ICONS: Readonly<Record<string, string>> = {
    // Three utility slots plus one added slot
    expansion:
        '<rect x="5" y="5" width="9.5" height="9.5" rx="2" fill="#fff"/>' +
        '<rect x="17.5" y="5" width="9.5" height="9.5" rx="2" fill="#fff"/>' +
        '<rect x="5" y="17.5" width="9.5" height="9.5" rx="2" fill="#fff"/>' +
        `<path fill="#fff" stroke="#fff" stroke-width="1" stroke-linejoin="round" d="${plus(22.25, 22.25, 4.6, 1.55)}"/>`,
    edgerunner: EDGERUNNER,
    // Four tally marks crossed by a slash
    bodycount:
        stroke("M6.6 6.8v18.4M12.9 6.8v18.4M19.1 6.8v18.4M25.4 6.8v18.4", 3.2) +
        stroke("M3.6 22.4 28.4 9.6", 6.2, "var(--face)") +
        stroke("M3.6 22.4 28.4 9.6", 3.4),
};

// Phase tank outline: left half solid, right half and barrel dashed
const PHASE_TANK =
    stroke("M13.4 7.6a8.4 8.4 0 0 0 0 16.8", 3.2) +
    '<path fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="3.2 3.2" d="M13.4 7.6a8.4 8.4 0 0 1 7.6 4.8h7.4v7.2H21a8.4 8.4 0 0 1-7.6 4.8"/>';

const DASH_ICONS: Readonly<Record<string, string>> = {
    // Two chevrons with motion lines
    dash: stroke("M3.2 11.2h6M2.2 16h5.6M3.2 20.8h6", 2.8) + stroke("M13.2 8 20.6 16 13.2 24M21 8 28.4 16 21 24", 3.8),
    // Chevron and crosshair
    pursuit:
        stroke("M4.2 8.8 11 16 4.2 23.2", 3.6) +
        '<circle cx="21.4" cy="16" r="5.6" fill="none" stroke="#fff" stroke-width="2.5"/><circle cx="21.4" cy="16" r="1.7" fill="#fff"/>' +
        stroke("M21.4 7.4v3.2M21.4 21.4v3.2M12.8 16h3.2M26.8 16h3.2", 2.5),
    // Half shield with a chevron
    evasion: shape("M15.4 4.2V27.6C9.6 25.4 5.8 21.4 5.8 15.4V8.2Z") + stroke("M19.4 9.2 26.8 16 19.4 22.8", 3.8),
    // Chevron with a return arrow
    momentum: stroke("M12.6 5.6 19.8 12 12.6 18.4", 3.6) + stroke("M26.6 16a10.4 10.4 0 0 1-19.4 5.2", 3.2) + shape("M4.8 17.8 6 24.4l6.2-2.2Z"),
    // Tank outline, half dashed
    phase: PHASE_TANK,
    // Two chevron pairs
    twin: stroke("M6.4 5.2 12.4 10.4 6.4 15.6M15.2 5.2 21.2 10.4 15.2 15.6M10.4 16.4 16.4 21.6 10.4 26.8M19.2 16.4 25.2 21.6 19.2 26.8", 3.3),
    // Phase tank outline with a small clock arc
    lasting:
        `<g transform="translate(-.8 -1.4) scale(.86)">${PHASE_TANK}</g>` +
        '<circle cx="23.2" cy="23.2" r="6.8" fill="var(--face)"/>' +
        stroke("M23.2 17.4a5.8 5.8 0 1 1-5.4 7.8", 2.6) +
        stroke("M23.2 19.8v3.4l2.7 1.6", 2.6),
};

export const DASH_ICON_SVG = svg(DASH_ICONS.dash);

// Lighthouse tower with lantern rays
const LIGHTHOUSE =
    shape("M8.4 27.6h15.2v-2.6H8.4ZM11.2 25l1.6-13.2h6.4L20.8 25ZM11.2 11.8h9.6V9.8h-9.6ZM13 9.8V6.4h6v3.4ZM11.4 6.4 16 2.8l4.6 3.6Z") +
    cut("M14.4 16.4h3.2v4h-3.2Z") +
    stroke("M4.2 6.8 9 8M4.6 10.6 9 9.8M27.8 6.8 23 8M27.4 10.6 23 9.8", 2.2);

// Small flame silhouette reused inside Vigil (cut) and Everlight (above infinity)
const FLAME_SMALL = "M16.8 9.2c.4 3-4.6 4.4-5 8.2-.2 2.8 1.6 5.2 4.4 5.2 2.9 0 4.8-2.2 4.8-4.9 0-1.9-.9-3.2-1.8-4.2-.2 1-.7 1.7-1.5 2 .5-2.5.4-4.6-.9-6.3Z";

const BEACON_ICONS: Readonly<Record<string, string>> = {
    // Lighthouse
    beacon: LIGHTHOUSE,
    // Wide light beam from a small lamp
    farlight:
        '<circle cx="6.2" cy="16" r="3.2" fill="#fff"/>' +
        shape("M10.8 13.2 24.4 5.6v20.8l-13.6-7.6Z") +
        stroke("M27.4 7.6a14.4 14.4 0 0 1 0 16.8", 2.6),
    // Shield with a small flame
    vigil: shape(SHIELD) + cut(FLAME_SMALL),
    // Three tanks side by side in squad formation
    fellowship:
        // Top-center tank
        '<rect x="14.2" y="3.4" width="3.6" height="6.2" rx=".8" fill="#fff"/>' +
        '<circle cx="16" cy="12.2" r="4.5" fill="#fff"/>' +
        // Bottom-left tank
        '<rect x="6.4" y="13.8" width="3.4" height="5.8" rx=".8" fill="#fff"/>' +
        '<circle cx="8.1" cy="22.4" r="4.4" fill="#fff" stroke="var(--face)" stroke-width="1.6" paint-order="stroke"/>' +
        // Bottom-right tank
        '<rect x="22.2" y="13.8" width="3.4" height="5.8" rx=".8" fill="#fff"/>' +
        '<circle cx="23.9" cy="22.4" r="4.4" fill="#fff" stroke="var(--face)" stroke-width="1.6" paint-order="stroke"/>',
    // House with an arrow entering it
    homecoming:
        shape("M10.4 13.2 19.6 4.6l9.2 8.6ZM12.8 12.6h13.6v14.2H12.8Z") +
        cut("M11.6 15.8h9.2v8.2h-9.2Z") +
        stroke("M3.4 19.9h11.4", 3.5) +
        shape("M13.2 16 18.8 19.9 13.2 23.8Z"),
    // Flame above an infinity sign
    everlight:
        shape("M16.7 2.8c.4 3.2-5 4.6-5.4 8.6-.3 3 1.8 5.5 4.8 5.5 3.1 0 5.2-2.3 5.2-5.2 0-2-1-3.4-1.9-4.5-.3 1.1-.7 1.8-1.6 2.1.6-2.7.4-4.8-1.1-6.5Z") +
        stroke("M16 24.1c-1.7-3.1-3.9-3.7-5.5-3.7a3.6 3.6 0 1 0 0 7.2c1.6 0 3.8-.6 5.5-3.5 1.7 2.9 3.9 3.5 5.5 3.5a3.6 3.6 0 1 0 0-7.2c-1.6 0-3.8.6-5.5 3.7Z", 2.7),
};

export const BEACON_ICON_SVG = svg(LIGHTHOUSE);

const LINE_ICONS: Readonly<Record<TalentLineId, string>> = {
    // A loop with one arrowhead
    reload: stroke("M24.6 19.4a9.4 9.4 0 1 1-2-9.8", 4.4) + shape("M26.4 4.4v9.2h-9.2Z"),
    // An arrow through a plate
    penetration: shape("M13.4 4.4h4.2v6h-4.2Z") + shape("M13.4 21.6h4.2v6h-4.2Z") + shape("M3.4 14.2H20V10l9 6-9 6v-4.2H3.4Z"),
    // A bullet with its wake
    bulletSpeed: shape("M14 10h6.5c5 0 8.5 3.4 8.5 6s-3.5 6-8.5 6H14Z") + stroke("M4.4 11.6h5M2.8 16h6.6M4.4 20.4h5", 2.9),
    health: shape(HEART),
    regeneration: shape(plus(16, 16, 11.4, 3.9)),
    // A round body and the blow in front of it
    ramming: '<circle cx="10.6" cy="16" r="8.2" fill="#fff"/>' + shape("M21.4 8.6 25 4.2l.4 6.6 5.2-.6L27.6 16l3 5.8-5.2-.6-.4 6.6-3.6-4.4a13 13 0 0 0 0-14.8Z"),
    movement: stroke("M7 7.4 15.6 16 7 24.6M16.6 7.4 25.2 16l-8.6 8.6", 4.6),
    // Sharp four-point critical impact star
    critical: shape(star(4, 13.8, 4.4)) + '<circle cx="16" cy="16" r="2.6" fill="var(--face)"/>',
    // Sharp arrow piercing an elemental diamond
    elementalPierce:
        shape("M16 4.2 24.4 16 16 27.8 7.6 16Z") +
        stroke("M3.4 16H27.8", 6.2, "var(--face)") +
        shape("M3.4 14.1H19.6V10l9.2 6-9.2 6v-4.1H3.4Z"),
    // Elemental diamond with an arrow pointing up
    elementalDamage: shape("M16 2.6 27 16 16 29.4 5 16Z") + cut("M16 8.8 21.4 15.2H18V22.4H14V15.2H10.6Z"),
    // Scope crosshair with central iris
    vision:
        '<circle cx="16" cy="16" r="8.2" fill="none" stroke="#fff" stroke-width="2.8"/>' +
        '<circle cx="16" cy="16" r="2.6" fill="#fff"/>' +
        stroke("M16 3.6v4.6M16 23.8v4.6M3.6 16h4.6M23.8 16h4.6", 2.8),
};

const SIDE_ICONS: Readonly<Record<string, string>> = {
    // Flame
    hot: shape("M17.2 3.6c.6 5.2-7.8 7.6-8.6 14.2C8 23.4 11.4 28 16.2 28c5 0 8.4-3.8 8.4-8.6 0-3.2-1.6-5.4-3-7.2-.4 1.8-1.2 2.9-2.5 3.5.9-4.4.6-8.9-1.9-12.1Z") +
        cut("M16.3 25.6c-2.3 0-3.7-1.6-3.7-3.5 0-2.1 1.9-3.2 2.8-5.2 1.9 1.5 4.5 2.9 4.5 5.4 0 1.9-1.5 3.3-3.6 3.3Z"),
    // Honeycomb
    hive: shape(hexagon(16, 8.9, 5.6)) + shape(hexagon(9.6, 20.3, 5.6)) + shape(hexagon(22.4, 20.3, 5.6)),
    // Cut diamond
    hard: shape("M9.6 5.6h4L11 11.4H5.4Z") + shape("M18.4 5.6h4l4.2 5.8H21Z") + shape("M16 7.2l2 4.2h-4Z") +
        shape("M5.6 14.4h5l2.6 8.4Z") + shape("M13.6 14.4h4.8L16 26.2Z") + shape("M21.4 14.4h5l-7.6 8.4Z"),
    // Pivoting gun barrel on a stabilized swivel arc
    gimbal:
        stroke("M6.6 10.6a12 12 0 0 1 18.8 0", 2.8) +
        shape("M4.2 12.6 5.6 6.8l4.4 3.4Z") +
        shape("M27.8 12.6 26.4 6.8 22 10.2Z") +
        shape("M13.4 9.6h5.2v10.2h-5.2Z") +
        '<circle cx="16" cy="21.4" r="5.2" fill="#fff"/>' +
        '<circle cx="16" cy="21.4" r="2.1" fill="var(--face)"/>',
    // Drill bit
    drill: shape("M10.4 3.6h11.2v3H10.4Z") + shape("M8.2 9.6h15.6l-1 3.2-13.2 1.6Z") + shape("M10.8 17.4l10.8-1.6-1.4 3.6-7.6 1.6Z") + shape("M13.8 23.8l5.2-1.4-3 6.4Z"),
    // Broken shield
    breaker: shape(SHIELD) + stroke("M18 1.6l-4.6 9.2 5 4.4-4.6 5.6 2.6 10", 2.8, "var(--face)"),
    // A shot that has come a long way
    range: '<circle cx="23" cy="9" r="6.2" fill="#fff"/>' + stroke("M15.4 16.6l-1.8 1.8M9.4 22.6l-1.6 1.6", 4.4) + '<circle cx="3.9" cy="28.1" r="1.9" fill="#fff"/>',
    // Eye
    eagle: shape("M3 16s4.8-8.6 13-8.6S29 16 29 16s-4.8 8.6-13 8.6S3 16 3 16Z") + '<circle cx="16" cy="16" r="6" fill="var(--face)"/><circle cx="16" cy="16" r="3.1" fill="#fff"/>',
    // Shield with a thick rim
    armor: shape(SHIELD) + cut("M16 8.6 21.8 11v4.8c0 3.6-2.2 6.2-5.8 7.8Z"),
    // Anchor
    stable: stroke("M16 11.4V27M10.4 14.4h11.2M5.6 18.4c.6 5 4.6 8.6 10.4 8.6s9.8-3.6 10.4-8.6", 3.7) + stroke("M16 4.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z", 3),
    // A shield around the heart
    lastStand: shape(SHIELD) + `<g transform="translate(6.9 7) scale(.57)">${cut(HEART)}</g>`,
    // First-aid case
    aid: stroke("M11.6 9.6V7.4A1.8 1.8 0 0 1 13.4 5.6h5.2a1.8 1.8 0 0 1 1.8 1.8v2.2", 2.8) + '<rect x="3.6" y="9.6" width="24.8" height="17.6" rx="3.2" fill="#fff"/>' + cut(plus(16, 18.4, 5.6, 1.8)),
    // Heart that gains
    recycle: shape(HEART) + cut(plus(16, 14.8, 5.8, 1.9)),
    // Spring between two plates
    cushion: stroke("M4.6 7v18M27.4 7v18", 3.8) + stroke("M9.6 16l2.4-6 3.9 12 3.9-12 2.6 6", 3.1),
    // Spiked ball
    thorns: shape(star(8, 13.2, 7.6)),
    // Magnet
    pickup: shape("M5 5h6.4v4H5Z") + shape("M20.6 5H27v4h-6.4Z") + shape("M5 12.4h6.4v3.2a4.6 4.6 0 0 0 9.2 0v-3.2H27v3.2a11 11 0 0 1-22 0Z"),
    // Snowflake
    winter: [0, 60, 120].map((turn) => `<g transform="rotate(${turn} 16 16)">${stroke("M16 4v24M12.4 5.2l3.6 3.6 3.6-3.6M12.4 26.8l3.6-3.6 3.6 3.6", 2.7)}</g>`).join(""),
    // Bolt
    lunge: shape("M18.6 3.6 7 17.6h6.8L11.8 28.4 25 13.4h-7.6Z"),
};

export const ARMOR_ICON_SVG = svg(SIDE_ICONS.armor);

/** What each core's speciality is about; a star marks it. */
const SPECIALITIES: Readonly<Record<CoreId, string>> = {
    phantom: LINE_ICONS.movement,
    lynx: LINE_ICONS.movement,
    crisis: LINE_ICONS.reload,
    tick: SIDE_ICONS.lunge,
    leech: LINE_ICONS.health,
    mars: SIDE_ICONS.hot,
    typhon: SIDE_ICONS.armor,
    pathfinder: SIDE_ICONS.stable,
    mender: LINE_ICONS.regeneration,
    shell: LINE_ICONS.ramming,
    ammit: SIDE_ICONS.thorns,
    bagliore: LINE_ICONS.bulletSpeed,
    ravana: LINE_ICONS.movement,
    behemoth: LINE_ICONS.penetration,
    siren: LINE_ICONS.elementalDamage,
    scorpion: LINE_ICONS.critical,
    nuo: LINE_ICONS.reload,
    condor: LINE_ICONS.penetration,
    mauler: LINE_ICONS.ramming,
};
const STAR = `<path fill="#fff" stroke="var(--face)" stroke-width="4" stroke-linejoin="round" paint-order="stroke" d="${star(5, 7, 3.1, 25, 7)}"/>`;

/** The skill icon without its dark outline. */
const silhouette = (icon: string) => icon
    .replace(/ stroke="#222"( stroke-width="[\d.]+")?( stroke-linejoin="round")?/g, "")
    .replace(/#222/g, "var(--face)")
    .replace(/currentColor/g, "#fff")
    .replace("0 0 24 24", "1.6 1.6 20.8 20.8");

export function talentLineIcon(line: TalentLineId | "overload" | "dash" | "beacon"): string {
    if (line === "overload") return svg(OVERLOAD);
    if (line === "dash") return DASH_ICON_SVG;
    if (line === "beacon") return BEACON_ICON_SVG;
    return svg(LINE_ICONS[line]);
}

export function talentNodeIcon(node: TalentTreeNode): string {
    if (node.kind === "overload") return svg(OVERLOAD_ICONS[node.id] ?? OVERLOAD);
    if (node.kind === "dash") return svg(DASH_ICONS[node.id] ?? DASH_ICONS.dash);
    if (node.kind === "beacon") return svg(BEACON_ICONS[node.id] ?? BEACON_ICONS.beacon);
    if (node.kind === "line") return talentLineIcon(node.line!);
    if (node.kind === "side") return svg(SIDE_ICONS[node.id]);
    if (node.level === 1) return silhouette(getActiveSkillIconSvg(node.core));
    if (node.level === 2) return silhouette(getPassiveSkillIconSvg(node.core));
    return svg(`<g transform="translate(-1 5.6) scale(.86)">${SPECIALITIES[node.core!]}</g>${STAR}`);
}
