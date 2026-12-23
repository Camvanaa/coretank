import { EXPEDITION as catalog, type Species } from "../../../shared/src/catalog/expedition";
import { Color } from "../Const/Enums";
import type LivingEntity from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import { Mob } from "./Mob";

/** Never moves and never attacks. No shot gets past it, whoever fired it; drones do. */
class Thicket extends Mob {
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.physicsData.values.absorbtionFactor = 0;
        this.styleData.values.color = Color.VenomBarrel;
    }

    /** The shots of other mobs are on its own team, so that only the contact itself can stop them. */
    protected override receiveKnockback(entity: ObjectEntity) {
        if (!entity.isProjectileFlag || entity.isDrone() || entity.relationsData.values.team !== this.relationsData.values.team) return;
        entity.setVelocity(0, 0);
        entity.destroy(true);
    }

    /** A player's shot stays where it hit until it is used up, or flies on once the Thicket is gone. */
    public override onCollisionHit(victim: LivingEntity) {
        if (victim.isProjectile() && !victim.isDrone() && this.healthData.values.health > 0) victim.setVelocity(0, 0);
    }
}

/** Rolls about and never attacks. When it is destroyed it throws back every tank and mob nearby, without damage. */
class Marble extends Mob {
    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.styleData.values.color = Color.FrostBarrel;
    }

    public override onPassiveDeath() {
        const { radius, push } = catalog.marble;
        const { x, y } = this.positionData.values;
        for (const unit of [...this.zone.players.values(), ...this.zone.mobs]) {
            if (unit === this || unit.isProjectileFlag || unit.deletionAnimation || unit.isPhased()) continue;
            const dx = unit.positionData.values.x - x, dy = unit.positionData.values.y - y, distance = Math.hypot(dx, dy);
            // The walls and the water stop what is thrown, as they stop every movement
            if (distance > 0 && distance <= radius) unit.applyExternalKnockback(push * dx / distance, push * dy / distance);
        }
        super.onPassiveDeath();
    }
}

/** The mobs with a class of their own. */
export const MOB_CLASSES: Partial<Record<Species, typeof Mob>> = { thicket: Thicket, marble: Marble };
