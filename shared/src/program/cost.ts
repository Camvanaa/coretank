import { circuit } from "../catalog/circuits";
import { FIRE_POINTS } from "../catalog/multipliers";
import type { Rarity } from "../catalog/rarity";
import type { ProgramEntry } from "./types";

/** Fire points that an entry takes of the capacity of its barrel and of the core. */
export const entryFP = (entry: ProgramEntry): number => "circuit" in entry
    ? circuit(entry.circuit)?.fp ?? 0
    : Math.ceil(FIRE_POINTS[entry.barrel] / 2) + (entry.variant ? 1 : 0);

export const programFP = (program: readonly ProgramEntry[]): number => program.reduce((sum, entry) => sum + entryFP(entry), 0);

/** The highest rarity of the barrels inscribed into a program, or null without any. */
export function highestInscribed(program: readonly ProgramEntry[]): Rarity | null {
    let highest: Rarity | null = null;
    for (const entry of program) if ("barrel" in entry && (highest === null || entry.rarity > highest)) highest = entry.rarity;
    return highest;
}

/** The rarity of whatever has none of its own: the lowest one inscribed, or Common. */
export function baseRarity(program: readonly ProgramEntry[]): Rarity {
    let lowest: Rarity | null = null;
    for (const entry of program) if ("barrel" in entry && (lowest === null || entry.rarity < lowest)) lowest = entry.rarity;
    return lowest ?? 0;
}
