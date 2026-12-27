import type { LocalizedText } from "./catalog/i18n";

export type ZoneId = "fields" | "wastes" | "ruins" | "citadel" | "colosseum" | "stormheights" | "frozensea" | "firstforge" | "anthill" | "pyramid";

export const BIOMES = {
    meadow: { en: "Meadow", zh: "草地" },
    grove: { en: "Grove", zh: "林地" },
    shore: { en: "Shore", zh: "水岸" },
    stone: { en: "Stone Field", zh: "石地" },
    desert: { en: "Desert", zh: "沙漠" },
    ice: { en: "Ice Field", zh: "冰原" },
    bog: { en: "Poison Bog", zh: "毒沼" },
    relic: { en: "Relics", zh: "遗迹" },
    factory: { en: "Factory", zh: "工厂" },
    sewer: { en: "Sewer", zh: "下水道" },
    crystal: { en: "Crystal Cave", zh: "水晶洞" },
    under: { en: "Underworld", zh: "冥土" },
    fort: { en: "Fort", zh: "堡垒" },
    gate: { en: "Gate", zh: "入口" },
    pit: { en: "Arena Sand", zh: "沙场" },
    track: { en: "Race Track", zh: "赛道" },
    court: { en: "Court", zh: "中庭" },
    windridge: { en: "Wind Ridge", zh: "风脊" },
    copperfield: { en: "Copper Field", zh: "铜林" },
    stormbasin: { en: "Storm Basin", zh: "雷谷" },
    packice: { en: "Pack Ice", zh: "浮冰群" },
    wreckbay: { en: "Wreck Bay", zh: "沉船湾" },
    abyssshelf: { en: "Abyss Shelf", zh: "深海冰棚" },
    ashkiln: { en: "Ash Kiln", zh: "灰窑" },
    slagway: { en: "Slagway", zh: "熔渠" },
    corering: { en: "Core Ring", zh: "炉芯" },
    nestsoil: { en: "Nest Soil", zh: "土室" },
    fungus: { en: "Fungus Garden", zh: "菌圃" },
    royal: { en: "Royal Chamber", zh: "王室" },
    tombway: { en: "Tombway", zh: "墓道" },
    sanctum: { en: "Sanctum", zh: "圣殿" },
} as const satisfies Record<string, LocalizedText>;
export type Biome = keyof typeof BIOMES;
export type WallMaterial = "earth" | "rock" | "bush" | "sandstone" | "glacier" | "roots" | "brick" | "steel" | "concrete" | "geode" | "basalt" | "rampart" | "marble"
    | "slate" | "copper" | "stormrock" | "iceberg" | "hull" | "deepice" | "kilnbrick" | "ironcrust" | "crucible"
    | "nestwall" | "fungalwall" | "royalwall" | "tombstonewall" | "sanctumwall";

/** A spawn area: a part of the ground with its own mobs. */
export interface Area {
    /** Only areas with a landmark have one; the others go by their biome. */
    readonly name?: LocalizedText;
    readonly biome: Biome;
    /** The rarity in the middle of what spawns here. 2.6 stands for 3 six times out of ten and 2 otherwise. */
    readonly difficulty: number;
    /** A chance of Ultra on Mythic ground. Difficulty 6 is always Ultra without this flag. */
    readonly ultra?: boolean;
    /** Ultra ground populated by ordinary blocks instead of filling the entire area at once. */
    readonly wide?: true;
    /** Share of the densest spawning allowed. */
    readonly density: number;
    /** A species that makes up half of what spawns here, on top of its part in the biome's common mobs. */
    readonly special?: string;
    /** Weights of the other half, where the common mobs of the biome would not do. */
    readonly common?: Readonly<Record<string, number>>;
}

/**
 * A square map in four layers. Each layer holds one symbol per cell, row by row, as runs: a symbol and how often it
 * follows. In the last three, `a` stands for the first entry of the list, `b` for the second. They cover walls too, with
 * what is nearest, so that ground and walls can be drawn past the edge between them.
 */
export interface LayeredMap {
    readonly size: number;
    /** Where the original square plan lies. Its landmarks and noise keep their own coordinates. */
    readonly pad?: { readonly original: number; readonly left: number; readonly top: number };
    /** How wavy walls and shores are: 1, the usual, looks natural; 0 means straight walls with round corners. */
    readonly waves?: number;
    readonly biomes: readonly Biome[];
    readonly walls: readonly WallMaterial[];
    readonly areas: readonly Area[];
    /** The common mobs of each biome: species and weights. A swarm counts once. */
    readonly mobs: Readonly<Partial<Record<Biome, Readonly<Record<string, number>>>>>;
    /** Lakes with a mob of the water: a cell [column, row] of the lake, the species, and the most of them at a time. */
    readonly lakes: readonly { readonly at: readonly [number, number]; readonly mob: string; readonly most: number }[];
    /** Cells as [column, row]. */
    readonly entrance: readonly [number, number];
    readonly checkpoints: readonly (readonly [number, number])[];
    /** Ways to other maps, on ground that looks like theirs. The way back leads to the portal there that points here. */
    readonly portals: readonly { readonly to: ZoneId; readonly at: readonly [number, number] }[];
    /** The area that is the Boss arena, its centre in cells, and how far the Boss sees, in units. */
    readonly boss: { readonly area: number; readonly col: number; readonly row: number; readonly radius: number };
    /** Centre in cells, measured from the top left corner, like the Boss. */
    readonly stage?: readonly [col: number, row: number];
    /** `#` wall, `.` ground, `~` water, `=` shortcut: a hidden way through the walls that mobs do not enter. */
    readonly shape: string;
    readonly biome: string;
    readonly wall: string;
    readonly area: string;
}

function unpack(runs: string): string {
    return runs.replace(/(\D)(\d+)/g, (_, symbol: string, count: string) => symbol.repeat(Number(count)));
}

/** The layers by cell. Outside the map the nearest cell counts. */
export function readLayers(map: LayeredMap) {
    const { size } = map;
    const layer = <T>(runs: string, list: readonly T[]) => {
        const symbols = unpack(runs);
        const limit = (n: number) => Math.max(0, Math.min(size - 1, n));
        return (col: number, row: number): T => list[symbols.charCodeAt(limit(row) * size + limit(col)) - 97];
    };
    const area = layer(map.area, map.areas), boss = map.areas[map.boss.area];
    const shape = unpack(map.shape);
    const tiles = Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => {
        const symbol = shape[row * size + col];
        return symbol === "." && area(col, row) === boss ? "B" : symbol;
    }));
    const [col, row] = map.entrance;
    tiles[row][col] = "E";
    for (const [col, row] of map.checkpoints) tiles[row][col] = "C";
    return { tiles: tiles.map(line => line.join("")), area, biome: layer(map.biome, map.biomes), wall: layer(map.wall, map.walls), mobs: map.mobs, biomes: map.biomes };
}

/** The share of each species in what spawns in an area, away from other biomes. A swarm counts once. */
export function mobShares(map: LayeredMap, { biome, special, common = map.mobs[biome] ?? {} }: Area): Record<string, number> {
    const half = special ? .5 : 1;
    const total = Object.values(common).reduce((sum, weight) => sum + weight, 0);
    const shares = Object.fromEntries(Object.entries(common).map(([id, weight]) => [id, half * weight / total]));
    if (special) shares[special] = (shares[special] ?? 0) + half;
    return shares;
}
