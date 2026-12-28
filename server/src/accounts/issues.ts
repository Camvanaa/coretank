import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
    ISSUE_TEXT_MAX,
    ISSUE_TEXT_MIN,
    isIssueKind,
    type IssueContext,
    type IssueKind,
} from "../../../shared/src/issue";
import { AccountError } from "./passwords";

export const ISSUE_WINDOW_MS = 10 * 60 * 1000;
export const ISSUE_ACCOUNT_LIMIT = 5;
export const ISSUE_IP_LIMIT = 10;
export const ISSUE_MAX_FILE_BYTES = 5 * 1024 * 1024;

const MEMORY_MAX_RECORDS = 5000;
const ID_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const CONTROL_KEEP_NEWLINE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g;
const CONTROL_ALL = /[\u0000-\u001F\u007F-\u009F]/g;

const CONTEXT_STRINGS = [
    ["version", 100],
    ["host", 100],
    ["mode", 100],
    ["loadout", 100],
    ["lang", 100],
    ["screen", 100],
    ["agent", 200],
] as const;
const CONTEXT_NUMBERS = ["level", "x", "y", "ping", "fps"] as const;
const CONTEXT_BOOLEANS = ["alive", "touch"] as const;

export interface IssueRecord {
    id: string;
    time: string;
    kind: IssueKind;
    text: string;
    context: IssueContext;
    account: string;
}

export interface IssueStoreOptions {
    now?: () => number;
    random?: (size: number) => Buffer;
    maxBytes?: number;
    warn?: (...args: unknown[]) => void;
}

export function issuesFile(db: string): string | null {
    if (!db || db === ":memory:") return null;
    const path = resolve(join(dirname(db), "issues.jsonl"));
    if (path === resolve(db)) {
        console.warn("Conflicting issues file path; persistence disabled");
        return null;
    }
    return path;
}

export function issueAccountDigest(owner: string): string {
    return createHash("sha256").update("coretank:issue:").update(owner).digest("hex").slice(0, 12);
}

function cleanContext(raw: unknown): IssueContext {
    if (raw === undefined) return {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AccountError("badRequest");
    const input = raw as Record<string, unknown>;
    const out: IssueContext = {};
    for (const [key, max] of CONTEXT_STRINGS) {
        if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
        const value = input[key];
        if (typeof value !== "string") continue;
        const clean = value.replace(CONTROL_ALL, "").trim();
        if (!clean) continue;
        const chars = [...clean];
        out[key] = chars.length > max ? chars.slice(0, max).join("") : clean;
    }
    for (const key of CONTEXT_NUMBERS) {
        if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
        const value = input[key];
        if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    }
    for (const key of CONTEXT_BOOLEANS) {
        if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
        const value = input[key];
        if (typeof value === "boolean") out[key] = value;
    }
    return out;
}

export class IssueStore {
    readonly records: IssueRecord[] = [];
    private readonly byAccount = new Map<string, number[]>();
    private readonly byIp = new Map<string, number[]>();
    private nextSweep = 0;
    private recentMs = -1;
    private readonly recentIds = new Set<string>();
    private queue: Promise<void> = Promise.resolve();
    private fullWarned = false;
    private readonly now: () => number;
    private readonly random: (size: number) => Buffer;
    private readonly maxBytes: number;
    private readonly warn: (...args: unknown[]) => void;

    constructor(readonly file: string | null, options: IssueStoreOptions = {}) {
        this.now = options.now ?? Date.now;
        this.random = options.random ?? randomBytes;
        this.maxBytes = options.maxBytes ?? ISSUE_MAX_FILE_BYTES;
        this.warn = options.warn ?? console.warn;
    }

    async submit(owner: string, body: Record<string, unknown>, ip: string): Promise<string> {
        const rawKind = body.kind;
        if (typeof rawKind !== "string" || !isIssueKind(rawKind)) throw new AccountError("badRequest");
        const rawText = body.text;
        if (typeof rawText !== "string") throw new AccountError("badRequest");
        const text = rawText.replace(CONTROL_KEEP_NEWLINE, "").trim();
        const length = [...text].length;
        if (length < ISSUE_TEXT_MIN || length > ISSUE_TEXT_MAX) throw new AccountError("badRequest");
        const context = cleanContext(body.context);

        const now = this.now();
        this.reserve(owner, ip, now);
        const record: IssueRecord = {
            id: this.nextId(now),
            time: new Date(now).toISOString(),
            kind: rawKind,
            text,
            context,
            account: issueAccountDigest(owner),
        };
        try {
            await this.appendRecord(record);
        } catch (error) {
            this.release(owner, ip, now);
            throw error;
        }
        return record.id;
    }

    private sweep(now: number): void {
        if (now < this.nextSweep) return;
        const cutoff = now - ISSUE_WINDOW_MS;
        for (const map of [this.byAccount, this.byIp]) {
            for (const [key, times] of map) {
                const kept = times.filter(time => time > cutoff);
                if (kept.length) map.set(key, kept);
                else map.delete(key);
            }
        }
        this.nextSweep = now + ISSUE_WINDOW_MS;
    }

    private reserve(owner: string, ip: string, now: number): void {
        this.sweep(now);
        const cutoff = now - ISSUE_WINDOW_MS;
        const accountTimes = (this.byAccount.get(owner) ?? []).filter(time => time > cutoff);
        const ipTimes = ip ? (this.byIp.get(ip) ?? []).filter(time => time > cutoff) : [];
        if (accountTimes.length >= ISSUE_ACCOUNT_LIMIT || (ip && ipTimes.length >= ISSUE_IP_LIMIT)) {
            if (accountTimes.length) this.byAccount.set(owner, accountTimes);
            else this.byAccount.delete(owner);
            if (ip) {
                if (ipTimes.length) this.byIp.set(ip, ipTimes);
                else this.byIp.delete(ip);
            }
            throw new AccountError("rateLimited");
        }
        accountTimes.push(now);
        this.byAccount.set(owner, accountTimes);
        if (ip) {
            ipTimes.push(now);
            this.byIp.set(ip, ipTimes);
        }
    }

    private release(owner: string, ip: string, timestamp: number): void {
        const drop = (map: Map<string, number[]>, key: string) => {
            const times = map.get(key);
            if (!times) return;
            const idx = times.lastIndexOf(timestamp);
            if (idx >= 0) times.splice(idx, 1);
            if (!times.length) map.delete(key);
        };
        drop(this.byAccount, owner);
        if (ip) drop(this.byIp, ip);
    }

    private nextId(now: number): string {
        const ms = Math.max(0, Math.floor(now));
        if (ms !== this.recentMs) {
            this.recentMs = ms;
            this.recentIds.clear();
        }
        const prefix = ms.toString(36).toUpperCase();
        for (let attempt = 0; attempt < 32; attempt++) {
            const bytes = this.random(2);
            const suffix = ID_CHARS[bytes[0] % ID_CHARS.length] + ID_CHARS[bytes[1] % ID_CHARS.length];
            const id = prefix + suffix;
            if (!this.recentIds.has(id)) {
                this.recentIds.add(id);
                return id;
            }
        }
        let seq = this.recentIds.size;
        for (;;) {
            const id = prefix + seq.toString(36).toUpperCase().padStart(2, "0");
            if (!this.recentIds.has(id)) {
                this.recentIds.add(id);
                return id;
            }
            seq++;
        }
    }

    private enqueue<T>(task: () => Promise<T>): Promise<T> {
        const result = this.queue.then(task);
        this.queue = result.then(() => undefined, () => undefined);
        return result;
    }

    private appendRecord(record: IssueRecord): Promise<void> {
        const file = this.file;
        if (!file) {
            this.records.push(record);
            if (this.records.length > MEMORY_MAX_RECORDS) this.records.shift();
            return Promise.resolve();
        }
        const line = `${JSON.stringify(record)}\n`;
        const lineBytes = Buffer.byteLength(line, "utf8");
        return this.enqueue(async () => {
            let size = 0;
            try {
                const info = await fs.stat(file);
                if (!info.isFile()) throw new Error("Not a regular file");
                size = info.size;
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                    this.warn(`[issues] Failed to stat ${file}:`, error);
                    throw new AccountError("unavailable");
                }
            }
            if (size >= this.maxBytes || size + lineBytes > this.maxBytes) {
                if (!this.fullWarned) {
                    this.fullWarned = true;
                    this.warn(`[issues] ${file} reached the ${this.maxBytes}-byte limit; rejecting new reports`);
                }
                throw new AccountError("unavailable");
            }
            try {
                await fs.mkdir(dirname(file), { recursive: true });
                await fs.appendFile(file, line, { encoding: "utf8", mode: 0o600 });
                this.fullWarned = false;
            } catch (error) {
                this.warn(`[issues] Failed to write ${file}:`, error);
                throw new AccountError("unavailable");
            }
        });
    }
}
