import { VisualEventKind } from "../../../../../shared/src";
import type ObjectEntity from "../../Object";
import type { VectorAbstract } from "../../../Physics/Vector";

/** Where a shell comes down, for those on the side of who fired it and for everybody else. */
export const OWN_MARK = 0x00b2e1, FOE_MARK = 0xf14e54;
/** Above every other unit, as what is thrown flies over them. */
export const TOP = 0x3fffffff;

/** Puts something thrown over walls and units where it is after a share `t` of its way: nearer to the eye in the middle of it. */
export function fly(unit: ObjectEntity, from: VectorAbstract, to: VectorAbstract, t: number, radius: number): void {
    unit.positionData.x = from.x + t * (to.x - from.x);
    unit.positionData.y = from.y + t * (to.y - from.y);
    unit.physicsData.size = radius * (1 + Math.sin(t * Math.PI));
}

/** Marks for the whole flight what the explosion will reach. */
export function markLanding({ game, relationsData }: ObjectEntity, to: VectorAbstract, radius: number, ticks: number): void {
    game.emitVisualEvent({ kind: VisualEventKind.LandingMark, x: to.x, y: to.y, radius, color: OWN_MARK, durationMs: ticks * 40 },
        { team: relationsData.values.team, color: FOE_MARK });
}

/** The share of the damage that is left for a unit so far from the middle, of which the edge loses `falloff`. */
export function blastShare({ positionData: { values: { x, y } } }: ObjectEntity, radius: number, falloff: number, target: ObjectEntity): number {
    const { values: to } = target.positionData, away = Math.max(0, Math.hypot(to.x - x, to.y - y) - target.physicsData.values.size);
    return 1 - falloff * Math.min(1, away / radius);
}
