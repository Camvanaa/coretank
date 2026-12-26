import { textPlaces } from "../../../shared/src/story";
import type { Point } from "../../../shared/src/wallOutline";
import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addCurve, addEllipse, addLine, addPolygon, addSplinter, Region, type WorldRect } from "./groundShapes";
import { along, bent, CELL, closed, frame, inBoxes, inDiscs, nearTo, onGround, parts, PI2, Plan, type At, type Box, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { LINE_WIDTH } from "./wallLooks";

// First Forge landmarks: pouring gate, cooled mold racks, gantry rails, twelve master molds, pouring bridge,
// slag carts, ignition troughs, overflow sump, crucible petals, broken ring and cracked Boss furnace core.
// Every ground mark uses muted flat kiln/iron/bronze tones so red warnings, orange slag trails and yellow locks pop.

const KILN = { pale: "#938880", light: "#877c74", mid: "#70665f", dark: "#5c534d", deep: "#453d38" };
const IRON = { pale: "#7c726c", light: "#665d58", mid: "#514945", dark: "#3e3734", deep: "#2e2826" };
const SLAG = { light: "#7a5646", mid: "#664638", dark: "#51372c", deep: "#3c2820" };
const CORE = { pale: "#b79b73", light: "#9f845e", mid: "#886f4d", dark: "#6c573b", deep: "#4e3e29" };

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) =>
    closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

/** Clips wall-top structures strictly inside the dark wall outline. */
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

/** Keeps landmark details clear of all eight First Forge story text points. */
function textGuard(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    const pts = textPlaces("firstforge", map.width);
    return ([x, y], pad = 260) => pts.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= pad * pad);
}

/** Keeps landmark details clear of all checkpoints and the entrance lamp. */
function checkpointGuard(map: ZoneMap): (spot: Spot, pad?: number) => boolean {
    return ([x, y], pad = 390) => map.checkpoints.every((cp) => (cp.x - x) ** 2 + (cp.y - y) ** 2 >= pad * pad);
}

/** A flat half-finished dark-iron tank hull resting on the foundry floor. */
function halfHull(plan: Plan, spot: Spot, angle: number, r: number, kind: number): void {
    const own = frame(spot, angle), reach = r * 1.45;
    // Recessed casting pallet beneath the half-shell
    plan.add(KILN.dark, spot, reach, quad(own, -r * 1.15, -r * .95, r * 1.15, r * .95));
    plan.add(KILN.mid, spot, reach, quad(own, -r * 1.02, -r * .82, r * 1.02, r * .82));
    // Half-cast iron ring / turret shell split along the casting seam
    const [x, y] = spot;
    plan.add(IRON.deep, spot, reach, (path) => {
        path.arc(x, y, r * .76, angle - 1.35, angle + 1.35);
        path.arc(x, y, r * .44, angle + 1.35, angle - 1.35, true);
        path.closePath();
    });
    plan.add(IRON.light, spot, reach, (path) => {
        path.arc(x, y, r * .68, angle - 1.24, angle + 1.24);
        path.arc(x, y, r * .5, angle + 1.24, angle - 1.24, true);
        path.closePath();
    });
    // Stub barrel blank protruding from the outer shell rim
    if (kind % 2 === 0) {
        plan.add(IRON.deep, own(r * .78, 0), r * .6, quad(own, r * .52, -r * .22, r * 1.08, r * .22));
        plan.add(IRON.pale, own(r * .78, 0), r * .5, quad(own, r * .58, -r * .13, r * .98, r * .13));
    } else {
        plan.add(IRON.mid, spot, r, (path) => addPolygon(path, x, y, 6, angle, r * .34));
    }
}

/** A flat rectangular iron casting mold flask inlaid into the floor, showing a recessed part cavity. */
function moldFlask(plan: Plan, spot: Spot, angle: number, hw: number, hh: number, cavity: number): void {
    const own = frame(spot, angle), reach = Math.hypot(hw, hh) + 35;
    plan.add(IRON.deep, spot, reach, quad(own, -hw, -hh, hw, hh));
    plan.add(IRON.mid, spot, reach, quad(own, -hw + 14, -hh + 14, hw - 14, hh - 14));
    plan.add(KILN.deep, spot, reach, quad(own, -hw + 34, -hh + 30, hw - 34, hh - 30));
    // Recessed mold cavity silhouette (tank core, twin barrel or octagonal turret)
    if (cavity % 3 === 0) {
        plan.add(KILN.dark, spot, reach, (path) => addEllipse(path, ...own(-hw * .15, 0), hh * .5, hh * .5));
        plan.add(KILN.dark, spot, reach, quad(own, hw * .1, -hh * .2, hw * .62, hh * .2));
    } else if (cavity % 3 === 1) {
        plan.add(KILN.dark, spot, reach, (path) => addPolygon(path, ...spot, 6, angle, hh * .54));
        plan.add(IRON.mid, spot, reach, (path) => addEllipse(path, ...spot, hh * .22, hh * .22));
    } else {
        for (const v of [-hh * .26, hh * .26]) plan.add(KILN.dark, spot, reach, quad(own, -hw * .54, v - 14, hw * .54, v + 14));
    }
    // Corner alignment lugs & pin bolts
    plan.add(IRON.pale, spot, reach, (path) => {
        for (const u of [-hw + 20, hw - 20]) for (const v of [-hh + 20, hh - 20]) addEllipse(path, ...own(u, v), 8, 8);
    });
}

/** A heavy flat foundry casting bench with recessed pouring drain channels. */
function castingTable(plan: Plan, spot: Spot, angle: number, hw: number, hh: number): void {
    const own = frame(spot, angle), reach = Math.hypot(hw, hh) + 40;
    plan.add(IRON.deep, spot, reach, quad(own, -hw, -hh, hw, hh));
    plan.add(SLAG.dark, spot, reach, quad(own, -hw + 16, -hh + 16, hw - 16, hh - 16));
    plan.add(IRON.mid, spot, reach, quad(own, -hw + 30, -hh + 28, hw - 30, hh - 28));
    // Recessed T-slots & clamp brackets along the casting bed
    plan.add(IRON.deep, spot, reach, (path) => {
        for (const v of [-hh * .42, 0, hh * .42]) addLine(path, [own(-hw + 52, v), own(hw - 52, v)]);
        for (const u of [-hw * .55, hw * .55]) addLine(path, [own(u, -hh + 44), own(u, hh - 44)]);
    }, 12);
    plan.add(IRON.pale, spot, reach, (path) => {
        for (const u of [-hw + 24, hw - 24]) for (const v of [-hh + 24, hh - 24]) addEllipse(path, ...own(u, v), 9, 9);
    });
}

/** Paired flat iron gantry or slag-cart rails along a smooth path with regular cross-sleepers. */
function ironTrack(plan: Plan, pts: readonly Point[], sep: number, railW: number, tieSpan: number, tieStep: number, tieColor: string): void {
    if (pts.length < 3) return;
    const coords: Spot[] = pts.map((p) => [p.x, p.y]);
    const mid = coords[coords.length >> 1];
    const reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + sep + 140;
    // Cross sleepers
    plan.add(tieColor, mid, reach, (path) => {
        for (let i = 1; i < coords.length - 1; i += tieStep) {
            const a = coords[i - 1], b = coords[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            const nx = (b[1] - a[1]) / len, ny = (a[0] - b[0]) / len;
            addLine(path, [[coords[i][0] - nx * tieSpan, coords[i][1] - ny * tieSpan], [coords[i][0] + nx * tieSpan, coords[i][1] + ny * tieSpan]]);
        }
    }, Math.max(14, railW * 1.1));
    // Twin rails (dark base + lighter iron crown)
    for (const side of [-sep, sep]) {
        const shifted: Spot[] = coords.map((p, i) => {
            const a = coords[Math.max(0, i - 1)], b = coords[Math.min(coords.length - 1, i + 1)];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            return [p[0] + (b[1] - a[1]) / len * side, p[1] - (b[0] - a[0]) / len * side];
        });
        plan.add(IRON.deep, mid, reach, (path) => addCurve(path, shifted), railW + 10);
        plan.add(IRON.pale, mid, reach, (path) => addCurve(path, shifted), Math.max(6, railW - 6));
    }
}

/** Forge Gate: pouring sluice gate sill across the 6-cell Citadel approach, staging pad and half-cast tank hulls. */
function forgeGate(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [], used: Box[] = [];

    // 6-cell south entry causeway curbs (cols 17..23, rows 90..95.4) leading cleanly into the Citadel ash seam
    for (let row = 90.0; row < 95.3; row += 1.2) {
        const end = Math.min(95.4, row + 1.2);
        const mid = at(20.0, (row + end) * .5);
        if (!free(mid, 140)) continue;
        // Subtle twin edge curbs & longitudinal guide grooves leaving text [20, 89] completely uncovered
        for (const col of [17.42, 22.58]) {
            plan.boxes(IRON.dark, [col - .12, row, col + .12, end]);
            plan.boxes(KILN.light, [col - .05, row + .04, col + .05, end - .04]);
        }
        plan.boxes(KILN.dark, [19.86, row + .15, 20.14, end - .15]);
    }
    used.push([17.2, 90.0, 22.8, 95.5]);

    // Heavy flat pouring sluice-gate sill spanning the 6-cell throat at row 91.0 (well south of text [20, 89])
    const sill = at(20.0, 91.0);
    if (free(sill, 180) && noText(sill, 320)) {
        plan.boxes(IRON.deep, [17.35, 90.62, 22.65, 91.38]);
        plan.boxes(IRON.mid, [17.45, 90.72, 22.55, 91.28]);
        // Recessed sluice-gate tooth slots & iron tread ribs across the threshold
        for (let col = 17.75; col <= 22.25; col += .5) {
            plan.boxes(IRON.deep, [col - .12, 90.82, col + .12, 91.18]);
            plan.boxes(CORE.dark, [col - .05, 90.87, col + .05, 91.13]);
        }
        for (const row of [90.74, 91.26]) plan.boxes(IRON.pale, [17.5, row - .03, 22.5, row + .03]);
    }

    // Octagonal gatehouse staging apron framing the entrance lamp [21, 86] -> (21.5, 86.5)
    const entry = at(21.5, 86.5), [ex, ey] = entry;
    plan.add(IRON.dark, entry, 780, (path) => addPolygon(path, ex, ey, 8, Math.PI / 8, 760));
    plan.add(KILN.mid, entry, 720, (path) => addPolygon(path, ex, ey, 8, Math.PI / 8, 705));
    plan.add(KILN.light, entry, 590, (path) => addEllipse(path, ex, ey, 570, 570));
    plan.add(IRON.dark, entry, 620, (path) => {
        for (let k = 0; k < 8; k++) {
            const a = k * PI2 / 8;
            addLine(path, [[ex + 430 * Math.cos(a), ey + 430 * Math.sin(a)], [ex + 660 * Math.cos(a), ey + 660 * Math.sin(a)]]);
        }
    }, 14);
    discs.push({ x: ex, y: ey, r: 800 });

    // Half-cast iron tank hulls arranged on staging pallets inside the gate courtyard
    const hulls: readonly [number, number, number, number, number][] = [
        [17.8, 85.4, .35, 118, 0],
        [17.8, 87.8, -.42, 116, 1],
        [24.4, 86.0, -1.15, 118, 2],
        [23.2, 88.2, 2.25, 114, 3],
        [19.2, 83.2, .95, 114, 4],
        [23.6, 83.2, -.65, 112, 5],
        [16.8, 81.4, -.5, 114, 1],
    ];
    for (const [col, row, angle, r, kind] of hulls) {
        const spot = at(col, row);
        if (!free(spot, r + 55) || !noText(spot, 300) || !clearCp(spot, 430)) continue;
        halfHull(plan, spot, angle, r, kind);
        discs.push({ x: spot[0], y: spot[1], r: r + 70 });
    }

    // Twin gate winch-tower housings on the flanking wall shoulders beside the 6-cell throat
    for (const [col, row] of [[15.2, 92.2], [24.8, 92.2]] as const) {
        const spot = at(col, row), own = frame(spot, 0);
        top.add(IRON.deep, spot, 420, quad(own, -320, -280, 320, 280));
        top.add(IRON.mid, spot, 360, quad(own, -270, -230, 270, 230));
        top.add(CORE.dark, spot, 220, (path) => addEllipse(path, ...spot, 165, 165));
        top.add(IRON.deep, spot, 120, (path) => addEllipse(path, ...spot, 78, 78));
    }

    const inBox = inBoxes(at, used), onDiscs = inDiscs(discs);
    return {
        x: at(20, 86)[0], y: at(20, 86)[1], reach: 6400,
        covers: (px, py, reach) => inBox(px, py, reach) || onDiscs(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Mold Yard: ordered rows of cooled cast-iron mold flasks and the Foundry Stone monument plaza at [17, 61]. */
function moldYard(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];

    // Open octagonal monument plinth framing the Foundry Stone story stele at [17, 61] -> (17.5, 61.5)
    const stele = at(17.5, 61.5), [sx, sy] = stele;
    plan.add(IRON.dark, stele, 540, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 520));
    plan.add(KILN.mid, stele, 480, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 465));
    plan.add(KILN.pale, stele, 360, (path) => addPolygon(path, sx, sy, 8, Math.PI / 8, 345));
    plan.add(KILN.light, stele, 280, (path) => addEllipse(path, sx, sy, 260, 260));
    discs.push({ x: sx, y: sy, r: 560 });

    // Orderly tight rows of cooled rectangular casting mold flasks flanking the Foundry Stone plaza
    const flasks: readonly [number, number, number, number][] = [
        [11.4, 58.6, .02, 0], [13.4, 58.6, -.03, 1], [15.4, 58.6, .02, 2], [19.8, 58.6, -.02, 3], [21.8, 58.6, .03, 4],
        [11.6, 56.4, -.02, 5], [14.2, 56.4, .03, 6], [17.4, 56.4, -.02, 7], [20.4, 56.4, .02, 8],
        [20.4, 61.4, .02, 9], [22.4, 61.4, -.03, 10],
        [11.4, 64.4, -.02, 11], [13.5, 64.4, .03, 12], [15.6, 64.4, -.02, 13], [17.7, 64.4, .02, 14], [19.8, 64.4, -.02, 15], [21.9, 64.4, .03, 16],
        [19.6, 66.8, -.02, 17], [17.0, 71.2, .06, 18], [19.8, 71.4, -.04, 19],
    ];
    for (const [col, row, angle, kind] of flasks) {
        const spot = at(col, row);
        if (!free(spot, 190) || !noText(spot, 360) || !clearCp(spot, 420)) continue;
        moldFlask(plan, spot, angle, 150, 98, kind);
        discs.push({ x: spot[0], y: spot[1], r: 210 });
    }

    // Subtle cooling-trench lines running horizontally between the northern and southern mold rows
    for (const row of [57.5, 65.7]) {
        const pts = along([at(10.5, row), at(23.2, row)], 110).filter((p) => free([p.x, p.y], 120) && noText([p.x, p.y], 320));
        if (pts.length >= 4) {
            const coords: Spot[] = pts.map((p) => [p.x, p.y]);
            const mid = coords[coords.length >> 1];
            plan.add(KILN.dark, mid, 3600, (path) => addLine(path, coords), 22);
            plan.add(IRON.mid, mid, 3600, (path) => addLine(path, coords), 8);
        }
    }

    // Stacked master mold-press cap on kilnbrick island [14, 62]
    const island = at(14.0, 62.0), own = frame(island, .12);
    top.add(IRON.deep, island, 440, quad(own, -330, -280, 330, 280));
    top.add(IRON.mid, island, 380, quad(own, -280, -230, 280, 230));
    top.add(KILN.dark, island, 260, quad(own, -170, -130, 170, 130));
    top.add(IRON.pale, island, 300, (path) => {
        for (const u of [-230, 230]) for (const v of [-185, 185]) addEllipse(path, ...own(u, v), 22, 22);
    });

    const [cx, cy] = at(17.5, 64.0);
    return {
        x: cx, y: cy, reach: 7800,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Cast Hall: slotted pouring tables, sweeping overhead gantry crane tracks and rotary ladle-crane pier. */
function castHall(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];

    // Main curved overhead gantry crane rail path sweeping from the south hall up past the molten pool to North Gate
    const mainTrack = bent(along([
        at(15.2, 47.0), at(14.6, 41.2), at(14.2, 34.5), at(15.8, 28.8),
        at(20.0, 25.0), at(25.8, 23.0), at(30.8, 19.4), at(35.8, 16.5),
    ], 110), 10);
    const openRun: Point[] = [];
    const flushTrack = () => {
        if (openRun.length >= 3) {
            ironTrack(plan, openRun, 92, 16, 132, 3, SLAG.deep);
            for (let i = 0; i < openRun.length; i += 3) discs.push({ x: openRun[i].x, y: openRun[i].y, r: 175 });
        }
        openRun.length = 0;
    };
    for (const p of mainTrack) {
        if (free([p.x, p.y], 130) && noText([p.x, p.y], 280) && clearCp([p.x, p.y], 360)) openRun.push(p);
        else flushTrack();
    }
    flushTrack();

    // Transverse gantry crane carriage cross-bars spanning open floor north & south of the molten pool
    for (const [a, b] of [
        [at(16.6, 29.8), at(26.6, 29.8)],
        [at(13.8, 41.0), at(22.2, 41.0)],
    ] as const) {
        const pts = along([a, b], 100).filter((p) => free([p.x, p.y], 110) && noText([p.x, p.y], 280) && clearCp([p.x, p.y], 360));
        if (pts.length >= 4) {
            ironTrack(plan, pts, 58, 13, 86, 3, SLAG.deep);
            for (let i = 0; i < pts.length; i += 3) discs.push({ x: pts[i].x, y: pts[i].y, r: 140 });
        }
    }

    // Flat overhead gantry bridge carriage silhouette straddling the northern rail north of the pool
    const carriage = at(20.6, 29.8);
    if (free(carriage, 140)) {
        const own = frame(carriage, 0);
        plan.add(IRON.deep, carriage, 240, quad(own, -170, -108, 170, 108));
        plan.add(IRON.mid, carriage, 220, quad(own, -152, -90, 152, 90));
        plan.add(SLAG.dark, carriage, 180, (path) => {
            addLine(path, [own(-138, -76), own(138, 76)]);
            addLine(path, [own(138, -76), own(-138, 76)]);
        }, 16);
        plan.add(CORE.dark, carriage, 90, (path) => addEllipse(path, ...carriage, 58, 58));
        plan.add(IRON.deep, carriage, 50, (path) => addEllipse(path, ...carriage, 24, 24));
        discs.push({ x: carriage[0], y: carriage[1], r: 220 });
    }

    // Slotted heavy iron casting tables flanking the gantry line and molten pool
    const tables: readonly [number, number, number, number, number][] = [
        [18.2, 26.8, -.22, 195, 118],
        [27.2, 25.2, -.45, 200, 118],
        [31.8, 20.6, -.52, 195, 116],
        [26.6, 31.6, .08, 185, 112],
        [26.2, 37.2, -.12, 185, 112],
        [15.4, 43.4, .08, 195, 118],
        [19.6, 40.6, -.05, 180, 108],
        [23.2, 40.4, .12, 178, 108],
        [15.6, 31.8, 1.48, 168, 106],
    ];
    for (const [col, row, angle, hw, hh] of tables) {
        const spot = at(col, row);
        if (!free(spot, Math.max(hw, hh) + 38) || !noText(spot, 310) || !clearCp(spot, 410)) continue;
        castingTable(plan, spot, angle, hw, hh);
        discs.push({ x: spot[0], y: spot[1], r: Math.max(hw, hh) + 55 });
    }

    // Cooled iron slag-skimmer beam spanning the interior of the Cast Hall molten pool [21.5, 35.5]
    const pool = at(21.4, 35.2), ownP = frame(pool, -.32);
    over.add(IRON.deep, pool, 460, quad(ownP, -360, -24, 360, 24));
    over.add(IRON.mid, pool, 440, quad(ownP, -342, -12, 342, 12));
    over.add(IRON.pale, pool, 340, (path) => {
        for (const u of [-230, 0, 230]) quad(ownP, u - 14, -26, u + 14, 26)(path);
    });

    // Rotary ladle-crane pivot house on ironcrust island [23, 28]
    const island = at(23.0, 28.0), ownI = frame(island, .45);
    top.add(IRON.deep, island, 420, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 370));
    top.add(IRON.mid, island, 360, (path) => addEllipse(path, island[0], island[1], 305, 305));
    top.add(SLAG.light, island, 340, quad(ownI, -260, -34, 280, 34));
    top.add(CORE.dark, island, 160, (path) => addEllipse(path, island[0], island[1], 118, 118));
    top.add(IRON.deep, island, 80, (path) => addEllipse(path, island[0], island[1], 52, 52));

    const [cx, cy] = at(23.0, 32.0);
    return {
        x: cx, y: cy, reach: 10500,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Prototype Vault: Ultra dead-end archive holding the twelve numbered master core-chassis molds (clear of text [10, 14]). */
function prototypeVault(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const center = at(10.5, 13.4), [cx, cy] = center;

    // Recessed foundry vault floor slab inside the pocket (leaving text wreck [10, 14] -> (10.5, 14.5) clear)
    plan.add(IRON.dark, center, 1180, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 1140));
    plan.add(KILN.mid, center, 1120, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 1065));
    plan.add(KILN.dark, center, 840, (path) => addEllipse(path, cx, cy, 800, 800), 10);

    // Twelve distinct master core-chassis mold racks tucked cleanly inside the octagonal vault slab around [10.5, 14.5]
    const racks: readonly [number, number, number][] = [
        [9.45, 12.1, 0], [10.15, 12.0, 1], [10.85, 12.0, 2], [11.55, 12.1, 3],
        [9.0, 12.95, 4], [9.95, 12.95, 5], [11.05, 12.95, 6], [12.0, 12.95, 7],
        [9.0, 13.85, 8], [12.0, 13.85, 9], [9.5, 14.7, 10], [11.5, 14.7, 11],
    ];
    for (const [col, row, idx] of racks) {
        const spot = at(col, row);
        if (!free(spot, 105) || !noText(spot, 230)) continue;
        const own = frame(spot, 0), hw = 90, hh = 68;
        plan.add(IRON.deep, spot, 140, quad(own, -hw, -hh, hw, hh));
        plan.add(IRON.mid, spot, 130, quad(own, -hw + 11, -hh + 11, hw - 11, hh - 11));
        plan.add(KILN.deep, spot, 120, quad(own, -hw + 22, -hh + 20, hw - 22, hh - 20));
        // Distinct master-core geometry in each of the 12 racks (round, hex, triangle, diamond, twin-hull, etc.)
        const sides = [0, 3, 4, 5, 6, 8, 0, 4, 3, 6, 5, 8][idx];
        const rot = idx * .42;
        plan.add(CORE.mid, spot, 90, (path) => {
            if (sides === 0) addEllipse(path, ...spot, 36, 36);
            else addPolygon(path, ...spot, sides, rot, 40);
        });
        plan.add(IRON.deep, spot, 50, (path) => addEllipse(path, ...spot, 14, 14));
        discs.push({ x: spot[0], y: spot[1], r: 150 });
    }

    // Feeder walkway rails through the vault throat [12.5, 17.0] -> [15.0, 21.0]
    const neck = bent(along([at(12.2, 16.2), at(13.6, 18.6), at(15.2, 21.4)], 110), 6).filter((p) => free([p.x, p.y], 95));
    if (neck.length >= 3) ironTrack(plan, neck, 68, 12, 96, 2, IRON.dark);

    discs.push({ x: cx, y: cy, r: 1180 });
    return { x: cx, y: cy, reach: 4600, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** North Gate: monumental bronze pouring bridge causeway into Boss Arena and twin gate-valve islands. */
function northGate(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), used: Box[] = [], discs: Disc[] = [];

    // Northern gatehouse semicircular threshold deck between twin islands [44, 15] and [52, 15]
    const plaza = at(48.0, 15.2), [px, py] = plaza;
    plan.add(CORE.deep, plaza, 1650, (path) => addPolygon(path, px, py, 12, Math.PI / 12, 1560));
    plan.add(CORE.dark, plaza, 1540, (path) => addPolygon(path, px, py, 12, Math.PI / 12, 1470));
    plan.add(CORE.mid, plaza, 1340, (path) => addEllipse(path, px, py, 1280, 1280));
    plan.arch(CORE.light, [48.0, 15.2], 820, 1220, parts(16, .03).filter((_, k) => k % 2 === 0));
    plan.add(IRON.dark, plaza, 800, (path) => addEllipse(path, px, py, 740, 740), 22);
    plan.add(CORE.dark, plaza, 420, (path) => addPolygon(path, px, py, 8, Math.PI / 8, 380));
    discs.push({ x: px, y: py, r: 1620 });

    // Grand Pouring Bridge (浇桥) along col 48.0 from row 19.5 down to row 36.2 leading straight into Boss Arena
    for (let row = 19.6; row < 36.0; row += 1.2) {
        const end = Math.min(36.2, row + 1.2);
        if (!free(at(48.0, (row + end) * .5), 160)) continue;
        // Heavy stepped bronze bridge frame
        plan.boxes(CORE.deep, [45.65, row, 50.35, end]);
        plan.boxes(CORE.dark, [45.82, row, 50.18, end]);
        // Twin flanking cooled pouring runnels along the bridge edges
        for (const side of [-1, 1]) {
            const c = 48.0 + side * 1.78;
            plan.boxes(CORE.deep, [c - .18, row + .04, c + .18, end - .04]);
            plan.boxes("#564132", [c - .1, row + .06, c + .1, end - .06]);
        }
        // Central bolted bronze carriageway deck plates
        plan.boxes(CORE.mid, [46.72, row + .03, 49.28, end - .03]);
        plan.boxes(CORE.light, [46.84, row + .1, 49.16, end - .1]);
        // Expansion joint rib & center guide rivets
        plan.boxes(CORE.deep, [46.72, row - .04, 49.28, row + .05]);
        for (const u of [47.15, 48.85]) plan.disc(CORE.deep, [u, (row + end) * .5], 16);
    }
    // Heavy bridgehead abutment anchor plates at north (row 19.6) and south (row 35.8) ends
    for (const row of [19.5, 35.9]) {
        plan.boxes(IRON.deep, [45.4, row - .32, 50.6, row + .32]);
        plan.boxes(CORE.mid, [45.65, row - .2, 50.35, row + .2]);
    }
    used.push([45.3, 19.0, 50.7, 36.4]);

    // Twin cast-bronze sluice-valve wheel housings on islands [44, 15] and [52, 15]
    for (const [col, row] of [[44.0, 15.0], [52.0, 15.0]] as const) {
        const spot = at(col, row);
        top.add(CORE.deep, spot, 430, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, 390));
        top.add(CORE.mid, spot, 340, (path) => addEllipse(path, spot[0], spot[1], 305, 305));
        top.add(IRON.dark, spot, 270, (path) => {
            for (let k = 0; k < 6; k++) {
                const a = k * PI2 / 6;
                addLine(path, [[spot[0], spot[1]], [spot[0] + 240 * Math.cos(a), spot[1] + 240 * Math.sin(a)]]);
            }
        }, 26);
        top.add(CORE.pale, spot, 120, (path) => addEllipse(path, spot[0], spot[1], 92, 92));
        top.add(IRON.deep, spot, 60, (path) => addEllipse(path, spot[0], spot[1], 42, 42));
    }

    const inBox = inBoxes(at, used), onDiscs = inDiscs(discs);
    return {
        x: at(48, 24)[0], y: at(48, 24)[1], reach: 9600,
        covers: (px, py, reach) => inBox(px, py, reach) || onDiscs(px, py, reach),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Slag Run: narrow-gauge slag-cart rail line, riveted slag carts, cooled clinker heaps and chute pier. */
function slagRun(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];

    // Narrow-gauge slag haul rail running south of the molten pool from Forge Gate east to Ember Duct
    const railPts = bent(along([
        at(28.0, 84.4), at(35.0, 85.4), at(44.5, 86.2), at(54.5, 85.4), at(61.5, 83.2), at(67.2, 79.4), at(69.5, 73.2),
    ], 110), 10);
    const seg: Point[] = [];
    const flush = () => {
        if (seg.length >= 3) {
            ironTrack(plan, seg, 64, 13, 98, 2, KILN.deep);
            for (let i = 0; i < seg.length; i += 3) discs.push({ x: seg[i].x, y: seg[i].y, r: 140 });
        }
        seg.length = 0;
    };
    for (const p of railPts) {
        if (free([p.x, p.y], 115) && noText([p.x, p.y], 290) && clearCp([p.x, p.y], 380)) seg.push(p);
        else flush();
    }
    flush();

    // Flat top-down riveted slag carts (渣车) on and beside the rails, filled with cooled dark clinker
    const carts: readonly [number, number, number][] = [
        [33.8, 85.2, .14],
        [41.4, 86.0, .06],
        [48.2, 79.4, -.06],
        [55.4, 85.0, -.34],
        [60.8, 83.2, -.45],
        [67.6, 77.6, -1.12],
    ];
    for (const [col, row, angle] of carts) {
        const spot = at(col, row);
        if (!free(spot, 175) || !noText(spot, 310) || !clearCp(spot, 390)) continue;
        const own = frame(spot, angle);
        // Wheel axles peeking past the frame
        for (const u of [-102, 102]) plan.add(IRON.deep, own(u, 0), 120, quad(own, u - 26, -104, u + 26, 104));
        // Riveted iron hopper frame
        plan.add(IRON.deep, spot, 220, quad(own, -162, -94, 162, 94));
        plan.add(IRON.mid, spot, 200, quad(own, -146, -80, 146, 80));
        // Cooled dark slag clinker cargo (matte grey-brown, never glowing)
        plan.add(SLAG.deep, spot, 175, quad(own, -124, -62, 124, 62));
        plan.add(SLAG.dark, spot, 140, (path) => {
            addPolygon(path, ...own(-42, -6), 6, angle + .3, 52);
            addPolygon(path, ...own(46, 8), 5, angle - .4, 48);
        });
        plan.add(KILN.mid, spot, 90, (path) => addPolygon(path, ...own(6, -12), 5, angle, 32));
        discs.push({ x: spot[0], y: spot[1], r: 215 });
    }

    // Cooled tiered slag heaps (渣堆) piled along the broad bays
    const heaps: readonly [number, number, number, number][] = [
        [30.2, 81.2, 235, 1], [37.4, 80.8, 215, 2], [55.8, 79.8, 205, 3],
        [58.4, 82.4, 210, 4], [62.4, 74.2, 220, 5], [66.6, 73.2, 195, 6], [52.0, 86.2, 170, 7],
    ];
    for (const [col, row, r, seed] of heaps) {
        const spot = at(col, row);
        if (!free(spot, r + 40) || !noText(spot, r + 240) || !clearCp(spot, r + 280)) continue;
        const turn = hash(seed, 1, 2111) * PI2;
        plan.add(KILN.deep, spot, r + 20, (path) => addPolygon(path, spot[0], spot[1], 9, turn, (i) => r * (.76 + .32 * hash(seed, i, 2112))));
        plan.add(SLAG.dark, spot, r, (path) => addPolygon(path, spot[0] - r * .08, spot[1] - r * .05, 8, turn + .4, (i) => r * .72 * (.76 + .34 * hash(seed, i + 12, 2113))));
        plan.add(KILN.mid, spot, r * .6, (path) => addPolygon(path, spot[0] - r * .16, spot[1] - r * .1, 6, turn + 1, (i) => r * .4 * (.74 + .36 * hash(seed, i + 24, 2114))));
        discs.push({ x: spot[0], y: spot[1], r: r + 50 });
    }

    // Cooled iron slag-rake bar inside the Slag Run molten pool [48, 82]
    const pool = at(48.0, 82.2), ownP = frame(pool, -.08);
    over.add(IRON.deep, pool, 620, quad(ownP, -480, -22, 480, 22));
    over.add(IRON.mid, pool, 600, quad(ownP, -460, -11, 460, 11));
    for (const u of [-300, 0, 300]) over.add(IRON.pale, ownP(u, 0), 60, quad(ownP, u - 14, -26, u + 14, 26));

    // Slag-chute hopper tower cap on kilnbrick island [60, 79]
    const island = at(60.0, 79.0), ownI = frame(island, .25);
    top.add(IRON.deep, island, 410, quad(ownI, -300, -260, 300, 260));
    top.add(IRON.mid, island, 360, quad(ownI, -255, -215, 255, 215));
    top.add(SLAG.deep, island, 220, quad(ownI, -145, -125, 145, 125));
    top.add(IRON.pale, island, 240, (path) => {
        addLine(path, [ownI(-250, -210), ownI(-145, -125)]);
        addLine(path, [ownI(250, -210), ownI(145, -125)]);
        addLine(path, [ownI(250, 210), ownI(145, 125)]);
        addLine(path, [ownI(-250, 210), ownI(-145, 125)]);
    }, 16);

    return {
        x: at(50, 80)[0], y: at(50, 80)[1], reach: 12500,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Ember Duct: iron-lined recessed ignition/flue troughs, intake damper valves and bellows pier. */
function emberDuct(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];

    // Draw a flat recessed cast-iron ignition conduit trough (导火槽) with cross grate ribs
    const addTrough = (raw: readonly Spot[]) => {
        const pts = bent(along(raw, 105), 8);
        const run: Point[] = [];
        const emit = () => {
            if (run.length < 3) { run.length = 0; return; }
            const coords: Spot[] = run.map((p) => [p.x, p.y]);
            const mid = coords[coords.length >> 1];
            const reach = Math.max(...coords.map(([x, y]) => Math.hypot(x - mid[0], y - mid[1]))) + 180;
            // Outer bolted iron channel bed + cooled soot interior
            plan.add(IRON.deep, mid, reach, (path) => addCurve(path, coords), 156);
            plan.add(IRON.mid, mid, reach, (path) => addCurve(path, coords), 124);
            plan.add(SLAG.deep, mid, reach, (path) => addCurve(path, coords), 74);
            // Transverse grate ribs spaced evenly along the flue channel
            plan.add(IRON.pale, mid, reach, (path) => {
                for (let i = 1; i < coords.length - 1; i += 2) {
                    const a = coords[i - 1], b = coords[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
                    const nx = (b[1] - a[1]) / len * 48, ny = (a[0] - b[0]) / len * 48;
                    addLine(path, [[coords[i][0] - nx, coords[i][1] - ny], [coords[i][0] + nx, coords[i][1] + ny]]);
                }
            }, 14);
            for (let i = 0; i < coords.length; i += 3) discs.push({ x: coords[i][0], y: coords[i][1], r: 165 });
            run.length = 0;
        };
        for (const p of pts) {
            if (free([p.x, p.y], 125) && noText([p.x, p.y], 290)) run.push(p);
            else emit();
        }
        emit();
    };

    // Twin parallel north-south flue troughs west of the molten pool + southern cross-duct branch
    addTrough([at(70.5, 68.5), at(71.8, 64.5), at(72.0, 58.2), at(73.8, 53.2), at(76.8, 50.8)]);
    addTrough([at(73.6, 63.6), at(74.4, 58.2), at(75.8, 53.8), at(78.4, 51.4)]);
    addTrough([at(72.4, 65.6), at(77.4, 66.0), at(81.6, 65.8), at(83.2, 62.6)]);

    // Circular flue intake damper rings at key intersections (well clear of text [85, 59] and pool)
    for (const [col, row] of [[72.0, 57.6], [74.4, 58.6], [76.8, 66.0], [78.4, 51.4]] as const) {
        const spot = at(col, row);
        if (!free(spot, 165) || !noText(spot, 300)) continue;
        plan.add(IRON.deep, spot, 150, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, 138));
        plan.add(IRON.mid, spot, 125, (path) => addEllipse(path, spot[0], spot[1], 112, 112));
        plan.add(SLAG.deep, spot, 90, (path) => addEllipse(path, spot[0], spot[1], 76, 76));
        plan.add(IRON.pale, spot, 90, (path) => {
            for (let k = 0; k < 4; k++) {
                const a = k * Math.PI / 2 + Math.PI / 4;
                addLine(path, [[spot[0] + 24 * Math.cos(a), spot[1] + 24 * Math.sin(a)], [spot[0] + 74 * Math.cos(a), spot[1] + 74 * Math.sin(a)]]);
            }
        }, 12);
        discs.push({ x: spot[0], y: spot[1], r: 175 });
    }

    // Submerged iron weir baffle inside the Ember Duct molten pool [80.2, 57.5]
    const pool = at(80.2, 57.5), ownP = frame(pool, .22);
    over.add(IRON.deep, pool, 440, quad(ownP, -290, -24, 290, 24));
    over.add(IRON.mid, pool, 420, quad(ownP, -270, -12, 270, 12));

    // Flue-damper bellows cap on ironcrust island [76, 62]
    const island = at(76.0, 62.0);
    top.add(IRON.deep, island, 410, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 360));
    top.add(SLAG.light, island, 320, (path) => addEllipse(path, island[0], island[1], 270, 270));
    top.add(IRON.dark, island, 210, (path) => addPolygon(path, island[0], island[1], 6, 0, 175));
    top.add(IRON.pale, island, 90, (path) => addEllipse(path, island[0], island[1], 64, 64));

    return {
        x: at(76, 60)[0], y: at(76, 60)[1], reach: 8200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Overflow Pit: Ultra dead-end stepped cast-iron cooled-slag sump basin with radial overflow weirs. */
function overflowPit(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map);
    const center = at(84.8, 77.4), [cx, cy] = center;

    // Stepped octagonal cast-iron containment basin (cooled matte floor — clearly walkable, not molten liquid)
    plan.add(IRON.deep, center, 960, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 930));
    plan.add(IRON.mid, center, 880, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 855));
    plan.add(SLAG.deep, center, 760, (path) => addEllipse(path, cx, cy, 735, 735));
    // Concentric cooled spill terraces
    plan.add(SLAG.dark, center, 620, (path) => addPolygon(path, cx, cy, 12, .2, (i) => 575 + 42 * hash(i, 1, 2131)));
    plan.add(SLAG.mid, center, 460, (path) => addPolygon(path, cx, cy, 10, .6, (i) => 415 + 36 * hash(i, 2, 2132)));
    // Radial iron overflow weir ribs around the basin rim
    for (let k = 0; k < 8; k++) {
        const own = frame(center, k * PI2 / 8);
        plan.add(IRON.dark, center, 860, quad(own, 540, -28, 820, 28));
        plan.add(IRON.pale, center, 840, quad(own, 560, -10, 795, 10));
    }
    // Central bolted sump drain grate
    plan.add(IRON.deep, center, 250, (path) => addEllipse(path, cx, cy, 225, 225));
    plan.add(IRON.mid, center, 210, (path) => addEllipse(path, cx, cy, 190, 190));
    plan.add(IRON.deep, center, 190, (path) => {
        for (const u of [-105, -35, 35, 105]) addLine(path, [[cx + u, cy - 135], [cx + u, cy + 135]]);
        addLine(path, [[cx - 145, cy], [cx + 145, cy]]);
    }, 18);

    // Overflow inlet channel coming down the northern throat
    const neck = bent(along([at(82.4, 71.2), at(83.2, 74.0), at(84.2, 75.8)], 95), 6).filter((p) => free([p.x, p.y], 85));
    if (neck.length >= 3) {
        const coords: Spot[] = neck.map((p) => [p.x, p.y]);
        plan.add(IRON.deep, at(83.2, 73.6), 1900, (path) => addCurve(path, coords), 118);
        plan.add(SLAG.deep, at(83.2, 73.6), 1900, (path) => addCurve(path, coords), 66);
    }

    return {
        x: cx, y: cy, reach: 4200,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 980 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Crucible Ring: giant curved bronze furnace-petal casing shells inlaid in the hall and east bridge approach. */
function crucibleRing(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const discs: Disc[] = [];

    // Curved flat bronze furnace-petal casing arcs (炉瓣外壳) resting across the hall floor
    const addPetal = (center: Spot, rIn: number, rOut: number, a0: number, a1: number) => {
        const [ox, oy] = center, midA = (a0 + a1) * .5, midR = (rIn + rOut) * .5;
        const anchor: Spot = [ox + midR * Math.cos(midA), oy + midR * Math.sin(midA)];
        const reach = (rOut - rIn) * .5 + rOut * Math.abs(a1 - a0) * .55 + 60;
        const sector = (r0: number, r1: number, f0: number, f1: number) => (path: Path2D) => {
            path.moveTo(ox + r1 * Math.cos(f0), oy + r1 * Math.sin(f0));
            path.arc(ox, oy, r1, f0, f1);
            path.arc(ox, oy, r0, f1, f0, true);
            path.closePath();
        };
        plan.add(CORE.deep, anchor, reach, sector(rIn, rOut, a0, a1));
        plan.add(CORE.dark, anchor, reach, sector(rIn + 22, rOut - 22, a0 + .02, a1 - .02));
        plan.add(CORE.mid, anchor, reach, sector(rIn + 52, rOut - 52, a0 + .04, a1 - .04));
        // Structural radial stiffening ribs and hinge lugs across the petal shell
        plan.add(CORE.deep, anchor, reach, (path) => {
            for (let k = 1; k <= 3; k++) {
                const a = a0 + (a1 - a0) * k / 4;
                addLine(path, [[ox + (rIn + 20) * Math.cos(a), oy + (rIn + 20) * Math.sin(a)], [ox + (rOut - 20) * Math.cos(a), oy + (rOut - 20) * Math.sin(a)]]);
            }
        }, 20);
        plan.add(CORE.pale, anchor, reach, (path) => {
            for (let k = 0; k < 4; k++) {
                const a = a0 + (a1 - a0) * (k + .5) / 4;
                addEllipse(path, ox + (rIn + 36) * Math.cos(a), oy + (rIn + 36) * Math.sin(a), 14, 14);
                addEllipse(path, ox + (rOut - 36) * Math.cos(a), oy + (rOut - 36) * Math.sin(a), 14, 14);
            }
        });
        // Check a few points along the petal for litter clearing
        for (let k = 0; k <= 3; k++) {
            const a = a0 + (a1 - a0) * k / 3;
            discs.push({ x: ox + midR * Math.cos(a), y: oy + midR * Math.sin(a), r: (rOut - rIn) * .65 });
        }
    };

    // Four monumental shed bronze furnace-petal shells arranged cleanly around the hall (clear of island [77,31], cp [79,37], text [69,39])
    const petalSpecs: readonly [Spot, number, number, number, number][] = [
        [at(74.8, 35.8), 660, 1040, 2.05, 3.35],   // West curved petal shell in cols 71..74, rows 33..38
        [at(77.4, 34.4), 760, 1140, -.75, .28],    // Northeast curved petal shell in cols 80..83, rows 30..35
        [at(75.4, 39.2), 680, 1060, .62, 1.72],    // South curved petal shell in cols 75..78, rows 40..44
        [at(76.4, 32.0), 680, 1020, -2.55, -1.45], // North curved petal shell in cols 72..76, rows 28..31
    ];
    for (const [c, rIn, rOut, a0, a1] of petalSpecs) {
        const midR = (rIn + rOut) * .5;
        const testPts: Spot[] = [0.15, 0.5, 0.85].map((t) => [c[0] + midR * Math.cos(a0 + (a1 - a0) * t), c[1] + midR * Math.sin(a0 + (a1 - a0) * t)]);
        if (testPts.every((p) => free(p, 165) && noText(p, 290) && clearCp(p, 350))) addPetal(c, rIn, rOut, a0, a1);
    }

    // Open stone landing framing the East Bridge notice stele at [69, 39] -> (69.5, 39.5)
    const stele = at(69.5, 39.5);
    plan.add(CORE.deep, stele, 410, (path) => addPolygon(path, stele[0], stele[1], 8, Math.PI / 8, 390));
    plan.add(CORE.mid, stele, 360, (path) => addPolygon(path, stele[0], stele[1], 8, Math.PI / 8, 345));
    plan.add(CORE.light, stele, 260, (path) => addEllipse(path, stele[0], stele[1], 245, 245));
    discs.push({ x: stele[0], y: stele[1], r: 430 });

    // East Bridge approach causeway linking Crucible Ring smoothly west into Boss Arena (staying clear of [69.5, 39.5])
    const bridgePts = bent(along([at(67.2, 40.3), at(63.2, 41.8), at(59.0, 43.4)], 130), 4);
    for (let i = 0; i < bridgePts.length - 1; i++) {
        const a = bridgePts[i], b = bridgePts[i + 1];
        const mid: Spot = [(a.x + b.x) * .5, (a.y + b.y) * .5];
        if (!free(mid, 180) || !noText(mid, 320)) continue;
        const ang = Math.atan2(b.y - a.y, b.x - a.x), halfL = Math.hypot(b.x - a.x, b.y - a.y) * .54;
        const own = frame(mid, ang);
        plan.add(CORE.deep, mid, 440, quad(own, -halfL, -310, halfL, 310));
        plan.add(CORE.mid, mid, 420, quad(own, -halfL + 10, -270, halfL - 10, 270));
        plan.add(CORE.light, mid, 380, quad(own, -halfL + 18, -190, halfL - 18, 190));
        discs.push({ x: mid[0], y: mid[1], r: 340 });
    }

    // Curved bronze petal-hinge mount on crucible island [77, 31]
    const island = at(77.0, 31.0), ownI = frame(island, -.4);
    top.add(CORE.deep, island, 420, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 370));
    top.add(CORE.mid, island, 350, (path) => addEllipse(path, island[0], island[1], 300, 300));
    top.add(IRON.dark, island, 260, quad(ownI, -230, -56, 230, 56));
    top.add(CORE.pale, island, 160, (path) => {
        for (const u of [-145, 145]) addEllipse(path, ...ownI(u, 0), 44, 44);
    });

    return {
        x: at(75, 38)[0], y: at(75, 38)[1], reach: 9600,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Cracked Rim: Ultra dead-end colossal cast-bronze calibration ring sheared into two offset halves by a fault crack. */
function crackedRim(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map);
    const center = at(84.6, 14.0), [cx, cy] = center;

    // Two offset halves of a broken bronze ring separated along a diagonal NW-SE fault (-0.65 rad)
    const faultAngle = -.65, shift = 56;
    const drawHalf = (dx: number, dy: number, a0: number, a1: number) => {
        const ox = cx + dx, oy = cy + dy, mid: Spot = [ox, oy];
        const arcRing = (r0: number, r1: number, f0: number, f1: number) => (path: Path2D) => {
            path.moveTo(ox + r1 * Math.cos(f0), oy + r1 * Math.sin(f0));
            path.arc(ox, oy, r1, f0, f1);
            path.arc(ox, oy, r0, f1, f0, true);
            path.closePath();
        };
        plan.add(CORE.deep, mid, 920, arcRing(520, 860, a0, a1));
        plan.add(CORE.dark, mid, 880, arcRing(548, 832, a0 + .02, a1 - .02));
        plan.add(CORE.light, mid, 840, arcRing(592, 788, a0 + .04, a1 - .04));
        // Calibration degree ticks & radial rivets on each half
        plan.add(CORE.deep, mid, 840, (path) => {
            for (let k = 1; k < 8; k++) {
                const a = a0 + (a1 - a0) * k / 8;
                addLine(path, [[ox + 560 * Math.cos(a), oy + 560 * Math.sin(a)], [ox + 820 * Math.cos(a), oy + 820 * Math.sin(a)]]);
            }
        }, 12);
        plan.add(IRON.deep, mid, 860, (path) => {
            for (const end of [a0 + .08, a1 - .08]) {
                for (const rr of [630, 745]) addEllipse(path, ox + rr * Math.cos(end), oy + rr * Math.sin(end), 16, 16);
            }
        });
    };
    // Offset perpendicular to faultAngle
    const nx = -Math.sin(faultAngle) * shift, ny = Math.cos(faultAngle) * shift;
    drawHalf(-nx, -ny, faultAngle + Math.PI + .1, faultAngle + PI2 - .1);
    drawHalf(nx, ny, faultAngle + .1, faultAngle + Math.PI - .1);

    // Jagged matte structural fault crack cutting diagonally across the broken ring
    const crackPts: Spot[] = Array.from({ length: 9 }, (_, i) => {
        const u = (i / 8 - .5) * 1720, v = (hash(i, 1, 2151) - .5) * 115;
        return frame(center, faultAngle)(u, v);
    });
    plan.add(IRON.deep, center, 1020, (path) => addSplinter(path, crackPts, (t) => 46 * Math.sin(Math.PI * (.08 + .84 * t)) + 8));
    plan.add(CORE.deep, center, 980, (path) => addSplinter(path, crackPts, (t) => 20 * Math.sin(Math.PI * (.12 + .76 * t))));

    // Broken bronze ring shards settled near the sheared ends
    for (const [k, [u, v, r]] of ([[420, -140, 62], [-380, 125, 58], [180, 210, 48], [-190, -190, 52]] as const).entries()) {
        const p = frame(center, faultAngle)(u, v);
        if (!free(p, 80)) continue;
        plan.add(CORE.deep, p, r + 14, (path) => addPolygon(path, p[0], p[1], 5, k * 1.1, r + 8));
        plan.add(CORE.mid, p, r + 6, (path) => addPolygon(path, p[0], p[1], 5, k * 1.1, r - 6));
    }

    return {
        x: cx, y: cy, reach: 3800,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 960 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Boss Arena: cracked four-petal furnace core pedestal, four cardinal pouring channels and corner quench pads. */
function bossFurnaceCore(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const { x, y, radius: R } = map.boss, middle = map.toPlan(x, y);

    // Outer 12-sided refractory foundation & calm low-contrast combat deck
    plan.add(CORE.deep, [x, y], R * 1.03, (path) => addPolygon(path, x, y, 12, Math.PI / 12, R * 1.015));
    plan.add(CORE.dark, [x, y], R * .98, (path) => addPolygon(path, x, y, 12, Math.PI / 12, R * .965));
    plan.add("#967c58", [x, y], R * .92, (path) => addEllipse(path, x, y, R * .91, R * .91));
    // Subtle alternating matte floor sectors (very low contrast behind red warnings & molten cross-pours)
    plan.arch("#8e7552", middle, R * .48, R * .88, parts(16, .008, Math.PI / 16).filter((_, k) => k % 2 === 0));
    plan.ring(CORE.dark, middle, R * .89, 26);
    plan.ring(CORE.mid, middle, R * .89, 10);

    // Four subtle diagonal corner cooling-vent pads (echoing Heart of the Forge's four corner quench zones)
    for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + k * Math.PI / 2;
        const pad: Spot = [x + R * .67 * Math.cos(a), y + R * .67 * Math.sin(a)];
        plan.add(IRON.dark, pad, 240, (path) => addPolygon(path, pad[0], pad[1], 8, Math.PI / 8, 215));
        plan.add(CORE.dark, pad, 200, (path) => addPolygon(path, pad[0], pad[1], 8, Math.PI / 8, 185));
        plan.add(IRON.mid, pad, 145, (path) => addEllipse(path, pad[0], pad[1], 128, 128));
        plan.add(IRON.deep, pad, 130, (path) => {
            for (const u of [-64, 0, 64]) addLine(path, [[pad[0] + u, pad[1] - 88], [pad[0] + u, pad[1] + 88]]);
        }, 12);
    }

    // Four Cardinal Pouring Channels (四条浇道): N, E, S, W runners radiating from the central furnace seat
    for (let k = 0; k < 4; k++) {
        const own = frame([x, y], k * Math.PI / 2);
        plan.add(CORE.deep, [x, y], R * .98, quad(own, R * .34, -182, R * .96, 182));
        plan.add(CORE.dark, [x, y], R * .96, quad(own, R * .35, -150, R * .95, 150));
        plan.add("#665139", [x, y], R * .95, quad(own, R * .36, -110, R * .94, 110));
        // Expansion cross-ribs and bolt rails inside each runner
        plan.add(CORE.deep, [x, y], R * .95, (path) => {
            for (let u = R * .44; u <= R * .88; u += 260) addLine(path, [own(u, -106), own(u, 106)]);
        }, 14);
        plan.add(CORE.mid, [x, y], R * .95, (path) => {
            for (const v of [-130, 130]) addLine(path, [own(R * .38, v), own(R * .92, v)]);
        }, 10);
    }

    // Cracked Four-Petal Furnace Core Pedestal (裂开的炉芯底座) at the center
    plan.add(IRON.deep, [x, y], R * .47, (path) => addEllipse(path, x, y, R * .455, R * .455));
    plan.add(CORE.deep, [x, y], R * .44, (path) => addEllipse(path, x, y, R * .43, R * .43));
    // Four separated bronze core-casing petals (aligned with the cardinal axes, split on the 4 diagonals!)
    for (let k = 0; k < 4; k++) {
        const a0 = k * Math.PI / 2 - Math.PI / 4 + .09, a1 = k * Math.PI / 2 + Math.PI / 4 - .09;
        const arcPetal = (r0: number, r1: number, padA = 0) => (path: Path2D) => {
            path.moveTo(x + r1 * Math.cos(a0 + padA), y + r1 * Math.sin(a0 + padA));
            path.arc(x, y, r1, a0 + padA, a1 - padA);
            path.arc(x, y, r0, a1 - padA, a0 + padA, true);
            path.closePath();
        };
        plan.add(CORE.dark, [x, y], R * .44, arcPetal(R * .21, R * .41));
        plan.add(CORE.mid, [x, y], R * .41, arcPetal(R * .24, R * .38, .03));
        plan.add(CORE.pale, [x, y], R * .38, arcPetal(R * .28, R * .33, .08));
    }
    // Four jagged dark fracture cracks splitting the furnace core pedestal diagonally
    for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + k * Math.PI / 2;
        const pts: Spot[] = [0.16, 0.25, 0.35, 0.44, 0.54].map((f, i) => {
            const dev = (hash(k, i, 2171) - .5) * .1;
            return [x + R * f * Math.cos(a + dev), y + R * f * Math.sin(a + dev)];
        });
        plan.add(IRON.deep, [x, y], R * .58, (path) => addSplinter(path, pts, (t) => 26 * (1 - .75 * t) + 5));
    }
    // Sunken central dark-iron hearth socket (calm matte charcoal-bronze behind the Boss)
    plan.add(IRON.deep, [x, y], R * .21, (path) => addEllipse(path, x, y, R * .195, R * .195));
    plan.add(IRON.mid, [x, y], R * .16, (path) => addPolygon(path, x, y, 8, Math.PI / 8, R * .145));
    plan.add(CORE.dark, [x, y], R * .09, (path) => addEllipse(path, x, y, R * .075, R * .075));

    // Heavy cast-bronze corner buttress housings on the four arena wall pillars
    for (const [col, row] of [[40, 41], [56, 41], [40, 52], [56, 52]] as const) {
        const spot = at(col, row);
        top.add(CORE.deep, spot, 440, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, 380));
        top.add(CORE.mid, spot, 340, (path) => addEllipse(path, spot[0], spot[1], 285, 285));
        top.add(IRON.dark, spot, 220, (path) => addPolygon(path, spot[0], spot[1], 6, 0, 175));
        top.add(CORE.pale, spot, 100, (path) => addEllipse(path, spot[0], spot[1], 68, 68));
    }

    return {
        x, y, reach: R * 1.4,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.04 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Weathered foundry haul-plates connecting the narrow corridor throats between named districts. */
export function firstforgeWays(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), clearCp = checkpointGuard(map);
    const inDistrict = inBoxes(at, [
        [8, 54, 26, 68],   // Mold Yard interior
        [12, 23, 30, 44],  // Cast Hall interior
        [27, 71, 71, 88],  // Slag Run interior
        [68, 51, 86, 68],  // Ember Duct interior
        [68, 27, 85, 44],  // Crucible Ring interior
    ]);
    const tracks: Point[] = [];
    const routes: readonly (readonly Spot[])[] = [
        // Forge Gate -> Mold Yard throat, and Mold Yard -> Cast Hall throat
        [at(19.5, 79.0), at(18.5, 73.5), at(17.5, 69.5)],
        [at(17.2, 53.5), at(16.0, 49.0), at(15.2, 45.0)],
        // Ember Duct -> Crucible Ring throat
        [at(78.5, 50.5), at(80.0, 46.8), at(80.5, 44.2)],
    ];

    for (const [rIdx, route] of routes.entries()) {
        const line = bent(along(route, 155), 8);
        for (let i = 1; i < line.length - 1; i++) {
            if (i % 3 === 0) continue;
            const p = line[i], prev = line[i - 1], next = line[i + 1];
            const spot: Spot = [p.x, p.y];
            if (inDistrict(p.x, p.y, 80) || !free(spot, 155) || !noText(spot, 300) || !clearCp(spot, 410)) continue;
            const biome = map.at(p.x, p.y)?.area.biome;
            const a = Math.atan2(next.y - prev.y, next.x - prev.x);
            const own = frame(spot, a);
            const plateColor = biome === "slagway" ? SLAG.dark : biome === "corering" ? CORE.dark : KILN.dark;
            const rimColor = biome === "slagway" ? SLAG.deep : biome === "corering" ? CORE.deep : KILN.deep;
            const hw = 46 + 12 * hash(rIdx, i, 2191), hh = 74;
            plan.add(rimColor, spot, 120, quad(own, -hw - 7, -hh - 7, hw + 7, hh + 7));
            plan.add(plateColor, spot, 110, quad(own, -hw, -hh, hw, hh));
            tracks.push(p);
        }
    }

    const near = nearTo(tracks);
    return {
        x: 0, y: 0, reach: map.width,
        covers: (x, y, reach) => near(x, y, Math.min(CELL, 120 + reach)),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** By the English names of First Forge's spawn areas (`firstforgeMap.ts`). */
export const FIRSTFORGE_LANDMARKS: LandmarkMakers = {
    "Forge Gate": (_, at, map) => forgeGate(at, map),
    "Mold Yard": (_, at, map) => moldYard(at, map),
    "Cast Hall": (_, at, map) => castHall(at, map),
    "Prototype Vault": (_, at, map) => prototypeVault(at, map),
    "North Gate": (_, at, map) => northGate(at, map),
    "Slag Run": (_, at, map) => slagRun(at, map),
    "Ember Duct": (_, at, map) => emberDuct(at, map),
    "Overflow Pit": (_, at, map) => overflowPit(at, map),
    "Crucible Ring": (_, at, map) => crucibleRing(at, map),
    "Cracked Rim": (_, at, map) => crackedRim(at, map),
    "Boss Arena": (_, at, map) => bossFurnaceCore(at, map),
};
