import { textPlaces } from "../../../shared/src/story";
import type { Point } from "../../../shared/src/wallOutline";
import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { dressing, type Prop } from "./dressing";
import { addCurve, addEllipse, addLine, addPolygon, addSplinter, Region, type WorldRect } from "./groundShapes";
import { along, bent, CELL, closed, frame, inBoxes, inDiscs, nearTo, onGround, parts, PI2, Plan, type At, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { LINE_WIDTH } from "./wallLooks";

// Stormheights landmarks: highland wind vanes, severed cables, copper arrays, capacitor busbars and octagonal broadcast deck.
// All ground marks are flat and muted so combat telegraphs and entities read clearly above them.

const SLATE = { pale: "#a2b4c6", light: "#96a8ba", mid: "#7e91a5", dark: "#697b8f", deep: "#516175" };
const COPPER = { light: "#a88263", mid: "#8f6b4f", dark: "#6e503a", patina: "#598c7e", pale: "#79ab9c" };
const BASIN = { pale: "#7689a6", light: "#687a98", mid: "#51627e", dark: "#44536c", deep: "#364358" };
const INSUL = { pale: "#bcc8cf", mid: "#96a6b0", dark: "#5c6b78" };
const CABLE = { sheath: "#445160", stripe: "#5b6a7a", wire: "#a87d59" };

const A30 = Math.PI / 6;
const A125 = 125 * Math.PI / 180;

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) =>
    closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

/** Free-standing wall pillars around `(x, y)` within `reach`. */
function freeWalls(x: number, y: number, reach: number, { walls }: ZoneMap): Disc[] {
    return walls.loops.flatMap((loop) => {
        const xs = loop.map((p) => p.x), ys = loop.map((p) => p.y), l = Math.min(...xs), t = Math.min(...ys), w = Math.max(...xs) - l, h = Math.max(...ys) - t;
        const disc = { x: l + w / 2, y: t + h / 2, r: Math.max(w, h) / 2 };
        return disc.r < 4.5 * CELL && Math.hypot(disc.x - x, disc.y - y) < reach ? [disc] : [];
    });
}

/** Keeps props clear of checkpoints, entrance, and portals. */
function nodeGuard(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    const pts = [...map.checkpoints, ...map.portals];
    return ([x, y], pad = 500) => pts.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= pad * pad);
}

/** Clips wall-top details strictly inside the dark wall outline. */
function onWalls({ walls }: ZoneMap): (ctx: CanvasRenderingContext2D, area: WorldRect, paint: () => void) => void {
    const region = new Region(walls, LINE_WIDTH);
    return (ctx, area, paint) => {
        const part = region.innerPart(area);
        if (!part) return;
        ctx.save();
        if (!part.full) ctx.clip(part.path);
        paint();
        ctx.restore();
    };
}

/** Keeps landmark props clear of all Stormheights story text points. */
function textGuard(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    const pts = textPlaces("stormheights", map.width);
    return ([x, y], pad = 250) => pts.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= pad * pad);
}

/** A square bolted tower or pylon footing on the ground. */
function towerFooting(plan: Plan, spot: Spot, half: number, angle: number, copper = true): void {
    const own = frame(spot, angle), reach = half * 1.5;
    plan.add(copper ? COPPER.dark : SLATE.deep, spot, reach, quad(own, -half, -half, half, half));
    plan.add(copper ? COPPER.patina : SLATE.mid, spot, reach, quad(own, -half * .84, -half * .84, half * .84, half * .84));
    plan.add(copper ? COPPER.mid : SLATE.light, spot, reach, (path) => {
        addLine(path, [own(-half * .72, -half * .72), own(half * .72, half * .72)]);
        addLine(path, [own(half * .72, -half * .72), own(-half * .72, half * .72)]);
    }, Math.max(12, half * .18));
    plan.add(copper ? COPPER.light : SLATE.pale, spot, reach, (path) => {
        for (const u of [-.66, .66]) for (const v of [-.66, .66]) quad(own, u * half - half * .18, v * half - half * .18, u * half + half * .18, v * half + half * .18)(path);
    });
    plan.add(copper ? COPPER.dark : SLATE.deep, spot, reach, (path) => {
        for (const u of [-.66, .66]) for (const v of [-.66, .66]) addEllipse(path, ...own(u * half, v * half), Math.max(8, half * .08), Math.max(8, half * .08));
        addEllipse(path, ...spot, half * .22, half * .22);
    });
}

/** A ribbed ceramic insulator stack seen flat from above. */
function insulator(plan: Plan, spot: Spot, r: number): void {
    plan.add(INSUL.dark, spot, r + 10, (path) => addEllipse(path, ...spot, r, r));
    plan.add(INSUL.pale, spot, r, (path) => addEllipse(path, ...spot, r * .8, r * .8));
    plan.add(INSUL.mid, spot, r, (path) => addEllipse(path, ...spot, r * .52, r * .52));
    plan.add(COPPER.mid, spot, r, (path) => addEllipse(path, ...spot, r * .26, r * .26));
}

/** A flat circular bolted concrete pad for a turbine or relay mast. */
function roundPad(plan: Plan, spot: Spot, r: number, ringColor: string, baseColor: string, boltColor: string): void {
    const [x, y] = spot;
    plan.add(boltColor, spot, r + 12, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r));
    plan.add(baseColor, spot, r, (path) => addPolygon(path, x, y, 8, Math.PI / 8, r * .9));
    plan.add(ringColor, spot, r, (path) => addEllipse(path, x, y, r * .68, r * .68), 16);
    plan.add(boltColor, spot, r, (path) => {
        for (let k = 0; k < 8; k++) addEllipse(path, x + r * .78 * Math.cos(k * PI2 / 8), y + r * .78 * Math.sin(k * PI2 / 8), 11, 11);
        addEllipse(path, x, y, r * .24, r * .24);
    });
}

/** Entrance plateau: compass wind-vane inlay, flat shelter tarps and flat wind-vane footing. */
function windCamp(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at);
    const free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];
    const entry = map.checkpoints[0], center: Spot = [entry.x, entry.y], [cx, cy] = center;
    const rel = (dc: number, dr: number): Spot => [cx + dc * CELL, cy + dr * CELL];

    // Compass rose & SE prevailing-wind dial around the entrance lamp
    plan.add(SLATE.dark, center, 980, (path) => addPolygon(path, cx, cy, 12, Math.PI / 12, 960));
    plan.add(SLATE.mid, center, 930, (path) => addPolygon(path, cx, cy, 12, Math.PI / 12, 910));
    plan.add(SLATE.light, center, 800, (path) => addEllipse(path, cx, cy, 770, 770));
    plan.add(SLATE.dark, center, 800, (path) => {
        for (let k = 0; k < 16; k++) {
            const a = k * PI2 / 16, r0 = k % 2 ? 665 : 615;
            addLine(path, [[cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)], [cx + 755 * Math.cos(a), cy + 755 * Math.sin(a)]]);
        }
    }, 10);
    // SE wind-vane pointer aligned with the 30° highland canyon toward the crater
    const vane = frame(center, A30);
    plan.add(COPPER.patina, center, 720, closed([vane(-540, -50), vane(380, -50), vane(565, 0), vane(380, 50), vane(-540, 50), vane(-430, 0)]));
    plan.add(COPPER.light, center, 580, closed([vane(130, -25), vane(515, 0), vane(130, 25)]));
    plan.add(SLATE.deep, center, 580, (path) => {
        addLine(path, [vane(-500, 0), vane(-270, 0)]);
        for (const s of [-1, 1]) addLine(path, [vane(-460, s * 29), vane(-310, s * 29)]);
    }, 10);
    discs.push({ x: cx, y: cy, r: 980 });

    // Flat wind-vane mast footing NW of camp (beside the Wind Camp Vane text at [21, 16])
    const mast = rel(-6.5, -5.5);
    if (free(mast, 420) && noText(mast, 320)) {
        roundPad(plan, mast, 340, SLATE.pale, SLATE.mid, SLATE.deep);
        const vaneTop = frame(mast, A30);
        plan.add(COPPER.light, mast, 320, closed([vaneTop(-230, -22), vaneTop(160, -22), vaneTop(255, 0), vaneTop(160, 22), vaneTop(-230, 22)]));
        plan.add(COPPER.dark, mast, 90, (path) => addEllipse(path, mast[0], mast[1], 64, 64));
        discs.push({ x: mast[0], y: mast[1], r: 380 });
    }

    // Four flat windbreak tarps staked near the camp edges, clear of entrance and text [21, 16]
    for (const [dc, dr, angle, w, h, cloth, fold] of [
        [-1.5, -5.8, A30, 230, 130, "#6b848f", "#5a717c"],
        [-8.5, -1.2, A30 - .22, 210, 122, "#8c8269", "#786f58"],
        [-4.5, 4.2, A30 + .12, 210, 122, "#61867e", "#50726b"],
        [4.5, 4.5, A30, 220, 125, "#6b848f", "#5a717c"],
    ] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 280) || !noText(spot, 320) || !noNode(spot, 600)) continue;
        const own = frame(spot, angle);
        plan.add(SLATE.deep, spot, 310, (path) => {
            for (const u of [-1, 1]) for (const v of [-1, 1]) addLine(path, [own(u * w * .9, v * h * .9), own(u * (w + 48), v * (h + 42))]);
        }, 9);
        plan.add(SLATE.deep, spot, 290, quad(own, -w - 10, -h - 10, w + 10, h + 10));
        plan.add(cloth, spot, 280, quad(own, -w, -h, w, h));
        plan.add(fold, spot, 270, quad(own, -w * .7, -h, -w * .48, h));
        plan.add(fold, spot, 270, quad(own, w * .22, -h, w * .44, h));
        plan.add(COPPER.light, spot, 280, (path) => {
            for (const u of [-1, 1]) for (const v of [-1, 1]) addEllipse(path, ...own(u * (w + 48), v * (h + 42)), 11, 11);
        });
        discs.push({ x: spot[0], y: spot[1], r: 300 });
    }

    return {
        x: cx, y: cy, reach: 5400,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Three cleanly snapped trunk cable sections lying along Wire Gorge. */
function wireGorge(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];
    const axis = frame(middle, A125);
    const pt = (u: number, v: number): Spot => axis(u * CELL, v * CELL);
    // Three distinct severed cable spans along the 125° gorge down toward the Ruins seam, clear of checkpoint [40, 150] and text [29, 164]
    const spans: readonly (readonly Spot[])[] = [
        [pt(-14.0, -0.3), pt(-11.0, 0.1), pt(-8.0, -0.2)],
        [pt(1.2, 0.2), pt(4.8, -0.2), pt(8.4, 0.2)],
        [pt(10.5, 2.0), pt(13.5, 2.2), pt(16.5, 1.9)],
    ];
    for (const [n, raw] of spans.entries()) {
        const pts = bent(along(raw, 80), 8).filter((p) => free([p.x, p.y], 110) && noText([p.x, p.y], 300) && noNode([p.x, p.y], 480));
        if (pts.length < 3) continue;
        const coords: Spot[] = pts.map((p) => [p.x, p.y]);
        const mid = coords[coords.length >> 1], reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 160;
        // Concrete anchor trough sleeves along each segment
        for (const frac of [.28, .72]) {
            const idx = Math.min(coords.length - 2, Math.max(1, Math.floor(coords.length * frac)));
            const a = Math.atan2(coords[idx + 1][1] - coords[idx - 1][1], coords[idx + 1][0] - coords[idx - 1][0]);
            const own = frame(coords[idx], a);
            plan.add(SLATE.deep, coords[idx], 140, quad(own, -54, -84, 54, 84));
            plan.add(SLATE.light, coords[idx], 130, quad(own, -40, -70, 40, 70));
        }
        // Twin parallel heavy cables
        for (const off of [-26, 26]) {
            const shifted: Spot[] = coords.map((p, i) => {
                const a = coords[Math.max(0, i - 1)], b = coords[Math.min(coords.length - 1, i + 1)];
                const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
                return [p[0] + (b[1] - a[1]) / len * off, p[1] - (b[0] - a[0]) / len * off];
            });
            plan.add(CABLE.sheath, mid, reach, (path) => addCurve(path, shifted), 34);
            plan.add(CABLE.stripe, mid, reach, (path) => addCurve(path, shifted), 12);
            // Frayed bare copper wires at both severed ends
            for (const endIdx of [0, shifted.length - 1]) {
                const p = shifted[endIdx], q = shifted[endIdx === 0 ? 1 : shifted.length - 2];
                const dir = Math.atan2(p[1] - q[1], p[0] - q[0]);
                plan.add(CABLE.wire, p, 140, (path) => {
                    for (let k = -1; k <= 1; k++) {
                        const a = dir + k * .32 + (hash(n, endIdx + k, 1901) - .5) * .16, len = 72 + 44 * hash(n, endIdx + k, 1902);
                        addLine(path, [p, [p[0] + len * Math.cos(a), p[1] + len * Math.sin(a)]]);
                    }
                }, 9);
            }
        }
        for (let i = 0; i < coords.length; i += 3) discs.push({ x: coords[i][0], y: coords[i][1], r: 150 });
    }
    const [cx, cy] = middle;
    return { x: cx, y: cy, reach: 9000, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Low wind-turbine pedestals, fallen blades and pillar-top rotors on Windslope. */
function windslope(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];
    const pillars = freeWalls(middle[0], middle[1], 8500, map).sort((a, b) => a.y - b.y);
    const center: Spot = pillars.length
        ? [pillars.reduce((s, p) => s + p.x, 0) / pillars.length, pillars.reduce((s, p) => s + p.y, 0) / pillars.length]
        : middle;
    const axis = frame(center, A125);
    const pt = (u: number, v: number): Spot => axis(u * CELL, v * CELL);

    const pads: readonly [number, number, number][] = [
        [-12.5, 2.5, 250], [-6.0, 4.6, 255], [-1.0, 4.8, 240],
        [-4.5, -4.4, 255], [3.5, -4.6, 245], [9.5, -4.8, 235],
    ];
    const placed: Spot[] = [];
    for (const [u, v, r] of pads) {
        const spot = pt(u, v);
        if (free(spot, r + 60) && noText(spot, r + 300) && noNode(spot, r + 300)) placed.push(spot);
    }
    // Buried generator cable trenches connecting placed turbine pads on each flank
    for (let i = 0; i < placed.length - 1; i++) {
        const a = placed[i], b = placed[i + 1];
        const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (dist > 5500) continue;
        const mid: Spot = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (!free(mid, 100)) continue;
        plan.add(SLATE.dark, mid, dist / 2 + 120, (path) => addLine(path, [a, b]), 30);
        plan.add(CABLE.sheath, mid, dist / 2 + 120, (path) => addLine(path, [a, b]), 12);
        for (const { x, y } of along([a, b], 200)) discs.push({ x, y, r: 60 });
    }

    for (const [n, [u, v, r]] of pads.entries()) {
        const spot = pt(u, v);
        if (!free(spot, r + 60) || !noText(spot, r + 300) || !noNode(spot, r + 300)) continue;
        roundPad(plan, spot, r, SLATE.pale, SLATE.mid, SLATE.deep);
        const turn = .4 + n * 1.1;
        plan.add(COPPER.mid, spot, r * .7, (path) => {
            for (let k = 0; k < 3; k++) {
                const own = frame(spot, turn + k * PI2 / 3);
                closed([own(30, -22), own(r * .56, -14), own(r * .56, 14), own(30, 22)])(path);
            }
        });
        plan.add(COPPER.light, spot, 90, (path) => addEllipse(path, ...spot, 44, 44));
        discs.push({ x: spot[0], y: spot[1], r: r + 70 });
    }

    // Two detached flat turbine blades lying in the wind on open ground
    for (const [u, v, angle] of [[-0.5, -5.0, A30], [7.5, -5.5, A125 + .25]] as const) {
        const bladeSpot = pt(u, v);
        if (!free(bladeSpot, 280) || !noText(bladeSpot, 340) || !noNode(bladeSpot, 420)) continue;
        const own = frame(bladeSpot, angle);
        plan.add(SLATE.deep, bladeSpot, 380, closed([own(-270, -22), own(80, -48), own(300, -12), own(300, 12), own(80, 38), own(-270, 22)]));
        plan.add(SLATE.pale, bladeSpot, 360, closed([own(-256, -12), own(76, -36), own(284, -5), own(284, 5), own(76, 26), own(-256, 12)]));
        plan.add(COPPER.patina, bladeSpot, 140, closed([own(160, -22), own(226, -12), own(226, 12), own(160, 22)]));
        discs.push({ x: bladeSpot[0], y: bladeSpot[1], r: 320 });
    }

    // Turbine nacelle & 3-blade rotor caps on the three slope pillars
    for (const [n, p] of pillars.entries()) {
        const spot: Spot = [p.x, p.y], r = Math.min(p.r * .62, 520);
        top.add(SLATE.deep, spot, r + 40, (path) => addEllipse(path, p.x, p.y, r * .82, r * .82));
        top.add(SLATE.mid, spot, r, (path) => addEllipse(path, p.x, p.y, r * .7, r * .7));
        for (let k = 0; k < 3; k++) {
            const own = frame(spot, .35 + n * .7 + k * PI2 / 3);
            top.add(SLATE.pale, spot, r * 1.05, closed([own(r * .1, -r * .06), own(r * .88, -r * .1), own(r, 0), own(r * .88, r * .07), own(r * .1, r * .05)]));
        }
        top.add(COPPER.light, spot, r * .3, (path) => addEllipse(path, p.x, p.y, r * .22, r * .22));
        top.add(SLATE.deep, spot, r * .15, (path) => addEllipse(path, p.x, p.y, r * .1, r * .1));
    }

    return {
        x: center[0], y: center[1], reach: 8200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Relay Post: framed open relay courtyard between the twin pillars, guy anchors, secondary dish and roof consoles. */
function relayPost(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];
    const pillars = freeWalls(middle[0], middle[1], 7500, map).sort((a, b) => a.x - b.x);
    const center: Spot = pillars.length >= 2
        ? [(pillars[0].x + pillars[1].x) / 2, (pillars[0].y + pillars[1].y) / 2]
        : middle;
    const rel = (dc: number, dr: number): Spot => [center[0] + dc * CELL, center[1] + dr * CELL];

    // Courtyard ring centered cleanly on story mast [121, 18] leaving its center open
    const mastCenter: Spot = [center[0] + 250, center[1]], [mx, my] = mastCenter;
    plan.add(SLATE.dark, mastCenter, 740, (path) => addPolygon(path, mx, my, 8, Math.PI / 8, 720));
    plan.add(SLATE.light, mastCenter, 680, (path) => addPolygon(path, mx, my, 8, Math.PI / 8, 665));
    plan.add(SLATE.mid, mastCenter, 360, (path) => addEllipse(path, mx, my, 330, 330));
    plan.add(SLATE.light, mastCenter, 290, (path) => addEllipse(path, mx, my, 270, 270));
    // Radial signal range arcs inlaid into the plaza floor
    for (const r of [460, 580]) {
        plan.add(SLATE.dark, mastCenter, r + 20, (path) => {
            for (const [a, b] of parts(4, .28, .2)) {
                path.moveTo(mx + r * Math.cos(a), my + r * Math.sin(a));
                path.arc(mx, my, r, a, b);
            }
        }, 14);
    }
    discs.push({ x: mx, y: my, r: 750 });

    // Guy-wire anchor blocks and relay cabinets around the courtyard
    for (const [dc, dr, angle] of [[-1.5, -4.5, A30], [2.5, -2.5, A30 - .15], [4.5, 5.5, A30 + .1], [-4.5, 2.0, A30 - .1], [9.0, 1.0, A30]] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 180) || !noText(spot, 300) || !noNode(spot, 420)) continue;
        // Subtle buried signal conduit connecting cabinet to the outer ring of the courtyard
        const dx = spot[0] - mx, dy = spot[1] - my, d = Math.hypot(dx, dy) || 1;
        const edgePt: Spot = [mx + dx / d * 710, my + dy / d * 710];
        const midPt: Spot = [(spot[0] + edgePt[0]) / 2, (spot[1] + edgePt[1]) / 2];
        if (d < 3600 && free(midPt, 90)) plan.add(SLATE.dark, midPt, d * .5 + 60, (path) => addLine(path, [edgePt, spot]), 14);
        const own = frame(spot, angle);
        plan.add(SLATE.deep, spot, 180, quad(own, -110, -76, 110, 76));
        plan.add(SLATE.mid, spot, 160, quad(own, -94, -60, 94, 60));
        plan.add(COPPER.patina, spot, 130, quad(own, -72, -38, 12, 38));
        plan.add(INSUL.pale, spot, 120, (path) => {
            addEllipse(path, ...own(54, -22), 18, 18);
            addEllipse(path, ...own(54, 22), 18, 18);
        });
        discs.push({ x: spot[0], y: spot[1], r: 190 });
    }

    // West wing secondary dish & directional antenna foundation
    const dish = rel(-10.5, -1.0);
    if (free(dish, 540) && noText(dish, 320) && noNode(dish, 550)) {
        roundPad(plan, dish, 490, SLATE.pale, SLATE.mid, SLATE.deep);
        plan.add(COPPER.patina, dish, 320, (path) => {
            for (const [a, b] of parts(6, .16, .1)) {
                path.moveTo(dish[0] + 300 * Math.cos(a), dish[1] + 300 * Math.sin(a));
                path.arc(dish[0], dish[1], 300, a, b);
                path.arc(dish[0], dish[1], 190, b, a, true);
                path.closePath();
            }
        });
        plan.add(COPPER.light, dish, 140, (path) => addEllipse(path, ...dish, 110, 110));
        discs.push({ x: dish[0], y: dish[1], r: 540 });
    }

    // Relay antenna roof consoles on the two slope pillars
    for (const p of pillars) {
        const spot: Spot = [p.x, p.y], r = Math.min(p.r * .6, 480);
        top.add(SLATE.deep, spot, r + 40, (path) => addPolygon(path, p.x, p.y, 8, Math.PI / 8, r));
        top.add(SLATE.mid, spot, r * .9, (path) => addEllipse(path, p.x, p.y, r * .79, r * .79));
        top.add(COPPER.patina, spot, r * .65, (path) => addEllipse(path, p.x, p.y, r * .55, r * .55), 26);
        top.add(COPPER.light, spot, r * .65, (path) => {
            for (let k = 0; k < 4; k++) {
                const a = k * Math.PI / 2 + Math.PI / 4;
                addLine(path, [[p.x + r * .2 * Math.cos(a), p.y + r * .2 * Math.sin(a)], [p.x + r * .74 * Math.cos(a), p.y + r * .74 * Math.sin(a)]]);
            }
        }, 18);
        top.add(INSUL.pale, spot, r * .25, (path) => addEllipse(path, p.x, p.y, r * .18, r * .18));
    }

    return {
        x: center[0], y: center[1], reach: 7200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Cloudbridge: 30° slate causeway deck, inset cliff guardrails, milepost markers and Colosseum fork chevron. */
function cloudbridge(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];
    const start = at(73.3, 13.7), bridge = frame(start, A30);
    const pt = (u: number, v: number): Spot => bridge(u * CELL, v * CELL);

    // Dressed stone deck segments along the 30° Cloudbridge spine (u = 2..96)
    for (let u = 2; u < 96; u += 2) {
        const spot = pt(u + 1, 0);
        if (!free(spot, 200)) continue;
        const own = frame(spot, A30);
        plan.add(SLATE.dark, spot, 820, quad(own, -500, -590, 500, 590));
        plan.add(SLATE.mid, spot, 790, quad(own, -500, -540, 500, 540));
        for (let k = 0; k < 4; k++) {
            const l = -500 + k * 250;
            if (hash(u * 2 + k, 1, 1921) > .08) {
                plan.add(k % 2 ? SLATE.light : SLATE.pale, spot, 760, quad(own, l + 15, -510, l + 235, -30));
                plan.add(k % 2 ? SLATE.pale : SLATE.light, spot, 760, quad(own, l + 15, 30, l + 235, 510));
            }
        }
        // Subtle dashed road centreline
        plan.add(INSUL.pale, spot, 320, quad(own, -325, -20, 75, 20));
        // Inset flat cliff guardrail footings along both curbs (clear of north forks at u≈30..40, 62..72 and south fork at u≈90..96)
        for (const side of [-1.26, 1.26]) {
            if (side < 0 && ((u >= 28 && u <= 40) || (u >= 60 && u <= 72))) continue;
            if (side > 0 && u >= 90) continue;
            const post = pt(u + 1, side);
            if (!free(post, 100) || !noText(post, 420) || !noNode(post, 520)) continue;
            const pOwn = frame(post, A30);
            plan.add(SLATE.deep, post, 460, quad(pOwn, -440, -40, 440, 40));
            plan.add(COPPER.mid, post, 110, quad(pOwn, -70, -65, 70, 65));
        }
        discs.push({ x: spot[0], y: spot[1], r: 700 });
    }

    // Short horizontal east approach deck toward the Frozen Sea seam (cols 158..167, row 63)
    for (let col = 158; col < 167; col += 2) {
        const end = Math.min(167, col + 2), spot = at((col + end) / 2, 63);
        if (!free(spot, 180)) continue;
        plan.boxes(SLATE.dark, [col, 61.82, end, 64.18]);
        plan.boxes(SLATE.mid, [col, 61.92, end, 64.08]);
        plan.boxes(SLATE.light, [col + .06, 61.98, end - .06, 62.94]);
        plan.boxes(SLATE.pale, [col + .06, 63.06, end - .06, 64.02]);
        plan.boxes(INSUL.pale, [col + .35, 62.96, Math.min(end - .2, col + 1.15), 63.04]);
        discs.push({ x: spot[0], y: spot[1], r: 680 });
    }

    // Milepost stone markers along the south shoulder of Cloudbridge
    for (const u of [18, 34, 48, 66, 82]) {
        const spot = pt(u, 1.78);
        if (!free(spot, 130) || !noText(spot, 450) || !noNode(spot, 520)) continue;
        const own = frame(spot, A30);
        plan.add(SLATE.deep, spot, 150, quad(own, -110, -100, 110, 100));
        plan.add(SLATE.pale, spot, 130, quad(own, -80, -70, 80, 70));
        plan.add(COPPER.patina, spot, 40, (path) => addEllipse(path, ...spot, 28, 28));
        discs.push({ x: spot[0], y: spot[1], r: 170 });
    }

    // North spur turnoff deck toward Colosseum portal [152, 28] along -55° (A125 - PI)
    const spurAngle = A125 - Math.PI, spurOrigin = at(131.5, 46.5), spurFrame = frame(spurOrigin, spurAngle);
    for (let s = 3.5; s < 17.5; s += 1.5) {
        const spot = spurFrame(s * CELL, 0);
        if (!free(spot, 170) || !noNode(spot, 520)) continue;
        const own = frame(spot, spurAngle);
        plan.add(SLATE.dark, spot, 640, quad(own, -375, -525, 375, 525));
        plan.add(SLATE.light, spot, 600, quad(own, -355, -475, 355, 475));
        discs.push({ x: spot[0], y: spot[1], r: 600 });
    }
    // Chevron inlaid at the Colosseum junction pointing toward the portal
    const junc = spurFrame(4.8 * CELL, 0), jOwn = frame(junc, spurAngle);
    if (free(junc, 220)) {
        plan.add(COPPER.light, junc, 260, (path) => {
            for (const u of [-110, 20]) closed([jOwn(u - 60, -135), jOwn(u, -135), jOwn(u + 75, 0), jOwn(u, 135), jOwn(u - 60, 135), jOwn(u + 15, 0)])(path);
        });
    }

    // Gate beacon caps on the two pillars flanking the Colosseum portal
    const portal = map.portals[0];
    if (portal) {
        for (const p of freeWalls(portal.x, portal.y, 5500, map)) {
            const spot: Spot = [p.x, p.y], r = Math.min(p.r * .58, 460);
            top.add(SLATE.deep, spot, r + 40, (path) => addPolygon(path, p.x, p.y, 8, Math.PI / 8, r));
            top.add(COPPER.dark, spot, r * .8, (path) => addEllipse(path, p.x, p.y, r * .72, r * .72));
            top.add(COPPER.patina, spot, r * .55, (path) => addEllipse(path, p.x, p.y, r * .48, r * .48));
            top.add(INSUL.pale, spot, r * .25, (path) => addEllipse(path, p.x, p.y, r * .2, r * .2));
        }
    }

    const center = at(120, 40);
    return {
        x: center[0], y: center[1], reach: 30000,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Rod Array: skewed 30°/125° grid of copper grounding rods, inlaid bus strips and collector pier tops. */
function rodArray(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];
    const pillars = freeWalls(middle[0], middle[1], 9500, map);
    const origin: Spot = pillars.length
        ? [pillars.reduce((s, p) => s + p.x, 0) / pillars.length, pillars.reduce((s, p) => s + p.y, 0) / pillars.length]
        : middle;
    const ux = Math.cos(A30), uy = Math.sin(A30), vx = Math.cos(A125), vy = Math.sin(A125);
    const pt = (du: number, dv: number): Spot => [origin[0] + (du * ux + dv * vx) * CELL, origin[1] + (du * uy + dv * vy) * CELL];

    const us = [-12, -8, -4, 0, 4, 8, 12], vs = [-4.5, 0, 4.5];
    const bus = (a: Spot, b: Spot): void => {
        const mid: Spot = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const reach = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 120;
        if (!free(mid, 110)) return;
        plan.add(COPPER.dark, mid, reach, (path) => addLine(path, [a, b]), 36);
        plan.add(COPPER.light, mid, reach, (path) => addLine(path, [a, b]), 16);
        for (const { x, y } of along([a, b], 200)) discs.push({ x, y, r: 60 });
    };
    // Skewed copper bus strips along both 30° and 125° grid lines
    for (const v of vs) for (let i = 0; i < us.length - 1; i++) bus(pt(us[i], v), pt(us[i + 1], v));
    for (const u of us) for (let j = 0; j < vs.length - 1; j++) bus(pt(u, vs[j]), pt(u, vs[j + 1]));

    // Grounding rod footings at every clear intersection between and around the six pillars
    for (const [ui, u] of us.entries()) for (const [vi, v] of vs.entries()) {
        const spot = pt(u, v);
        if (!free(spot, 210) || !noText(spot, 280) || !noNode(spot, 450)) continue;
        const n = ui * 7 + vi;
        if (hash(n, 1, 1931) < .38) {
            plan.add(COPPER.patina, spot, 220, (path) => addPolygon(path, spot[0], spot[1], 8, .2, (i) => 170 + 36 * hash(n, i, 1932)));
        }
        roundPad(plan, spot, 155, COPPER.light, COPPER.patina, COPPER.dark);
        insulator(plan, spot, 64);
        discs.push({ x: spot[0], y: spot[1], r: 215 });
    }

    // Collector pier tops on all six copper pillars
    for (const p of pillars) {
        const spot: Spot = [p.x, p.y], r = Math.min(p.r * .62, 500);
        top.add(COPPER.dark, spot, r + 40, (path) => addPolygon(path, p.x, p.y, 8, Math.PI / 8, r));
        top.add(COPPER.mid, spot, r * .85, (path) => addEllipse(path, p.x, p.y, r * .78, r * .78));
        top.add(COPPER.light, spot, r * .8, (path) => {
            for (let k = 0; k < 8; k++) {
                const a = k * PI2 / 8;
                addLine(path, [[p.x + r * .23 * Math.cos(a), p.y + r * .23 * Math.sin(a)], [p.x + r * .71 * Math.cos(a), p.y + r * .71 * Math.sin(a)]]);
            }
        }, 20);
        top.add(COPPER.patina, spot, r * .38, (path) => addEllipse(path, p.x, p.y, r * .32, r * .32));
        top.add(INSUL.pale, spot, r * .2, (path) => addEllipse(path, p.x, p.y, r * .15, r * .15));
    }

    return {
        x: origin[0], y: origin[1], reach: 8200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Spire Tip: Ultra arrester chamber with central strike dais between twin spire pillars and collector pads. */
function spireTip(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), discs: Disc[] = [];
    const pillars = freeWalls(middle[0], middle[1], 8500, map).sort((a, b) => a.x - b.x);
    const center: Spot = pillars.length >= 2
        ? [(pillars[0].x + pillars[1].x) / 2, (pillars[0].y + pillars[1].y) / 2]
        : middle;
    const [cx, cy] = center, axis = frame(center, A30);
    const pt = (u: number, v: number): Spot => axis(u * CELL, v * CELL);

    // Feeder cable sweeping in from the western neck around the west pillar to the central dais
    const neckPts = bent(along([pt(-15.5, 2.8), pt(-9.5, 4.4), pt(-3.5, 2.0), center], 90), 6).filter((p) => free([p.x, p.y], 90));
    if (neckPts.length > 2) {
        const coords: Spot[] = neckPts.map((p) => [p.x, p.y]);
        const mid = coords[coords.length >> 1], reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 160;
        plan.add(CABLE.sheath, mid, reach, (path) => addCurve(path, coords), 30);
        plan.add(COPPER.light, mid, reach, (path) => addCurve(path, coords), 11);
        for (let i = 0; i < coords.length; i += 3) discs.push({ x: coords[i][0], y: coords[i][1], r: 140 });
    }

    // Copper ground busbars linking the twin spire pillars through the central dais
    if (pillars.length >= 2) {
        const a: Spot = [pillars[0].x, pillars[0].y], b: Spot = [pillars[1].x, pillars[1].y];
        const reach = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 120;
        plan.add(BASIN.deep, center, reach, (path) => addLine(path, [a, b]), 56);
        plan.add(COPPER.dark, center, reach, (path) => addLine(path, [a, b]), 34);
        plan.add(COPPER.light, center, reach, (path) => addLine(path, [a, b]), 14);
    }

    // Stepped octagonal arrester dais centered cleanly between the two pillars
    plan.add(BASIN.deep, center, 1080, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 1050));
    plan.add(BASIN.dark, center, 980, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 950));
    plan.add(BASIN.mid, center, 780, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 750));
    for (let k = 0; k < 8; k++) {
        const own = frame(center, k * PI2 / 8);
        plan.add(COPPER.mid, center, 960, quad(own, 230, -28, 900, 28));
        plan.add(COPPER.light, center, 920, quad(own, 270, -12, 850, 12));
    }
    // Central scorched strike ring & fractured fulgurite rays
    plan.add(BASIN.deep, center, 400, (path) => addEllipse(path, cx, cy, 370, 370));
    plan.add(COPPER.patina, center, 300, (path) => addEllipse(path, cx, cy, 275, 275), 24);
    for (let k = 0; k < 6; k++) {
        const a = k * PI2 / 6 + .3;
        plan.add(BASIN.pale, center, 420, (path) => addSplinter(path, [
            [cx + 75 * Math.cos(a), cy + 75 * Math.sin(a)],
            [cx + 225 * Math.cos(a + .14), cy + 225 * Math.sin(a + .14)],
            [cx + 375 * Math.cos(a - .06), cy + 375 * Math.sin(a - .06)],
        ], (t) => 14 * (1 - .8 * t)));
    }
    insulator(plan, center, 108);
    discs.push({ x: cx, y: cy, r: 1120 });

    // Flanking secondary arrester collector pads north and south of the central dais
    for (const v of [-5.4, 5.4]) {
        const spot = pt(0, v);
        if (!free(spot, 360)) continue;
        roundPad(plan, spot, 310, COPPER.light, BASIN.mid, BASIN.deep);
        insulator(plan, spot, 92);
        const edge = pt(0, v > 0 ? 2.05 : -2.05);
        plan.add(COPPER.dark, [(edge[0] + spot[0]) / 2, (edge[1] + spot[1]) / 2], 1200, (path) => addLine(path, [edge, spot]), 26);
        plan.add(COPPER.light, [(edge[0] + spot[0]) / 2, (edge[1] + spot[1]) / 2], 1200, (path) => addLine(path, [edge, spot]), 10);
        discs.push({ x: spot[0], y: spot[1], r: 350 });
    }

    // Arrester spire caps on the two diameter-5 pillars
    for (const p of pillars) {
        const spot: Spot = [p.x, p.y], r = Math.min(p.r * .68, 720);
        top.add(BASIN.deep, spot, r + 40, (path) => addPolygon(path, p.x, p.y, 8, Math.PI / 8, r));
        top.add(BASIN.dark, spot, r * .88, (path) => addPolygon(path, p.x, p.y, 8, Math.PI / 8, r * .85));
        for (let k = 0; k < 8; k++) {
            const own = frame(spot, k * PI2 / 8);
            top.add(COPPER.mid, spot, r * .84, quad(own, r * .24, -20, r * .78, 20));
            top.add(COPPER.light, spot, r * .8, quad(own, r * .28, -9, r * .72, 9));
        }
        top.add(COPPER.patina, spot, r * .36, (path) => addEllipse(path, p.x, p.y, r * .3, r * .3));
        top.add(INSUL.pale, spot, r * .2, (path) => addEllipse(path, p.x, p.y, r * .16, r * .16));
    }

    return {
        x: cx, y: cy, reach: 9000,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Mast Forest: neat skewed rows of copper tower footings and lattice mast tops across the six-pillar basin. */
function mastForest(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];
    const pillars = freeWalls(middle[0], middle[1], 11000, map);
    const center: Spot = pillars.length
        ? [pillars.reduce((s, p) => s + p.x, 0) / pillars.length, pillars.reduce((s, p) => s + p.y, 0) / pillars.length]
        : middle;
    const ux = Math.cos(A30), uy = Math.sin(A30), vx = Math.cos(A125), vy = Math.sin(A125);
    const pt = (du: number, dv: number): Spot => [center[0] + (du * ux + dv * vx) * CELL, center[1] + (du * uy + dv * vy) * CELL];

    // Parallel feeder cables linking the north and south rows of copper tower pillars (clear of center text [66, 131])
    for (const dv of [-4.5, 4.5]) {
        const a = pt(-12, dv), b = pt(12, dv);
        const reach = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 120;
        const mid = pt(0, dv);
        plan.add(COPPER.dark, mid, reach, (path) => addLine(path, [a, b]), 28);
        plan.add(COPPER.light, mid, reach, (path) => addLine(path, [a, b]), 11);
        for (const { x, y } of along([a, b], 200)) discs.push({ x, y, r: 60 });
    }

    // Orderly skewed rows of square bolted copper tower footings (leaving center open around text [66, 131])
    const slots: readonly [number, number, number][] = [
        [-16, -4.5, A30], [-12, -4.5, A30 + .03], [-4, -4.5, A30 - .02], [4, -4.5, A30 + .04], [12, -4.5, A30 - .03],
        [-16, 0, A30 - .04], [-11.5, 0, A30 + .02], [-5.5, 0, A30 - .03], [5.5, 0, A30 + .03], [11.5, 0, A30 - .02],
        [-12, 4.5, A30 + .04], [-4, 4.5, A30 - .02], [4, 4.5, A30 + .03], [12, 4.5, A30 - .04],
    ];
    for (const [du, dv, angle] of slots) {
        const spot = pt(du, dv);
        if (!free(spot, 195) || !noText(spot, 360) || !noNode(spot, 500)) continue;
        towerFooting(plan, spot, 150, angle, true);
        discs.push({ x: spot[0], y: spot[1], r: 210 });
    }

    // Lattice copper mast tops on all six copper pillars
    for (const p of pillars) {
        const spot: Spot = [p.x, p.y], r = Math.min(p.r * .56, 420), own = frame(spot, A30);
        top.add(COPPER.dark, spot, r + 40, quad(own, -r, -r, r, r));
        top.add(COPPER.patina, spot, r, quad(own, -r * .82, -r * .82, r * .82, r * .82));
        top.add(COPPER.light, spot, r, (path) => {
            addLine(path, [own(-r * .78, -r * .78), own(r * .78, r * .78)]);
            addLine(path, [own(r * .78, -r * .78), own(-r * .78, r * .78)]);
        }, 30);
        top.add(COPPER.dark, spot, r, (path) => addEllipse(path, ...spot, r * .34, r * .34));
        top.add(INSUL.pale, spot, r, (path) => addEllipse(path, ...spot, r * .18, r * .18));
    }

    return {
        x: center[0], y: center[1], reach: 9800,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Capacitor Basin: skewed cooling-pool coils, capacitor bank pads and heavy copper busbars. */
function capacitorBasin(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at);
    const free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];

    // Locate the skewed cooling pool centroid dynamically from the water tiles around middle
    let wx = 0, wy = 0, wn = 0;
    const [mc, mr] = map.toPlan(middle[0], middle[1]);
    for (let r = Math.max(0, Math.floor(mr) - 18); r < Math.min(map.tiles.length, Math.ceil(mr) + 18); r++) {
        for (let c = Math.max(0, Math.floor(mc) - 22); c < Math.min(map.tiles[r].length, Math.ceil(mc) + 22); c++) {
            if (map.tiles[r][c] === "~") { wx += c + .5; wy += r + .5; wn++; }
        }
    }
    const pool: Spot = wn ? at(wx / wn, wy / wn) : middle;
    const rel = (dc: number, dr: number): Spot => [pool[0] + dc * CELL, pool[1] + dr * CELL];

    // Heavy twin copper busbars climbing from the basin east-northeast toward the main trunk / High Cliff
    for (const off of [-.55, .55]) {
        const raw: Spot[] = [rel(-6.5, -5.8 + off), rel(2.0, -5.0 + off), rel(11.5, -2.5 + off), rel(17.5, -5.5 + off)];
        const pts = bent(along(raw, 90), 8).filter((p) => free([p.x, p.y], 85) && noText([p.x, p.y], 340) && noNode([p.x, p.y], 450));
        if (pts.length < 3) continue;
        const coords: Spot[] = pts.map((p) => [p.x, p.y]);
        const mid = coords[coords.length >> 1], reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 160;
        plan.add(BASIN.deep, mid, reach, (path) => addCurve(path, coords), 54);
        plan.add(COPPER.dark, mid, reach, (path) => addCurve(path, coords), 32);
        plan.add(COPPER.light, mid, reach, (path) => addCurve(path, coords), 13);
        for (let i = 0; i < coords.length; i += 3) discs.push({ x: coords[i][0], y: coords[i][1], r: 140 });
    }
    // Cross-tie feeder bar connecting the southern and eastern capacitor banks
    const tie = bent(along([rel(-0.5, 5.5), rel(7.0, 7.2), rel(14.0, 1.8)], 90), 6)
        .filter((p) => free([p.x, p.y], 80) && noText([p.x, p.y], 340) && noNode([p.x, p.y], 450));
    if (tie.length >= 3) {
        const coords: Spot[] = tie.map((p) => [p.x, p.y]);
        const mid = coords[coords.length >> 1], reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 140;
        plan.add(COPPER.dark, mid, reach, (path) => addCurve(path, coords), 28);
        plan.add(COPPER.light, mid, reach, (path) => addCurve(path, coords), 11);
    }

    // Capacitor bank pads ringing the cooling pool (aligned with 30°, clear of pool and text [75, 158])
    for (const [dc, dr, angle] of [
        [-6.8, -5.8, A30], [-9.2, -2.0, A30 - .1], [-0.8, 5.6, A30 + .05],
        [7.2, 7.4, A30 - .08], [14.2, 1.5, A30], [15.0, -3.5, A30 + .06],
    ] as const) {
        const spot = rel(dc, dr);
        if (!free(spot, 250) || !noText(spot, 360) || !noNode(spot, 480)) continue;
        const own = frame(spot, angle);
        plan.add(BASIN.deep, spot, 270, quad(own, -210, -145, 210, 145));
        plan.add(BASIN.mid, spot, 250, quad(own, -190, -125, 190, 125));
        for (const u of [-90, 90]) {
            plan.add(COPPER.patina, spot, 220, quad(own, u - 68, -96, u + 68, 96));
            plan.add(COPPER.light, spot, 200, quad(own, u - 48, -14, u + 48, 14));
            insulator(plan, own(u, -54), 28);
            insulator(plan, own(u, 54), 28);
        }
        discs.push({ x: spot[0], y: spot[1], r: 260 });
    }

    // Submerged flat cooling coil pipes aligned with the 30° skewed pool (well inside water)
    const pOwn = frame(pool, A30);
    over.add("#2f556e", pool, 1500, (path) => {
        for (const v of [-230, 0, 230]) addLine(path, [pOwn(-1250, v), pOwn(1250, v)]);
    }, 38);
    over.add("#57829e", pool, 1450, (path) => {
        for (const v of [-230, 0, 230]) addLine(path, [pOwn(-1220, v), pOwn(1220, v)]);
    }, 16);

    return {
        x: pool[0], y: pool[1], reach: 11200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
    };
}

/** High Cliff: 30° high-voltage gantry sleepers, twin bus rails and feeder spur toward Spire Tip. */
function highCliff(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), discs: Disc[] = [];
    const axis = frame(middle, A30);
    const pt = (u: number, v: number): Spot => axis(u * CELL, v * CELL);

    // Twin 30° high-voltage bus rails flanking the trunk centerline (v = 1.5 ± 2.2, clear of checkpoint [106, 157])
    for (const v of [-0.7, 3.7]) {
        const rail = bent(along([pt(-16, v), pt(-3, v), pt(10, v)], 90), 4)
            .filter((p) => free([p.x, p.y], 90) && noText([p.x, p.y], 320) && noNode([p.x, p.y], 520));
        if (rail.length < 3) continue;
        const coords: Spot[] = rail.map((p) => [p.x, p.y]);
        const mid = coords[coords.length >> 1], reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 160;
        plan.add(BASIN.deep, mid, reach, (path) => addCurve(path, coords), 42);
        plan.add(COPPER.mid, mid, reach, (path) => addCurve(path, coords), 16);
        for (let i = 0; i < coords.length; i += 3) discs.push({ x: coords[i][0], y: coords[i][1], r: 130 });
    }

    // Five flat high-voltage gantry sleepers stepping along the 30° cliff corridor (straddling checkpoint [106, 157])
    for (const u of [-15, -10.5, 0, 4.5, 9]) {
        const mid = pt(u, 1.5);
        if (!free(mid, 240) || !noText(mid, 320) || !noNode(mid, 560)) continue;
        const own = frame(mid, A30);
        plan.add(BASIN.deep, mid, 1560, quad(own, -84, -1480, 84, 1480));
        plan.add(BASIN.mid, mid, 1520, quad(own, -64, -1440, 64, 1440));
        plan.add(BASIN.light, mid, 1460, (path) => {
            for (let v = -1260; v <= 1260; v += 280) addLine(path, [own(-50, v), own(50, v)]);
        }, 12);
        for (const v of [-1100, -420, 420, 1100]) {
            const p = own(0, v);
            if (free(p, 95) && noNode(p, 520)) insulator(plan, p, 52);
        }
        for (const v of [-1000, 0, 1000]) {
            const p = own(0, v);
            discs.push({ x: p[0], y: p[1], r: 460 });
        }
    }

    // Branch feeder bus peeling off the easternmost gantry northeast toward Spire Tip neck
    const spur = bent(along([pt(9, -0.7), pt(11.0, -4.5), pt(12.0, -9.0), pt(12.8, -13.5)], 90), 6)
        .filter((p) => free([p.x, p.y], 85) && noText([p.x, p.y], 320) && noNode([p.x, p.y], 520));
    if (spur.length > 2) {
        const coords: Spot[] = spur.map((p) => [p.x, p.y]);
        const mid = coords[coords.length >> 1], reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 160;
        plan.add(BASIN.deep, mid, reach, (path) => addCurve(path, coords), 46);
        plan.add(COPPER.light, mid, reach, (path) => addCurve(path, coords), 14);
        for (let i = 0; i < coords.length; i += 2) discs.push({ x: coords[i][0], y: coords[i][1], r: 150 });
    }

    return {
        x: middle[0], y: middle[1], reach: 10000,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Mast Base: Ultra main-mast anchor collar, guy-wire tension pads around the central pillar and roof socket plate. */
function mastBase(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), discs: Disc[] = [];
    const pillar = freeWalls(middle[0], middle[1], 4500, map).sort((a, b) => b.r - a.r)[0];
    const center: Spot = pillar ? [pillar.x, pillar.y] : middle, [cx, cy] = center;

    // Colossal hexagonal-and-circular anchor collar extending cleanly beyond the diameter-6 central pillar (r ≈ 1500)
    plan.add(COPPER.dark, center, 2700, (path) => addPolygon(path, cx, cy, 6, A30, 2650));
    plan.add(COPPER.patina, center, 2560, (path) => addPolygon(path, cx, cy, 6, A30, 2520));
    plan.add(COPPER.dark, center, 2300, (path) => addEllipse(path, cx, cy, 2260, 2260));
    plan.add(COPPER.mid, center, 2180, (path) => addEllipse(path, cx, cy, 2140, 2140));
    plan.add(COPPER.dark, center, 1920, (path) => addEllipse(path, cx, cy, 1880, 1880), 28);
    plan.add(COPPER.light, center, 1900, (path) => addEllipse(path, cx, cy, 1880, 1880), 10);

    // Six radial structural gusset ribs, rim insulators and outer guy-wire tension anchor pads
    for (let k = 0; k < 6; k++) {
        const a = A30 + k * PI2 / 6, own = frame(center, a);
        plan.add(COPPER.light, center, 2580, quad(own, 1480, -40, 2500, 40));
        plan.add(COPPER.dark, center, 2560, quad(own, 1500, -16, 2470, 16));
        const rimIns = own(2360, 0);
        if (free(rimIns, 90)) insulator(plan, rimIns, 74);

        const anchor = own(3280, 0);
        if (free(anchor, 260)) {
            const inner = own(2520, 0), mid: Spot = [(inner[0] + anchor[0]) / 2, (inner[1] + anchor[1]) / 2];
            plan.add(COPPER.dark, mid, 520, (path) => addLine(path, [inner, anchor]), 30);
            plan.add(COPPER.light, mid, 520, (path) => addLine(path, [inner, anchor]), 12);
            roundPad(plan, anchor, 185, COPPER.light, COPPER.patina, COPPER.dark);
            insulator(plan, anchor, 64);
            discs.push({ x: anchor[0], y: anchor[1], r: 240 });
        }
    }
    discs.push({ x: cx, y: cy, r: 2700 });

    // Central main-mast socket plate and bolted flange on top of the diameter-6 pillar
    if (pillar) {
        const r = Math.min(pillar.r * .72, 1120);
        top.add(COPPER.dark, center, r + 40, (path) => addPolygon(path, cx, cy, 6, A30, r));
        top.add(COPPER.patina, center, r * .92, (path) => addPolygon(path, cx, cy, 6, A30, r * .9));
        top.add(BASIN.deep, center, r * .76, (path) => addEllipse(path, cx, cy, r * .72, r * .72));
        top.add(COPPER.mid, center, r * .68, (path) => addEllipse(path, cx, cy, r * .64, r * .64));
        for (let k = 0; k < 6; k++) {
            const own = frame(center, A30 + k * PI2 / 6);
            top.add(COPPER.light, center, r * .88, quad(own, r * .34, -24, r * .84, 24));
            top.add(COPPER.dark, center, r * .86, quad(own, r * .36, -10, r * .82, 10));
        }
        top.add(BASIN.deep, center, r * .84, (path) => {
            for (let k = 0; k < 12; k++) {
                const a = k * PI2 / 12 + Math.PI / 12;
                addEllipse(path, cx + r * .77 * Math.cos(a), cy + r * .77 * Math.sin(a), 18, 18);
            }
        });
        top.add(BASIN.deep, center, r * .38, (path) => addEllipse(path, cx, cy, r * .34, r * .34));
        top.add(COPPER.light, center, r * .32, (path) => addEllipse(path, cx, cy, r * .27, r * .27), 22);
        top.add(SLATE.pale, center, r * .2, (path) => addPolygon(path, cx, cy, 6, A30, r * .16));
    }

    return {
        x: cx, y: cy, reach: 4200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: pillar ? (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)) : undefined,
    };
}

/** Dead Room: Ultra acoustic baffle ring around the central pillar (clear of text [23, 111]) and cracked copper disc on top. */
function deadRoom(middle: Spot, at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const pillar = freeWalls(middle[0], middle[1], 4500, map).sort((a, b) => b.r - a.r)[0];
    const center: Spot = pillar ? [pillar.x, pillar.y] : middle, [cx, cy] = center;
    const centerPlan = map.toPlan(cx, cy);

    // Circular acoustic silencing floor & baffle wedge ring outside the diameter-6 central pillar (r <= 2480 stays >1.5 cells clear of text [23, 111])
    plan.add(BASIN.deep, center, 2520, (path) => addEllipse(path, cx, cy, 2480, 2480));
    plan.add(BASIN.dark, center, 2440, (path) => addEllipse(path, cx, cy, 2400, 2400));
    plan.arch(BASIN.mid, centerPlan, 2000, 2340, parts(24, .035));
    plan.arch(BASIN.light, centerPlan, 1740, 1940, parts(12, .05));
    plan.add(BASIN.deep, center, 1700, (path) => addEllipse(path, cx, cy, 1660, 1660), 24);

    // Original Last Order copper master disc with 5 burnt cracks inlaid on top of the central pillar
    if (pillar) {
        const r = Math.min(pillar.r * .74, 1150);
        top.add(BASIN.deep, center, r + 40, (path) => addEllipse(path, cx, cy, r, r));
        top.add(BASIN.dark, center, r * .94, (path) => addEllipse(path, cx, cy, r * .92, r * .92));
        top.add(COPPER.dark, center, r * .86, (path) => addEllipse(path, cx, cy, r * .82, r * .82));
        top.add(COPPER.mid, center, r * .78, (path) => addEllipse(path, cx, cy, r * .74, r * .74));
        top.add(COPPER.light, center, r * .7, (path) => {
            for (const f of [.38, .52, .65]) addEllipse(path, cx, cy, r * f, r * f);
        }, 14);
        top.add(BASIN.deep, center, r * .82, (path) => {
            for (let k = 0; k < 5; k++) {
                const a = .4 + k * PI2 / 5 + .18 * hash(k, 1, 1951);
                addLine(path, [
                    [cx + r * .14 * Math.cos(a), cy + r * .14 * Math.sin(a)],
                    [cx + r * .44 * Math.cos(a + .14), cy + r * .44 * Math.sin(a + .14)],
                    [cx + r * .76 * Math.cos(a - .05), cy + r * .76 * Math.sin(a - .05)],
                ]);
            }
        }, 20);
        top.add(BASIN.deep, center, r * .18, (path) => addEllipse(path, cx, cy, r * .14, r * .14));
    }

    return {
        x: cx, y: cy, reach: 3200,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 2520 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: pillar ? (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)) : undefined,
    };
}

/** Boss Arena: grand octagonal broadcast summit deck matching the Herald's 8-sided antenna dish. */
function broadcastSummit(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at);
    const { x, y, radius: R } = map.boss, middle = map.toPlan(x, y);
    const oct = (r: number) => (path: Path2D): void => addPolygon(path, x, y, 8, Math.PI / 8, r);

    // Outer octagonal curb & stepped broadcast deck
    plan.add(BASIN.deep, [x, y], R * 1.03, oct(R * 1.01));
    plan.add(BASIN.dark, [x, y], R * .98, oct(R * .96));
    plan.add(BASIN.mid, [x, y], R * .91, oct(R * .89));

    // Alternating flat waveguide panels around the octagonal ring
    plan.arch(BASIN.light, middle, R * .54, R * .84, parts(16, .016, Math.PI / 16).filter((_, k) => k % 2 === 0));
    plan.arch(BASIN.dark, middle, R * .54, R * .84, parts(16, .016, Math.PI / 16).filter((_, k) => k % 2 === 1));
    plan.ring(COPPER.dark, middle, R * .86, 26);
    plan.ring(COPPER.mid, middle, R * .86, 12);

    // Eight radial copper waveguide bus lines converging on the broadcast core
    for (let k = 0; k < 8; k++) {
        const own = frame([x, y], k * PI2 / 8);
        plan.add(BASIN.deep, [x, y], R * .92, quad(own, R * .36, -34, R * .88, 34));
        plan.add(COPPER.mid, [x, y], R * .88, quad(own, R * .38, -14, R * .86, 14));
    }

    // Frequency-dial tick marks around the inner bezel
    plan.add(BASIN.pale, [x, y], R * .54, (path) => {
        for (let k = 0; k < 48; k++) {
            const a = k * PI2 / 48, r0 = k % 6 === 0 ? R * .45 : R * .48;
            addLine(path, [[x + r0 * Math.cos(a), y + r0 * Math.sin(a)], [x + R * .52 * Math.cos(a), y + R * .52 * Math.sin(a)]]);
        }
    }, 9);

    // Central broadcast core emblem (flat muted slate & oxidized bronze — never loud behind Boss/telegraphs)
    plan.add(BASIN.deep, [x, y], R * .44, oct(R * .42));
    plan.add(BASIN.dark, [x, y], R * .39, oct(R * .37));
    plan.ring(COPPER.patina, middle, R * .27, 22);
    plan.add(COPPER.mid, [x, y], R * .22, oct(R * .2));
    plan.add(BASIN.dark, [x, y], R * .14, oct(R * .12));
    plan.disc(COPPER.light, middle, R * .055);

    return {
        x, y, reach: R * 1.35,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.03 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Main highland roads & buried cable markers connecting Stormheights districts. */
export function stormheightsWays(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), noNode = nodeGuard(map), tracks: Point[] = [];
    const routes: readonly (readonly Spot[])[] = [
        // Main lightning bolt trunk: Wind Camp -> mid bends -> Boss Arena -> south bend -> High Cliff approach
        [at(29.5, 21.3), at(74.0, 47.0), at(51.0, 79.8), at(104.7, 110.8), at(81.8, 143.5), at(94.0, 150.5)],
        // Cloudbridge connector & Relay Post spur
        [at(57.0, 37.0), at(71.5, 16.3)],
        [at(104.5, 28.5), at(111.5, 18.5)],
        // Windslope north & south approaches flanking the turbine pillars
        [at(42.0, 29.0), at(31.0, 44.7)],
        [at(28.0, 71.5), at(48.0, 83.0)],
        // Rod Array loop: trunk -> Rod Array -> Boss Arena north approach
        [at(74.0, 47.0), at(127.7, 78.0), at(104.7, 110.8)],
        // East steep slope from Cloudbridge east end down to Mast Base junction
        [at(161.2, 68.5), at(125.1, 120.1)],
        // Mast Base spur east from Boss Arena
        [at(110.5, 114.0), at(144.0, 133.2)],
        // Dead Room spur southwest from trunk
        [at(48.0, 82.0), at(32.0, 104.8)],
        // Wire Gorge / Mast Forest west corridor & southwest checkpoint mesa spur
        [at(78.0, 95.0), at(55.0, 128.0), at(44.0, 143.5)],
        [at(43.5, 144.0), at(23.0, 132.2)],
        // Capacitor Basin spur south from trunk
        [at(90.0, 147.0), at(85.0, 154.2)],
    ];

    const inLandmark = inBoxes(at, [
        [12, 46, 36, 72],     // Windslope turbine pads & pillars
        [102, 62, 132, 89.5], // Rod Array skewed copper grid & pillars
        [48, 118, 79, 145],   // Mast Forest tower rows & pillars
        [25, 143, 47, 170],   // Wire Gorge severed cable spans
        [108, 9, 132, 26],    // Relay Post courtyard & dishes
        [54, 149, 86, 168],   // Capacitor Basin pool & capacitor banks
    ]);
    const bossClear = (map.boss.radius * 1.15) ** 2;
    for (const [rIdx, route] of routes.entries()) {
        const line = bent(along(route, 110), 10);
        for (let i = 1; i < line.length - 1; i++) {
            const p = line[i], prev = line[i - 1], next = line[i + 1];
            const spot: Spot = [p.x, p.y];
            if (!free(spot, 130) || !noText(spot, 360) || !noNode(spot, 520) || inLandmark(p.x, p.y, 120)) continue;
            if ((p.x - map.boss.x) ** 2 + (p.y - map.boss.y) ** 2 < bossClear) continue;
            const a = Math.atan2(next.y - prev.y, next.x - prev.x);
            const own = frame(spot, a);
            const biome = map.at(p.x, p.y)?.area.biome;
            const slabColor = biome === "copperfield" ? "#609687" : biome === "stormbasin" ? "#50617d" : "#7e91a5";
            const rimColor = biome === "copperfield" ? "#55887a" : biome === "stormbasin" ? "#475670" : "#718499";
            // Stepped weathered slate/gravel road flagstones along the trail
            if (i % 2 === 0 && hash(rIdx, i, 1971) > .16) {
                const w = 66 + 24 * hash(rIdx, i, 1972), h = 88 + 26 * hash(rIdx, i, 1973);
                const side = (i % 4 === 0 ? -1 : 1) * (22 + 24 * hash(rIdx, i, 1974));
                plan.add(slabColor, spot, 150, quad(own, -w, side - h * .5, w, side + h * .5));
            }
            // Subtle recessed conduit hatch every 11 steps
            if (i % 11 === 5 && free(spot, 160)) {
                plan.add(rimColor, spot, 90, quad(own, -38, -52, 38, 52));
                plan.add(slabColor, spot, 70, quad(own, -26, -38, 26, 38));
                plan.add(COPPER.mid, spot, 60, (path) => addLine(path, [own(-18, 0), own(18, 0)]), 8);
            }
            tracks.push(p);
        }
    }

    const near = nearTo(tracks);
    return {
        x: 0, y: 0, reach: map.width,
        covers: (x, y, reach) => near(x, y, Math.min(CELL, 130 + reach)),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** By the English names of Stormheights spawn areas. */
export const STORMHEIGHTS_LANDMARKS: LandmarkMakers = {
    "Wind Camp": (_, at, map) => windCamp(at, map),
    "Wire Gorge": (middle, at, map) => wireGorge(middle, at, map),
    "Windslope": (middle, at, map) => windslope(middle, at, map),
    "Relay Post": (middle, at, map) => relayPost(middle, at, map),
    "Cloudbridge": (_, at, map) => cloudbridge(at, map),
    "Rod Array": (middle, at, map) => rodArray(middle, at, map),
    "Spire Tip": (middle, at, map) => spireTip(middle, at, map),
    "Mast Forest": (middle, at, map) => mastForest(middle, at, map),
    "Capacitor Basin": (middle, at, map) => capacitorBasin(middle, at, map),
    "High Cliff": (middle, at, map) => highCliff(middle, at, map),
    "Mast Base": (middle, at, map) => mastBase(middle, at, map),
    "Dead Room": (middle, at, map) => deadRoom(middle, at, map),
    "Boss Arena": (_, at, map) => broadcastSummit(at, map),
};

// What the crews and the storms left between the districts

/** Twin trunk cable with both ends torn off, still held by its trough sleeves. */
const tornCable: Prop = {
    w: 980, h: 130, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), long = 640 + 200 * random(0), sag = 60 * (random(1) - .5);
        for (const u of [-.5, .46]) {
            plan.add(SLATE.deep, own(u * long, 0), 130, quad(frame(own(u * long, 0), angle), -50, -84, 50, 84));
            plan.add(SLATE.light, own(u * long, 0), 120, quad(frame(own(u * long, 0), angle), -36, -70, 36, 70));
        }
        for (const v of [-26, 26]) {
            const line = [own(-long, v + sag), own(-long * .5, v), own(0, v - sag), own(long * .46, v), own(long, v + sag * 1.4)];
            plan.add(CABLE.sheath, spot, long + 90, (path) => addCurve(path, line), 34);
            plan.add(CABLE.stripe, spot, long + 90, (path) => addCurve(path, line), 12);
            for (const [end, turn] of [[line[0], Math.PI], [line[4], 0]] as const) plan.add(CABLE.wire, end, 130, (path) => {
                for (let k = -1; k <= 1; k++) {
                    const a = angle + turn + k * .34 + .2 * (random(5 + k) - .5), len = 70 + 44 * random(8 + k);
                    addLine(path, [end, [end[0] + len * Math.cos(a), end[1] + len * Math.sin(a)]]);
                }
            }, 9);
        }
    },
};
/** Two pads of a wind park that was never finished, and the cable between them. */
const padPair: Prop = {
    w: 1020, h: 250, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), ends = [own(-780, 0), own(790, 30)] as const;
        plan.add(SLATE.dark, spot, 860, (path) => addLine(path, ends), 30);
        plan.add(CABLE.sheath, spot, 860, (path) => addLine(path, ends), 12);
        ends.forEach((end, n) => {
            const r = n ? 165 : 215, turn = PI2 * random(n);
            roundPad(plan, end, r, SLATE.pale, SLATE.mid, SLATE.deep);
            if (n && random(3) < .5) return;
            plan.add(COPPER.mid, end, r * .7, (path) => {
                for (let k = 0; k < 3; k++) {
                    const blade = frame(end, turn + k * PI2 / 3);
                    closed([blade(28, -20), blade(r * .58, -12), blade(r * .58, 12), blade(28, 20)])(path);
                }
            });
            plan.add(COPPER.light, end, 50, (path) => addEllipse(path, ...end, 40, 40));
        });
    },
};
/** A blade torn off a turbine, on the scratches it made in the slate. */
const fallenBlade: Prop = {
    w: 430, h: 110,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), flip = random(0) < .5 ? -1 : 1;
        plan.add(SLATE.dark, spot, 440, (path) => {
            for (const v of [-62, 8, 70]) addLine(path, [own(-420 + 90 * random(v + 70), v + 10), own(-90 + 120 * random(v + 71), v * .7)]);
        }, 9);
        plan.add(SLATE.deep, spot, 380, closed([own(-250, -22 * flip), own(90, -48 * flip), own(330, -12), own(330, 12), own(90, 38 * flip), own(-250, 22 * flip)]));
        plan.add(SLATE.pale, spot, 360, closed([own(-236, -12 * flip), own(86, -36 * flip), own(312, -5), own(312, 5), own(86, 26 * flip), own(-236, 12 * flip)]));
        plan.add(COPPER.patina, spot, 300, closed([own(178, -22 * flip), own(246, -12 * flip), own(246, 12 * flip), own(178, 20 * flip)]));
    },
};
/** A windbreak tarp staked down behind a rock. */
const tarp: Prop = {
    w: 290, h: 180, wall: true, often: .7,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle + .12 * (random(0) - .5)), w = 190 + 40 * random(1), h = 115;
        const [cloth, fold] = ([["#6b848f", "#5a717c"], ["#8c8269", "#786f58"], ["#61867e", "#50726b"]] as const)[Math.floor(3 * random(2))];
        plan.add(SLATE.deep, spot, 310, (path) => {
            for (const u of [-1, 1]) for (const v of [-1, 1]) addLine(path, [own(u * w * .9, v * h * .9), own(u * (w + 44), v * (h + 40))]);
        }, 9);
        plan.add(SLATE.deep, spot, 290, quad(own, -w - 10, -h - 10, w + 10, h + 10));
        plan.add(cloth, spot, 280, quad(own, -w, -h, w, h));
        plan.add(fold, spot, 270, quad(own, -w * .7, -h, -w * .48, h));
        plan.add(fold, spot, 270, quad(own, w * .22, -h, w * .44, h));
        plan.add(COPPER.light, spot, 290, (path) => {
            for (const u of [-1, 1]) for (const v of [-1, 1]) addEllipse(path, ...own(u * (w + 44), v * (h + 40)), 11, 11);
        });
    },
};
/** A relay cabinet, and the conduit that leaves it under the ground. */
const relayBox: Prop = {
    w: 400, h: 90, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), flip = random(0) < .5 ? -1 : 1, c = -230 * flip;
        plan.add(SLATE.dark, spot, 400, (path) => addCurve(path, [own(c, 20), own(60 * flip, 30), own(240 * flip, -10), own(380 * flip, -40)]), 14);
        plan.add(SLATE.deep, own(c, 0), 150, quad(own, c - 108, -74, c + 108, 74));
        plan.add(SLATE.mid, own(c, 0), 130, quad(own, c - 92, -58, c + 92, 58));
        plan.add(COPPER.patina, own(c, 0), 130, quad(own, c - 72, -38, c + 10, 38));
        plan.add(INSUL.pale, own(c, 0), 130, (path) => {
            for (const v of [-22, 22]) addEllipse(path, ...own(c + 52, v), 17, 17);
        });
        plan.add(SLATE.deep, own(250 * flip, 0), 70, quad(own, 250 * flip - 40, -52, 250 * flip + 40, 32));
        plan.add(SLATE.mid, own(250 * flip, 0), 60, quad(own, 250 * flip - 27, -39, 250 * flip + 27, 19));
    },
};
/** Anchor blocks of guy wires, in a row below a cliff. */
const anchorRow: Prop = {
    w: 470, h: 70, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), gone = Math.floor(5 * random(0));
        plan.add(SLATE.dark, spot, 480, (path) => addLine(path, [own(-400, 6), own(400, -6)]), 10);
        [-400, 0, 400].forEach((u, k) => {
            if (k === gone) return;
            const block = frame(own(u, 0), angle + .2 * (random(1 + k) - .5));
            plan.add(SLATE.deep, own(u, 0), 90, quad(block, -58, -50, 58, 50));
            plan.add(SLATE.light, own(u, 0), 80, quad(block, -44, -36, 44, 36));
            plan.add(COPPER.mid, own(u, 0), 40, (path) => addEllipse(path, ...own(u, 0), 18, 18), 9);
        });
    },
};
/** Flat stones that the wind has laid bare, one of them with a hatch. */
const bareSlabs = (pale: string, rim: string): Prop => ({
    w: 200, h: 130, often: 1.3,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 4; k++) {
            const u = (k - 1.5) * 96 + 24 * random(k), v = 74 * (random(10 + k) - .5), slab = frame(own(u, v), angle + .5 * (random(20 + k) - .5));
            plan.add(pale, own(u, v), 90, quad(slab, -38 - 10 * random(30 + k), -46, 42, 44 + 14 * random(40 + k)));
            if (k !== 1 || random(50) < .5) continue;
            plan.add(rim, own(u, v), 50, quad(slab, -24, -30, 24, 30));
            plan.add(COPPER.mid, own(u, v), 30, (path) => addLine(path, [slab(-13, 0), slab(13, 0)]), 8);
        }
    },
});
/** A milestone of the Cloudbridge. */
const milestone: Prop = {
    w: 105, h: 95, wall: true, often: .6,
    draw(plan, spot, angle) {
        const own = frame(spot, angle);
        plan.add(SLATE.deep, spot, 150, quad(own, -92, -82, 92, 82));
        plan.add(SLATE.pale, spot, 130, quad(own, -66, -56, 66, 56));
        plan.add(COPPER.patina, spot, 40, (path) => addEllipse(path, ...spot, 24, 24));
    },
};

/** Two tower footings that carry what is left of a feeder. */
const towerPair: Prop = {
    w: 1060, h: 220, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), a = own(-660, 0), b = own(700, 20), flip = random(0) < .5 ? -1 : 1;
        const line = [own(-1000 * flip, 60), own(-660 * flip, flip < 0 ? 20 : 0), own(20, -50), own(700 * flip, flip < 0 ? 0 : 20)];
        towerFooting(plan, a, 150, angle + .1 * random(1));
        towerFooting(plan, b, 130, angle - .14 * random(2));
        plan.add(COPPER.dark, spot, 1020, (path) => addCurve(path, line), 26);
        plan.add(COPPER.light, spot, 1020, (path) => addCurve(path, line), 10);
    },
};
/** A corner of the grid of earthing rods that once covered the whole field. */
const rodGrid: Prop = {
    w: 760, h: 480,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), rods: Spot[] = [own(-560, -260), own(60, -280), own(20, 290), own(600, 270)];
        for (const [width, color] of [[34, COPPER.dark], [14, COPPER.light]] as const) plan.add(color, spot, 900, (path) => {
            addLine(path, [own(-740, -256), rods[0], rods[1], rods[2], rods[3]]);
            addLine(path, [rods[1], own(330, -292)]);
        }, width);
        rods.forEach((rod, k) => {
            if (k && random(k) < .22) return;
            if (random(4 + k) < .4) plan.add(COPPER.patina, rod, 190, (path) => addPolygon(path, ...rod, 8, .2, (i) => 140 + 34 * random(10 + 8 * k + i)));
            roundPad(plan, rod, 125, COPPER.light, COPPER.patina, COPPER.dark);
            insulator(plan, rod, 52);
        });
    },
};
/** Copper sheets with a green skin, blown off a roof and come to rest on one another. */
const copperSheets: Prop = {
    w: 300, h: 200,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        for (let k = 0; k < 3; k++) {
            const [u, v] = [[-130, 40], [90, -50], [30, 70]][k], sheet = frame(own(u, v), angle + .9 * (random(k) - .5)), w = 150 - 24 * k, h = 96 - 10 * k;
            plan.add(COPPER.dark, own(u, v), 200, quad(sheet, -w - 8, -h - 8, w + 8, h + 8));
            plan.add(k === 1 ? COPPER.mid : COPPER.patina, own(u, v), 190, quad(sheet, -w, -h, w, h));
            plan.add(k === 1 ? COPPER.dark : "#4f7f72", own(u, v), 190, (path) => {
                addLine(path, [sheet(-w * .3, -h), sheet(-w * .3, h)]);
                addLine(path, [sheet(w * .36, -h), sheet(w * .36, h)]);
            }, 7);
            plan.add(COPPER.light, own(u, v), 190, (path) => {
                for (const a of [-.86, .86]) for (const b of [-.78, .78]) addEllipse(path, ...sheet(a * w, b * h), 8, 8);
            });
        }
    },
};
/** A single footing whose tower is gone. */
const loneFooting: Prop = {
    w: 215, h: 215, often: .8,
    draw(plan, spot, angle, random) {
        towerFooting(plan, spot, 120 + 30 * random(0), angle);
        if (random(1) < .5) plan.add(COPPER.mid, spot, 320, (path) => addLine(path, [frame(spot, angle)(60, 60), frame(spot, angle)(205, 150)]), 18);
    },
};
/** Insulators in the crate they came in. */
const insulatorCrate: Prop = {
    w: 260, h: 90, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle);
        plan.add(COPPER.dark, spot, 270, quad(own, -210, -74, 210, 74));
        plan.add("#4f7f72", spot, 260, quad(own, -194, -58, 194, 58));
        for (let k = 0; k < 4; k++) if (random(k) > .25) insulator(plan, own(-141 + 94 * k, 0), 38);
    },
};
/** Wire that came off its drum, in loose bends. */
const looseWire: Prop = {
    w: 300, h: 110, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 60 + 50 * random(0);
        const line = [own(-290, 30), own(-170, -bend), own(-70, bend), own(30, -bend), own(130, bend * .8), own(210, -20), own(290, 40 * random(1))];
        plan.add(COPPER.dark, spot, 320, (path) => addCurve(path, line), 20);
        plan.add(COPPER.mid, spot, 320, (path) => addCurve(path, line), 8);
    },
};

/** A length of busbar on its insulators, cut off at both ends. */
const busbar: Prop = {
    w: 1000, h: 130, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), long = 760 + 160 * random(0);
        for (const v of [-62, 62]) {
            const l = -long + 200 * random(3 + v), r = long - 200 * random(4 + v);
            plan.add(BASIN.deep, spot, long + 40, (path) => addLine(path, [own(l, v), own(r, v)]), 42);
            plan.add(COPPER.mid, spot, long + 40, (path) => addLine(path, [own(l, v), own(r, v)]), 16);
        }
        for (let k = -1; k <= 1; k++) {
            plan.add(BASIN.deep, own(k * 420, 0), 140, quad(own, k * 420 - 34, -124, k * 420 + 34, 124));
            plan.add(BASIN.mid, own(k * 420, 0), 130, quad(own, k * 420 - 22, -112, k * 420 + 22, 112));
            for (const v of [-62, 62]) insulator(plan, own(k * 420, v), 32);
        }
    },
};
/** Where the lightning struck: a burnt ring, and the glass that the ground turned to. */
const strike: Prop = {
    w: 430, h: 430,
    draw(plan, spot, angle, random) {
        const [x, y] = spot, r = 150 + 50 * random(0);
        plan.add(BASIN.dark, spot, r * 1.5, (path) => addPolygon(path, x, y, 11, angle, (k) => r * (1.05 + .38 * random(k))));
        plan.add(BASIN.deep, spot, r, (path) => addPolygon(path, x, y, 9, angle, (k) => r * (.5 + .3 * random(20 + k))));
        for (let k = 0; k < 7; k++) {
            const a = angle + k * PI2 / 7 + .5 * random(40 + k), far = r * (1.3 + 1.1 * random(50 + k));
            plan.add(k % 3 ? BASIN.light : BASIN.pale, spot, far + 20, (path) => addSplinter(path, [
                [x + r * .3 * Math.cos(a), y + r * .3 * Math.sin(a)],
                [x + far * .6 * Math.cos(a + .2), y + far * .6 * Math.sin(a + .2)],
                [x + far * Math.cos(a - .08), y + far * Math.sin(a - .08)],
            ], (t) => 15 * (1 - .85 * t)));
        }
    },
};
/** A capacitor with two cells, its leads cut. */
const capacitor: Prop = {
    w: 330, h: 150, wall: true,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), lead = random(0) < .5 ? -1 : 1;
        plan.add(COPPER.light, spot, 340, (path) => addCurve(path, [own(150 * lead, 30), own(240 * lead, 50), own(320 * lead, 10 + 60 * random(1))]), 12);
        plan.add(BASIN.deep, spot, 250, quad(own, -192, -128, 192, 128));
        plan.add(BASIN.mid, spot, 230, quad(own, -174, -110, 174, 110));
        for (const u of [-82, 82]) {
            plan.add(COPPER.patina, spot, 210, quad(own, u - 62, -84, u + 62, 84));
            plan.add(COPPER.light, spot, 200, quad(own, u - 42, -12, u + 42, 12));
            for (const v of [-48, 48]) insulator(plan, own(u, v), 25);
        }
    },
};
/** A plate of the waveguide that did not make it to the summit. */
const guidePlate: Prop = {
    w: 260, h: 150, often: .8,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), bend = 34;
        const edge = (v: number): Spot[] => [-1, -.5, 0, .5, 1].map((t) => own(t * (230 - .2 * v), v + bend * (t * t * 2 - 1)));
        plan.add(BASIN.deep, spot, 300, closed([...edge(-98), ...edge(98).reverse()]));
        plan.add(random(0) < .5 ? BASIN.light : BASIN.mid, spot, 290, closed([...edge(-82).map(([x, y], i) => (i % 4 ? [x, y] as const : own(i ? 226 : -226, -82 + bend))), ...edge(80).reverse()]));
        plan.add(COPPER.mid, spot, 280, (path) => addCurve(path, edge(0).slice(1, 4)), 14);
    },
};
/** A string of insulators that fell off a gantry, seen from the side. */
const insulatorString: Prop = {
    w: 200, h: 60,
    draw(plan, spot, angle, random) {
        const own = frame(spot, angle), n = 4 + Math.floor(3 * random(0));
        plan.add(BASIN.deep, spot, 210, quad(own, -190, -10, -130 + 50 * n, 10));
        plan.add(BASIN.deep, spot, 210, (path) => {
            for (let k = 0; k < n; k++) quad(own, -140 + 46 * k, -44, -112 + 46 * k, 44)(path);
        });
        plan.add(BASIN.pale, spot, 210, (path) => {
            for (let k = 0; k < n; k++) if (random(k + 1) > .2) quad(own, -134 + 46 * k, -37, -119 + 46 * k, 37)(path);
        });
    },
};
/** A hatch to the conduits below. */
const conduitHatch: Prop = {
    w: 110, h: 110, often: .8,
    draw(plan, spot, angle) {
        const own = frame(spot, angle);
        plan.add(BASIN.deep, spot, 150, quad(own, -84, -84, 84, 84));
        plan.add(BASIN.mid, spot, 130, quad(own, -68, -68, 68, 68));
        plan.add(BASIN.light, spot, 130, (path) => {
            addLine(path, [own(-54, -54), own(54, 54)]);
            addLine(path, [own(54, -54), own(-54, 54)]);
        }, 9);
        plan.add(COPPER.mid, spot, 30, (path) => addEllipse(path, ...spot, 17, 17));
    },
};

/** What lies about between the districts, by the ground. */
export const stormheightsDress = dressing("stormheights", {
    windridge: [tornCable, padPair, fallenBlade, tarp, relayBox, anchorRow, milestone, bareSlabs("#7e91a5", "#718499")],
    copperfield: [towerPair, rodGrid, copperSheets, loneFooting, insulatorCrate, looseWire, bareSlabs("#609687", "#55887a")],
    stormbasin: [busbar, strike, capacitor, guidePlate, insulatorString, conduitHatch, bareSlabs("#50617d", "#475670")],
});
