import { fork, type ChildProcess } from "node:child_process";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import type { RoomChat } from "../coretank/chat";

const MAX_CHAT_BYTES = 1024;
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
    parent.on("message", line => chat.receiveSquad(line));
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
        const child = fork(process.argv[1], ["--zone", zone], {env: {...process.env, PORT: port}});
        console.log(`${zone} pid=${child.pid}`);
        children.set(child, zone);
        child.on("message", line => { if (!stopping) forwardSquadChat(children, child, line); });
        child.on("error", console.error);
        child.once("close", () => {
            children.delete(child);
            if (stopping) return;
            console.log(`${zone} restarting`);
            setTimeout(() => launch(zone, index), 1000);
        });
    }
    EXPEDITION.enabled.forEach(launch);
}
