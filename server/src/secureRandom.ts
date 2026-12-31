import { randomInt } from "node:crypto";
import { SANDBOX_ROOM_CODE_ALPHABET, SANDBOX_ROOM_CODE_LENGTH } from "../../shared/src";

// Keep percentage and quarter boundaries exact for both crafting paths.
const CRAFT_RANGE = 1_000_000_000;
// Exact decimal precision (< 2^48 - 1) for HSR 0.6% / 5.1% / 6% Warp probability thresholds.
const WARP_RANGE = 1_000_000_000_000;

export function craftRoll(): number {
    return randomInt(CRAFT_RANGE) / CRAFT_RANGE;
}

export function warpRoll(): number {
    return randomInt(WARP_RANGE) / WARP_RANGE;
}

export function secureRoomCode(): string {
    let code = "";
    for (let i = 0; i < SANDBOX_ROOM_CODE_LENGTH; i++) {
        code += SANDBOX_ROOM_CODE_ALPHABET[randomInt(SANDBOX_ROOM_CODE_ALPHABET.length)];
    }
    return code;
}

export function pickRandom<T>(items: readonly T[]): T {
    return items[randomInt(items.length)];
}
