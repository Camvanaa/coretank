import { RARITIES, type Rarity } from "../../../shared/src";
import type { ClientEntity } from "../protocol/state";
import { discs, part, type MobBody } from "./mobParts";

/** Parsed metadata from a training dummy's entity name (`dummy:<rarity>[:<extra>...]`). */
export interface DummyTag {
    readonly rarity: Rarity;
    readonly extras: readonly string[];
}

export type DummyBodyLook = MobBody & { readonly key: string };

export interface DummyExtraLabels {
    readonly nofx: string;
    readonly strafe?: string;
    readonly orbit?: string;
}

const tagCache = new Map<string, DummyTag | null>();
const bodyCache = new Map<Rarity, DummyBodyLook>();

/** Parse `dummy:<rarity>` or `dummy:<rarity>:<tag1>:<tag2>...`; returns null for other names. */
export function parseDummyName(name: string | null | undefined): DummyTag | null {
    if (!name || name.charCodeAt(0) !== 100 /* 'd' */ || !name.startsWith("dummy:")) return null;
    const cached = tagCache.get(name);
    if (cached !== undefined) return cached;
    const parts = name.split(":");
    const rawRarity = parts[1];
    let parsed: DummyTag | null = null;
    if (rawRarity && /^\d+$/.test(rawRarity)) {
        const rarity = Number(rawRarity);
        if (rarity >= 0 && rarity < RARITIES.length) {
            const extras = parts.slice(2).filter((token) => token.length > 0);
            parsed = { rarity: rarity as Rarity, extras };
        }
    }
    if (tagCache.size < 128) tagCache.set(name, parsed);
    return parsed;
}

export function dummyTag(e: ClientEntity): DummyTag | null {
    if (e.sides <= 0 || e.sides === 2) return null;
    return parseDummyName(e.name);
}

/**
 * Format dummy DPS for the overhead label:
 * - `DPS 0` when none (`< 0.05`)
 * - `DPS 42.5` below 100
 * - `DPS 12,340` below 1,000,000
 * - `DPS 1.2M` at 1,000,000 and above (matching the damage meter's million short form)
 */
export function formatDummyDps(dps: number): string {
    if (!Number.isFinite(dps) || dps < 0.05) return "DPS 0";
    if (Math.round(dps) >= 1_000_000) return `DPS ${(dps / 1e6).toFixed(1)}M`;
    if (dps >= 100) return `DPS ${Math.round(dps).toLocaleString("en-US")}`;
    return `DPS ${dps.toFixed(1)}`;
}

/** Localize known Sandbox dummy suffix tokens while keeping numeric tags (e.g. `DP100`) verbatim. */
export function formatDummyExtras(extras: readonly string[], labels: DummyExtraLabels): string {
    if (extras.length === 0) return "";
    return extras
        .map((token) => {
            const lower = token.toLowerCase();
            if (lower === "nofx" || lower === "no fx") return labels.nofx;
            if (lower === "strafe" && labels.strafe) return labels.strafe;
            if (lower === "orbit" && labels.orbit) return labels.orbit;
            return token;
        })
        .join(" · ");
}

/**
 * Florr-style training dummy: round straw/wood disc with archery target rings
 * and outer rim in the rarity's colour, matching the collision circle (`reach = 1.0`).
 */
export function dummyBody(rarity: Rarity): DummyBodyLook {
    const cached = bodyCache.get(rarity);
    if (cached) return cached;
    const rimHex = parseInt(RARITIES[rarity].color.slice(1), 16);
    const body: DummyBodyLook = {
        key: `dummy:${rarity}`,
        reach: 1.0,
        isUpright: true,
        parts: [
            part(rimHex, discs([0, 0, 1.0]), { outline: "shade", width: 1.0 }),
            part(0xdcb97d, discs([0, 0, 0.84]), { outline: "shade", width: 0.85 }),
            part(0xc29c5c, discs([0, 0, 0.735]), { isLine: true, width: 0.42 }),
            part(
                0x8c6736,
                discs([0.52, 0.52, 0.042], [-0.52, 0.52, 0.042], [-0.52, -0.52, 0.042], [0.52, -0.52, 0.042]),
                { outline: "none" }
            ),
            part(0xd94b43, discs([0, 0, 0.61]), { outline: "shade", width: 0.75 }),
            part(0xf5eedb, discs([0, 0, 0.40]), { outline: "shade", width: 0.70 }),
            part(0xd94b43, discs([0, 0, 0.20]), { outline: "shade", width: 0.65 }),
        ],
    };
    bodyCache.set(rarity, body);
    return body;
}
