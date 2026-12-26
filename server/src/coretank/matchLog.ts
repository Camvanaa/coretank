/*
 * Append one JSONL line per zone visit to `<MATCH_LOG_DIR>/<UTC date>.jsonl`.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { CATALOG_HASH } from "../../../shared/src";
import { matchLogDir } from "../config";
import { warn } from "../util";
import type GameServer from "../Game";

export const MATCH_LOG_VERSION = 3;
/** Files from the last 30 UTC days (today included) are kept. */
export const MATCH_LOG_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const LOG_FILE_PATTERN = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** Fields shared by every line. */
export function matchLogHeader(game: GameServer, mode: string, nowMs: number): Record<string, unknown> {
    return { v: MATCH_LOG_VERSION, at: new Date(nowMs).toISOString(), mode, room: game.roomId || game.name, catalog: CATALOG_HASH };
}

/**
 * Appends JSONL lines to one file per UTC day and deletes files older than the retention window. Writes are
 * asynchronous and queued in order, so the game loop never waits for the disk.
 */
export class MatchLogWriter {
    private chain: Promise<void> = Promise.resolve();
    private prunedDay = "";
    private failed = false;
    public readonly retentionDays: number;
    private readonly clock: () => number;

    public constructor(
        public readonly dir: string,
        options: { retentionDays?: number; now?: () => number } = {}
    ) {
        this.retentionDays = options.retentionDays ?? MATCH_LOG_RETENTION_DAYS;
        this.clock = options.now ?? Date.now;
    }

    public static dayOf(ms: number): string {
        return new Date(ms).toISOString().slice(0, 10);
    }

    public now(): number {
        return this.clock();
    }

    public fileFor(day: string): string {
        return path.join(this.dir, `${day}.jsonl`);
    }

    public append(record: object): void {
        const nowMs = this.clock();
        const day = MatchLogWriter.dayOf(nowMs);
        const line = `${JSON.stringify(record)}\n`;
        const prune = day !== this.prunedDay;
        this.prunedDay = day;
        this.chain = this.chain
            .then(async () => {
                await fs.promises.mkdir(this.dir, { recursive: true });
                if (prune) await this.prune(nowMs);
                await fs.promises.appendFile(this.fileFor(day), line, "utf8");
            })
            .catch((err: unknown) => {
                if (this.failed) return;
                this.failed = true;
                warn(`Match log write to ${this.dir} failed (further errors are not reported):`, err);
            });
    }

    /** Delete `<date>.jsonl` files older than the retention window; returns the deleted file names. */
    public async prune(nowMs: number = this.clock()): Promise<string[]> {
        const oldestKept = MatchLogWriter.dayOf(nowMs - (this.retentionDays - 1) * DAY_MS);
        let names: string[];
        try {
            names = await fs.promises.readdir(this.dir);
        } catch {
            return [];
        }
        const deleted: string[] = [];
        for (const name of names) {
            const m = LOG_FILE_PATTERN.exec(name);
            if (!m || m[1] >= oldestKept) continue;
            await fs.promises.rm(path.join(this.dir, name), { force: true });
            deleted.push(name);
        }
        return deleted;
    }

    /** Resolves once every queued line is on disk. */
    public flush(): Promise<void> {
        return this.chain;
    }
}

let sharedWriter: MatchLogWriter | null | undefined;

/** The process-wide writer, or null when `MATCH_LOG_DIR` is unset (logging off). */
export function getMatchLogWriter(): MatchLogWriter | null {
    if (sharedWriter === undefined) sharedWriter = matchLogDir ? new MatchLogWriter(path.resolve(matchLogDir)) : null;
    return sharedWriter;
}

export function setMatchLogWriterForTest(writer: MatchLogWriter | null): void {
    sharedWriter = writer;
}
