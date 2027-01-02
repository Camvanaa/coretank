import { PROGRAM_GROUNDS, SERVER_TPS, programGround, type ProgramGround, type ProgramLook } from "../../../shared/src";
import { addPolygon } from "./groundShapes";
import { drawMobBody, type MobSprites } from "./mobBodies";
import { box, discs, part, shape, type BodyColors, type MobBody } from "./mobParts";
import { PROGRAM_BORDER, programShot } from "./programShots";
import { CANVAS_FONT } from "./textCache";

const TURN = Math.PI * 2;
const WHITE = 0xfffdf2, GOLD = 0xffda54, INK = 0x332c46, VIOLET = 0x9b5de5, ICE = 0x7be0f2;
const enemyDash = [19, 22], solid: number[] = [];
const clockFont = `700 16px ${CANVAS_FONT}`;
const bombTicks = 170, gigaBombTicks = 260;
const seconds = Array.from({ length: 1 + Math.ceil(gigaBombTicks * 10 / SERVER_TPS) }, (_, i) => (i / 10).toFixed(1));

interface Mark {
    color: number;
    ink?: number;
    symbol?: (p: Path2D) => void;
    cloud?: boolean;
    shot?: ProgramLook;
    fuse?: number;
    direction?: number;
    core?: number;
    badge?: MobBody & { readonly key: string };
}

function arrows(direction: number): (p: Path2D) => void {
    return p => {
        for (let i = 0; i < 4; i++) {
            const c = Math.cos(i * TURN / 4), s = Math.sin(i * TURN / 4);
            const point = .52 + .34 * direction, base = .52 - .22 * direction;
            p.moveTo(c * point, s * point);
            p.lineTo(c * base - s * .28, s * base + c * .28);
            p.lineTo(c * base + s * .28, s * base - c * .28);
            p.closePath();
        }
    };
}

const bolt = shape([[.06, -.78], [-.55, .1], [-.12, .1], [-.28, .81], [.59, -.19], [.13, -.19], [.38, -.78]]);
const fallback: Mark = { color: 0x626b85, symbol: p => addPolygon(p, 0, 0, 4, 0, .63) };
const marks: Partial<Record<ProgramGround, Mark>> = {
    return: { color: VIOLET, symbol: p => {
        p.arc(0, 0, .65, -1.92, 2.68);
        p.arc(0, 0, .34, 2.68, -1.92, true);
        p.closePath();
        shape([[-.72, -.41], [-.06, -.87], [-.06, -.04]])(p);
    } },
    displacement: { color: 0x7765e3, symbol: arrows(1) },
    vigour: { color: 0x36b865, symbol: p => { p.rect(-.68, -.21, 1.36, .42); p.rect(-.21, -.68, .42, 1.36); } },
    portal: { color: INK, ink: 0xd4a4ff, symbol: p => {
        p.moveTo(-.84, 0); p.quadraticCurveTo(0, -.99, .84, 0); p.quadraticCurveTo(0, .99, -.84, 0);
        p.moveTo(.19, 0); p.ellipse(0, 0, .19, .41, 0, 0, TURN, true);
    } },
    transmogrify: { color: VIOLET, ink: GOLD, symbol: box(-.48, -.48, .96, .96, .06) },
    metamorphosis: { color: VIOLET, symbol: p => {
        discs([-.32, -.22, .35])(p); addPolygon(p, .3, .24, 3, -Math.PI / 2, .5);
    } },
    polymorph: { color: 0x6945bf, ink: GOLD, symbol: p => {
        p.rect(-.28, -.72, .56, .56); p.rect(-.66, .03, .56, .56); p.rect(.1, .03, .56, .56);
    } },
    fervour: { color: 0xd94148, ink: GOLD, symbol: shape([[-.74, -.43], [0, -.07], [.74, -.43], [.51, .06], [.33, .58], [0, .18], [-.33, .58], [-.51, .06]]) },
    shielding: { color: 0x4389dc, symbol: shape([[0, -.73], [.58, -.48], [.48, .24], [0, .76], [-.48, .24], [-.58, -.48]]) },
    stillness: { color: 0x3087aa, ink: ICE, symbol: p => addPolygon(p, 0, 0, 12, 0, i => i % 2 ? .28 : .84) },
    thunder: { color: VIOLET, ink: GOLD, symbol: bolt },
    buoyancy: { color: 0x33b497, symbol: p => {
        for (let y = -.68; y < 0; y += .56) {
            shape([[-.59, y + .36], [0, y], [.59, y + .36], [.59, y + .69], [0, y + .34], [-.59, y + .69]])(p);
        }
    } },
    gravity: { color: INK, ink: 0xbe94ff, symbol: p => {
        discs([0, 0, .24], [.6, -.27, .18])(p);
        p.moveTo(.68, 0); p.arc(0, 0, .68, 0, 4.9); p.arc(0, 0, .5, 4.9, 0, true); p.closePath();
    } },
    projectilethunder: { color: 0x60409d, ink: GOLD, symbol: p => { bolt(p); discs([-.49, -.46, .19], [.5, .42, .19])(p); } },
    projectilecube: { color: 0x60409d, ink: GOLD, symbol: p => { discs([-.44, -.22, .28])(p); p.rect(.01, -.13, .63, .63); } },
    vacuum: { color: 0x408580, symbol: arrows(-1) },
    glitter: { color: 0xde9128, symbol: p => {
        addPolygon(p, -.22, .09, 8, 0, i => i % 2 ? .22 : .66);
        addPolygon(p, .42, -.39, 8, 0, i => i % 2 ? .13 : .33);
    } },
    rain: { color: 0x2574e0, cloud: true },
    oil: { color: 0x504438, cloud: true, ink: GOLD, symbol: p => {
        p.moveTo(0, -.68); p.quadraticCurveTo(.6, .09, 0, .11); p.quadraticCurveTo(-.6, .09, 0, -.68);
    } },
    poison: { color: 0x9c56be, cloud: true, symbol: discs([-.25, -.23, .15], [.25, -.23, .15]) },
    acid: { color: 0x7fbf37, cloud: true, ink: INK, symbol: shape([[-.49, -.64], [.45, -.64], [.08, -.24], [.34, .07], [-.48, .07], [-.14, -.24]]) },
    storm: { color: 0x645397, cloud: true, ink: GOLD, symbol: bolt },
    holybomb: { color: GOLD, shot: "holybomb", fuse: bombTicks },
    gigaholybomb: { color: 0xffad36, shot: "gigaholybomb", fuse: gigaBombTicks },
    earthquake: { color: 0xd9a438, ink: 0x634133, symbol: shape([[-.49, -.76], [.03, -.29], [-.36, .05], [.25, .81], [.17, .2], [.52, -.18]]) },
    meteor: { color: 0xe6553a, shot: "meteor" },
    worms: { color: 0xb9784b, shot: "bigworm" },
    gigablackhole: { color: INK, shot: "gigablackhole", direction: -1, core: 280 / 700 },
    gigawhitehole: { color: WHITE, shot: "gigawhitehole", direction: 1, core: 280 / 700 },
    omegablackhole: { color: INK, shot: "omegablackhole", direction: -1, core: 560 / 1000 },
    omegawhitehole: { color: WHITE, shot: "omegawhitehole", direction: 1, core: 560 / 1000 },
};
const byName = new Map(PROGRAM_GROUNDS.map(kind => [programGround(kind), marks[kind] ?? fallback]));

function cloud(p: Path2D): void {
    p.moveTo(-.62, .23);
    p.bezierCurveTo(-1.33, .23, -1.28, -.65, -.63, -.62);
    p.bezierCurveTo(-.48, -1.32, .51, -1.26, .61, -.59);
    p.bezierCurveTo(1.27, -.66, 1.32, .23, .62, .23);
    p.closePath();
}

function badge(mark: Mark, key: string): MobBody & { readonly key: string } {
    if (!mark.badge) {
        const parts = [part(mark.color, mark.cloud ? cloud : discs([0, 0, 1]))];
        if (mark.symbol) parts.push(part(mark.ink ?? WHITE, mark.symbol, { outline: "none" }));
        mark.badge = { key, parts, reach: 1.28 };
    }
    return mark.badge;
}

function drawWell(ctx: CanvasRenderingContext2D, r: number, direction: number, core: number, time: number): void {
    ctx.save();
    ctx.strokeStyle = direction > 0 ? "#faffff" : "#49356b";
    ctx.lineWidth = 5;
    ctx.globalAlpha = .58;
    ctx.beginPath();
    ctx.arc(0, 0, r * core, 0, TURN);
    ctx.stroke();
    const start = r * (.72 - direction * .12), end = r * (.72 + direction * .12);
    ctx.rotate(direction * time * .00036);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        ctx.moveTo(start, -.16 * r);
        ctx.quadraticCurveTo(start, .04 * r, end, .04 * r);
        ctx.lineTo(end - direction * .06 * r, -.012 * r);
        ctx.moveTo(end, .04 * r);
        ctx.lineTo(end - direction * .06 * r, .092 * r);
        ctx.rotate(TURN / 6);
    }
    ctx.stroke();
    ctx.restore();
}

function drawFuse(ctx: CanvasRenderingContext2D, ticks: number, age: number, scale: number, calm: boolean): void {
    const duration = ticks * 1000 / SERVER_TPS;
    const left = Math.max(0, duration - age);
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 70, 0, TURN);
    ctx.lineWidth = 9;
    ctx.strokeStyle = "#6d4225";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 70, -TURN / 4, -TURN / 4 + TURN * (calm ? 1 : left / duration));
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#ffe869";
    ctx.stroke();
    ctx.translate(0, 76);
    ctx.scale(1 / scale, 1 / scale);
    ctx.font = clockFont;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 16 * .12;
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#fff";
    const label = seconds[Math.ceil(left / 100)];
    ctx.strokeText(label, 0, 11);
    ctx.fillText(label, 0, 11);
    ctx.restore();
}

/** Centred in world units, after clipping the actual footprint against walls. */
export function drawProgramGround(ctx: CanvasRenderingContext2D, name: string, radius: number, team: number, friendly: boolean,
    colors: BodyColors, now: number, createdAt: number, scale: number, calm: boolean,
    sprites?: MobSprites, paint?: string, pixelScale = scale): void {
    const mark = byName.get(name) ?? fallback;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TURN);
    ctx.globalAlpha = .065;
    ctx.fillStyle = colors.fill(mark.color);
    ctx.fill();
    ctx.globalAlpha = .87;
    ctx.lineWidth = 6;
    ctx.strokeStyle = colors.outline(team, "shade");
    ctx.stroke();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = colors.fill(team);
    ctx.stroke();
    if (!friendly) {
        ctx.setLineDash(enemyDash);
        ctx.strokeStyle = "#fff4ce";
        ctx.stroke();
        ctx.setLineDash(solid);
    }
    const time = calm ? 0 : now;
    if (mark.direction && mark.core) drawWell(ctx, radius, mark.direction, mark.core, time);
    if (mark.fuse) drawFuse(ctx, mark.fuse, now - createdAt, scale, calm);
    const unit = Math.min(42, .62 * radius);
    ctx.scale(unit, unit);
    if (mark.cloud) {
        ctx.beginPath();
        for (let i = 0; i < 3; i++) {
            const x = (i - 1) * .61;
            const y = .42 + (time * .00062 + i * .17) % .46;
            ctx.moveTo(x, y);
            ctx.lineTo(x - .1, y + .23);
        }
        ctx.strokeStyle = colors.fill(mark.color);
        ctx.lineWidth = .15;
        ctx.stroke();
    }
    if (mark.shot === "meteor" || mark.shot === "bigworm") ctx.rotate(TURN / 8);
    const icon = mark.shot ? programShot(mark.shot)(team) : badge(mark, mark === fallback ? "ground:fallback" : name);
    if (sprites && paint) sprites.draw(ctx, icon, unit * pixelScale, PROGRAM_BORDER, paint, colors);
    else drawMobBody(ctx, icon, PROGRAM_BORDER, colors);
}
