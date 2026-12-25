import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { drawMobBody, type BodyColors, type MobBody } from "./mobBodies";
import { PIT_SHOTS } from "./pitGear";

let net: MobBody | undefined;

/** Local world units, facing right. The server sends the final footprint and the fraction of time elapsed. */
export function drawPitWarning(ctx: CanvasRenderingContext2D, name: string, length: number, age: number, colors: BodyColors) {
    const [, , kind, width] = name.split(":"), w = Number(width);
    ctx.strokeStyle = ctx.fillStyle = "#f14e54";
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (kind === "net") {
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
