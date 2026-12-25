import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { drawMobBody, mobBody, type BodyColors, type MobBody } from "./mobBodies";
import { PIT_SHOTS } from "./pitGear";
import { raceLane, type TrackSection } from "../../../shared/src/raceTrack";
import { zoneMap } from "../../../shared/src/zoneMap";

let net: MobBody | undefined;
const curves = new Map<string,TrackSection[]>();

/** Local world units, facing right. The server sends the final footprint and the fraction of time elapsed. */
export function drawPitWarning(ctx: CanvasRenderingContext2D, name: string, length: number, age: number, colors: BodyColors) {
    const [, , kind, width] = name.split(":"), w = Number(width);
    ctx.strokeStyle = ctx.fillStyle = "#f14e54";
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (kind === "blade") {
        const body = mobBody("harvester"), r = length / 1.12;
        ctx.scale(r,r);
        ctx.translate(-.7,0);
        drawMobBody(ctx, { ...body, parts: body.parts.slice(-2) }, 5/r, colors);
    } else if (kind === "shadow") {
        const step = EXPEDITION.wraith.speed;
        ctx.globalAlpha = .85;
        ctx.fillRect(Math.max(0,length*age-step),-w/2,Math.min(step,length),w);
    } else if (kind === "bash" || kind === "sector") {
        const half = kind === "sector" ? w * Math.PI / 180 : EXPEDITION.superSkills.shieldBearer.half;
        ctx.moveTo(0,0);
        ctx.arc(0,0,length,-half,half);
        ctx.closePath();
        ctx.globalAlpha = .85;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0,0);
        ctx.arc(0,0,length*age,-half,half);
        ctx.globalAlpha = .28;
        ctx.fill();
    } else if (kind === "curve") {
        const x = w, y = Number(name.split(":")[4]);
        if (!Number.isFinite(x+y)) return;
        let path = curves.get(name);
        if (!path) {
            path = raceLane(zoneMap("colosseum"),{x,y});
            if (curves.size>=32) curves.clear();
            curves.set(name,path);
        }
        if (!path.length) return;
        const strip = (points: TrackSection[],last: number) => {
            ctx.beginPath();
            ctx.moveTo(points[0].inner.x-x,points[0].inner.y-y);
            for (let i=1;i<=last;i++) ctx.lineTo(points[i].inner.x-x,points[i].inner.y-y);
            for (let i=last;i>=0;i--) ctx.lineTo(points[i].outer.x-x,points[i].outer.y-y);
            ctx.closePath();
        };
        strip(path,path.length-1);
        ctx.globalAlpha = .85;
        ctx.stroke();
        strip(path,Math.round((path.length-1)*Math.min(1,Math.max(0,age))));
        ctx.globalAlpha = .28;
        ctx.fill();
    } else if (kind === "band") {
        const inner = length*w/100;
        const band = (outer: number) => {
            ctx.beginPath();
            ctx.arc(0,0,outer,0,2*Math.PI);
            if (inner) {
                ctx.moveTo(inner,0);
                ctx.arc(0,0,inner,0,2*Math.PI,true);
            }
        };
        band(length);
        ctx.globalAlpha = .85;
        ctx.stroke();
        band(inner+(length-inner)*age);
        ctx.globalAlpha = .28;
        ctx.fill("evenodd");
    } else if (kind === "wave") {
        const half = EXPEDITION.superSkills.waveGap / 2, preview = width === "warn";
        for (const a of [0, Math.PI]) {
            ctx.lineWidth = preview ? 3 : 8;
            ctx.strokeStyle = "#f14e54";
            ctx.beginPath();
            ctx.arc(0,0,preview ? length : length*age,a+half,a+Math.PI-half);
            ctx.stroke();
            if (preview) {
                // The Guardian previews two waves at the same radius. Keep the first pair visible under the second ring.
                ctx.lineWidth = 8;
                ctx.strokeStyle = "#7eef6d";
                ctx.beginPath();
                ctx.arc(0,0,length,a-half,a+half);
                ctx.stroke();
            }
        }
    } else if (kind === "net") {
        const { lasts, spread } = EXPEDITION.retiarius;
        const r = length * (.4 + .6 * Math.min(1, age * lasts / spread));
        ctx.scale(r,r);
        ctx.globalAlpha = .8;
        drawMobBody(ctx, net ??= PIT_SHOTS.net(), 5/r, colors);
    } else if (kind === "follow" || kind === "aim") {
        ctx.lineWidth = kind === "aim" ? 5 : 2;
        ctx.globalAlpha = kind === "aim" ? .85 : .45;
        ctx.moveTo(0,0);
        ctx.lineTo(length,0);
        ctx.stroke();
    } else if (kind === "beat" || kind === "ring" || kind === "call") {
        ctx.globalAlpha = kind === "beat" ? .5 : .55;
        if (kind === "beat") ctx.strokeStyle = "#d19a3f";
        ctx.arc(0,0,kind === "beat" ? length*age : length,0,2*Math.PI);
        ctx.stroke();
    } else if (kind === "spear") {
        ctx.fillStyle = "#ffffff";
        ctx.globalAlpha = .35;
        ctx.fillRect(0,-w/2,length,w);
        const tip = length*(1-age);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#d3d8de";
        ctx.strokeStyle = "#80878f";
        ctx.moveTo(tip,0);
        ctx.lineTo(tip-w,-w*.36);
        ctx.lineTo(tip-w,w*.36);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    } else {
        // An afterimage of a Wraith
        if (width === "echo") ctx.strokeStyle = ctx.fillStyle = "#a06bff";
        if (kind === "circle") ctx.arc(0,0,length,0,2*Math.PI);
        else if (kind === "dash") ctx.roundRect(-w/2,-w/2,length+w,w,w/2);
        else if (kind === "lane") ctx.rect(0,-w/2,length,w);
        else return;
        ctx.globalAlpha = .85;
        ctx.stroke();
        ctx.globalAlpha = .28;
        if (kind === "circle") {
            ctx.beginPath();
            ctx.arc(0,0,length*age,0,2*Math.PI);
            ctx.fill();
        } else {
            ctx.clip();
            const cap = kind === "dash" ? w/2 : 0;
            ctx.fillRect(-cap,-w/2,(length+2*cap)*age,w);
        }
    }
}
