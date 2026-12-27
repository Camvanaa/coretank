import { fork, type ChildProcess } from "node:child_process";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { PYRAMID_SHUFFLE } from "../../../shared/src/expedition";
import type { RoomChat } from "../coretank/chat";

const MAX_CHAT_BYTES = 1024;
export const HOUR_MS = PYRAMID_SHUFFLE.periodMs;
export const CRASH_RESTART_DELAY_MS = 1000;
export const SHUFFLE_RESTART_DELAY_MS = 50;

export interface PyramidShuffleMessage {
    readonly type: "pyramid_shuffled";
    readonly nextSeed: number;
}

export function isPyramidShuffleMessage(msg: unknown): msg is PyramidShuffleMessage {
    return typeof msg === "object" && msg !== null &&
        (msg as { type?: unknown }).type === "pyramid_shuffled" &&
        typeof (msg as { nextSeed?: unknown }).nextSeed === "number" &&
        Number.isSafeInteger((msg as { nextSeed?: unknown }).nextSeed);
}

/** Pyramid layout seed for `now`, clamped above `minSeed` so an hourly restart never reuses the old seed across clock jitter. */
export function pyramidSeed(now: number, minSeed = 0): number {
    return Math.max(Math.floor(now / HOUR_MS), Number.isFinite(minSeed) ? Math.max(0, Math.trunc(minSeed)) : 0);
}

/** Delay before relaunching a zone child process: quick after a planned pyramid shuffle, 1s after an unexpected exit. */
export function restartDelayMs(shuffledNextSeed: number | undefined, code: number | null, now: number): number {
    if (shuffledNextSeed !== undefined && code === 0) {
        const waitForHour = shuffledNextSeed * HOUR_MS - now;
        return Math.max(SHUFFLE_RESTART_DELAY_MS, waitForHour > 0 ? Math.min(waitForHour, CRASH_RESTART_DELAY_MS) : 0);
    }
    return CRASH_RESTART_DELAY_MS;
}

type Pipe = { connected: boolean; send?: (line: string, done: (error: Error | null) => void) => boolean };
const busy = new WeakSet<Pipe>();

/** Drop chat during a disconnect or while the IPC channel is backed up. */
function send(pipe: Pipe, line: string) {
    if (!pipe.connected || !pipe.send || busy.has(pipe)) return;
    let paused = false;
    try {
        paused = !pipe.send(line, () => { if (paused) busy.delete(pipe); });
        if (paused) busy.add(pipe);
    } catch { /* The process exited between the check and the send. */ }
}

export function connectSquadChat(zone: string, chat: RoomChat, parent = process) {
    if (!parent.send || EXPEDITION.solo.includes(zone)) return;
    chat.relaySquad = line => send(parent, line);
    parent.on("message", line => { if (typeof line === "string") chat.receiveSquad(line); });
}

/** Only co-op processes can send or receive. The manager never decodes a chat line. */
export function forwardSquadChat(children: ReadonlyMap<ChildProcess, string>, source: ChildProcess, line: unknown) {
    const from = children.get(source);
    if (!from || EXPEDITION.solo.includes(from) || typeof line !== "string" || Buffer.byteLength(line) > MAX_CHAT_BYTES) return;
    for (const [child, zone] of children) {
        if (child !== source && !EXPEDITION.solo.includes(zone)) send(child, line);
    }
}

/** PORT_<ZONE> overrides the port that follows from the zone's place in the list. */
export function zonePort(zone: string, port: number): number {
    return Number(process.env[`PORT_${zone.toUpperCase()}`] || port);
}

export function supervise() {
    let stopping = false;
    let pyramidMinSeed = 0;
    const children = new Map<ChildProcess, string>();
    const stop = () => {
        stopping = true;
        for (const child of children.keys()) child.kill();
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
    function launch(zone: string, index: number) {
        if (stopping) return;
        const port = String(zonePort(zone, Number(process.env.PORT || 18301) + index));
        const env: NodeJS.ProcessEnv = { ...process.env, PORT: port };
        if (zone === "pyramid" && pyramidMinSeed > 0) env.PYRAMID_MIN_SEED = String(pyramidMinSeed);
        const child = fork(process.argv[1], ["--zone", zone], { env });
        let shuffledNextSeed: number | undefined;
        console.log(`${zone} pid=${child.pid}`);
        children.set(child, zone);
        child.on("message", msg => {
            if (stopping) return;
            if (zone === "pyramid" && isPyramidShuffleMessage(msg)) {
                shuffledNextSeed = msg.nextSeed;
                pyramidMinSeed = Math.max(pyramidMinSeed, msg.nextSeed);
                return;
            }
            forwardSquadChat(children, child, msg);
        });
        child.on("error", console.error);
        child.once("close", (code) => {
            children.delete(child);
            if (stopping) return;
            const delay = restartDelayMs(shuffledNextSeed, code, Date.now());
            console.log(`${zone} restarting`);
            setTimeout(() => launch(zone, index), delay);
        });
    }
    EXPEDITION.enabled.forEach(launch);
}
