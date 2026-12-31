import type { CaseWeaponId } from "../../../shared/src";
import { both, box, discs, part, shape, type BodyPart, type MobBody } from "./mobParts";

const PI2 = Math.PI * 2;
const none = { outline: "none" } as const;

// Unified Arsenal Case chassis metals (tactical dark titanium + crisp bright inlay)
const CHASSIS = 0x323b48, CHASSIS_MID = 0x4c5869, CHASSIS_INK = 0x181d25;
const FN_GOLD = 0xffd84d, FN_GOLD_INK = 0x7d580a, FN_SHEEN = 0xfff4c2;
const MW_TRIM = 0x9ef5cc, MW_TRIM_INK = 0x1d5e43;
const WEAR_NICK = 0x222730, WEAR_SCUFF = 0x3a3632, WEAR_ASH = 0x2a2725;

// 1. Ice — Cryo Prism (`frostshard`)
const ICE_BASE = 0x2c4b66, ICE_INK = 0x132436, ICE_CRYSTAL = 0x5ce2ff, ICE_BRIGHT = 0xe8fbff;
// 2. Lightning — Volt Repeater (`voltpulse`)
const VOLT_BASE = 0x362e57, VOLT_INK = 0x18132b, VOLT_COIL = 0xa970ff, VOLT_ARC = 0xfff094;
// 3. Fire — Inferno Heavy (`pyrocore`)
const PYRO_BASE = 0x462b27, PYRO_INK = 0x1f110f, PYRO_CORE = 0xff5a26, PYRO_HOT = 0xffcf59;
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
    voltpulse: 0xb47aff,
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

    // 2. Volt Repeater: twin stepped magnetic accelerator rails + 3 glowing violet induction bands.
    voltpulse: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 46);
        const railStart = vis0 + 10;
        const tipX = hs + w * 0.34;
        return [
            part(VOLT_BASE, bar(-hs, railStart + 6, hw * 0.9, w * 0.06), { outline: VOLT_INK }),
            part(VOLT_COIL, bar(railStart, tipX - w * 0.08, hw * 0.34, w * 0.04), { outline: VOLT_INK, width: 0.4 }),
            part(VOLT_ARC, bar(railStart + 4, tipX - w * 0.14, hw * 0.15, w * 0.02), none),
            part(CHASSIS, both((p, side) => shape([
                [railStart - 2, side * hw * 0.44],
                [tipX, side * hw * 0.38],
                [tipX - w * 0.12, side * hw * 1.08],
                [railStart - 2, side * hw * 1.04],
            ])(p)), { outline: VOLT_INK, width: 0.64 }),
            part(VOLT_COIL, bar(vis0, railStart, hw * 1.12, w * 0.06), { outline: VOLT_INK, width: 0.66 }),
            part(VOLT_ARC, bar(vis0 + 3, railStart - 3, hw * 0.7, w * 0.03), none),
        ];
    },

    // 3. Inferno Heavy: thick armored blast shroud + glowing molten chamber + twin vent fins.
    pyrocore: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 48);
        const collar = vis0 + Math.min(w * 0.34, 16);
        const muzzleX = hs + w * 0.28;
        return [
            part(PYRO_BASE, bar(-hs, muzzleX - w * 0.08, hw * 0.96, w * 0.07), { outline: PYRO_INK }),
            part(CHASSIS, both((p, side) => shape([
                [vis0 - 2, side * hw * 0.68],
                [collar + 6, side * hw * 1.44],
                [muzzleX - w * 0.16, side * hw * 1.24],
                [muzzleX - w * 0.26, side * hw * 0.74],
            ])(p)), { outline: PYRO_INK, width: 0.7 }),
            part(PYRO_CORE, bar(collar - 2, muzzleX, hw * 0.66, w * 0.06), { outline: PYRO_INK, width: 0.6 }),
            part(PYRO_HOT, bar(collar + 4, muzzleX - w * 0.08, hw * 0.34, w * 0.04), none),
            part(CHASSIS_MID, bar(muzzleX - w * 0.18, muzzleX + w * 0.02, hw * 1.04, w * 0.06), { outline: PYRO_INK, width: 0.64 }),
        ];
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

    // 6. Thorn Volley: agile tapered botanical twin-fang barrel with lime bio-channel.
    briarneedle: (s, w) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 42);
        const collar = vis0 + Math.min(w * 0.3, 12);
        const tipX = hs + w * 0.44;
        return [
            part(THORN_BASE, bar(-hs, hs, hw * 0.8, w * 0.06), { outline: THORN_INK }),
            part(THORN_LEAF, both((p, side) => shape([
                [collar - 2, side * hw * 0.42],
                [tipX, side * hw * 0.24],
                [hs + w * 0.06, side * hw * 1.08],
                [collar - 2, side * hw * 0.94],
            ])(p)), { outline: THORN_INK, width: 0.62 }),
            part(THORN_TIP, bar(collar + 2, hs + w * 0.16, hw * 0.24, w * 0.03), none),
            part(CHASSIS, bar(vis0 - 2, collar, hw * 1.02, w * 0.06), { outline: THORN_INK, width: 0.64 }),
        ];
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
        reach: 1.25,
        parts: [
            part(team, shape([[1.22, 0], [0.15, -0.78], [-0.95, 0], [0.15, 0.78]]), { outline: ICE_INK, width: 0.5 }),
            part(ICE_CRYSTAL, shape([[0.96, 0], [0.12, -0.52], [-0.66, 0], [0.12, 0.52]]), none),
            part(ICE_BRIGHT, shape([[0.56, 0], [0.06, -0.22], [-0.32, 0], [0.06, 0.22]]), none),
        ],
    }),
    voltpulse: (team) => ({
        reach: 1.22,
        parts: [
            part(team, shape([[1.18, 0], [0.22, -0.62], [-0.98, -0.34], [-0.64, 0], [-0.98, 0.34], [0.22, 0.62]]), { outline: VOLT_INK, width: 0.5 }),
            part(VOLT_COIL, shape([[0.86, 0], [0.16, -0.36], [-0.54, 0], [0.16, 0.36]]), none),
            part(VOLT_ARC, discs([0.16, 0, 0.24]), none),
        ],
    }),
    pyrocore: (team) => ({
        reach: 1.12,
        parts: [
            part(team, discs([0, 0, 1.04]), { outline: PYRO_INK, width: 0.52 }),
            part(PYRO_CORE, discs([0, 0, 0.74]), none),
            part(PYRO_HOT, discs([0.1, 0, 0.40]), none),
        ],
    }),
    hydrojet: (team) => ({
        reach: 1.32,
        parts: [
            part(team, shape([[1.3, 0], [0.1, -0.54], [-1.05, -0.22], [-0.75, 0], [-1.05, 0.22], [0.1, 0.54]]), { outline: HYDRO_INK, width: 0.48 }),
            part(HYDRO_JET, shape([[1.02, 0], [0.08, -0.32], [-0.7, 0], [0.08, 0.32]]), none),
            part(HYDRO_FOAM, shape([[0.64, 0], [0.05, -0.14], [-0.36, 0], [0.05, 0.14]]), none),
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
        reach: 1.24,
        parts: [
            part(team, shape([[1.22, 0], [-0.1, -0.64], [-0.88, -0.2], [-0.52, 0], [-0.88, 0.2], [-0.1, 0.64]]), { outline: THORN_INK, width: 0.48 }),
            part(THORN_LEAF, shape([[0.94, 0], [-0.08, -0.36], [-0.46, 0], [-0.08, 0.36]]), none),
            part(THORN_TIP, discs([0.2, 0, 0.18]), none),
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

    // Signature geometric spokes (e.g., 6-star for frost/volt, 4-cross for quake/pyro)
    if (!calm) {
        const count = colorHex === CASE_BURST_COLORS.frostshard || colorHex === CASE_BURST_COLORS.voltpulse ? 6 : 4;
        const rot = colorHex === CASE_BURST_COLORS.galereaver ? t * 1.4 : Math.PI / count;
        const inner = curR * 0.52;
        const outer = curR * 1.08;
        ctx.globalAlpha = 0.82 * fade;
        ctx.strokeStyle = fill;
        ctx.lineWidth = Math.max(1.6, 3.6 * scale * fade);
        for (let i = 0; i < count; i++) {
            const a = rot + (i * PI2) / count;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
            ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
            ctx.stroke();
        }
    }

    ctx.restore();
}
