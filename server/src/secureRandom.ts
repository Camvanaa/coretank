import { randomInt } from "node:crypto";
import { SANDBOX_ROOM_CODE_ALPHABET, SANDBOX_ROOM_CODE_LENGTH } from "../../shared/src";

// Keep percentage and quarter boundaries exact for both crafting paths.
const CRAFT_RANGE = 1_000_000_000;

export function craftRoll(): number {
    return randomInt(CRAFT_RANGE) / CRAFT_RANGE;
}

export function secureRoomCode(): string {
    let code = "";
    for (let i = 0; i < SANDBOX_ROOM_CODE_LENGTH; i++) {
        code += SANDBOX_ROOM_CODE_ALPHABET[randomInt(SANDBOX_ROOM_CODE_ALPHABET.length)];
    }
    return code;
}
