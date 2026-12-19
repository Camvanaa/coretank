import type { CoreId } from "../catalog/cores";
import type { WeaponId, WeaponTier } from "../catalog/weapons";
import {
    LOADOUT_SCHEMA_VERSION,
    MAX_WIRE_LOADOUT_BYTES,
    STAT_COUNT,
    type CompactLoadout,
    type Loadout,
    type LoadoutWeapon,
    type StatTuple,
} from "./schema";
import { validateLoadout, type ValidationError } from "./validate";

export const EXPORT_CODE_PREFIX = "CT1-";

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

function parseCompactObject(raw: unknown): CompactLoadout {
    if (!isPlainObject(raw)) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    if (typeof raw.core !== "string" || typeof raw.name !== "string") {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }
    if (!Array.isArray(raw.weapons) || !Array.isArray(raw.stats) || raw.stats.length !== STAT_COUNT) {
        throw new CodecError("INVALID_LOADOUT_SHAPE");
    }

    const stats: number[] = [];
    for (let i = 0; i < STAT_COUNT; i++) {
        const s = raw.stats[i];
        if (typeof s !== "number" || !Number.isFinite(s)) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        stats.push(s);
    }

    const weapons: LoadoutWeapon[] = [];
    for (const item of raw.weapons) {
        if (!isPlainObject(item)) throw new CodecError("INVALID_LOADOUT_SHAPE");
        if (typeof item.kind !== "string" || typeof item.tier !== "number" || !Number.isFinite(item.tier)) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (item.mount !== undefined && (typeof item.mount !== "number" || !Number.isFinite(item.mount))) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        if (item.aim !== undefined && (typeof item.aim !== "number" || !Number.isFinite(item.aim))) {
            throw new CodecError("INVALID_LOADOUT_SHAPE");
        }
        const weapon: LoadoutWeapon = {
            kind: item.kind as WeaponId,
            tier: item.tier as WeaponTier,
        };
        if (item.mount !== undefined) weapon.mount = item.mount;
        if (item.aim !== undefined) weapon.aim = item.aim;
        weapons.push(weapon);
    }

    return {
        core: raw.core as CoreId,
        weapons,
        stats: stats as StatTuple,
        name: raw.name,
    };
}

function toCompactPayload(loadout: CompactLoadout | Loadout): CompactLoadout {
    return {
        core: loadout.core,
        weapons: loadout.weapons.map((w) => {
            const item: LoadoutWeapon = { kind: w.kind, tier: w.tier };
            if (w.mount !== undefined) item.mount = w.mount;
            if (w.aim !== undefined) item.aim = w.aim;
            return item;
        }),
        stats: [...loadout.stats] as StatTuple,
        name: loadout.name,
    };
}

/** Serialize a loadout to compact wire JSON ({ core, weapons, stats, name }, <= 2 KB). */
export function encodeCompactLoadout(loadout: CompactLoadout | Loadout): string {
    const json = JSON.stringify(toCompactPayload(loadout));
    const byteLength = textEncoder.encode(json).byteLength;
    if (byteLength > MAX_WIRE_LOADOUT_BYTES) {
        throw new CodecError("WIRE_SIZE_EXCEEDED", { bytes: byteLength, max: MAX_WIRE_LOADOUT_BYTES });
    }
    return json;
}

/** Parse compact wire JSON into a CompactLoadout (enforces <= 2 KB and strict field types). */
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

/** Encode a loadout into a shareable `CT1-` export code (`CT1-` + base64url(gzip(compact JSON))). */
export async function encodeExportCode(loadout: CompactLoadout | Loadout): Promise<string> {
    const compactJson = encodeCompactLoadout(loadout);
    const compressed = await gzipCompress(textEncoder.encode(compactJson));
    return EXPORT_CODE_PREFIX + bytesToBase64Url(compressed);
}

/** Decode and verify a `CT1-` export code into a CompactLoadout. Rejects tampered or malformed codes. */
export async function decodeExportCode(code: string): Promise<CompactLoadout> {
    if (typeof code !== "string") {
        throw new CodecError("INVALID_EXPORT_PREFIX");
    }
    const trimmed = code.trim();
    if (!trimmed.startsWith(EXPORT_CODE_PREFIX)) {
        throw new CodecError("INVALID_EXPORT_PREFIX");
    }
    const payload = trimmed.slice(EXPORT_CODE_PREFIX.length);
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
    return decodeCompactLoadout(json);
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
    if (schema !== LOADOUT_SCHEMA_VERSION) {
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
        compact = parseCompactObject(raw);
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
        migrated: false,
        needsAdjustment: !validation.valid,
        errors: validation.errors,
    };
}
