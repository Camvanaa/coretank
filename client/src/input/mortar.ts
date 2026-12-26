import { WEAPON_BY_ID, computeWeaponStats, tankModel } from "../../../shared/src";
import type { WorldState } from "../protocol/state";

export interface Mortars {
    /** The ways they point, relative to the tank. */
    readonly angles: readonly number[];
    readonly minRange: number;
    readonly range: number;
}

interface Point {
    readonly x: number;
    readonly y: number;
}

/** So far from the edge of the screen the landing point stays. */
const EDGE = 70;
const NONE: readonly string[] = [];

/** The talents of the own tank. */
export function ownTalents(state: WorldState): readonly string[] {
    return state.zone?.unit.talents ?? window.__DIEP_NATIVE__?.loadouts.getSelectedLoadout()?.talents ?? NONE;
}

let known: { build: number; talents: readonly string[]; tuning: WorldState["tuning"]; mortars: Mortars } | undefined;

/** The Mortars on the own tank, or null without any. */
export function ownMortars(state: WorldState): Mortars | null {
    const build = state.camera?.tank ?? -1;
    const weapons = (state.builds.get(build)?.weapons ?? []).filter(({ kind }) => WEAPON_BY_ID[kind]?.lob || WEAPON_BY_ID[kind]?.fog);
    if (!weapons.length) return null;
    const talents = ownTalents(state);
    if (known?.build === build && known.talents === talents && known.tuning === state.tuning) return known.mortars;
    const model = tankModel(state.builds.get(build)!.weapons);
    const mortars = {
        angles: [...new Set(weapons.map(({ aim = 0 }) => aim * Math.PI / 180))],
        minRange: Math.min(...weapons.map(({ kind }) => WEAPON_BY_ID[kind].lob?.minRange ?? 0)),
        range: Math.max(...weapons.map((weapon) => computeWeaponStats(weapon, talents, undefined, model).range ?? 0)),
    };
    known = { build, talents, tuning: state.tuning, mortars };
    return mortars;
}

/**
 * How far from the tank an aim stick points: its deflection chooses between the nearest and the furthest a Mortar
 * reaches, on the screen as with a cursor. `from` and `to` are the corners of the screen in the world.
 */
export function stickDistance({ minRange, range }: Mortars, reach: number, angle: number, tank: Point, from: Point, to: Point): number {
    const ux = Math.cos(angle), uy = Math.sin(angle);
    const seen = Math.min(Math.abs(((ux > 0 ? to : from).x - tank.x) / ux), Math.abs(((uy > 0 ? to : from).y - tank.y) / uy));
    return minRange + reach * Math.max(0, Math.min(range, seen - EDGE) - minRange);
}
