import { chatText } from "../i18n/chat";
import { blockedNames } from "../ui/arena/chatBlocks";
import type { WorldState } from "../protocol/state";
import { CANVAS_FONT } from "./textCache";

export function bubbleLines(text: string, width: (s: string) => number, limit = 256): string[] {
    const lines: string[] = [];
    let line = "";
    for (const ch of text) {
        if (line && width(line + ch) > limit) {
            if (lines.length === 2) {
                const chars = Array.from(line);
                while (chars.length && width(chars.join("") + "…") > limit) chars.pop();
                return [...lines, chars.join("") + "…"];
            }
            lines.push(line);
            line = "";
        }
        line += ch;
    }
    if (line) lines.push(line);
    return lines;
}

export function activeBubbles(messages: WorldState["chatMessages"], now: number): Map<number, string> {
    const bubbles = new Map<number, string>();
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (now - msg.receivedAtMs >= 4000) break;
        if (msg.anchor && !blockedNames.has(msg.name) && !bubbles.has(msg.anchor)) bubbles.set(msg.anchor, chatText(msg));
    }
    return bubbles;
}

const layouts = new Map<string, { lines: string[]; width: number }>();

/** Draw a single continuous speech-balloon outline with a downward pointer tail toward the tank. */
function traceBalloonPath(
    ctx: CanvasRenderingContext2D,
    left: number,
    top: number,
    width: number,
    height: number,
    radius: number,
    tailW: number,
    tailH: number
): void {
    const right = left + width;
    const bottom = top + height;
    const r = Math.min(radius, width * 0.5, height * 0.5);
    const halfTail = Math.min(tailW * 0.5, Math.max(0, width * 0.5 - r - 2));

    ctx.beginPath();
    ctx.moveTo(left + r, top);
    ctx.lineTo(right - r, top);
    ctx.quadraticCurveTo(right, top, right, top + r);
    ctx.lineTo(right, bottom - r);
    ctx.quadraticCurveTo(right, bottom, right - r, bottom);
    ctx.lineTo(halfTail, bottom);
    ctx.lineTo(0, bottom + tailH);
    ctx.lineTo(-halfTail, bottom);
    ctx.lineTo(left + r, bottom);
    ctx.quadraticCurveTo(left, bottom, left, bottom - r);
    ctx.lineTo(left, top + r);
    ctx.quadraticCurveTo(left, top, left + r, top);
    ctx.closePath();
}

export function drawBubble(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, dpr: number): void {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, x, y);
    ctx.globalAlpha = 1;
    ctx.font = `700 15px ${CANVAS_FONT}`;
    let layout = layouts.get(text);
    if (!layout) {
        const measure = (s: string) => ctx.measureText(s).width;
        const lines = bubbleLines(text, measure);
        layout = { lines, width: Math.max(44, Math.max(...lines.map(measure)) + 24) };
        if (layouts.size >= 64) layouts.clear();
        layouts.set(text, layout);
    }
    const { lines, width } = layout;
    const lineHeight = 20;
    const height = lines.length * lineHeight + 12;
    const tailH = 8;
    const tailW = 14;
    const top = -height - tailH - 4;

    ctx.shadowColor = "rgba(0, 0, 0, 0.22)";
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;

    traceBalloonPath(ctx, -width / 2, top, width, height, 10, tailW, tailH);
    ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
    ctx.fill();

    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    ctx.lineWidth = 2.4;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#384047";
    ctx.stroke();

    ctx.fillStyle = "#22282e";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const firstY = top + 6 + lineHeight * 0.5;
    lines.forEach((line, i) => ctx.fillText(line, 0, firstY + i * lineHeight));
    ctx.restore();
}
