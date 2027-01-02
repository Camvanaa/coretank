import type { FlyingShot, Origin } from "../types";
import { registerEffect } from "./index";

export function wallOrigin({ bullet }: FlyingShot, nx: number, ny: number): Origin | null {
    const pos = bullet.positionData.values;
    const x = pos.x + nx * 2, y = pos.y + ny * 2;
    if (bullet.domeStopped || bullet.game.arena.domeGrid?.between(pos, { x, y })) return null;
    return { x, y, angle: bullet.getMovementAngle() };
}

function onBounce(id: string, fire: (shot: FlyingShot, origin: Origin) => void, directions = 1): void {
    registerEffect(id, (count, shot) => shot.shape !== "flight" ? null : {
        bounce(_, nx, ny) {
            const origin = wallOrigin(shot, nx, ny);
            if (!origin) return;
            for (let i = 0; i < count; i++) {
                for (let k = 0; k < directions; k++) {
                    fire(shot, { ...origin, angle: origin.angle + k * 2 * Math.PI / directions });
                }
            }
        },
    });
}

function blast(radius: number, points: number) {
    return ({ caster, bullet, rarity }: FlyingShot) => {
        const { x, y } = bullet.positionData.values;
        caster.blast(x, y, radius, points, null, rarity);
    };
}

onBounce("explosive-bounce", blast(155, 37.5));
onBounce("spark-bounce", blast(105, 17.5));
onBounce("lightning-bounce", ({ caster, rarity }, origin) => caster.secondary("lightning", origin, rarity));
onBounce("four-way-light-bounce", ({ caster, rarity }, origin) => caster.secondary("light", origin, rarity), 4);
onBounce("beam-bounce", ({ caster, rarity }, origin) => caster.secondary("beam", origin, rarity));
onBounce("bubble-bounce", ({ caster, rarity }, origin) => caster.secondary("bubble", origin, rarity));
onBounce("clone-bounce", (shot, origin) => shot.caster.copy(shot, origin), 4);
