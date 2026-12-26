import { textPlaces } from "../../../shared/src/story";
import type { Point } from "../../../shared/src/wallOutline";
import { hash } from "../../../shared/src/wavyOutline";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { addCurve, addEllipse, addLine, addPolygon, addSplinter, Region, type WorldRect } from "./groundShapes";
import { along, bent, CELL, closed, frame, inBoxes, inDiscs, nearTo, onGround, parts, PI2, Plan, type At, type Box, type Disc, type Landmark, type LandmarkMakers, type Spot } from "./landmarkShapes";
import { LINE_WIDTH } from "./wallLooks";

// Stormheights landmarks: highland wind vanes, severed cables, copper arrays, capacitor busbars and octagonal broadcast deck.
// All ground marks are flat and muted so combat telegraphs and entities read clearly above them.

const SLATE = { pale: "#a2b4c6", light: "#96a8ba", mid: "#7e91a5", dark: "#697b8f", deep: "#516175" };
const COPPER = { light: "#a88263", mid: "#8f6b4f", dark: "#6e503a", patina: "#598c7e", pale: "#79ab9c" };
const BASIN = { pale: "#7689a6", light: "#687a98", mid: "#51627e", dark: "#44536c", deep: "#364358" };
const INSUL = { pale: "#bcc8cf", mid: "#96a6b0", dark: "#5c6b78" };
const CABLE = { sheath: "#445160", stripe: "#5b6a7a", wire: "#a87d59" };

const quad = (own: (u: number, v: number) => Spot, l: number, t: number, r: number, b: number) =>
    closed([own(l, t), own(r, t), own(r, b), own(l, b)]);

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

/** Entrance plateau: compass wind-vane inlay, flat shelter tarps and rock-top ground collector. */
function windCamp(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const center = at(24.5, 72.5), [cx, cy] = center;

    // Compass rose & SE prevailing-wind dial around the entrance lamp
    plan.add(SLATE.dark, center, 940, (path) => addPolygon(path, cx, cy, 12, Math.PI / 12, 920));
    plan.add(SLATE.mid, center, 890, (path) => addPolygon(path, cx, cy, 12, Math.PI / 12, 875));
    plan.add(SLATE.light, center, 760, (path) => addEllipse(path, cx, cy, 740, 740));
    plan.add(SLATE.dark, center, 760, (path) => {
        for (let k = 0; k < 16; k++) {
            const a = k * PI2 / 16, r0 = k % 2 ? 640 : 590;
            addLine(path, [[cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)], [cx + 730 * Math.cos(a), cy + 730 * Math.sin(a)]]);
        }
    }, 10);
    // Cardinal & SE wind-vane pointer (wind blows SE toward the crater)
    const vane = frame(center, .58);
    plan.add(COPPER.patina, center, 700, closed([vane(-520, -48), vane(360, -48), vane(540, 0), vane(360, 48), vane(-520, 48), vane(-410, 0)]));
    plan.add(COPPER.light, center, 560, closed([vane(120, -24), vane(490, 0), vane(120, 24)]));
    plan.add(SLATE.deep, center, 560, (path) => {
        addLine(path, [vane(-480, 0), vane(-260, 0)]);
        for (const s of [-1, 1]) addLine(path, [vane(-440, s * 28), vane(-300, s * 28)]);
    }, 10);
    discs.push({ x: cx, y: cy, r: 940 });

    // Three flat windbreak tarps staked near the camp edges, staying clear of text [22, 68]
    for (const [col, row, angle, w, h, cloth, fold] of [
        [26.8, 69.8, .48, 220, 125, "#6b848f", "#5a717c"],
        [27.4, 74.2, -.32, 200, 118, "#8c8269", "#786f58"],
        [21.6, 74.6, .62, 190, 112, "#61867e", "#50726b"],
    ] as const) {
        const spot = at(col, row);
        if (!free(spot, 240) || !noText(spot, 280)) continue;
        const own = frame(spot, angle);
        plan.add(SLATE.deep, spot, 290, (path) => {
            for (const u of [-1, 1]) for (const v of [-1, 1]) addLine(path, [own(u * w * .9, v * h * .9), own(u * (w + 48), v * (h + 42))]);
        }, 9);
        plan.add(SLATE.deep, spot, 270, quad(own, -w - 10, -h - 10, w + 10, h + 10));
        plan.add(cloth, spot, 260, quad(own, -w, -h, w, h));
        plan.add(fold, spot, 250, quad(own, -w * .7, -h, -w * .48, h));
        plan.add(fold, spot, 250, quad(own, w * .22, -h, w * .44, h));
        plan.add(COPPER.light, spot, 260, (path) => {
            for (const u of [-1, 1]) for (const v of [-1, 1]) addEllipse(path, ...own(u * (w + 48), v * (h + 42)), 11, 11);
        });
        discs.push({ x: spot[0], y: spot[1], r: 280 });
    }

    // Wind-vane mast base on the [21, 68] slate island top
    const island = at(21, 68);
    top.add(SLATE.deep, island, 440, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 410));
    top.add(SLATE.mid, island, 360, (path) => addEllipse(path, island[0], island[1], 320, 320));
    const vaneTop = frame(island, .58);
    top.add(COPPER.light, island, 340, closed([vaneTop(-260, -26), vaneTop(180, -26), vaneTop(290, 0), vaneTop(180, 26), vaneTop(-260, 26)]));
    top.add(COPPER.dark, island, 120, (path) => addEllipse(path, island[0], island[1], 74, 74));

    return {
        x: cx, y: cy, reach: 5200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Three cleanly snapped trunk cable sections lying along Wire Gorge. */
function wireGorge(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    // Three distinct severed cable spans from north mouth down toward the Ruins seam
    const spans: readonly (readonly Spot[])[] = [
        [at(16.6, 85.4), at(15.2, 87.8), at(14.1, 89.7)],
        [at(13.5, 91.2), at(12.2, 92.8), at(11.1, 94.3)],
        [at(10.8, 96.3), at(10.0, 97.9), at(9.2, 99.6)],
    ];
    for (const [n, raw] of spans.entries()) {
        const pts = bent(along(raw, 80), 8).filter((p) => free([p.x, p.y], 95) && noText([p.x, p.y], 260));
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
    const [cx, cy] = at(12.5, 92.5);
    return { x: cx, y: cy, reach: 5600, covers: inDiscs(discs), paint: (ctx, area) => plan.paint(ctx, area) };
}

/** Low wind-turbine pedestals and a fallen blade on Windslope. */
function windslope(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const pads: readonly [number, number, number][] = [[19.2, 50.6, 255], [19.8, 46.2, 240], [17.4, 53.6, 245], [14.2, 52.8, 225]];
    const placed: Spot[] = [];

    for (const [col, row, r] of pads) {
        const spot = at(col, row);
        if (free(spot, r + 45) && noText(spot, r + 240)) placed.push(spot);
    }
    // Buried generator cable trenches connecting placed turbine pads
    for (let i = 0; i < placed.length - 1; i++) {
        const a = placed[i], b = placed[i + 1];
        const mid: Spot = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], reach = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 120;
        if (!free(mid, 90)) continue;
        plan.add(SLATE.dark, mid, reach, (path) => addLine(path, [a, b]), 30);
        plan.add(CABLE.sheath, mid, reach, (path) => addLine(path, [a, b]), 12);
    }

    for (const [n, [col, row, r]] of pads.entries()) {
        const spot = at(col, row);
        if (!free(spot, r + 45) || !noText(spot, r + 240)) continue;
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

    // One detached flat turbine blade lying in the wind on open ground
    const bladeSpot = at(16.6, 46.2);
    if (free(bladeSpot, 240) && noText(bladeSpot, 340)) {
        const own = frame(bladeSpot, .52);
        plan.add(SLATE.deep, bladeSpot, 380, closed([own(-270, -22), own(80, -48), own(300, -12), own(300, 12), own(80, 38), own(-270, 22)]));
        plan.add(SLATE.pale, bladeSpot, 360, closed([own(-256, -12), own(76, -36), own(284, -5), own(284, 5), own(76, 26), own(-256, 12)]));
        plan.add(COPPER.patina, bladeSpot, 140, closed([own(160, -22), own(226, -12), own(226, 12), own(160, 22)]));
        discs.push({ x: bladeSpot[0], y: bladeSpot[1], r: 320 });
    }

    // Turbine nacelle & 3-blade rotor cap on island [15, 49]
    const island = at(15, 49);
    top.add(SLATE.deep, island, 420, (path) => addEllipse(path, island[0], island[1], 340, 340));
    top.add(SLATE.mid, island, 360, (path) => addEllipse(path, island[0], island[1], 290, 290));
    for (let k = 0; k < 3; k++) {
        const own = frame(island, .35 + k * PI2 / 3);
        top.add(SLATE.pale, island, 440, closed([own(40, -24), own(360, -40), own(410, 0), own(360, 26), own(40, 20)]));
    }
    top.add(COPPER.light, island, 120, (path) => addEllipse(path, island[0], island[1], 88, 88));
    top.add(SLATE.deep, island, 60, (path) => addEllipse(path, island[0], island[1], 40, 40));

    const [cx, cy] = at(18.5, 48);
    return {
        x: cx, y: cy, reach: 6600,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Relay Post: framed open relay courtyard around the story mast, guy anchors, signal arcs and dish headland. */
function relayPost(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    // Courtyard ring centered cleanly around story mast [25, 24] -> (25.5, 24.5) leaving its center open!
    const mastCenter = at(25.5, 24.5), [mx, my] = mastCenter;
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

    // Guy-wire anchor blocks and relay cabinets around the courtyard (away from text and checkpoint [23, 28])
    for (const [col, row, angle] of [[21.4, 23.2, .15], [29.6, 25.4, -.1], [28.4, 28.6, .35], [22.2, 19.6, -.2]] as const) {
        const spot = at(col, row);
        if (!free(spot, 160) || !noText(spot, 280)) continue;
        // Subtle buried signal conduit connecting cabinet to the outer ring of the courtyard
        const dx = spot[0] - mx, dy = spot[1] - my, d = Math.hypot(dx, dy) || 1;
        const edgePt: Spot = [mx + dx / d * 710, my + dy / d * 710];
        const midPt: Spot = [(spot[0] + edgePt[0]) / 2, (spot[1] + edgePt[1]) / 2];
        if (free(midPt, 80)) plan.add(SLATE.dark, midPt, d * .5 + 60, (path) => addLine(path, [edgePt, spot]), 14);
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

    // NW headland secondary dish & directional antenna foundation ([16.5, 13.5])
    const dish = at(16.8, 13.6);
    if (free(dish, 540) && noText(dish, 300)) {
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

    // Relay antenna roof console on island [27, 22]
    const island = at(27, 22);
    top.add(SLATE.deep, island, 420, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 380));
    top.add(SLATE.mid, island, 350, (path) => addEllipse(path, island[0], island[1], 300, 300));
    top.add(COPPER.patina, island, 240, (path) => addEllipse(path, island[0], island[1], 210, 210), 26);
    top.add(COPPER.light, island, 220, (path) => {
        for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2 + Math.PI / 4;
            addLine(path, [[island[0] + 75 * Math.cos(a), island[1] + 75 * Math.sin(a)], [island[0] + 280 * Math.cos(a), island[1] + 280 * Math.sin(a)]]);
        }
    }, 18);
    top.add(INSUL.pale, island, 80, (path) => addEllipse(path, island[0], island[1], 68, 68));

    return {
        x: at(23, 22)[0], y: at(23, 22)[1], reach: 8200,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Cloudbridge: flat slate causeway deck, inset cliff guardrails, milepost markers and Colosseum fork chevron. */
function cloudbridge(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), used: Box[] = [];
    const ROW = 23.5;

    // Dressed stone deck segments from col 42 to col 106 (stopping cleanly before the east seam)
    for (let col = 42; col < 105; col += 2) {
        const end = Math.min(105, col + 2);
        const spot = at(col + 1, ROW);
        if (!free(spot, 160)) continue;
        plan.boxes(SLATE.dark, [col, ROW - 1.18, end, ROW + 1.18]);
        plan.boxes(SLATE.mid, [col, ROW - 1.08, end, ROW + 1.08]);
        for (let k = 0; k < 4; k++) {
            const l = col + k * .5;
            if (hash(Math.round(l * 2), 1, 1921) > .08) {
                plan.boxes(k % 2 ? SLATE.light : SLATE.pale, [l + .03, ROW - 1.02, l + .47, ROW - .06]);
                plan.boxes(k % 2 ? SLATE.pale : SLATE.light, [l + .03, ROW + .06, l + .47, ROW + 1.02]);
            }
        }
        // Subtle dashed road centreline
        plan.boxes(INSUL.pale, [col + .35, ROW - .04, col + 1.15, ROW + .04]);
        // Inset flat cliff guardrail footings along top and bottom curb (clear of the north Colosseum fork at col 79..85 and text [65, 26])
        for (const side of [-1.26, 1.26]) {
            if (side < 0 && col >= 78 && col <= 85) continue;
            const post = at(col + 1, ROW + side);
            if (!free(post, 85) || !noText(post, 260)) continue;
            plan.boxes(SLATE.deep, [col + .12, ROW + side - .08, end - .12, ROW + side + .08]);
            plan.boxes(COPPER.mid, [col + .86, ROW + side - .13, col + 1.14, ROW + side + .13]);
        }
    }
    used.push([42, ROW - 1.4, 105, ROW + 1.4]);

    // Milepost stone markers along the bridge
    for (const col of [48, 60, 72, 92, 102]) {
        const spot = at(col, ROW + 1.65);
        if (!free(spot, 105) || !noText(spot, 280)) continue;
        plan.boxes(SLATE.deep, [col - .22, ROW + 1.45, col + .22, ROW + 1.85]);
        plan.boxes(SLATE.pale, [col - .16, ROW + 1.51, col + .16, ROW + 1.79]);
        plan.disc(COPPER.patina, [col, ROW + 1.65], 28);
        used.push([col - .3, ROW + 1.35, col + .3, ROW + 1.95]);
    }

    // North spur turnoff deck toward Colosseum portal [82, 17] (stopping clear of portal radius)
    for (let row = 18.8; row < 22.3; row += 1) {
        const end = Math.min(22.3, row + 1);
        if (!free(at(82.5, row + .5), 140)) continue;
        plan.boxes(SLATE.dark, [81.45, row, 83.55, end]);
        plan.boxes(SLATE.light, [81.55, row + .04, 83.45, end - .04]);
    }
    // Northward chevron inlaid at the junction
    const junc = at(82.5, 21.3), own = frame(junc, -Math.PI / 2);
    plan.add(COPPER.light, junc, 240, (path) => {
        for (const u of [-110, 20]) closed([own(u - 60, -135), own(u, -135), own(u + 75, 0), own(u, 135), own(u - 60, 135), own(u + 15, 0)])(path);
    });
    used.push([81.3, 18.7, 83.7, 22.5]);

    return {
        x: at(74, 23)[0], y: at(74, 23)[1], reach: 17500,
        covers: inBoxes(at, used),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Rod Array: geometric grid of copper grounding rods linked by inlaid copper bus strips. */
function rodArray(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const origin = at(47.5, 38.5);
    const cols = [42.5, 45.5, 48.5, 51.5], rows = [34.5, 37.5, 40.5, 43.5];

    // Grid copper bus strips on open floor
    for (const row of rows) for (let i = 0; i < cols.length - 1; i++) {
        const a = at(cols[i], row), b = at(cols[i + 1], row), mid: Spot = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (!free(mid, 120)) continue;
        plan.add(COPPER.dark, mid, 820, (path) => addLine(path, [a, b]), 36);
        plan.add(COPPER.light, mid, 820, (path) => addLine(path, [a, b]), 16);
    }
    for (const col of cols) for (let j = 0; j < rows.length - 1; j++) {
        const a = at(col, rows[j]), b = at(col, rows[j + 1]), mid: Spot = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (!free(mid, 120)) continue;
        plan.add(COPPER.dark, mid, 820, (path) => addLine(path, [a, b]), 36);
        plan.add(COPPER.light, mid, 820, (path) => addLine(path, [a, b]), 16);
    }

    // Grounding rod footings at every clear intersection
    for (const col of cols) for (const row of rows) {
        const spot = at(col, row);
        if (!free(spot, 200) || !noText(spot, 260)) continue;
        const n = Math.round(col * 10 + row);
        if (hash(n, 1, 1931) < .35) {
            plan.add(COPPER.patina, spot, 220, (path) => addPolygon(path, spot[0], spot[1], 8, .2, (i) => 170 + 36 * hash(n, i, 1932)));
        }
        roundPad(plan, spot, 155, COPPER.light, COPPER.patina, COPPER.dark);
        insulator(plan, spot, 64);
        discs.push({ x: spot[0], y: spot[1], r: 210 });
    }

    // Collector pier top on copper island [45, 37]
    const island = at(45, 37);
    top.add(COPPER.dark, island, 440, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 410));
    top.add(COPPER.mid, island, 350, (path) => addEllipse(path, island[0], island[1], 320, 320));
    top.add(COPPER.light, island, 320, (path) => {
        for (let k = 0; k < 8; k++) {
            const a = k * PI2 / 8;
            addLine(path, [[island[0] + 95 * Math.cos(a), island[1] + 95 * Math.sin(a)], [island[0] + 290 * Math.cos(a), island[1] + 290 * Math.sin(a)]]);
        }
    }, 20);
    top.add(COPPER.patina, island, 160, (path) => addEllipse(path, island[0], island[1], 130, 130));
    top.add(INSUL.pale, island, 80, (path) => addEllipse(path, island[0], island[1], 60, 60));

    return {
        x: origin[0], y: origin[1], reach: 5600,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Spire Tip: Ultra dead-end lightning arrester spire dais with radial collector fins and scorch star. */
function spireTip(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map);
    const center = at(75.5, 37.5), [cx, cy] = center;
    // Stepped octagonal arrester pad
    plan.add(BASIN.deep, center, 860, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 840));
    plan.add(BASIN.dark, center, 780, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 760));
    plan.add(BASIN.mid, center, 620, (path) => addPolygon(path, cx, cy, 8, Math.PI / 8, 600));
    // Radial copper arrester collector bars
    for (let k = 0; k < 8; k++) {
        const own = frame(center, k * PI2 / 8);
        plan.add(COPPER.mid, center, 820, quad(own, 190, -24, 720, 24));
        plan.add(COPPER.light, center, 780, quad(own, 230, -10, 680, 10));
    }
    // Central scorched strike ring & fractured fulgurite rays
    plan.add(BASIN.deep, center, 340, (path) => addEllipse(path, cx, cy, 310, 310));
    plan.add(COPPER.patina, center, 250, (path) => addEllipse(path, cx, cy, 230, 230), 22);
    for (let k = 0; k < 6; k++) {
        const a = k * PI2 / 6 + .3;
        plan.add(BASIN.pale, center, 360, (path) => addSplinter(path, [
            [cx + 60 * Math.cos(a), cy + 60 * Math.sin(a)],
            [cx + 185 * Math.cos(a + .14), cy + 185 * Math.sin(a + .14)],
            [cx + 310 * Math.cos(a - .06), cy + 310 * Math.sin(a - .06)],
        ], (t) => 12 * (1 - .8 * t)));
    }
    insulator(plan, center, 92);

    // Feeder cable leading in from the western neck
    const neckPts = bent(along([at(69.5, 38.5), at(72.4, 37.8), at(74.2, 37.5)], 90), 6).filter((p) => free([p.x, p.y], 80));
    if (neckPts.length > 2) {
        const coords: Spot[] = neckPts.map((p) => [p.x, p.y]);
        plan.add(CABLE.sheath, at(72, 38), 1800, (path) => addCurve(path, coords), 28);
        plan.add(COPPER.light, at(72, 38), 1800, (path) => addCurve(path, coords), 10);
    }

    return {
        x: cx, y: cy, reach: 3800,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 920 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Mast Forest: neat rows of copper tower footings and lattice mast tops across the southern basin. */
function mastForest(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];
    const cp = map.checkpoints[2];
    const clearOfCp = ([x, y]: Spot): boolean => Math.hypot(x - cp.x, y - cp.y) > 420;

    // Orderly rows of copper tower footings across the central basin (avoiding text [44, 95], water [46, 98], checkpoint [41, 96])
    const spots: readonly [number, number, number][] = [
        [41.4, 93.4, .03], [44.2, 93.0, -.02], [47.2, 93.2, .04], [50.0, 94.0, -.05],
        [47.4, 95.6, .02], [49.8, 96.8, -.04], [41.2, 98.8, .06], [43.8, 100.4, -.03],
        [37.4, 95.8, .08], [52.2, 89.2, -.08],
    ];
    for (const [col, row, angle] of spots) {
        const spot = at(col, row);
        if (!free(spot, 165) || !noText(spot, 310) || !clearOfCp(spot)) continue;
        towerFooting(plan, spot, 145, angle, true);
        discs.push({ x: spot[0], y: spot[1], r: 205 });
    }

    // Parallel feeder cables linking the northern row of tower bases
    const linePts = bent(along([at(41.4, 93.4), at(44.2, 93.0), at(47.2, 93.2), at(50.0, 94.0), at(52.2, 89.2)], 90), 8)
        .filter((p) => free([p.x, p.y], 85) && noText([p.x, p.y], 280));
    if (linePts.length > 2) {
        const coords: Spot[] = linePts.map((p) => [p.x, p.y]);
        plan.add(COPPER.dark, at(47, 93), 3600, (path) => addCurve(path, coords), 28);
        plan.add(COPPER.light, at(47, 93), 3600, (path) => addCurve(path, coords), 11);
    }

    // Lattice copper mast tops on islands [44, 97] and [39, 93]
    for (const [col, row, r] of [[44, 97, 360], [39, 93, 300]] as const) {
        const spot = at(col, row), own = frame(spot, .15);
        top.add(COPPER.dark, spot, r + 40, quad(own, -r, -r, r, r));
        top.add(COPPER.patina, spot, r, quad(own, -r * .82, -r * .82, r * .82, r * .82));
        top.add(COPPER.light, spot, r, (path) => {
            addLine(path, [own(-r * .78, -r * .78), own(r * .78, r * .78)]);
            addLine(path, [own(r * .78, -r * .78), own(-r * .78, r * .78)]);
        }, 30);
        top.add(COPPER.dark, spot, r, (path) => addEllipse(path, ...spot, r * .34, r * .34));
        top.add(INSUL.pale, spot, r, (path) => addEllipse(path, ...spot, r * .18, r * .18));
    }

    const [cx, cy] = at(44.5, 96);
    return {
        x: cx, y: cy, reach: 6800,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Capacitor Basin: cooling-pool copper coils, twin capacitor pads and heavy north-running busbars. */
function capacitorBasin(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), over = new Plan(at), top = new Plan(at), wall = onWalls(map);
    const free = onGround(map), noText = textGuard(map), discs: Disc[] = [];

    // Heavy twin copper busbars climbing north from the basin island/pool rim toward High Cliff (row 80 -> 68)
    for (const colOff of [-.55, .55]) {
        const pts = bent(along([at(53.4 + colOff, 79.8), at(53.9 + colOff, 75.5), at(54.1 + colOff, 71.2), at(53.5 + colOff, 67.5)], 90), 8)
            .filter((p) => free([p.x, p.y], 75) && noText([p.x, p.y], 260));
        if (pts.length < 3) continue;
        const coords: Spot[] = pts.map((p) => [p.x, p.y]);
        plan.add(BASIN.deep, at(54, 74), 3800, (path) => addCurve(path, coords), 54);
        plan.add(COPPER.dark, at(54, 74), 3800, (path) => addCurve(path, coords), 32);
        plan.add(COPPER.light, at(54, 74), 3800, (path) => addCurve(path, coords), 13);
        for (let i = 0; i < coords.length; i += 3) discs.push({ x: coords[i][0], y: coords[i][1], r: 140 });
    }
    // Cross-tie feeder bar connecting the west and east capacitor pads to the main busbars
    const tie = bent(along([at(50.6, 79.4), at(53.6, 79.0), at(56.8, 76.8)], 90), 6).filter((p) => free([p.x, p.y], 70) && noText([p.x, p.y], 260));
    if (tie.length >= 3) {
        const coords: Spot[] = tie.map((p) => [p.x, p.y]);
        plan.add(COPPER.dark, at(54, 78.5), 2200, (path) => addCurve(path, coords), 28);
        plan.add(COPPER.light, at(54, 78.5), 2200, (path) => addCurve(path, coords), 11);
    }

    // Capacitor bank pads around the basin (staying well clear of pool [56, 82], island [53, 81], checkpoint [55, 71] and text [58, 82])
    for (const [col, row, angle] of [[50.6, 79.4, .05], [52.2, 84.8, -.12], [56.8, 76.6, .08], [50.2, 82.8, .15]] as const) {
        const spot = at(col, row);
        if (!free(spot, 230) || !noText(spot, 300)) continue;
        const own = frame(spot, angle);
        plan.add(BASIN.deep, spot, 270, quad(own, -210, -145, 210, 145));
        plan.add(BASIN.mid, spot, 250, quad(own, -190, -125, 190, 125));
        // Twin flat capacitor cell plates + ceramic terminals
        for (const u of [-90, 90]) {
            plan.add(COPPER.patina, spot, 220, quad(own, u - 68, -96, u + 68, 96));
            plan.add(COPPER.light, spot, 200, quad(own, u - 48, -14, u + 48, 14));
            insulator(plan, own(u, -54), 28);
            insulator(plan, own(u, 54), 28);
        }
        discs.push({ x: spot[0], y: spot[1], r: 260 });
    }

    // Submerged flat cooling coil pipes inside pool [56, 82] (clearly inside water, well away from shore)
    const pool = at(56.5, 82.5);
    over.add("#2f556e", pool, 520, (path) => {
        for (const v of [-140, 0, 140]) addLine(path, [[pool[0] - 260, pool[1] + v], [pool[0] + 260, pool[1] + v]]);
    }, 36);
    over.add("#57829e", pool, 500, (path) => {
        for (const v of [-140, 0, 140]) addLine(path, [[pool[0] - 250, pool[1] + v], [pool[0] + 250, pool[1] + v]]);
    }, 16);

    // Twin cylindrical capacitor drums on island [53, 81]
    const island = at(53, 81);
    top.add(BASIN.deep, island, 440, (path) => addPolygon(path, island[0], island[1], 8, Math.PI / 8, 410));
    for (const dx of [-130, 130]) {
        const p: Spot = [island[0] + dx, island[1]];
        top.add(COPPER.dark, p, 145, (path) => addEllipse(path, ...p, 130, 130));
        top.add(COPPER.patina, p, 120, (path) => addEllipse(path, ...p, 102, 102));
        top.add(INSUL.pale, p, 60, (path) => addEllipse(path, ...p, 44, 44));
    }
    top.add(COPPER.light, island, 240, (path) => addLine(path, [[island[0] - 130, island[1]], [island[0] + 130, island[1]]]), 24);

    return {
        x: at(54, 79)[0], y: at(54, 79)[1], reach: 6800,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
        paintOver: (ctx, area) => over.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** High Cliff: high-voltage gantry sleepers, ceramic insulator rows and overhead busway markings. */
function highCliff(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), discs: Disc[] = [];

    // Twin north-south high-voltage bus rails linking the three gantry sleepers toward Boss Arena
    for (const colOff of [-.56, .56]) {
        const rail = bent(along([at(53.5 + colOff, 66.2), at(53.5 + colOff, 63.0), at(53.5 + colOff, 59.8)], 90), 4).filter((p) => free([p.x, p.y], 80));
        if (rail.length < 3) continue;
        const coords: Spot[] = rail.map((p) => [p.x, p.y]);
        plan.add(BASIN.deep, at(53.5, 63), 2400, (path) => addCurve(path, coords), 36);
        plan.add(COPPER.mid, at(53.5, 63), 2400, (path) => addCurve(path, coords), 14);
    }

    // Three flat high-voltage gantry frames stepping up the corridor into Boss Arena
    for (const row of [65.2, 62.8, 60.4]) {
        const mid = at(53.5, row);
        if (!free(mid, 240)) continue;
        const own = frame(mid, 0);
        plan.add(BASIN.deep, mid, 680, quad(own, -560, -74, 560, 74));
        plan.add(BASIN.mid, mid, 640, quad(own, -530, -56, 530, 56));
        plan.add(BASIN.light, mid, 600, (path) => {
            for (let u = -420; u <= 420; u += 140) addLine(path, [own(u, -44), own(u, 44)]);
        }, 12);
        for (const u of [-420, -140, 140, 420]) {
            const p = own(u, 0);
            if (free(p, 95)) insulator(plan, p, 46);
        }
        discs.push({ x: mid[0], y: mid[1], r: 540 });
    }

    // Parallel high-voltage floor bus lines connecting High Cliff toward Mast Base spur ([57, 65] -> [61, 64])
    const spur = bent(along([at(54.5, 65.2), at(57.8, 64.8), at(61.5, 64)], 90), 6).filter((p) => free([p.x, p.y], 85));
    if (spur.length > 2) {
        const coords: Spot[] = spur.map((p) => [p.x, p.y]);
        plan.add(BASIN.deep, at(58, 64.5), 2400, (path) => addCurve(path, coords), 46);
        plan.add(COPPER.light, at(58, 64.5), 2400, (path) => addCurve(path, coords), 14);
        for (let i = 0; i < coords.length; i += 2) discs.push({ x: coords[i][0], y: coords[i][1], r: 150 });
    }

    return {
        x: at(55, 63.5)[0], y: at(55, 63.5)[1], reach: 5400,
        covers: inDiscs(discs),
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Mast Base: Ultra dead-end colossal main mast anchor pad with radial gusset ribs and guy sockets. */
function mastBase(at: At): Landmark {
    const plan = new Plan(at), center = at(66.8, 63.5), [cx, cy] = center;
    // Giant hexagonal-and-round mast anchor foundation kept cleanly inside the copperfield pocket
    plan.add(COPPER.dark, center, 780, (path) => addPolygon(path, cx, cy, 6, 0, 760));
    plan.add(COPPER.patina, center, 690, (path) => addPolygon(path, cx, cy, 6, 0, 675));
    plan.add(COPPER.dark, center, 560, (path) => addEllipse(path, cx, cy, 535, 535));
    plan.add(COPPER.mid, center, 500, (path) => addEllipse(path, cx, cy, 485, 485));
    // Six structural gusset ribs and bolted guy-wire turnbuckle plates
    for (let k = 0; k < 6; k++) {
        const a = k * PI2 / 6, own = frame(center, a);
        plan.add(COPPER.light, center, 700, quad(own, 190, -30, 640, 30));
        plan.add(COPPER.dark, center, 700, quad(own, 210, -12, 615, 12));
        insulator(plan, own(585, 0), 44);
    }
    // Central main-mast socket plate
    plan.add(BASIN.deep, center, 250, (path) => addEllipse(path, cx, cy, 235, 235));
    plan.add(COPPER.light, center, 195, (path) => addEllipse(path, cx, cy, 180, 180), 16);
    plan.add(SLATE.pale, center, 115, (path) => addPolygon(path, cx, cy, 6, Math.PI / 6, 102));

    return {
        x: cx, y: cy, reach: 3400,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 840 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Dead Room: circular acoustic chamber with baffle wedges and the cracked copper broadcast disc, clear of text [31, 53]. */
function deadRoom(at: At): Landmark {
    const plan = new Plan(at), center = at(33.5, 55.5), [cx, cy] = center;
    // Circular acoustic silencing floor (radius 780 stays cleanly clear of story stone at [31.5, 53.5], dist ~1414)
    plan.add(BASIN.deep, center, 840, (path) => addEllipse(path, cx, cy, 820, 820));
    plan.add(BASIN.dark, center, 780, (path) => addEllipse(path, cx, cy, 760, 760));
    // Ring of flat matte acoustic baffle wedges around the rim
    plan.arch(BASIN.mid, [33.5, 55.5], 580, 745, parts(24, .035));
    plan.arch(BASIN.light, [33.5, 55.5], 505, 565, parts(12, .05));
    plan.add(BASIN.deep, center, 480, (path) => addEllipse(path, cx, cy, 460, 460));
    // Original Last Order copper master disc inlaid in the silent center, with 5 burnt cracks
    plan.add(COPPER.dark, center, 340, (path) => addEllipse(path, cx, cy, 325, 325));
    plan.add(COPPER.mid, center, 300, (path) => addEllipse(path, cx, cy, 290, 290));
    plan.add(COPPER.light, center, 230, (path) => {
        for (const r of [145, 205, 255]) addEllipse(path, cx, cy, r, r);
    }, 8);
    plan.add(BASIN.deep, center, 320, (path) => {
        for (let k = 0; k < 5; k++) {
            const a = .4 + k * PI2 / 5 + .18 * hash(k, 1, 1951);
            addLine(path, [
                [cx + 46 * Math.cos(a), cy + 46 * Math.sin(a)],
                [cx + 165 * Math.cos(a + .14), cy + 165 * Math.sin(a + .14)],
                [cx + 295 * Math.cos(a - .05), cy + 295 * Math.sin(a - .05)],
            ]);
        }
    }, 11);
    plan.add(BASIN.deep, center, 60, (path) => addEllipse(path, cx, cy, 48, 48));

    return {
        x: cx, y: cy, reach: 3400,
        covers: (px, py, reach) => Math.hypot(px - cx, py - cy) < 880 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
    };
}

/** Boss Arena: grand octagonal broadcast summit deck matching the Herald's 8-sided antenna dish. */
function broadcastSummit(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), top = new Plan(at), wall = onWalls(map);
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

    // Relay anchor towers on the two summit islands [48, 52] and [58, 52]
    for (const [col, row] of [[48, 52], [58, 52]] as const) {
        const spot = at(col, row);
        top.add(BASIN.deep, spot, 420, (path) => addPolygon(path, spot[0], spot[1], 8, Math.PI / 8, 360));
        top.add(COPPER.dark, spot, 320, (path) => addEllipse(path, spot[0], spot[1], 280, 280));
        top.add(COPPER.patina, spot, 220, (path) => addEllipse(path, spot[0], spot[1], 195, 195));
        top.add(INSUL.pale, spot, 100, (path) => addEllipse(path, spot[0], spot[1], 74, 74));
    }

    return {
        x, y, reach: R * 1.35,
        covers: (px, py, reach) => Math.hypot(px - x, py - y) < R * 1.03 + reach,
        paint: (ctx, area) => plan.paint(ctx, area),
        paintTop: (ctx, area) => wall(ctx, area, () => top.paint(ctx, area)),
    };
}

/** Main highland roads & buried cable markers connecting Stormheights districts. */
export function stormheightsWays(at: At, map: ZoneMap): Landmark {
    const plan = new Plan(at), free = onGround(map), noText = textGuard(map), tracks: Point[] = [];
    const routes: readonly (readonly Spot[])[] = [
        // West windridge spine: Wind Camp -> Windslope -> Relay Post
        [at(24, 68), at(22, 61), at(19.5, 55), at(18.5, 44), at(21, 35), at(24.5, 28)],
        // Southwest canyon: Wind Camp -> Wire Gorge
        [at(22.5, 76), at(19, 81.5), at(16.5, 85.5)],
        // North copper loop: Relay Post -> Rod Array -> Boss north approach
        [at(28, 30), at(33, 35), at(39, 37.5), at(44, 38), at(52, 38.5), at(56, 43), at(55.5, 49)],
        // South copper loop: Wind Camp -> Mast Forest -> Capacitor Basin
        [at(29, 73.5), at(36, 77.5), at(38, 84), at(37, 90), at(41, 93.5), at(48, 92.5), at(52.5, 87)],
        // West Boss alcove -> Dead Room
        [at(46, 55), at(41, 55), at(37, 55)],
    ];

    const inLandmark = inBoxes(at, [
        [41, 33.5, 53, 43.5], // Rod Array grid
        [13.5, 45, 22, 55],   // Windslope pads
        [20, 19, 30, 29],     // Relay Post plaza
        [39.5, 91.5, 51, 100],// Mast Forest rows
    ]);
    for (const [rIdx, route] of routes.entries()) {
        const line = bent(along(route, 110), 10);
        for (let i = 1; i < line.length - 1; i++) {
            const p = line[i], prev = line[i - 1], next = line[i + 1];
            const spot: Spot = [p.x, p.y];
            if (!free(spot, 130) || !noText(spot, 270) || inLandmark(p.x, p.y, 120)) continue;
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
    "Wire Gorge": (_, at, map) => wireGorge(at, map),
    "Windslope": (_, at, map) => windslope(at, map),
    "Relay Post": (_, at, map) => relayPost(at, map),
    "Cloudbridge": (_, at, map) => cloudbridge(at, map),
    "Rod Array": (_, at, map) => rodArray(at, map),
    "Spire Tip": (_, at, map) => spireTip(at, map),
    "Mast Forest": (_, at, map) => mastForest(at, map),
    "Capacitor Basin": (_, at, map) => capacitorBasin(at, map),
    "High Cliff": (_, at, map) => highCliff(at, map),
    "Mast Base": (_, at) => mastBase(at),
    "Dead Room": (_, at) => deadRoom(at),
    "Boss Arena": (_, at, map) => broadcastSummit(at, map),
};
