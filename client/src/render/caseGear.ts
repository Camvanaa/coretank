import { WEAPON_BY_ID, type CaseWeaponId } from "../../../shared/src";
import { both, box, discs, part, shape, type BodyPart, type BodyColors, type MobBody } from "./mobParts";

const PI = Math.PI;
const PI2 = Math.PI * 2;
const none = { outline: "none" } as const;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Unified Arsenal Case chassis metals (tactical dark titanium + crisp bright inlay)
const CHASSIS = 0x323b48, CHASSIS_MID = 0x4c5869, CHASSIS_INK = 0x181d25;
const FN_GOLD = 0xffd84d, FN_GOLD_INK = 0x7d580a, FN_SHEEN = 0xfff4c2;
const MW_TRIM = 0x9ef5cc, MW_TRIM_INK = 0x1d5e43;
const WEAR_NICK = 0x222730, WEAR_SCUFF = 0x3a3632, WEAR_ASH = 0x2a2725;

// 1. Ice — Cryo Prism (`frostshard`)
const ICE_BASE = 0x2c4b66, ICE_INK = 0x132436, ICE_CRYSTAL = 0x5ce2ff, ICE_BRIGHT = 0xe8fbff;
// 2. Lightning — Volt Orb (`voltpulse`, PvZ2 Electric Peashooter teal-cyan plasma orb)
const VOLT_BASE = 0x16444b, VOLT_INK = 0x0b2126, VOLT_COIL = 0x1eead0, VOLT_BRIGHT = 0x80fff0, VOLT_ARC = 0xeafffc;
// 3. Fire — Thermonuclear Core (`pyrocore`, heavy nuclear warhead & expanding radiation zone)
const PYRO_BASE = 0x432a25, PYRO_INK = 0x1d100d, PYRO_CORE = 0xff6229, PYRO_HOT = 0xffd447, PYRO_HAZARD = 0xf5b82e;
// 4. Water — Torrent Rail (`hydrojet`)
const HYDRO_BASE = 0x22415c, HYDRO_INK = 0x102130, HYDRO_JET = 0x29b6ff, HYDRO_FOAM = 0xdff8ff;
// 5. Earth — Meteor Breaker (`quakeround`)
const QUAKE_BASE = 0x4d4133, QUAKE_INK = 0x211a12, QUAKE_GOLD = 0xe6b43c, QUAKE_CORE = 0xffe48f;
// 6. Grass — Thorn Volley (`briarneedle`)
const THORN_BASE = 0x2c4a32, THORN_INK = 0x142617, THORN_LEAF = 0x49d463, THORN_TIP = 0xc9ff6b;
// 7. Wind — Gale Cutter (`galereaver`)
const GALE_BASE = 0x244a47, GALE_INK = 0x102624, GALE_TEAL = 0x4ee8c2, GALE_EDGE = 0xe6fff8;

export const CASE_BURST_COLORS = {
    frostshard: 0x62e2ff,
    voltpulse: 0x22ebd4,
    pyrocore: 0xff6229,
    hydrojet: 0x26b4ff,
    quakeround: 0xdfb142,
    briarneedle: 0x56de6b,
    galereaver: 0x5de8c8,
} as const;

const CASE_BURST_SET: ReadonlySet<number> = new Set(Object.values(CASE_BURST_COLORS));
export const isCaseBurstColor = (color: number): boolean => CASE_BURST_SET.has(color);

const bar = (x0: number, x1: number, halfH: number, r = 0) => box(x0, -halfH, x1 - x0, halfH * 2, r);
const hullClear = (s: number) => 56 - s * 0.5;

export const CASE_LOOK_REACH: Readonly<Record<CaseWeaponId, readonly [front: number, side: number]>> = {
    frostshard: [0.44, 0.88],
    voltpulse: [0.38, 0.82],
    pyrocore: [0.32, 0.90],
    hydrojet: [0.48, 0.78],
    quakeround: [0.34, 0.92],
    briarneedle: [0.46, 0.84],
    galereaver: [0.42, 0.94],
};

/** Original flat-vector barrel geometry for all 7 Primal Arsenal Case I elemental weapons. */
export const CASE_BARREL_BUILDERS: Readonly<Record<CaseWeaponId, (s: number, w: number, loaded: boolean) => readonly BodyPart[]>> = {
    // 1. Cryo Prism: faceted frost rails framing a protruding hexagonal ice crystal spearhead.
    frostshard: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 44);
        const collar = vis0 + Math.min(w * 0.3, 13);
        const tipX = hs + w * 0.42;
        const parts: BodyPart[] = [];
        if (loaded) {
            parts.push(
                part(ICE_CRYSTAL, shape([
                    [tipX, 0],
                    [hs + w * 0.08, -hw * 0.72],
                    [hs - w * 0.14, -hw * 0.42],
                    [hs - w * 0.14, hw * 0.42],
                    [hs + w * 0.08, hw * 0.72],
                ]), { outline: ICE_INK, width: 0.68 }),
                part(ICE_BRIGHT, shape([
                    [tipX - w * 0.08, 0],
                    [hs + w * 0.02, -hw * 0.32],
                    [hs - w * 0.08, 0],
                    [hs + w * 0.02, hw * 0.32],
                ]), none),
            );
        }
        parts.push(
            part(ICE_BASE, bar(-hs, hs - w * 0.05, hw * 0.86, w * 0.06), { outline: ICE_INK }),
            part(CHASSIS_MID, both((p, side) => shape([
                [collar, side * hw * 0.48],
                [hs + w * 0.12, side * hw * 1.18],
                [hs - w * 0.04, side * hw * 1.38],
                [collar - 4, side * hw * 0.86],
            ])(p)), { outline: ICE_INK, width: 0.64 }),
            part(ICE_CRYSTAL, bar(collar + 4, hs - w * 0.08, hw * 0.24, w * 0.03), none),
            part(CHASSIS, bar(vis0 - 2, collar, hw * 1.06, w * 0.07), { outline: ICE_INK, width: 0.66 }),
        );
        return parts;
    },

    // 2. Volt Orb: twin forked dark-teal arc prongs cradling a luminous blue-green lightning orb.
    voltpulse: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 46);
        const railStart = vis0 + 11;
        const tipX = hs + w * 0.36;
        const parts: BodyPart[] = [
            part(VOLT_BASE, bar(-hs, railStart + 8, hw * 0.92, w * 0.06), { outline: VOLT_INK }),
            part(VOLT_COIL, bar(railStart, hs + w * 0.06, hw * 0.42, w * 0.05), { outline: VOLT_INK, width: 0.46 }),
            part(VOLT_ARC, bar(railStart + 4, hs - w * 0.02, hw * 0.16, w * 0.02), none),
            part(CHASSIS, both((p, side) => shape([
                [railStart - 2, side * hw * 0.52],
                [tipX, side * hw * 0.46],
                [tipX - w * 0.08, side * hw * 1.12],
                [hs - w * 0.14, side * hw * 1.24],
                [railStart - 2, side * hw * 1.02],
            ])(p)), { outline: VOLT_INK, width: 0.64 }),
            part(VOLT_COIL, both((p, side) => shape([
                [hs - w * 0.04, side * hw * 0.52],
                [tipX - w * 0.04, side * hw * 0.54],
                [tipX - w * 0.14, side * hw * 0.82],
                [hs - w * 0.06, side * hw * 0.82],
            ])(p)), none),
            part(VOLT_COIL, bar(vis0, railStart, hw * 1.14, w * 0.06), { outline: VOLT_INK, width: 0.66 }),
            part(VOLT_BRIGHT, bar(vis0 + 3, railStart - 3, hw * 0.72, w * 0.03), none),
        ];
        if (loaded) {
            const orbX = hs + w * 0.12;
            parts.push(
                part(VOLT_COIL, discs([orbX, 0, hw * 0.58]), { outline: VOLT_INK, width: 0.54 }),
                part(VOLT_BRIGHT, discs([orbX, 0, hw * 0.38]), none),
                part(VOLT_ARC, discs([orbX + w * 0.02, 0, hw * 0.18]), none),
            );
        }
        return parts;
    },

    // 3. Thermonuclear Core: heavy nuclear silo shroud, hazard collar, fission core & protruding warhead tip.
    pyrocore: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 50);
        const collar = vis0 + Math.min(w * 0.34, 17);
        const muzzleX = hs + w * 0.24;
        const parts: BodyPart[] = [];
        if (loaded) {
            parts.push(
                part(CHASSIS_MID, shape([
                    [muzzleX + w * 0.28, 0],
                    [muzzleX + w * 0.06, -hw * 0.64],
                    [muzzleX - w * 0.08, -hw * 0.64],
                    [muzzleX - w * 0.08, hw * 0.64],
                    [muzzleX + w * 0.06, hw * 0.64],
                ]), { outline: PYRO_INK, width: 0.64 }),
                part(PYRO_HOT, shape([
                    [muzzleX + w * 0.20, 0],
                    [muzzleX + w * 0.04, -hw * 0.34],
                    [muzzleX - w * 0.02, 0],
                    [muzzleX + w * 0.04, hw * 0.34],
                ]), none),
            );
        }
        parts.push(
            part(PYRO_BASE, bar(-hs, muzzleX - w * 0.04, hw * 0.98, w * 0.07), { outline: PYRO_INK }),
            part(CHASSIS, both((p, side) => shape([
                [vis0 - 2, side * hw * 0.72],
                [collar + 6, side * hw * 1.48],
                [muzzleX - w * 0.14, side * hw * 1.28],
                [muzzleX - w * 0.22, side * hw * 0.74],
            ])(p)), { outline: PYRO_INK, width: 0.7 }),
            part(PYRO_HAZARD, bar(vis0, collar, hw * 1.12, w * 0.06), { outline: PYRO_INK, width: 0.66 }),
            part(PYRO_INK, both((p, side) => box(vis0 + 3, side > 0 ? hw * 0.28 : -hw * 0.86, Math.max(4, collar - vis0 - 6), hw * 0.58)(p)), none),
            part(PYRO_CORE, bar(collar, muzzleX - w * 0.12, hw * 0.64, w * 0.06), { outline: PYRO_INK, width: 0.56 }),
            part(PYRO_HOT, bar(collar + 4, muzzleX - w * 0.18, hw * 0.30, w * 0.04), none),
            part(CHASSIS_MID, bar(muzzleX - w * 0.18, muzzleX + w * 0.02, hw * 1.10, w * 0.06), { outline: PYRO_INK, width: 0.66 }),
        );
        return parts;
    },

    // 4. Torrent Rail: sleek long hydro-needle bore with dorsal pressure sleeve & bright cyan nozzle.
    hydrojet: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 50);
        const sleeveEnd = vis0 + Math.min(w * 0.45, 18);
        const tipX = hs + w * 0.46;
        return [
            part(HYDRO_BASE, bar(-hs, hs + w * 0.18, hw * 0.76, w * 0.05), { outline: HYDRO_INK }),
            part(HYDRO_JET, shape([
                [tipX, 0],
                [hs + w * 0.06, -hw * 0.64],
                [hs - w * 0.06, -hw * 0.44],
                [hs - w * 0.06, hw * 0.44],
                [hs + w * 0.06, hw * 0.64],
            ]), { outline: HYDRO_INK, width: 0.64 }),
            part(HYDRO_FOAM, bar(sleeveEnd, hs + w * 0.16, hw * 0.22, w * 0.03), none),
            part(CHASSIS, bar(vis0 - 2, sleeveEnd, hw * 1.14, w * 0.08), { outline: HYDRO_INK, width: 0.68 }),
            part(HYDRO_JET, bar(vis0 + 3, sleeveEnd - 4, hw * 0.76, w * 0.04), none),
        ];
    },

    // 5. Meteor Breaker: heavy chamfered siege ram-bore with twin amber-gold kinetic pistons.
    quakeround: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 46);
        const muzzleX = hs + w * 0.30;
        return [
            part(QUAKE_BASE, bar(-hs, muzzleX - w * 0.06, hw * 1.0, w * 0.06), { outline: QUAKE_INK }),
            part(QUAKE_GOLD, both((p, side) => shape([
                [vis0, side * hw * 0.76],
                [hs, side * hw * 1.34],
                [muzzleX, side * hw * 1.06],
                [muzzleX - w * 0.12, side * hw * 0.68],
            ])(p)), { outline: QUAKE_INK, width: 0.7 }),
            part(CHASSIS, shape([
                [muzzleX + w * 0.04, -hw * 0.72],
                [muzzleX + w * 0.04, hw * 0.72],
                [hs - w * 0.08, hw * 0.94],
                [hs - w * 0.08, -hw * 0.94],
            ]), { outline: QUAKE_INK, width: 0.68 }),
            part(QUAKE_CORE, bar(vis0 + 4, hs - w * 0.12, hw * 0.34, w * 0.04), none),
        ];
    },

    // 6. Vine Lasher: coiled botanical vine launcher cradling a glowing lime seed pod when loaded.
    briarneedle: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 42);
        const collar = vis0 + Math.min(w * 0.3, 12);
        const tipX = hs + w * 0.42;
        const parts: BodyPart[] = [
            part(THORN_BASE, bar(-hs, hs, hw * 0.82, w * 0.06), { outline: THORN_INK }),
            part(THORN_LEAF, both((p, side) => shape([
                [collar - 2, side * hw * 0.44],
                [tipX, side * hw * 0.34],
                [hs + w * 0.06, side * hw * 1.14],
                [collar - 2, side * hw * 0.96],
            ])(p)), { outline: THORN_INK, width: 0.62 }),
            part(THORN_TIP, bar(collar + 2, hs + w * 0.04, hw * 0.24, w * 0.03), none),
            part(CHASSIS, bar(vis0 - 2, collar, hw * 1.04, w * 0.06), { outline: THORN_INK, width: 0.64 }),
        ];
        if (loaded) {
            const podX = hs + w * 0.14;
            parts.push(
                part(THORN_LEAF, shape([
                    [podX + w * 0.22, 0],
                    [podX - w * 0.04, -hw * 0.52],
                    [podX - w * 0.18, 0],
                    [podX - w * 0.04, hw * 0.52],
                ]), { outline: THORN_INK, width: 0.52 }),
                part(THORN_TIP, discs([podX, 0, hw * 0.24]), none),
            );
        }
        return parts;
    },

    // 7. Gale Cutter: swept aerodynamic crescent-fork emitter framing a teal wind vane.
    galereaver: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 44);
        const collar = vis0 + Math.min(w * 0.32, 13);
        const tipX = hs + w * 0.40;
        const parts: BodyPart[] = [];
        if (loaded) {
            parts.push(
                part(GALE_TEAL, shape([
                    [tipX, 0],
                    [hs - w * 0.04, -hw * 1.24],
                    [hs + w * 0.06, -hw * 0.46],
                    [hs + w * 0.06, hw * 0.46],
                    [hs - w * 0.04, hw * 1.24],
                ]), { outline: GALE_INK, width: 0.66 }),
                part(GALE_EDGE, shape([
                    [tipX - w * 0.06, 0],
                    [hs + w * 0.08, -hw * 0.62],
                    [hs + w * 0.12, 0],
                    [hs + w * 0.08, hw * 0.62],
                ]), none),
            );
        }
        parts.push(
            part(GALE_BASE, bar(-hs, hs - w * 0.04, hw * 0.84, w * 0.06), { outline: GALE_INK }),
            part(CHASSIS_MID, both((p, side) => shape([
                [collar, side * hw * 0.46],
                [hs + w * 0.16, side * hw * 1.16],
                [hs - w * 0.1, side * hw * 1.46],
                [collar - 4, side * hw * 0.84],
            ])(p)), { outline: GALE_INK, width: 0.64 }),
            part(CHASSIS, bar(vis0 - 2, collar, hw * 1.06, w * 0.07), { outline: GALE_INK, width: 0.66 }),
            part(GALE_TEAL, bar(vis0 + 2, collar - 3, hw * 0.62, w * 0.04), none),
        );
        return parts;
    },
};

/**
 * Append crisp flat-vector CS Wear Finish overlays directly onto any barrel body:
 * - 1 (Factory New): gilded muzzle crown band + bright specular bar
 * - 2 (Minimal Wear): crisp emerald-silver trim bar
 * - 3 (Field-Tested): subtle twin edge nick ticks
 * - 4 (Well-Worn): dark weathered scuff stripe + edge notches
 * - 5 (Battle-Scarred): heavy dark-ash weathering band + jagged battle-scar slash strokes
 */
export function appendWearFinishParts(parts: readonly BodyPart[], s: number, w: number, wearCode: 0 | 1 | 2 | 3 | 4 | 5): readonly BodyPart[] {
    if (!wearCode) return parts;
    const hs = s * 0.5, hw = w * 0.5;
    const xBase = Math.max(hullClear(s) + 2, hs - w * 0.85);
    if (wearCode === 1) {
        return [
            ...parts,
            part(FN_GOLD, bar(hs - w * 0.24, hs - w * 0.04, hw * 0.98, w * 0.04), { outline: FN_GOLD_INK, width: 0.5 }),
            part(FN_SHEEN, bar(xBase, hs - w * 0.28, hw * 0.14, w * 0.02), none),
        ];
    }
    if (wearCode === 2) {
        return [
            ...parts,
            part(MW_TRIM, bar(hs - w * 0.20, hs - w * 0.06, hw * 0.88, w * 0.03), { outline: MW_TRIM_INK, width: 0.42 }),
        ];
    }
    if (wearCode === 3) {
        return [
            ...parts,
            part(WEAR_NICK, shape([[xBase + 4, -hw * 0.72], [xBase + 11, -hw * 0.22], [xBase + 8, -hw * 0.18], [xBase + 1, -hw * 0.68]]), none),
        ];
    }
    if (wearCode === 4) {
        return [
            ...parts,
            part(WEAR_SCUFF, bar(xBase + 2, hs - w * 0.18, hw * 0.52, w * 0.04), none),
            part(WEAR_NICK, shape([[xBase + 4, -hw * 0.82], [xBase + 15, hw * 0.14], [xBase + 11, hw * 0.20], [xBase, -hw * 0.76]]), none),
            part(WEAR_NICK, shape([[hs - w * 0.46, hw * 0.72], [hs - w * 0.24, hw * 0.18], [hs - w * 0.28, hw * 0.12], [hs - w * 0.50, hw * 0.66]]), none),
        ];
    }
    // 5: Battle-Scarred — distinct scarred patina + twin jagged slash notches
    return [
        ...parts,
        part(WEAR_ASH, bar(xBase, hs - w * 0.12, hw * 0.68, w * 0.04), { outline: CHASSIS_INK, width: 0.36 }),
        part(WEAR_NICK, shape([[xBase + 2, -hw * 0.90], [xBase + 18, hw * 0.52], [xBase + 13, hw * 0.60], [xBase - 2, -hw * 0.82]]), none),
        part(WEAR_NICK, shape([[hs - w * 0.42, -hw * 0.78], [hs - w * 0.14, hw * 0.72], [hs - w * 0.19, hw * 0.78], [hs - w * 0.47, -hw * 0.72]]), none),
    ];
}

/** Crisp flat-vector projectile visuals for all 7 Case weapons. */
export const CASE_SHOT_BUILDERS: Readonly<Record<CaseWeaponId, (team: number) => MobBody>> = {
    frostshard: (team) => ({
        reach: 1.38,
        parts: [
            part(team, shape([[1.36, 0], [0.18, -0.92], [-1.06, 0], [0.18, 0.92]]), { outline: ICE_INK, width: 0.52 }),
            part(ICE_CRYSTAL, shape([[1.08, 0], [0.14, -0.64], [-0.74, 0], [0.14, 0.64]]), none),
            part(ICE_BRIGHT, shape([[0.66, 0], [0.08, -0.30], [-0.36, 0], [0.08, 0.30]]), none),
        ],
    }),
    voltpulse: (team) => ({
        reach: 1.26,
        parts: [
            part(team, discs([0, 0, 1.04]), { outline: VOLT_INK, width: 0.52 }),
            part(VOLT_COIL, discs([0, 0, 0.84]), none),
            part(VOLT_BRIGHT, shape([
                [1.14, 0], [0.34, -0.24], [0.58, -0.68], [0.16, -0.36],
                [0, -1.04], [-0.18, -0.36], [-0.66, -0.62], [-0.36, -0.20],
                [-1.12, 0], [-0.36, 0.20], [-0.66, 0.62], [-0.18, 0.36],
                [0, 1.04], [0.16, 0.36], [0.58, 0.68], [0.34, 0.24],
            ]), { outline: VOLT_INK, width: 0.22 }),
            part(VOLT_ARC, discs([0, 0, 0.38]), none),
        ],
    }),
    pyrocore: (team) => ({
        reach: 1.32,
        parts: [
            part(CHASSIS, both((p, side) => shape([
                [-0.58, side * 0.42],
                [-1.16, side * 0.96],
                [-1.16, side * 0.36],
                [-0.78, side * 0.24],
            ])(p)), { outline: PYRO_INK, width: 0.46 }),
            part(team, shape([
                [1.26, 0],
                [0.54, -0.78],
                [-0.78, -0.72],
                [-1.02, -0.44],
                [-1.02, 0.44],
                [-0.78, 0.72],
                [0.54, 0.78],
            ]), { outline: PYRO_INK, width: 0.52 }),
            part(PYRO_HAZARD, box(-0.56, -0.64, 0.34, 1.28, 0.08), { outline: PYRO_INK, width: 0.32 }),
            part(PYRO_CORE, discs([0.24, 0, 0.48]), { outline: PYRO_INK, width: 0.32 }),
            part(PYRO_HOT, discs([0.28, 0, 0.26]), none),
        ],
    }),
    hydrojet: (team) => ({
        reach: 1.44,
        parts: [
            part(team, shape([[1.42, 0], [0.14, -0.76], [-1.14, -0.34], [-0.82, 0], [-1.14, 0.34], [0.14, 0.76]]), { outline: HYDRO_INK, width: 0.5 }),
            part(HYDRO_JET, shape([[1.12, 0], [0.10, -0.48], [-0.78, 0], [0.10, 0.48]]), none),
            part(HYDRO_FOAM, shape([[0.72, 0], [0.06, -0.22], [-0.42, 0], [0.06, 0.22]]), none),
        ],
    }),
    quakeround: (team) => ({
        reach: 1.12,
        parts: [
            part(team, shape([[1.06, -0.34], [1.06, 0.34], [0.34, 1.06], [-0.34, 1.06], [-1.06, 0.34], [-1.06, -0.34], [-0.34, -1.06], [0.34, -1.06]]), { outline: QUAKE_INK, width: 0.54 }),
            part(QUAKE_GOLD, shape([[0.72, -0.22], [0.72, 0.22], [0.22, 0.72], [-0.22, 0.72], [-0.72, 0.22], [-0.72, -0.22], [-0.22, -0.72], [0.22, -0.72]]), none),
            part(QUAKE_CORE, discs([0, 0, 0.34]), none),
        ],
    }),
    briarneedle: (team) => ({
        reach: 1.38,
        parts: [
            part(team, shape([[1.36, 0], [-0.08, -0.82], [-1.02, -0.30], [-0.58, 0], [-1.02, 0.30], [-0.08, 0.82]]), { outline: THORN_INK, width: 0.5 }),
            part(THORN_LEAF, shape([[1.06, 0], [-0.06, -0.50], [-0.54, 0], [-0.06, 0.50]]), none),
            part(THORN_TIP, discs([0.24, 0, 0.24]), none),
        ],
    }),
    galereaver: (team) => ({
        reach: 1.26,
        parts: [
            part(team, shape([[1.1, 0], [-0.24, -1.16], [0.16, -0.44], [0.16, 0.44], [-0.24, 1.16]]), { outline: GALE_INK, width: 0.5 }),
            part(GALE_TEAL, shape([[0.86, 0], [-0.04, -0.82], [0.28, 0], [-0.04, 0.82]]), none),
            part(GALE_EDGE, shape([[0.64, 0], [0.14, -0.42], [0.32, 0], [0.14, 0.42]]), none),
        ],
    }),
};

/** Crisp flat-vector impact burst animations for all 7 Case weapon ShellBurst events. */
export function drawCaseBurst(
    ctx: CanvasRenderingContext2D,
    colorHex: number,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    calm: boolean,
    clip?: ((c: CanvasRenderingContext2D) => void) | null,
): void {
    const fade = Math.max(0, 1 - t);
    if (fade <= 0.01) return;
    const easeOut = 1 - fade * fade;
    const maxR = Math.max(14, radius * scale);
    const curR = maxR * (calm ? 0.86 : 0.36 + 0.64 * easeOut);

    ctx.save();
    if (clip) {
        clip(ctx);
        ctx.clip();
    }
    ctx.translate(sx, sy);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const fill = `#${colorHex.toString(16).padStart(6, "0")}`;
    const stroke = "#18202c";

    // Expanding flat ring + subtle translucent disc
    ctx.globalAlpha = (calm ? 0.14 : 0.22) * fade;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(0, 0, curR, 0, PI2);
    ctx.fill();

    ctx.globalAlpha = (calm ? 0.56 : 0.86) * fade;
    ctx.beginPath();
    ctx.arc(0, 0, curR, 0, PI2);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(3, 8 * scale * (0.45 + 0.55 * fade));
    ctx.stroke();
    ctx.strokeStyle = fill;
    ctx.lineWidth = Math.max(1.8, 4.4 * scale * (0.45 + 0.55 * fade));
    ctx.stroke();

    // Signature geometric spokes (8-point nuclear blast for pyrocore, 6-star for frost/volt, 4-cross for others)
    if (!calm) {
        const isPyro = colorHex === CASE_BURST_COLORS.pyrocore;
        const count = isPyro ? 8 : colorHex === CASE_BURST_COLORS.frostshard || colorHex === CASE_BURST_COLORS.voltpulse ? 6 : 4;
        const rot = colorHex === CASE_BURST_COLORS.galereaver ? t * 1.4 : Math.PI / count;
        const inner = curR * (isPyro ? 0.38 : 0.52);
        const outer = curR * (isPyro ? 1.14 : 1.08);
        ctx.globalAlpha = 0.86 * fade;
        ctx.strokeStyle = isPyro ? "#ffd447" : fill;
        ctx.lineWidth = Math.max(1.8, (isPyro ? 4.8 : 3.6) * scale * fade);
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
            const a = rot + (i * PI2) / count;
            const c = Math.cos(a), s = Math.sin(a);
            ctx.moveTo(c * inner, s * inner);
            ctx.lineTo(c * outer, s * outer);
        }
        ctx.stroke();
        if (isPyro) {
            // Secondary hot shockwave ring inside the initial nuclear flash
            ctx.globalAlpha = 0.85 * fade;
            ctx.beginPath();
            ctx.arc(0, 0, curR * 0.62, 0, PI2);
            ctx.strokeStyle = "#fff1b8";
            ctx.lineWidth = Math.max(1.5, 3.8 * scale * fade);
            ctx.stroke();
        }
    }

    ctx.restore();
}

/** Live proximity electric aura around a flying Volt Orb (`voltpulse`). */
export function drawCaseLiveAura(
    ctx: CanvasRenderingContext2D,
    zapRadius: number,
    orbRadius: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean,
): void {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Subtle translucent teal-cyan electric field showing exact proximity zap reach
    ctx.globalAlpha = calm ? 0.08 : 0.10 + 0.03 * Math.sin(now * 0.012);
    ctx.fillStyle = "#1eead0";
    ctx.beginPath();
    ctx.arc(0, 0, zapRadius, 0, PI2);
    ctx.fill();

    // Dashed blue-green perimeter ring (subtle team tint accent)
    ctx.globalAlpha = 0.56;
    ctx.setLineDash([14, 12]);
    ctx.lineDashOffset = calm ? 0 : -(now * 0.045) % 26;
    ctx.beginPath();
    ctx.arc(0, 0, zapRadius, 0, PI2);
    ctx.strokeStyle = "#0e5e59";
    ctx.lineWidth = 4.6;
    ctx.stroke();
    ctx.strokeStyle = "#26f5dc";
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.setLineDash([]);

    // 3 orbiting crackling flat-vector electric sparks tightly hugging the orb
    if (!calm) {
        const baseRot = now * 0.0052;
        const rInner = Math.max(14, orbRadius * 1.25);
        const rOuter = Math.min(zapRadius * 0.52, orbRadius * 2.15);
        ctx.globalAlpha = 0.88;
        ctx.beginPath();
        for (let i = 0; i < 3; i++) {
            const a = baseRot + (i * PI2) / 3;
            const aMid = a + 0.34;
            const aEnd = a + 0.68;
            ctx.moveTo(Math.cos(a) * rInner, Math.sin(a) * rInner);
            ctx.lineTo(Math.cos(aMid) * rOuter, Math.sin(aMid) * rOuter);
            ctx.lineTo(Math.cos(aEnd) * rInner, Math.sin(aEnd) * rInner);
        }
        ctx.strokeStyle = colors.outline(teamHex, "shade");
        ctx.lineWidth = 5.2;
        ctx.stroke();
        ctx.strokeStyle = "#a6fff5";
        ctx.lineWidth = 2.4;
        ctx.stroke();
    }

    ctx.restore();
}

/** Grounded Case weapon zones: `ground:case:nuke` (expanding nuclear blast) and `ground:case:vine` (rooted vine sentry). */
export function drawCaseGround(
    ctx: CanvasRenderingContext2D,
    name: string,
    radius: number,
    remainingTicks: number,
    angle: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean,
): void {
    if (radius <= 2) return;
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    if (name === "ground:case:vine") {
        const total = Math.max(1, Math.ceil(WEAPON_BY_ID.briarneedle.briarneedle!.durationSec * 25));
        const life = clamp01(remainingTicks / total);
        const fadeOut = life < 0.12 ? life / 0.12 : 1;

        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        // Subtle emerald attack-reach zone
        ctx.globalAlpha = 0.09 * fadeOut;
        ctx.fillStyle = "#3dc95c";
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.fill();

        // Dashed emerald whip-reach perimeter + subtle team ring
        ctx.globalAlpha = 0.72 * fadeOut;
        ctx.setLineDash([14, 10]);
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 6.5;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.setLineDash([]);

        // Remaining lifetime arc around central root mound
        const rootR = Math.max(24, Math.min(40, radius * 0.17));
        if (life > 0.01) {
            ctx.globalAlpha = 0.88 * fadeOut;
            ctx.beginPath();
            ctx.arc(0, 0, rootR + 10, -PI * 0.5, -PI * 0.5 + life * PI2);
            ctx.strokeStyle = "#c9ff6b";
            ctx.lineWidth = 3.8;
            ctx.stroke();
        }

        // Rooted soil & dark botanical mound
        ctx.globalAlpha = 0.96 * fadeOut;
        ctx.beginPath();
        ctx.arc(0, 0, rootR, 0, PI2);
        ctx.fillStyle = "#244729";
        ctx.fill();
        ctx.strokeStyle = "#102112";
        ctx.lineWidth = 4.6;
        ctx.stroke();

        // 5 swaying flat-vector serrated vine leaves radiating from the root
        const sway = calm ? 0 : Math.sin(now * 0.0045) * 0.12;
        for (let i = 0; i < 5; i++) {
            const a = sway + (i * PI2) / 5;
            const len = rootR * 1.65;
            const w = rootR * 0.42;
            ctx.save();
            ctx.rotate(a);
            ctx.beginPath();
            ctx.moveTo(rootR * 0.35, 0);
            ctx.quadraticCurveTo(len * 0.55, -w, len, 0);
            ctx.quadraticCurveTo(len * 0.55, w, rootR * 0.35, 0);
            ctx.closePath();
            ctx.fillStyle = i % 2 === 0 ? "#42c75b" : "#34a84c";
            ctx.fill();
            ctx.strokeStyle = "#122615";
            ctx.lineWidth = 3.6;
            ctx.stroke();
            ctx.restore();
        }

        // Directional thorny vine lash head facing the last targeted enemy (`angle`)
        ctx.save();
        ctx.rotate(angle);
        const headLen = rootR * 1.38;
        ctx.beginPath();
        ctx.moveTo(headLen, 0);
        ctx.lineTo(rootR * 0.12, -rootR * 0.62);
        ctx.lineTo(-rootR * 0.42, -rootR * 0.38);
        ctx.lineTo(-rootR * 0.42, rootR * 0.38);
        ctx.lineTo(rootR * 0.12, rootR * 0.62);
        ctx.closePath();
        ctx.fillStyle = "#56de6b";
        ctx.fill();
        ctx.strokeStyle = "#102112";
        ctx.lineWidth = 4.2;
        ctx.stroke();

        // Bright lime vine bud core + team dot
        ctx.beginPath();
        ctx.arc(rootR * 0.14, 0, rootR * 0.34, 0, PI2);
        ctx.fillStyle = "#c9ff6b";
        ctx.fill();
        ctx.strokeStyle = "#102112";
        ctx.lineWidth = 2.8;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(-rootR * 0.18, 0, rootR * 0.18, 0, PI2);
        ctx.fillStyle = teamFill;
        ctx.fill();
        ctx.restore();

        ctx.restore();
        return;
    }

    if (name !== "ground:case:nuke") return;

    const total = Math.max(1, Math.ceil(WEAPON_BY_ID.pyrocore.pyrocore!.durationSec * 25));
    const life = clamp01(remainingTicks / total);
    const progress = 1 - life;
    const fadeOut = life < 0.12 ? life / 0.12 : 1;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Outer radiation/thermal fallout disc — intensifies subtly as dwell threat grows
    ctx.globalAlpha = (0.14 + 0.12 * progress) * fadeOut;
    ctx.fillStyle = "#ff5a1f";
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.fill();

    // Inner superheated core band
    ctx.globalAlpha = (0.16 + 0.12 * progress) * fadeOut;
    ctx.fillStyle = "#ffb833";
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.56, 0, PI2);
    ctx.fill();

    // Expanding thermal shockwave ripple ring(s) moving outward toward live boundary
    if (calm) {
        ctx.globalAlpha = 0.42 * fadeOut;
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.56, 0, PI2);
        ctx.strokeStyle = "#ffd447";
        ctx.lineWidth = 3.6;
        ctx.stroke();
    } else {
        const phase = (now * 0.00145) % 1;
        for (let k = 0; k < 2; k++) {
            const p = (phase + k * 0.5) % 1;
            const ringR = radius * (0.22 + 0.76 * p);
            ctx.globalAlpha = (1 - p) * 0.64 * fadeOut;
            ctx.beginPath();
            ctx.arc(0, 0, ringR, 0, PI2);
            ctx.strokeStyle = p < 0.5 ? "#fff0b3" : "#ff8533";
            ctx.lineWidth = 4.4 * (1 - 0.35 * p);
            ctx.stroke();
        }
    }

    // Crisp flat-vector nuclear radiation trefoil emblem at ground zero
    const rot = calm ? -PI / 6 : -PI / 6 + now * 0.00055;
    const bladeOuter = Math.max(24, Math.min(72, radius * 0.28));
    const bladeInner = bladeOuter * 0.36;
    const centerR = bladeOuter * 0.22;

    ctx.globalAlpha = 0.88 * fadeOut;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
        const a0 = rot + (i * PI2) / 3 - 0.46;
        const a1 = rot + (i * PI2) / 3 + 0.46;
        ctx.moveTo(Math.cos(a0) * bladeOuter, Math.sin(a0) * bladeOuter);
        ctx.arc(0, 0, bladeOuter, a0, a1);
        ctx.arc(0, 0, bladeInner, a1, a0, true);
        ctx.closePath();
    }
    ctx.fillStyle = "#ffd447";
    ctx.fill();
    ctx.strokeStyle = "#2b130d";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, centerR, 0, PI2);
    ctx.fillStyle = "#fff5cf";
    ctx.fill();
    ctx.strokeStyle = "#2b130d";
    ctx.lineWidth = 3.6;
    ctx.stroke();

    // Bold dark-rimmed fiery perimeter + team ownership border at exact live radius
    ctx.globalAlpha = 0.94 * fadeOut;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, PI2);
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = 9.5;
    ctx.stroke();
    ctx.strokeStyle = teamFill;
    ctx.lineWidth = 5;
    ctx.stroke();

    // Glowing nuclear shockwave inner edge
    ctx.globalAlpha = 0.88 * fadeOut;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(8, radius - 5), 0, PI2);
    ctx.strokeStyle = "#ff7a29";
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Remaining duration arc
    if (life > 0.01) {
        ctx.globalAlpha = 0.9 * fadeOut;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(10, radius - 11), -PI * 0.5, -PI * 0.5 + life * PI2);
        ctx.strokeStyle = "#ffe580";
        ctx.lineWidth = 3.4;
        ctx.stroke();
    }

    ctx.restore();
}

const hydroScratch: number[] = [];
const hydroSegCache = new Map<string, readonly number[]>();

function resolveHydroSegments(
    name: string,
    worldX: number,
    worldY: number,
    worldAngle: number,
    halfLen: number,
): readonly number[] {
    if (name.length > 18) {
        const cached = hydroSegCache.get(name);
        if (cached) return cached;
        const parsed: number[] = [];
        let start = 18;
        while (start < name.length) {
            const sep = name.indexOf(";", start);
            const end = sep === -1 ? name.length : sep;
            const c1 = name.indexOf(",", start);
            const c2 = c1 === -1 || c1 >= end ? -1 : name.indexOf(",", c1 + 1);
            const c3 = c2 === -1 || c2 >= end ? -1 : name.indexOf(",", c2 + 1);
            if (c3 !== -1 && c3 < end) {
                const ax = Number(name.slice(start, c1));
                const ay = Number(name.slice(c1 + 1, c2));
                const bx = Number(name.slice(c2 + 1, c3));
                const by = Number(name.slice(c3 + 1, end));
                if (Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(bx) && Number.isFinite(by)) {
                    parsed.push(ax, ay, bx, by);
                }
            }
            if (sep === -1) break;
            start = sep + 1;
        }
        if (parsed.length > 0) {
            if (hydroSegCache.size >= 64) {
                const oldest = hydroSegCache.keys().next().value;
                if (oldest !== undefined) hydroSegCache.delete(oldest);
            }
            hydroSegCache.set(name, parsed);
            return parsed;
        }
    }
    hydroScratch.length = 0;
    const dx = halfLen * Math.cos(worldAngle);
    const dy = halfLen * Math.sin(worldAngle);
    hydroScratch.push(worldX - dx, worldY - dy, worldX + dx, worldY + dy);
    return hydroScratch;
}

/**
 * Torrent Rail (`hydrojet`) segmented rushing water ribbon (`ground:case:hydro` or `ground:case:hydro:ax,ay,bx,by;...`).
 * Exact hitbox capsule `width` matching `livingOnLine`, with team rim, layered deep/bright hydro stream,
 * flowing white-cyan surge chevrons & foam droplets.
 */
export function drawCaseHydroTrail(
    ctx: CanvasRenderingContext2D,
    name: string,
    worldX: number,
    worldY: number,
    worldAngle: number,
    halfLen: number,
    width: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean,
): void {
    const segs = resolveHydroSegments(name, worldX, worldY, worldAngle, halfLen);
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Exact hitbox capsule: dark team-shade outer rim + bold team border
    ctx.beginPath();
    for (let i = 0; i < segs.length; i += 4) {
        ctx.moveTo(segs[i], segs[i + 1]);
        ctx.lineTo(segs[i + 2], segs[i + 3]);
    }
    ctx.strokeStyle = teamStroke;
    ctx.lineWidth = width;
    ctx.stroke();

    ctx.strokeStyle = teamFill;
    ctx.lineWidth = Math.max(8, width - 9);
    ctx.stroke();

    // Deep hydro channel separating team rim from rushing stream
    ctx.strokeStyle = "#104569";
    ctx.lineWidth = width * 0.62;
    ctx.stroke();

    // Primary pressurized torrent stream + bright aqua core
    ctx.strokeStyle = "#1eaef7";
    ctx.lineWidth = width * 0.48;
    ctx.stroke();

    ctx.strokeStyle = "#7ae6ff";
    ctx.lineWidth = width * 0.24;
    ctx.stroke();

    // Flowing directional surge chevrons + crisp white-cyan foam droplets batched across segments
    const flow = calm ? 0 : (now * 0.085) % 58;
    const beadShift = calm ? 0 : (now * 0.045) % 72;
    const step = 58;
    const wing = width * 0.17;
    const back = width * 0.14;
    const backFwd = back * 0.6;
    const beadR = width * 0.075;
    const dotR = width * 0.14;

    let hasChevrons = false;
    let hasShortDots = false;
    ctx.beginPath();
    for (let i = 0; i < segs.length; i += 4) {
        const ax = segs[i], ay = segs[i + 1];
        const bx = segs[i + 2], by = segs[i + 3];
        const dx = bx - ax, dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len < 6) {
            hasShortDots = true;
            continue;
        }
        const ux = dx / len, uy = dy / len;
        const nx = -uy, ny = ux;
        for (let dist = flow; dist < len - back; dist += step) {
            const cx = ax + ux * dist;
            const cy = ay + uy * dist;
            ctx.moveTo(cx - ux * back + nx * wing, cy - uy * back + ny * wing);
            ctx.lineTo(cx + ux * backFwd, cy + uy * backFwd);
            ctx.lineTo(cx - ux * back - nx * wing, cy - uy * back - ny * wing);
            hasChevrons = true;
        }
    }
    if (hasChevrons) {
        ctx.strokeStyle = "#e6fbff";
        ctx.lineWidth = Math.max(2, width * 0.065);
        ctx.stroke();
    }

    if (hasShortDots) {
        ctx.beginPath();
        for (let i = 0; i < segs.length; i += 4) {
            const ax = segs[i], ay = segs[i + 1];
            if (Math.hypot(segs[i + 2] - ax, segs[i + 3] - ay) < 6) {
                ctx.moveTo(ax + dotR, ay);
                ctx.arc(ax, ay, dotR, 0, PI2);
            }
        }
        ctx.fillStyle = "#e6fbff";
        ctx.fill();
    }

    let hasBeads = false;
    ctx.beginPath();
    for (let i = 0; i < segs.length; i += 4) {
        const ax = segs[i], ay = segs[i + 1];
        const bx = segs[i + 2], by = segs[i + 3];
        const dx = bx - ax, dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len < 6) continue;
        const ux = dx / len, uy = dy / len;
        const nx = -uy, ny = ux;
        const beadCount = Math.max(1, Math.floor(len / 72));
        for (let k = 0; k < beadCount; k++) {
            const d = ((len * (k + 0.5)) / beadCount + beadShift) % len;
            const side = k % 2 === 0 ? 1 : -1;
            const off = side * width * 0.21;
            const fx = ax + ux * d + nx * off;
            const fy = ay + uy * d + ny * off;
            ctx.moveTo(fx + beadR, fy);
            ctx.arc(fx, fy, beadR, 0, PI2);
            hasBeads = true;
        }
    }
    if (hasBeads) {
        ctx.fillStyle = "#dff8ff";
        ctx.fill();
    }
    ctx.restore();
}
