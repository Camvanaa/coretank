import { SERVER_TPS, WEAPON_BY_ID } from "../../../../../shared/src";
import Writer from "../../../Coder/Writer";
import { ClientBound } from "../../../Const/Enums";
import { Slab } from "../../../Entity/Tank/Projectile/ForgeGround";
import type TankBody from "../../../Entity/Tank/TankBody";
import { livingInBox } from "../../abilities/area";
import { hasAnyStealthEffect } from "../../vision";
import { registerAct } from "../acts";
import { makeShotBarrel } from "../secondary";
import type { TankAct } from "../types";

function wall(parallel: boolean): TankAct {
    return (caster, slot) => {
        const { tank, weaponIndex, rarity } = caster;
        if (!tank.game.entities.canSpawnProgramShot()) return;
        const barrel = makeShotBarrel(tank, weaponIndex, rarity, 0, null, 0, 0, Infinity);
        barrel.definition.bullet.slab = WEAPON_BY_ID.slabcaster.slab;
        if (Slab.summon(barrel, tank, parallel, () => caster.vacate(slot))) caster.occupy(slot);
    };
}

registerAct("cross-wall", wall(false));
registerAct("parallel-wall", wall(true));
registerAct("phase-out", ({ tank }) => {
    tank.applyEffect("phase", { durationSec: 2, sourceKey: "phase-out" });
});

const eyes = new WeakMap<TankBody, Eye>();
const radius = 3500;

/** A private minimap overlay. Never put the targets themselves into the viewer's world. */
class Eye {
    public until = 0;
    private last = "";

    constructor(private readonly tank: TankBody) {}

    public beforeContacts(tick: number) {
        const { tank } = this, { game, cameraEntity } = tank;
        const client = cameraEntity.getClient();
        const done = tick >= this.until || !tank.hash || !!tank.deletionAnimation || tank.inTransit ||
            cameraEntity.cameraData.values.player !== tank || !client?.ws || client.terminated;
        if (done) {
            game.entities.weaponAreas.delete(this);
            eyes.delete(tank);
        }
        if (!client?.ws || client.terminated || client.camera !== cameraEntity) return;
        const marks: { x: number; y: number }[] = [];
        if (!done && !tank.effects.summary.isBlinded) {
            const { x, y } = tank.positionData.values, { team } = tank.relationsData.values;
            const enemies = livingInBox(game, x, y, radius, radius, unit => unit !== tank && unit.isTankLikeTarget() &&
                (team === null || unit.relationsData.values.team !== team) && !hasAnyStealthEffect(unit) &&
                (unit.positionData.x - x) ** 2 + (unit.positionData.y - y) ** 2 <= radius ** 2);
            for (const unit of enemies) marks.push({ x: Math.round(unit.positionData.x), y: Math.round(unit.positionData.y) });
        }
        const message = JSON.stringify({ type: "eye", marks });
        if (message === this.last) return;
        this.last = message;
        client.send(new Writer().u8(ClientBound.SuperEvent).stringNT(message).write(true));
    }
}

registerAct("radar-scan", ({ tank }) => {
    let eye = eyes.get(tank);
    if (!eye) {
        eyes.set(tank, eye = new Eye(tank));
        tank.game.entities.weaponAreas.add(eye);
    }
    eye.until = tank.game.tick + 8 * SERVER_TPS;
    eye.beforeContacts(tank.game.tick);
});
