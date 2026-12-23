import { EXPEDITION, type Species } from "./catalog/expedition";
import type { LocalizedText } from "./catalog/i18n";
import { mobShares, type Biome, type LayeredMap } from "./layeredMap";
import { zoneMap } from "./zoneMap";

/** A part of a zone in which a species spawns. */
export interface Habitat {
    readonly zone: (typeof EXPEDITION.zones)[number]["id"];
    /** Missing in the zones without biomes. */
    readonly biome?: Biome;
    /** The named place it is typical of. Without one, the habitat is the biome or the zone as a whole. */
    readonly place?: LocalizedText;
    /** Its part in what spawns there, from 0 to 1, less where the ground holds fewer mobs. A swarm counts once. */
    readonly share: number;
}

/**
 * Where a species spawns by itself, the place where it is most common first. Empty for Bosses and for what other mobs
 * release.
 */
export function habitatsOf(species: Species): Habitat[] {
    const habitats: Habitat[] = [];
    for (const zone of EXPEDITION.zones) {
        if ("map" in zone) {
            const map: LayeredMap = zone.map;
            // The usual ground of a biome differs in density only, so its best area stands for all of them
            for (const biome of map.biomes) {
                const density = Math.max(...map.areas.filter((area) => area.biome === biome && !area.special).map((area) => area.density));
                habitats.push({ zone: zone.id, biome, share: density * (mobShares(map, { biome, difficulty: 0, density })[species] ?? 0) });
            }
            for (const area of map.areas) {
                if (area.special === species) habitats.push({ zone: zone.id, biome: area.biome, place: area.name, share: area.density * mobShares(map, area)[species] });
            }
            // What swims is not in the tables of the ground. The lake that holds the most of them counts as its place.
            for (const { at: [col, row], mob, most } of map.lakes) {
                if (mob !== species) continue;
                const { biome, name } = zoneMap(zone.id).layers!.area(col, row);
                habitats.push({ zone: zone.id, biome, place: name, share: most / 10 });
            }
        } else {
            const total = zone.mobs.reduce((sum, { weight }) => sum + weight, 0);
            habitats.push({ zone: zone.id, share: (zone.mobs.find(({ id }) => id === species)?.weight ?? 0) / total });
        }
    }
    return habitats.filter(({ share }) => share > 0).sort((a, b) => b.share - a.share);
}
