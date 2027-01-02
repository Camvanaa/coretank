/**
 * Pictures of what programs put into the world. A shot of an inscribed circuit keeps the picture of its barrel
 * (`WEAPON_LOOKS`). The others share its eight style bits and count from `FIRST_LOOK`, so that the two never meet.
 * Append only: the place in the list is the number on the wire.
 */
export const PROGRAM_LOOKS = [
    // Secondary projectiles
    "fireball", "light", "bubble", "saw", "bolt", "rocket", "cross", "nuke", "blackhole",
    // Travel, healing and placement
    "teleport", "recall", "swap", "hook", "heal", "deadlyheal", "beacon",
    // Summons
    "fly", "smallfly", "firebug", "wasp", "rockspirit", "egg", "hollowegg", "deer", "duck", "fish", "worm", "bigworm", "ghost", "grub",
    // Large ones, and what a transmutation leaves
    "holybomb", "gigaholybomb", "meteor", "whitehole", "gigablackhole", "gigawhitehole", "omegablackhole", "omegawhitehole", "cube",
] as const;
export type ProgramLook = (typeof PROGRAM_LOOKS)[number];

const FIRST_LOOK = 128;
/** The same bits as in `lookFlags`. */
const LOW_SHIFT = 12;
const LOW_MASK = 63;
const HIGH_SHIFT = 21;
const HIGH_MASK = 3;

/** Style flags that give a shot this picture. Clear `PROGRAM_LOOK_MASK` first where a shot may have one already. */
export function programLookFlags(look: ProgramLook): number {
    const id = FIRST_LOOK + PROGRAM_LOOKS.indexOf(look);
    return ((id & LOW_MASK) << LOW_SHIFT) | ((id >>> 6) << HIGH_SHIFT);
}

export const PROGRAM_LOOK_MASK = (LOW_MASK << LOW_SHIFT) | (HIGH_MASK << HIGH_SHIFT);

export function programLookOf(styleFlags: number): ProgramLook | undefined {
    const id = ((styleFlags >>> LOW_SHIFT) & LOW_MASK) | (((styleFlags >>> HIGH_SHIFT) & HIGH_MASK) << 6);
    return id >= FIRST_LOOK ? PROGRAM_LOOKS[id - FIRST_LOOK] : undefined;
}

/** What lies on the ground, by its hidden name `ground:program:<kind>`. Its size is the radius and its colour that of the team. */
export const PROGRAM_GROUNDS = [
    "return", "displacement", "vigour", "portal",
    "transmogrify", "metamorphosis", "polymorph", "fervour",
    "shielding", "stillness", "thunder", "buoyancy", "gravity", "projectilethunder", "projectilecube", "vacuum", "glitter",
    "rain", "oil", "poison", "acid", "storm",
    "holybomb", "gigaholybomb", "earthquake", "meteor", "worms",
    "gigablackhole", "gigawhitehole", "omegablackhole", "omegawhitehole",
] as const;
export type ProgramGround = (typeof PROGRAM_GROUNDS)[number];
export const programGround = (kind: ProgramGround): string => `ground:program:${kind}`;

/** The glimmer around a shot, by its hidden name `glow:<colour>`. "faint" is for its own player alone. */
export const PROGRAM_GLOWS = ["red", "orange", "yellow", "green", "blue", "purple", "rainbow", "lamp", "faint"] as const;
export type ProgramGlow = (typeof PROGRAM_GLOWS)[number];
export const programGlow = (glow: ProgramGlow): string => `glow:${glow}`;

/** Name flags travel with tanks and shots, including ones already named for another effect. */
export const PROGRAM_LIGHTS = {
    torch: { flag: 1 << 3, radius: 1200 },
    light: { flag: 1 << 4, radius: 650 },
} as const;
