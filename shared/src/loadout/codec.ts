import { sha256Hex } from "../catalog/hash";
import type { CoreId } from "../catalog/cores";
import { talentsFromStats } from "../catalog/talentTree";
import { WEAPONS, type WeaponId, type Rarity } from "../catalog/weapons";
import type { CircuitVariant, EtchQuality, EtchedBarrel, EtchedStats, ProgramEntry } from "../program/types";
import { normalizeUnsignedAngleDeg } from "./geometry";
import {
    LOADOUT_SCHEMA_VERSION,
    MAX_FIRE_DELAY_PCT,
    MAX_WIRE_LOADOUT_BYTES,
    type CompactLoadout,
    type Loadout,
    type LoadoutWeapon,
} from "./schema";
import { validateLoadout, type ValidationError } from "./validate";

export const EXPORT_CODE_PREFIX = "CT3-";
export const SHARE_CODE_PREFIX = "CT4-";
export const MAX_SHARE_WEAPONS = 31 as const;

export interface DecodedShareCode {
    readonly weapons: LoadoutWeapon[];
    readonly unknownCount: number;
}

export type CodecErrorCode =
    | "WIRE_SIZE_EXCEEDED"
    | "INVALID_JSON"
    | "INVALID_LOADOUT_SHAPE"
    | "INVALID_EXPORT_PREFIX"
    | "INVALID_BASE64URL"
    | "CORRUPT_EXPORT_DATA"
    | "UNSUPPORTED_SCHEMA";

export class CodecError extends Error {
    public readonly code: CodecErrorCode;
    public readonly params: Readonly<Record<string, string | number>>;

    public constructor(code: CodecErrorCode, params: Readonly<Record<string, string | number>> = {}) {
        super(code);
        this.name = "CodecError";
        this.code = code;
        this.params = params;
    }
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

const B64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64URL_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64URL_ALPHABET.length; i++) {
    B64URL_LOOKUP[B64URL_ALPHABET.charCodeAt(i)] = i;
}

function bytesToBase64Url(bytes: Uint8Array): string {
    let out = "";
    const len = bytes.length;
    for (let i = 0; i < len; i += 3) {
        const a = bytes[i];
        const b = i + 1 < len ? bytes[i + 1] : 0;
        const c = i + 2 < len ? bytes[i + 2] : 0;
        const triple = (a << 16) | (b << 8) | c;
        out += B64URL_ALPHABET[(triple >>> 18) & 0x3f];
        out += B64URL_ALPHABET[(triple >>> 12) & 0x3f];
        if (i + 1 < len) out += B64URL_ALPHABET[(triple >>> 6) & 0x3f];
        if (i + 2 < len) out += B64URL_ALPHABET[triple & 0x3f];
    }
    return out;
}

function base64UrlToBytes(input: string): Uint8Array {
    if (input.length === 0 || input.length % 4 === 1) {
        throw new CodecError("INVALID_BASE64URL");
    }
    const outLen = Math.floor((input.length * 3) / 4);
    const out = new Uint8Array(outLen);
    let o = 0;
    for (let i = 0; i < input.length; i += 4) {
        const rem = Math.min(4, input.length - i);
        const vals = [0, 0, 0, 0];
        for (let k = 0; k < rem; k++) {
            const ch = input.charCodeAt(i + k);
            const v = ch < 128 ? B64URL_LOOKUP[ch] : -1;
            if (v < 0) throw new CodecError("INVALID_BASE64URL");
            vals[k] = v;
        }
        // Reject non-zero unused padding bits in the final quantum (tamper detection).
        if (rem === 2 && (vals[1] & 0x0f) !== 0) throw new CodecError("INVALID_BASE64URL");
        if (rem === 3 && (vals[2] & 0x03) !== 0) throw new CodecError("INVALID_BASE64URL");

        const triple = (vals[0] << 18) | (vals[1] << 12) | (vals[2] << 6) | vals[3];
        out[o++] = (triple >>> 16) & 0xff;
        if (rem >= 3) out[o++] = (triple >>> 8) & 0xff;
        if (rem === 4) out[o++] = triple & 0xff;
    }
    return out;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseProgramEntry(raw: unknown): ProgramEntry {
    if (!isPlainObject(raw)) throw new CodecError("INVALID_LOADOUT_SHAPE");
    const hasCircuit = "circuit" in raw && raw.circuit !== undefined;
    const hasBarrel = "barrel" in raw && raw.barrel !== undefined;
    if (hasCircuit === hasBarrel) throw new CodecError("INVALID_LOADOUT_SHAPE");
    if (hasCircuit) {
        if ("rarity" in raw || "variant" in raw || "instance" in raw || "wear" in raw) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (typeof raw.circuit !== "string") throw new CodecError("INVALID_LOADOUT_SHAPE");
        return { circuit: raw.circuit };
    }
    if (typeof raw.barrel !== "string" || typeof raw.rarity !== "number" || !Number.isFinite(raw.rarity)) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    if (raw.variant !== undefined && typeof raw.variant !== "string") throw new CodecError("INVALID_LOADOUT_SHAPE");
    if (raw.instance !== undefined && typeof raw.instance !== "string") throw new CodecError("INVALID_LOADOUT_SHAPE");
    if (raw.wear !== undefined && (typeof raw.wear !== "number" || !Number.isFinite(raw.wear))) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    return {
        barrel: raw.barrel as WeaponId,
        rarity: raw.rarity as Rarity,
        ...(raw.variant !== undefined ? { variant: raw.variant as CircuitVariant } : {}),
        ...(raw.instance !== undefined ? { instance: raw.instance } : {}),
        ...(raw.wear !== undefined ? { wear: raw.wear } : {}),
    };
}

function parseEtchedBarrel(raw: unknown): EtchedBarrel {
    if (!isPlainObject(raw)) throw new CodecError("INVALID_LOADOUT_SHAPE");
    if (typeof raw.quality !== "number" || !Number.isFinite(raw.quality)) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    if (!isPlainObject(raw.stats) || !Array.isArray(raw.program)) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    const s = raw.stats;
    if (
        typeof s.capacity !== "number" || !Number.isFinite(s.capacity) ||
        typeof s.shuffle !== "boolean" ||
        typeof s.casts !== "number" || !Number.isFinite(s.casts) ||
        typeof s.delay !== "number" || !Number.isFinite(s.delay) ||
        typeof s.recharge !== "number" || !Number.isFinite(s.recharge) ||
        typeof s.manaMax !== "number" || !Number.isFinite(s.manaMax) ||
        typeof s.manaRegen !== "number" || !Number.isFinite(s.manaRegen) ||
        typeof s.spread !== "number" || !Number.isFinite(s.spread) ||
        typeof s.speed !== "number" || !Number.isFinite(s.speed) ||
        (s.always !== undefined && typeof s.always !== "string")
    ) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    const stats: EtchedStats = {
        capacity: s.capacity,
        shuffle: s.shuffle,
        casts: s.casts,
        delay: s.delay,
        recharge: s.recharge,
        manaMax: s.manaMax,
        manaRegen: s.manaRegen,
        spread: s.spread,
        speed: s.speed,
        ...(s.always !== undefined ? { always: s.always } : {}),
    };
    return {
        quality: raw.quality as EtchQuality,
        stats,
        program: raw.program.map(parseProgramEntry),
    };
}

function cloneEtchedBarrel(barrel: EtchedBarrel): EtchedBarrel {
    const s = barrel.stats;
    return {
        quality: barrel.quality,
        stats: {
            capacity: s.capacity,
            shuffle: s.shuffle,
            casts: s.casts,
            delay: s.delay,
            recharge: s.recharge,
            manaMax: s.manaMax,
            manaRegen: s.manaRegen,
            spread: s.spread,
            speed: s.speed,
            ...(s.always !== undefined ? { always: s.always } : {}),
        },
        program: barrel.program.map((entry): ProgramEntry =>
            "circuit" in entry
                ? { circuit: entry.circuit }
                : {
                    barrel: entry.barrel,
                    rarity: entry.rarity,
                    ...(entry.variant !== undefined ? { variant: entry.variant } : {}),
                    ...(entry.instance !== undefined ? { instance: entry.instance } : {}),
                    ...(entry.wear !== undefined ? { wear: entry.wear } : {}),
                },
        ),
    };
}

// Frozen nearest-FV migration. Balance changes must never reinterpret a v1 save. Later weapons are not in any.
const legacyRarities: Readonly<Partial<Record<WeaponId, readonly Rarity[]>>> = {
    cannon: [1, 3, 5, 6, 7],
    gunner: [2, 4, 5, 6, 7],
    sniper: [3, 5, 6, 6, 7],
    machinegun: [3, 4, 5, 6, 7],
    destroyer: [4, 5, 6, 6, 7],
    hunter: [3, 4, 5, 6, 7],
    streamliner: [3, 5, 6, 6, 7],
    frost: [3, 4, 5, 6, 7],
    venom: [2, 4, 5, 6, 7],
    dronebay: [4, 4, 5, 6, 7],
    autodrone: [4, 5, 6, 6, 7],
    factory: [1, 3, 5, 6, 7],
    trapper: [4, 4, 5, 6, 7],
    rocket: [4, 5, 6, 6, 7],
    autoturret: [2, 4, 5, 6, 7],
    thruster: [4, 5, 6, 7, 7],
    spikes: [2, 4, 5, 6, 7],
};

function parseCompactObject(raw: unknown, legacy = false): CompactLoadout {
    if (!isPlainObject(raw)) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    if (typeof raw.core !== "string" || typeof raw.name !== "string") {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    if (!Array.isArray(raw.weapons)) throw new CodecError("INVALID_LOADOUT_SHAPE");
    // Before the talent tree a loadout had eight stats, and sometimes talents that depended on them.
    const { stats, talents = stats ? [] : undefined } = raw;
    if (!Array.isArray(talents) || talents.some(id => typeof id !== "string")) throw new CodecError("INVALID_LOADOUT_SHAPE");
    if (stats !== undefined && (!Array.isArray(stats) || stats.length !== 8 || !stats.every(Number.isFinite))) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    const core = raw.core as CoreId;

    const weapons: LoadoutWeapon[] = [];
    for (const item of raw.weapons) {
        if (!isPlainObject(item)) throw new CodecError("INVALID_LOADOUT_SHAPE");
        if (typeof item.kind !== "string" || !Number.isFinite(legacy ? item.tier : item.rarity) || (!legacy && "tier" in item)) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (item.mount !== undefined && (typeof item.mount !== "number" || !Number.isFinite(item.mount))) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (item.aim !== undefined && (typeof item.aim !== "number" || !Number.isFinite(item.aim))) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (item.delay !== undefined && (typeof item.delay !== "number" || !Number.isFinite(item.delay))) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (item.instanceId !== undefined && typeof item.instanceId !== "string") {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (item.wear !== undefined && (typeof item.wear !== "number" || !Number.isFinite(item.wear))) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        const etched = item.etched !== undefined ? parseEtchedBarrel(item.etched) : undefined;
        const weapon: LoadoutWeapon = {
            kind: item.kind as WeaponId,
            rarity: legacy ? legacyRarities[item.kind as WeaponId]?.[(item.tier as number) - 1] ?? -1 as Rarity
                : item.rarity as Rarity,
        };
        if (item.mount !== undefined) weapon.mount = item.mount;
        if (item.aim !== undefined) weapon.aim = item.aim;
        if (item.delay !== undefined && item.delay !== 0) weapon.delay = item.delay;
        if (item.instanceId) weapon.instanceId = item.instanceId;
        if (item.wear !== undefined) weapon.wear = item.wear;
        if (etched !== undefined) weapon.etched = etched;
        weapons.push(weapon);
    }

    return {
        core,
        weapons,
        talents: stats ? talentsFromStats(core, stats, talents) : [...talents],
        name: raw.name,
    };
}

function toCompactPayload(loadout: CompactLoadout | Loadout): CompactLoadout {
    return {
        core: loadout.core,
        weapons: loadout.weapons.map((w) => {
            const item: LoadoutWeapon = { kind: w.kind, rarity: w.rarity };
            if (w.mount !== undefined) item.mount = w.mount;
            if (w.aim !== undefined) item.aim = w.aim;
            if (w.kind === "etched") {
                if (w.instanceId) item.instanceId = w.instanceId;
                else if (w.etched !== undefined) item.etched = cloneEtchedBarrel(w.etched);
                return item;
            }
            if (w.delay !== undefined && w.delay !== 0) item.delay = w.delay;
            if (w.instanceId) item.instanceId = w.instanceId;
            if (w.wear !== undefined) item.wear = w.wear;
            return item;
        }),
        talents: [...loadout.talents],
        name: loadout.name,
    };
}

/** Serialize a loadout to compact wire JSON ({ core, weapons, talents, name }, <= 4 KB). */
export function encodeCompactLoadout(loadout: CompactLoadout | Loadout): string {
    const json = JSON.stringify(toCompactPayload(loadout));
    const byteLength = textEncoder.encode(json).byteLength;
    if (byteLength > MAX_WIRE_LOADOUT_BYTES) {
        throw new CodecError("WIRE_SIZE_EXCEEDED", { bytes: byteLength, max: MAX_WIRE_LOADOUT_BYTES });
    }
    return json;
}

/** Parse compact wire JSON into a CompactLoadout (enforces <= 4 KB and strict field types). */
export function decodeCompactLoadout(json: string): CompactLoadout {
    if (typeof json !== "string") {
        throw new CodecError("INVALID_JSON");
    }
    const byteLength = textEncoder.encode(json).byteLength;
    if (byteLength > MAX_WIRE_LOADOUT_BYTES) {
        throw new CodecError("WIRE_SIZE_EXCEEDED", { bytes: byteLength, max: MAX_WIRE_LOADOUT_BYTES });
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch {
        throw new CodecError("INVALID_JSON");
    }
    return parseCompactObject(parsed);
}

async function gzipCompress(data: Uint8Array): Promise<Uint8Array> {
    const copy = new Uint8Array(data);
    const stream = new ReadableStream<BufferSource>({
        start(controller) {
            controller.enqueue(copy);
            controller.close();
        },
    }).pipeThrough(new CompressionStream("gzip"));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    // Normalize non-CRC header fields (FLG, MTIME, XFL, OS) to canonical zeros so any header flip is detected.
    if (compressed.length >= 10 && compressed[0] === 0x1f && compressed[1] === 0x8b && compressed[2] === 0x08) {
        compressed[3] = 0;
        compressed[4] = 0;
        compressed[5] = 0;
        compressed[6] = 0;
        compressed[7] = 0;
        compressed[8] = 0;
        compressed[9] = 0;
    }
    return compressed;
}

async function gzipDecompress(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
    // Reject invalid magic or tampered canonical header fields (bytes 0..9).
    if (
        data.length < 18 ||
        data[0] !== 0x1f ||
        data[1] !== 0x8b ||
        data[2] !== 0x08 ||
        data[3] !== 0 ||
        data[4] !== 0 ||
        data[5] !== 0 ||
        data[6] !== 0 ||
        data[7] !== 0 ||
        data[8] !== 0 ||
        data[9] !== 0
    ) {
        throw new CodecError("CORRUPT_EXPORT_DATA");
    }

    const copy = new Uint8Array(data);
    const stream = new ReadableStream<BufferSource>({
        start(controller) {
            controller.enqueue(copy);
            controller.close();
        },
    }).pipeThrough(new DecompressionStream("gzip"));

    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel();
                throw new CodecError("WIRE_SIZE_EXCEEDED", { bytes: total, max: maxBytes });
            }
            chunks.push(value);
        }
    } catch (err) {
        if (err instanceof CodecError) throw err;
        throw new CodecError("CORRUPT_EXPORT_DATA");
    } finally {
        reader.releaseLock();
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
}

/** Stable 16-bit identifier for a weapon kind (`sha256Hex(id)` high 16 bits). */
export function weaponShareId(kind: string): number {
    return parseInt(sha256Hex(kind).slice(0, 4), 16);
}

let weaponByShareIdCache: Map<number, WeaponId> | null = null;
function getWeaponByShareId(): ReadonlyMap<number, WeaponId> {
    if (!weaponByShareIdCache) {
        weaponByShareIdCache = new Map();
        for (const w of WEAPONS) {
            weaponByShareIdCache.set(weaponShareId(w.id), w.id);
        }
    }
    return weaponByShareIdCache;
}

class BitWriter {
    private readonly bytes: number[] = [];
    private cur = 0;
    private used = 0;

    public write(value: number, bits: number): void {
        for (let i = bits - 1; i >= 0; i--) {
            this.cur = (this.cur << 1) | ((value >>> i) & 1);
            this.used++;
            if (this.used === 8) {
                this.bytes.push(this.cur);
                this.cur = 0;
                this.used = 0;
            }
        }
    }

    public finish(): Uint8Array {
        if (this.used > 0) {
            this.bytes.push(this.cur << (8 - this.used));
            this.cur = 0;
            this.used = 0;
        }
        return Uint8Array.from(this.bytes);
    }
}

class BitReader {
    private bitPos = 0;
    private readonly totalBits: number;

    public constructor(private readonly bytes: Uint8Array) {
        this.totalBits = bytes.length * 8;
    }

    public read(bits: number): number {
        if (this.bitPos + bits > this.totalBits) {
            throw new CodecError("CORRUPT_EXPORT_DATA");
        }
        let out = 0;
        for (let i = 0; i < bits; i++) {
            const byteIdx = this.bitPos >>> 3;
            const bitInByte = 7 - (this.bitPos & 7);
            out = (out << 1) | ((this.bytes[byteIdx] >>> bitInByte) & 1);
            this.bitPos++;
        }
        return out;
    }

    public remainingBits(): number {
        return this.totalBits - this.bitPos;
    }

    public peekBit(): number {
        if (this.bitPos >= this.totalBits) {
            throw new CodecError("CORRUPT_EXPORT_DATA");
        }
        const byteIdx = this.bitPos >>> 3;
        const bitInByte = 7 - (this.bitPos & 7);
        return (this.bytes[byteIdx] >>> bitInByte) & 1;
    }

    public assertExactEnd(): void {
        const rem = this.totalBits - this.bitPos;
        if (rem < 0 || rem >= 8) {
            throw new CodecError("CORRUPT_EXPORT_DATA");
        }
        if (rem > 0 && this.read(rem) !== 0) {
            throw new CodecError("CORRUPT_EXPORT_DATA");
        }
    }
}

function shareChecksum(payload: Uint8Array): number {
    return parseInt(sha256Hex("CT4:" + bytesToBase64Url(payload)).slice(0, 8), 16) >>> 0;
}

/** Extract a CT1-/CT2-/CT3-/CT4- share code from pasted text, chat lines, or surrounding whitespace. */
export function extractShareCode(raw: string): string {
    if (typeof raw !== "string") return "";
    const trimmed = raw.trim();
    if (/^CT[1-4]-[^\s]+$/.test(trimmed) && /[+/=]/.test(trimmed.slice(4))) {
        return trimmed;
    }
    const match = /(?:^|[^A-Za-z0-9_-])(CT[1-4]-[A-Za-z0-9_-]+)/.exec(trimmed);
    return match ? match[1] : trimmed;
}

/**
 * Bit-pack a weapon/function-piece list into a compact `CT4-` share code (<= 100 chars at max 14 legal pieces).
 * Preserves weapon order (draw layers). Excludes core, talents, name, and unit ownership.
 */
export function encodeShareCode(weapons: readonly LoadoutWeapon[]): string {
    if (!Array.isArray(weapons)) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    // Share codes omit programmable barrels because they are unique per-account instances.
    const shareable: LoadoutWeapon[] = [];
    for (const w of weapons) {
        if (!w || typeof w !== "object" || Array.isArray(w) || typeof w.kind !== "string" || w.kind.length === 0) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (w.kind === "etched") continue;
        shareable.push(w);
    }
    if (shareable.length > MAX_SHARE_WEAPONS) {
        throw new CodecError("WIRE_SIZE_EXCEEDED", { bytes: shareable.length, max: MAX_SHARE_WEAPONS });
    }
    const writer = new BitWriter();
    writer.write(shareable.length, 5);
    for (const w of shareable) {
        if (!Number.isInteger(w.rarity) || w.rarity < 0 || w.rarity > 7) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        const hasMount = w.mount !== undefined;
        const hasAim = w.aim !== undefined;
        if (!hasMount && hasAim) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (hasMount && (typeof w.mount !== "number" || !Number.isFinite(w.mount))) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (hasAim && (typeof w.aim !== "number" || !Number.isFinite(w.aim))) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (w.delay !== undefined) {
            if (!Number.isInteger(w.delay) || w.delay < 0 || w.delay > MAX_FIRE_DELAY_PCT || (!hasAim && w.delay > 0)) {
                throw new CodecError("INVALID_LOADOUT_SHAPE");
            }
        }

        writer.write(weaponShareId(w.kind), 16);
        writer.write(w.rarity, 3);
        if (!hasMount) {
            writer.write(0, 2);
        } else {
            const mount = normalizeUnsignedAngleDeg(Math.round(w.mount!));
            if (!hasAim) {
                writer.write(1, 2);
                writer.write(mount, 9);
            } else {
                const aim = normalizeUnsignedAngleDeg(Math.round(w.aim!));
                if (aim === mount) {
                    writer.write(2, 2);
                    writer.write(mount, 9);
                } else {
                    writer.write(3, 2);
                    writer.write(mount, 9);
                    writer.write(aim, 9);
                }
            }
        }
    }

    if (shareable.some((w) => (w.delay ?? 0) > 0)) {
        writer.write(1, 1);
        for (const w of shareable) {
            const d = w.delay ?? 0;
            if (d > 0) {
                writer.write(1, 1);
                writer.write(d, 7);
            } else {
                writer.write(0, 1);
            }
        }
    }

    const payload = writer.finish();
    const sum = shareChecksum(payload);
    const full = new Uint8Array(payload.length + 4);
    full.set(payload, 0);
    full[payload.length] = (sum >>> 24) & 0xff;
    full[payload.length + 1] = (sum >>> 16) & 0xff;
    full[payload.length + 2] = (sum >>> 8) & 0xff;
    full[payload.length + 3] = sum & 0xff;
    return SHARE_CODE_PREFIX + bytesToBase64Url(full);
}

/** Decode and verify a `CT4-` share code synchronously. Unknown weapon kinds are skipped and counted. */
export function decodeShareCode(code: string): DecodedShareCode {
    if (typeof code !== "string") {
        throw new CodecError("INVALID_EXPORT_PREFIX");
    }
    const trimmed = code.trim();
    if (!trimmed.startsWith(SHARE_CODE_PREFIX)) {
        throw new CodecError("INVALID_EXPORT_PREFIX");
    }
    const body = trimmed.slice(SHARE_CODE_PREFIX.length);
    if (body.length > 512) {
        throw new CodecError("WIRE_SIZE_EXCEEDED", { bytes: body.length, max: 512 });
    }
    const full = base64UrlToBytes(body);
    if (full.length < 5) {
        throw new CodecError("CORRUPT_EXPORT_DATA");
    }
    const payload = full.subarray(0, full.length - 4);
    const gotSum =
        ((full[full.length - 4] << 24) |
            (full[full.length - 3] << 16) |
            (full[full.length - 2] << 8) |
            full[full.length - 1]) >>>
        0;
    if (gotSum !== shareChecksum(payload)) {
        throw new CodecError("CORRUPT_EXPORT_DATA");
    }

    const reader = new BitReader(payload);
    const count = reader.read(5);
    const byId = getWeaponByShareId();
    const rawSlots: { hash16: number; rarity: Rarity; mode: number; mount?: number; aim?: number }[] = [];

    for (let i = 0; i < count; i++) {
        const hash16 = reader.read(16);
        const rarity = reader.read(3) as Rarity;
        const mode = reader.read(2);

        let mount: number | undefined;
        let aim: number | undefined;
        if (mode === 1) {
            mount = reader.read(9);
            if (mount >= 360) throw new CodecError("CORRUPT_EXPORT_DATA");
        } else if (mode === 2) {
            mount = reader.read(9);
            if (mount >= 360) throw new CodecError("CORRUPT_EXPORT_DATA");
            aim = mount;
        } else if (mode === 3) {
            mount = reader.read(9);
            aim = reader.read(9);
            if (mount >= 360 || aim >= 360) throw new CodecError("CORRUPT_EXPORT_DATA");
        }
        rawSlots.push({ hash16, rarity, mode, mount, aim });
    }

    let delays: (number | undefined)[] | null = null;
    if (reader.remainingBits() > 0 && reader.peekBit() === 1) {
        reader.read(1);
        delays = [];
        let anyDelay = false;
        for (let i = 0; i < count; i++) {
            if (reader.read(1) === 1) {
                const d = reader.read(7);
                if (d < 1 || d > MAX_FIRE_DELAY_PCT || rawSlots[i].mode < 2) {
                    throw new CodecError("CORRUPT_EXPORT_DATA");
                }
                delays.push(d);
                anyDelay = true;
            } else {
                delays.push(undefined);
            }
        }
        if (!anyDelay) {
            throw new CodecError("CORRUPT_EXPORT_DATA");
        }
    }

    reader.assertExactEnd();

    const weapons: LoadoutWeapon[] = [];
    let unknownCount = 0;
    for (let i = 0; i < count; i++) {
        const slot = rawSlots[i];
        const kind = byId.get(slot.hash16);
        if (!kind) {
            unknownCount++;
            continue;
        }
        const item: LoadoutWeapon = { kind, rarity: slot.rarity };
        if (slot.mount !== undefined) item.mount = slot.mount;
        if (slot.aim !== undefined) item.aim = slot.aim;
        const d = delays?.[i];
        if (d !== undefined) item.delay = d;
        weapons.push(item);
    }

    return { weapons, unknownCount };
}

/** Encode a loadout into a shareable export code: prefix, base64url(gzip(compact JSON)) and a checksum. */
export async function encodeExportCode(loadout: CompactLoadout | Loadout): Promise<string> {
    const compactJson = encodeCompactLoadout(loadout);
    const compressed = await gzipCompress(textEncoder.encode(compactJson));
    const payload = bytesToBase64Url(compressed);
    return EXPORT_CODE_PREFIX + payload + sha256Hex(payload).slice(0, 8);
}

/** Decode and verify an export code of any version. Rejects tampered or malformed codes. */
export async function decodeExportCode(code: string): Promise<CompactLoadout> {
    if (typeof code !== "string") {
        throw new CodecError("INVALID_EXPORT_PREFIX");
    }
    const trimmed = code.trim();
    const legacy = trimmed.startsWith("CT1-");
    if (!legacy && !trimmed.startsWith("CT2-") && !trimmed.startsWith(EXPORT_CODE_PREFIX)) {
        throw new CodecError("INVALID_EXPORT_PREFIX");
    }
    const data = trimmed.slice(EXPORT_CODE_PREFIX.length);
    if (data.length > MAX_WIRE_LOADOUT_BYTES * 3) throw new CodecError("WIRE_SIZE_EXCEEDED");
    const payload = legacy ? data : data.slice(0, -8);
    if (!legacy && sha256Hex(payload).slice(0, 8) !== data.slice(-8)) {
        throw new CodecError(/[^A-Za-z0-9_-]/.test(data) ? "INVALID_BASE64URL" : "CORRUPT_EXPORT_DATA");
    }
    const bytes = base64UrlToBytes(payload);
    // Bound raw compressed payload size before inflating.
    if (bytes.byteLength > MAX_WIRE_LOADOUT_BYTES * 2) {
        throw new CodecError("WIRE_SIZE_EXCEEDED", { bytes: bytes.byteLength, max: MAX_WIRE_LOADOUT_BYTES * 2 });
    }
    const inflated = await gzipDecompress(bytes, MAX_WIRE_LOADOUT_BYTES);
    let json: string;
    try {
        json = textDecoder.decode(inflated);
    } catch {
        throw new CodecError("CORRUPT_EXPORT_DATA");
    }
    if (!legacy) return decodeCompactLoadout(json);
    try { return parseCompactObject(JSON.parse(json), true); }
    catch { throw new CodecError("INVALID_LOADOUT_SHAPE"); }
}

export type LoadoutMigrationResult =
    | {
          readonly ok: true;
          readonly loadout: Loadout;
          readonly migrated: boolean;
          readonly needsAdjustment: boolean;
          readonly errors: readonly ValidationError[];
      }
    | {
          readonly ok: false;
          readonly code: "UNSUPPORTED_SCHEMA" | "INVALID_LOADOUT_SHAPE";
          readonly params: Readonly<Record<string, string | number>>;
      };

/**
 * Schema migration entrypoint for stored loadouts (docs/plan/06-ui.md).
 * Preserves loadouts that become invalid after balance changes by setting `needsAdjustment: true`.
 */
export function migrateLoadout(raw: unknown): LoadoutMigrationResult {
    if (!isPlainObject(raw)) {
        return { ok: false, code: "INVALID_LOADOUT_SHAPE", params: {} };
    }
    const schema = raw.schema;
    if (schema !== 1 && schema !== 2 && schema !== LOADOUT_SCHEMA_VERSION) {
        return {
            ok: false,
            code: "UNSUPPORTED_SCHEMA",
            params: { schema: String(schema), supported: LOADOUT_SCHEMA_VERSION },
        };
    }
    if (
        typeof raw.id !== "string" ||
        raw.id.length === 0 ||
        typeof raw.createdAt !== "number" ||
        !Number.isFinite(raw.createdAt) ||
        typeof raw.updatedAt !== "number" ||
        !Number.isFinite(raw.updatedAt)
    ) {
        return { ok: false, code: "INVALID_LOADOUT_SHAPE", params: {} };
    }
    let compact: CompactLoadout;
    try {
        compact = parseCompactObject(raw, schema === 1);
    } catch {
        return { ok: false, code: "INVALID_LOADOUT_SHAPE", params: {} };
    }

    const loadout: Loadout = {
        schema: LOADOUT_SCHEMA_VERSION,
        id: raw.id,
        ...compact,
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt,
    };
    const validation = validateLoadout(loadout);
    return {
        ok: true,
        loadout,
        migrated: schema !== LOADOUT_SCHEMA_VERSION,
        needsAdjustment: !validation.valid,
        errors: validation.errors,
    };
}
