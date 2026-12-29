import { basePenetration, pvp, RECAST_INHALING, SERVER_TPS, type WeaponProfile } from "../../../../shared/src";
import { EntityTags, InputFlags, PositionFlags, Stat } from "../../Const/Enums";
import { wallsBetween } from "../../Physics/SolidWalls";
import { isShot, livingInCircle } from "../../coretank/abilities/area";
import { applyProjectileShieldWeaken } from "../../coretank/shields/absorption";
import type { Mob } from "../../expedition/Mob";
import type LivingEntity from "../Live";
import type Barrel from "./Barrel";
import type TankBody from "./TankBody";
import Boomerang from "./Projectile/Boomerang";
import { ProximityMine } from "./Projectile/FrozenGround";
import Harpoon from "./Projectile/Harpoon";
import { StormShot } from "./Projectile/StormShots";
import Trap from "./Projectile/Trap";

/** Unthickened penetration absorbed from singleHit shots whose health is unchanged by partial weaken. */
const absorbedMobPen = new WeakMap<LivingEntity, number>();

export function canRecastAbsorb(tank: TankBody, barrel: Barrel, unit: LivingEntity): boolean {
    if (!isShot(unit)) return false;
    if (!unit.isPhysical || !unit.physicsData.values.sides) return false;
    if (unit.isCover() || unit.isShield() || unit.isDeployable()) return false;
    if (unit.relationsData.values.team === tank.relationsData.values.team) return false;
    if (unit.isPhased() || unit.damageReduction <= 0) return false;
    if (unit.positionData.values.flags & PositionFlags.canMoveThroughWalls) return false;
    if (unit instanceof Trap || unit instanceof Boomerang || unit instanceof Harpoon || unit instanceof ProximityMine) return false;
    if (unit instanceof StormShot && unit.isGrounded) return false;
    if (unit.hasCustomCollision && !(unit.isSkillDamageSource() ? unit.collidesWithOutline() : unit.shouldCollideWith(barrel))) return false;
    if (unit.entityTags & EntityTags.isMob && ["stone", "mine"].includes((unit as Mob).kind)) return false;
    return true;
}

/** Per-mount Recaster scrap store and forward intake cone. Runs before contacts so caught shots cannot hit the hull. */
export class Recaster {
    private scrapCount = 0;
    private releasedTicks = 0;
    private lastFiredTick = -Infinity;
    private active = false;
    private readonly seen = new WeakSet<LivingEntity>();
    private readonly index: number;

    constructor(
        private readonly barrel: Barrel,
        private readonly tank: TankBody,
        private readonly rules: NonNullable<WeaponProfile["recast"]>,
    ) {
        this.index = barrel.definition.weaponIndex ?? -1;
        tank.game.entities.weaponAreas.add(this);
    }

    public get scrap() { return this.scrapCount; }
    public get inhaling() { return this.active; }
    public get meter() { return (this.scrapCount & (RECAST_INHALING - 1)) | (this.active ? RECAST_INHALING : 0); }

    public consume(tick: number): number {
        const used = this.scrapCount;
        this.scrapCount = 0;
        this.lastFiredTick = tick;
        this.releasedTicks = 0;
        this.active = false;
        if (this.barrel.hash) this.barrel.charge = 0;
        return used;
    }

    public interrupt() {
        this.releasedTicks = 0;
        this.active = false;
        if (this.barrel.hash) this.barrel.charge = this.meter;
    }

    public destroy() {
        this.active = false;
        this.scrapCount = 0;
        this.tank.game.entities.weaponAreas.delete(this);
    }

    public beforeContacts(tick: number) {
        const { tank, barrel, rules } = this;
        if (!barrel.hash || !tank.hash || tank.deletionAnimation) {
            this.active = false;
            tank.game.entities.weaponAreas.delete(this);
            return;
        }
        if (tank.inTransit) {
            this.active = false;
            this.releasedTicks = 0;
            barrel.charge = this.meter;
            return;
        }
        const holding = !!(tank.inputs.flags & (InputFlags.leftclick | InputFlags.autoFire));
        if (holding) this.releasedTicks = 0;
        else this.releasedTicks++;

        const delayTicks = Math.ceil(rules.delaySec * SERVER_TPS);
        const lockTicks = Math.ceil(rules.lockSec * SERVER_TPS);
        this.active = !holding &&
            !tank.isSpawnProtected() &&
            !tank.isPhased() &&
            tank.canFireWeapons() &&
            tank.effects.summary.canTriggerPassives &&
            !(tank.weaponReady[this.index] > tick) &&
            this.releasedTicks >= delayTicks &&
            tick >= this.lastFiredTick + lockTicks;

        if (this.active) this.absorb();
        barrel.charge = this.meter;
    }

    private ownPenetration(): number {
        const { tank, barrel } = this;
        const mode = tank.game.arena?.multipliers ?? pvp;
        const statLevels = tank.cameraEntity.cameraData?.values.statLevels.values;
        return (statLevels ? basePenetration(statLevels[Stat.BulletPenetration]) : 2) *
            barrel.definition.bullet.health * mode.penetration[barrel.definition.bullet.rarity ?? 0];
    }

    private absorb() {
        const { tank, barrel, rules } = this, { game } = tank;
        const { x, y } = tank.getWorldPosition();
        const angle = tank.getWorldAngle() + barrel.definition.angle;
        const muzzleAlong = barrel.physicsData.values.size + (barrel.definition.distance || 0) * tank.scaleFactor;
        const muzzlePerp = barrel.definition.offset * tank.scaleFactor;
        const mx = x + Math.cos(angle) * muzzleAlong - Math.sin(angle) * muzzlePerp;
        const my = y + Math.sin(angle) * muzzleAlong + Math.cos(angle) * muzzlePerp;
        if (wallsBetween(game, x, y, mx, my) || game.arena.domeGrid?.between({ x, y }, { x: mx, y: my })) return;

        const { reach, halfArcDeg, power, limit } = rules;
        const c = Math.cos(angle), s = Math.sin(angle);
        const half = halfArcDeg * Math.PI / 180, edgeX = Math.cos(half), edgeY = Math.sin(half);
        const cap = power * this.ownPenetration();

        const shots = livingInCircle(game, mx, my, reach, u => {
            if (this.seen.has(u) || !canRecastAbsorb(tank, barrel, u)) return false;
            const dx = u.positionData.x - mx, dy = u.positionData.y - my;
            const ahead = dx * c + dy * s, side = Math.abs(dy * c - dx * s);
            if (ahead < -u.physicsData.size) return false;
            if (side * edgeX > ahead * edgeY) {
                const d = Math.max(0, Math.min(reach, ahead * edgeX + side * edgeY));
                if ((ahead - d * edgeX) ** 2 + (side - d * edgeY) ** 2 > u.physicsData.size ** 2) return false;
            }
            return !game.arena.shortcutAt(u.positionData.x, u.positionData.y) &&
                !wallsBetween(game, mx, my, u.positionData.x, u.positionData.y) &&
                !game.arena.domeGrid?.between({ x: mx, y: my }, u.positionData.values);
        });

        for (const shot of shots) {
            if (!shot.hash || shot.deletionAnimation) continue;
            this.seen.add(shot);
            const thickness = shot.roundThickness;
            const beforeHp = shot.healthData.values.health / thickness;
            const pen = Math.max(0, beforeHp - (absorbedMobPen.get(shot) ?? 0));
            if (pen <= cap + 1e-6) {
                shot.destroy(false);
            } else {
                const ratio = (pen - cap) / pen;
                applyProjectileShieldWeaken(shot, ratio);
                if (shot.healthData.values.health / thickness >= beforeHp - 1e-6) {
                    absorbedMobPen.set(shot, (absorbedMobPen.get(shot) ?? 0) + cap);
                }
            }
            if (this.scrapCount < limit) this.scrapCount++;
        }
    }
}
