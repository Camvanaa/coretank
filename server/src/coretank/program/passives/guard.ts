import { SERVER_TPS } from "../../../../../shared/src";
import { StyleFlags } from "../../../Const/Enums";
import type TankBody from "../../../Entity/Tank/TankBody";
import { canHitInArea, isShot, livingInCircle } from "../../abilities/area";
import { EnergyArcShield } from "../../shields/ArcShield";
import { arenaLightOf } from "../../vision";
import { registerPassive, type MountedCaster, type Passive, type PassiveFactory } from "../passives";

interface SavedLayer {
    readonly fraction?: number;
    readonly recoverAtTick: number | null;
}

// The tank survives a program edit, but all of its barrels are replaced.
const saved = new WeakMap<TankBody, Map<string, SavedLayer>>();

class Layer implements Passive {
    public arc?: EnergyArcShield;
    private readonly key: string;

    constructor(private readonly caster: MountedCaster, private readonly sector: boolean, occurrence: number) {
        const { tank, instanceId, weaponIndex } = caster;
        this.key = `${instanceId ?? `mount:${weaponIndex}`}:${sector}:${occurrence}`;
        (tank.programShields ??= new Set()).add(this);
    }

    // The first sync is after the hull's level and talent bonuses have been applied.
    public syncPositions() {
        const { tank, barrel } = this.caster;
        const maxHealth = tank.healthData.values.maxHealth * (this.sector ? .08 : .06);
        if (!this.arc) {
            const old = saved.get(tank)?.get(this.key);
            this.arc = new EnergyArcShield({
                ownerTank: tank, angleOffsetRad: barrel.definition.angle, radiusMultiplier: 1.35,
                halfArcRad: this.sector ? Math.PI / 4 : Math.PI, maxHealth,
                initialHealth: old?.fraction === undefined ? undefined : maxHealth * old.fraction,
                recoverAtTick: old?.recoverAtTick, brokenRecoverTicks: 8 * SERVER_TPS, brokenRecoverRatio: 1,
                regenDelayTicks: Infinity, regenPerTick: 0,
            });
        } else if (maxHealth !== this.arc.config.maxHealth) {
            this.arc.scaleHealth(maxHealth / this.arc.config.maxHealth);
        }
        const entity = this.arc.entity;
        if (!entity) return;
        const hidden = tank.isPhased();
        entity.setLowered(hidden);
        if (hidden) entity.styleData.flags &= ~StyleFlags.isVisible;
        else entity.styleData.flags |= StyleFlags.isVisible;
        entity.syncTransformToOwner();
    }

    public tick(tick: number) {
        if (this.arc?.recoverAtTick == null) return;
        this.arc.tick(tick, !this.caster.tank.effects.summary.canRegenShieldOrForcefield);
        if (this.arc.entity) this.syncPositions();
    }

    public destroy() {
        const { tank } = this.caster;
        tank.programShields?.delete(this);
        if (!this.arc) return;
        const { entity, recoverAtTick } = this.arc;
        let layers = saved.get(tank);
        if (!layers) saved.set(tank, layers = new Map());
        layers.set(this.key, { fraction: entity && !entity.isBroken ? entity.currentHealth / entity.healthData.maxHealth : undefined, recoverAtTick });
        entity?.removeImmediately();
        this.arc.onOwnerDestroyed();
    }
}

const shield = (sector: boolean): PassiveFactory => (caster, occurrence) => new Layer(caster, sector, occurrence);
registerPassive("ring-shield", shield(false));
registerPassive("sector-shield", shield(true));

function torch(electric: boolean): PassiveFactory {
    return caster => {
        const { tank } = caster;
        const remove = arenaLightOf(tank.game.arena)?.addProgramLight?.(tank, "torch");
        return {
            tick(tick) {
                if (!electric || tick % 10 || tank.isPhased()) return;
                const muzzle = caster.muzzle();
                const enemies = livingInCircle(tank.game, muzzle.x, muzzle.y, 120, unit =>
                    unit !== tank && !isShot(unit) && canHitInArea(tank, unit));
                for (const target of enemies) caster.hurt(target, 2, "lightning", caster.rarity, "indirect", muzzle);
            },
            destroy() { remove?.(); },
        };
    };
}

registerPassive("torch", torch(false));
registerPassive("arc-lamp", torch(true));
