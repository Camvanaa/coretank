import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import type { ZoneCounts } from "../../../shared/src/expedition";
import { zonePort } from "./manager";

const INTERVAL_MS = 2000;
const TIMEOUT_MS = 1000;

/**
 * Asks every zone process for its player count in the background and returns a getter for the latest answers,
 * so /api/servers never waits for a zone. A zone that is down, hangs or is not the one expected has no count.
 */
export function watchZones(firstPort: number): () => ZoneCounts {
    const counts: ZoneCounts = {};
    async function ask(zone: keyof ZoneCounts, port: number) {
        let players: unknown;
        try {
            const response = await fetch(`http://127.0.0.1:${port}/api/servers`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
            const entries = await response.json() as { gamemode?: unknown; players?: unknown }[];
            players = entries.find(e => e.gamemode === `expedition/${zone}`)?.players;
        } catch { /* Not running or not answering. */ }
        if (typeof players === "number") counts[zone] = players;
        else delete counts[zone];
    }
    const askAll = () => EXPEDITION.enabled.forEach((zone, i) => void ask(zone, zonePort(zone, firstPort + i)));
    askAll();
    setInterval(askAll, INTERVAL_MS).unref();
    return () => counts;
}
