import { ColorId, NameFlags } from "../protocol/constants";
import type { ClientEntity } from "../protocol/state";

const PI2 = Math.PI * 2;
const HEX_STEP = PI2 / 6;

/** Final ~1.6s (at 25 TPS) shows a restrained flat countdown arc around the Dendro Core. */
export const DENDRO_CORE_NEAR_TICKS = 40;
/** Final ~0.6s adds a subtle inner ring cue (steady under reduced motion). */
export const DENDRO_CORE_HOT_TICKS = 15;

export function isDendroCoreEntity(e: Pick<ClientEntity, "name" | "nameFlags">): boolean {
    return e.name === "elem:core" && (e.nameFlags & NameFlags.hiddenName) !== 0;
}

export function isHostileDendroCore(color: number): boolean {
    return color === ColorId.EnemyTank;
}

function traceHex(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const a = i * HEX_STEP;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.closePath();
}

/**
 * Flat diep-style renderer for Dendro Cores (草原核).
 * Dual-coded for friendly vs hostile clarity (silhouette + palette) with a restrained
 * near-detonation rim arc in the final 1.6s. Never renders technical IDs or text.
 */
export function drawDendroCore(
    ctx: CanvasRenderingContext2D,
    radius: number,
    remainingTicks: number,
    borderWidth: number,
    color: number,
    nowMs: number,
    reducedMotion: boolean,
    worldAngle: number
): void {
    const r = Math.max(4, radius);
    const hostile = isHostileDendroCore(color);
    const strokeW = Math.max(2.2, Math.min(5, borderWidth > 0 ? borderWidth * 0.72 : r * 0.2));
    const nearDetonate = remainingTicks > 0 && remainingTicks <= DENDRO_CORE_NEAR_TICKS;
    const hot = remainingTicks > 0 && remainingTicks <= DENDRO_CORE_HOT_TICKS;

    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Under reduced motion keep the seed upright so it does not spin.
    if (reducedMotion && worldAngle) {
        ctx.rotate(-worldAngle);
    }

    // 1. Allegiance silhouette layer (friendly sky-cyan collar vs hostile crimson barbed collar)
    if (hostile) {
        const tipR = r + 6.5;
        const baseR = r - 1.5;
        ctx.fillStyle = "#f14e54";
        ctx.strokeStyle = "#591d22";
        ctx.lineWidth = strokeW * 0.75;
        for (let i = 0; i < 3; i++) {
            const a = i * (PI2 / 3);
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * tipR, Math.sin(a) * tipR);
            ctx.lineTo(Math.cos(a + 0.34) * baseR, Math.sin(a + 0.34) * baseR);
            ctx.lineTo(Math.cos(a - 0.34) * baseR, Math.sin(a - 0.34) * baseR);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(0, 0, r + 2.2, 0, PI2);
        ctx.strokeStyle = "#f14e54";
        ctx.lineWidth = 2.4;
        ctx.stroke();
    } else {
        ctx.beginPath();
        ctx.arc(0, 0, r + 2.6, 0, PI2);
        ctx.strokeStyle = "#00b2e1";
        ctx.lineWidth = 2.4;
        ctx.stroke();
    }

    // 2. Flat hexagonal core body
    traceHex(ctx, r);
    ctx.fillStyle = hostile ? "#6da632" : "#58d66b";
    ctx.strokeStyle = hostile ? "#4f1f24" : "#285a31";
    ctx.lineWidth = strokeW;
    ctx.fill();
    ctx.stroke();

    // 3. Inner allegiance mark (calm trefoil sprout for friendly vs sharp hazard diamond for hostile)
    const innerScale = hot
        ? (reducedMotion ? 1.14 : 1.04 + 0.14 * (0.5 + 0.5 * Math.sin(nowMs * 0.022)))
        : 1;
    const pipR = r * 0.42 * innerScale;
    if (hostile) {
        ctx.beginPath();
        ctx.moveTo(0, -pipR);
        ctx.lineTo(pipR * 0.85, 0);
        ctx.lineTo(0, pipR);
        ctx.lineTo(-pipR * 0.85, 0);
        ctx.closePath();
        ctx.fillStyle = hot ? "#ff4d4f" : "#f14e54";
        ctx.strokeStyle = "#591d22";
        ctx.lineWidth = 1.6;
        ctx.fill();
        ctx.stroke();
    } else {
        ctx.fillStyle = hot ? "#fff0a8" : "#d9ffbe";
        ctx.strokeStyle = "#285a31";
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 3; i++) {
            const a = i * (PI2 / 3) - Math.PI / 2;
            ctx.beginPath();
            ctx.arc(Math.cos(a) * (pipR * 0.52), Math.sin(a) * (pipR * 0.52), pipR * 0.44, 0, PI2);
            ctx.fill();
            ctx.stroke();
        }
    }

    // 4. Restrained flat near-detonation countdown rim (final 1.6s, upright at 12 o'clock)
    if (nearDetonate) {
        if (!reducedMotion && worldAngle) {
            ctx.rotate(-worldAngle);
        }
        const share = Math.max(0.04, Math.min(1, remainingTicks / DENDRO_CORE_NEAR_TICKS));
        const rimR = r + (hostile ? 8.2 : 6.4);
        const start = -Math.PI / 2;
        const prevAlpha = ctx.globalAlpha;

        ctx.globalAlpha = prevAlpha * 0.28;
        ctx.beginPath();
        ctx.arc(0, 0, rimR, 0, PI2);
        ctx.strokeStyle = "#1b2026";
        ctx.lineWidth = 2.4;
        ctx.stroke();

        ctx.globalAlpha = prevAlpha * (hot ? 0.95 : 0.82);
        ctx.beginPath();
        ctx.arc(0, 0, rimR, start, start + share * PI2);
        ctx.strokeStyle = hostile ? "#ff4d4f" : (hot ? "#f5b83d" : "#8be65c");
        ctx.lineWidth = 2.8;
        ctx.stroke();

        ctx.globalAlpha = prevAlpha;
    }

    ctx.restore();
}
