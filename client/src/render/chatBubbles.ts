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

export function drawBubble(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, dpr: number): void {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, x, y);
    ctx.globalAlpha = 1;
    ctx.font = `700 16px ${CANVAS_FONT}`;
    let layout = layouts.get(text);
    if (!layout) {
        const measure = (s: string) => ctx.measureText(s).width;
        const lines = bubbleLines(text, measure);
        layout = { lines, width: Math.max(...lines.map(measure)) + 24 };
        if (layouts.size >= 64) layouts.clear();
        layouts.set(text, layout);
    }
    const { lines, width } = layout;
    const height = lines.length * 21 + 12;
    ctx.beginPath();
    ctx.roundRect(-width / 2, -height - 8, width, height, 10);
    ctx.fillStyle = "rgba(255,255,255,.95)";
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#384047";
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#263238";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lines.forEach((line, i) => ctx.fillText(line, 0, -height + 9 + i * 21));
    ctx.restore();
}
