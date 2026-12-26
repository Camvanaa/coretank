import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { RELEASED } from "../../../../shared/src/catalog/released";
import { TUNE_FACTOR, TUNE_LOG, tuneField, type TuneChange, type Tuning, type TuningState } from "../../../../shared/src/catalog/tuning";
import { retune, usableTuning, writtenWeapon, type WeaponId } from "../../../../shared/src/catalog/weapons";

export const TUNE_RATE = 20;
const MERGE_MS = 3000;
const HISTORY = "tuning-history.jsonl";
type Value = TuneChange["values"][number];
type Publish = (state: TuningState, changed: readonly WeaponId[]) => void;

export function tuningFile(db: string, file?: string): string | null {
    if (!db || db === ":memory:") return null;
    const path = resolve(file || join(dirname(db), "tuning.json"));
    const history = join(dirname(path), HISTORY);
    if ([path, `${path}.tmp`, `${path}.bad`, history].includes(resolve(db)) || path === history) {
        console.warn("Conflicting tuning file paths; persistence disabled");
        return null;
    }
    return path;
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const timestamp = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const factor = (value: unknown): value is number => typeof value === "number" && value >= TUNE_FACTOR.min && value <= TUNE_FACTOR.max;
const allowed = (kind: WeaponId, key: string) => {
    const def = writtenWeapon(kind);
    return !!def && !!tuneField(key)?.read(def, 7);
};

function cleanLog(input: unknown): TuneChange[] {
    if (!Array.isArray(input)) return [];
    const log: TuneChange[] = [];
    for (const step of input.slice(0, TUNE_LOG)) {
        if (!object(step) || !timestamp(step.at) || typeof step.by !== "string" || !Array.isArray(step.values)) continue;
        const values: Value[] = [];
        for (const value of step.values) {
            if (!object(value)) continue;
            const { kind, key, from, to } = value;
            if (typeof kind !== "string" || typeof key !== "string" || !allowed(kind as WeaponId, key) || !factor(from) || !factor(to)) continue;
            values.push({ kind: kind as WeaponId, key, from, to });
        }
        if (values.length) log.push({ at: step.at, by: step.by.slice(0, 64), values });
    }
    return log;
}

function load(file: string | null): TuningState {
    const fallback = { tuning: usableTuning(RELEASED), savedAt: null, log: [] };
    if (!file) return fallback;
    let text: string;
    try {
        const info = statSync(file, { throwIfNoEntry: false });
        if (!info) return fallback;
        if (!info.isFile()) throw new Error("Expected a regular file");
        text = info.size > 4 * 1024 * 1024 ? "" : readFileSync(file, "utf8");
    } catch (error) {
        console.warn("Cannot read sandbox tuning", error);
        return fallback;
    }
    try {
        const data: unknown = JSON.parse(text);
        if (!object(data) || !object(data.tuning)) throw new Error("Expected a tuning object");
        return { tuning: usableTuning(data.tuning), savedAt: timestamp(data.savedAt) ? data.savedAt : null, log: cleanLog(data.log) };
    } catch {
        console.warn("Invalid sandbox tuning; using released values");
        try {
            const bad = `${file}.bad`;
            renameSync(file, statSync(bad, { throwIfNoEntry: false }) ? `${bad}.${Date.now()}` : bad);
        } catch (error) { console.warn("Cannot move invalid sandbox tuning", error); }
        return fallback;
    }
}

/** Only the most recent slider gesture can be saved before its history line is final. */
function lastRecordedAt(path: string): number {
    const info = statSync(path, { throwIfNoEntry: false });
    if (!info?.size) return -1;
    const fd = openSync(path, "r");
    try {
        const size = fstatSync(fd).size, tail = Buffer.alloc(Math.min(size, 128 * 1024));
        const n = readSync(fd, tail, 0, tail.length, size - tail.length);
        const lines = tail.toString("utf8", 0, n).trimEnd().split("\n");
        const step: unknown = JSON.parse(lines[lines.length - 1]);
        return object(step) && timestamp(step.at) ? step.at : -1;
    } finally { closeSync(fd); }
}

/** One per main process. Rooms receive the new values immediately and remount on their own tick. */
export class SandboxTuning {
    private current: TuningState;
    private readonly undo: TuneChange[] = [];
    private readonly pending: TuneChange[] = [];
    private drag?: { who: object; at: number };
    private dirty = false;
    private saveTimer?: NodeJS.Timeout;
    private finishTimer?: NodeJS.Timeout;

    constructor(private readonly file: string | null, private readonly publish: Publish, private readonly clock = Date.now) {
        this.current = load(file);
        retune(this.current.tuning);
        const last = this.current.log[0];
        if (file && last) {
            try {
                if (lastRecordedAt(join(dirname(file), HISTORY)) < last.at) this.pending.push(last);
            } catch (error) { console.warn("Cannot read tuning history", error); }
            this.flush();
        }
    }

    public get state(): TuningState { return this.current; }

    public command(who: object, name: string, args: readonly string[]): boolean {
        const [action, id, key, raw] = args, kind = id as WeaponId;
        const { tuning, log, savedAt } = this.current;
        let next: Tuning;
        if (action === "set" && args.length === 4 && allowed(kind, key) && raw.trim() && Number.isFinite(Number(raw))) {
            next = usableTuning({ ...tuning, [kind]: { ...tuning[kind], [key]: Number(raw) } });
        } else if (action === "reset" && args.length <= 3) {
            if (id === undefined) next = usableTuning(RELEASED);
            else if (!writtenWeapon(kind) || key !== undefined && !allowed(kind, key)) return false;
            else next = usableTuning({ ...tuning, [kind]: key === undefined ? RELEASED[kind]
                : { ...tuning[kind], [key]: RELEASED[kind]?.[key] ?? 1 } });
        } else if (action === "undo" && args.length === 1) {
            const previous = this.undo.pop();
            if (!previous) return true;
            const copy: Partial<Record<WeaponId, Record<string, number>>> = { ...tuning };
            for (const { kind, key, from } of previous.values) copy[kind] = { ...copy[kind], [key]: from };
            next = usableTuning(copy);
        } else return false;

        const values: Value[] = [];
        for (const kind of new Set([...Object.keys(tuning), ...Object.keys(next)] as WeaponId[])) {
            const before = tuning[kind], after = next[kind];
            for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
                const from = before?.[key] ?? 1, to = after?.[key] ?? 1;
                if (from !== to) values.push({ kind, key, from, to });
            }
        }
        if (!values.length) return true;
        const last = log[0], by = name.trim() || "管理员", now = this.clock();
        const merge = action === "set" && this.drag?.who === who && last.by === by && last.values[0].kind === kind &&
            last.values[0].key === key && now - this.drag.at < MERGE_MS;
        if (merge) {
            values[0] = { ...values[0], from: last.values[0].from };
            if (this.undo[this.undo.length - 1] === last) this.undo.pop();
            this.pending.pop();
        }
        const step = { at: Math.max(now, (savedAt ?? -1) + 1, (last?.at ?? -1) + 1), by, values };
        this.drag = action === "set" ? { who, at: now } : undefined;
        if (action !== "undo" && values.some(v => v.from !== v.to)) {
            this.undo.push(step);
            if (this.undo.length > 100) this.undo.shift();
        }
        this.current = { tuning: next, savedAt, log: [step, ...log.slice(merge ? 1 : 0)].slice(0, TUNE_LOG) };
        retune(next);
        if (this.file) {
            this.pending.push(step);
            this.dirty = true;
            this.saveTimer ??= setTimeout(() => this.flush(), 250);
            clearTimeout(this.finishTimer);
            if (this.drag) this.finishTimer = setTimeout(() => this.close(), MERGE_MS);
        }
        this.publish(this.current, [...new Set(values.map(v => v.kind))]);
        return true;
    }

    public close(): void {
        clearTimeout(this.finishTimer);
        this.drag = undefined;
        this.flush();
    }

    private flush(): void {
        clearTimeout(this.saveTimer);
        this.saveTimer = undefined;
        if (!this.file || !this.dirty && !this.pending.length) return;
        const file = this.file, dir = dirname(file), history = join(dir, HISTORY);
        try {
            mkdirSync(dir, { recursive: true });
            const count = this.pending.length - Number(!!this.drag);
            const lines = this.pending.slice(0, count).map(step => JSON.stringify(step) + "\n").join("");
            writeFileSync(history, lines, { flag: "a", mode: 0o600, flush: true });
            this.pending.splice(0, count);
            if (!this.dirty) return;
            const state = { ...this.current, savedAt: Math.max(this.clock(), this.current.log[0].at) };
            writeFileSync(`${file}.tmp`, JSON.stringify(state), { mode: 0o600, flush: true });
            renameSync(`${file}.tmp`, file);
            this.dirty = false;
            this.current = state;
        } catch (error) {
            console.warn("Cannot save sandbox tuning", error);
            return;
        }
        this.publish(this.current, []);
    }
}
