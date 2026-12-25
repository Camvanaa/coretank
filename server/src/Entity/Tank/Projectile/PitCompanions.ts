import { EXPEDITION } from "../../../../../shared/src/catalog/expedition";
import { PositionFlags } from "../../../Const/Enums";
import { wallsBetween } from "../../../Physics/SolidWalls";
import { isShot, livingInCircle } from "../../../coretank/abilities/area";
import { AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ, isSeekerBlinded, isTargetTargetableByAutoAim } from "../../../coretank/vision";
import type LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import type TankBody from "../TankBody";
import Bullet from "./Bullet";
import Drone from "./Drone";
import { pitShot } from "./PitShots";

export class PitCompanions {
    private readonly slots: (Blade | Beast | null)[];
    private readonly due = [0, 0, 0];
    private refill = 0;
    private spread = 0;
    private readonly hits = new WeakMap<LivingEntity, number>();
    private readonly offset: number;
    private readonly count: number;

    constructor(private barrel: Barrel, private owner: TankBody, private type: "blade" | "beast") {
        this.slots = Array(type === "blade" ? 3 : 2).fill(null);
        const mounts = owner.loadout!.weapons.map(w => w.kind === "orbitblades");
        this.offset = 3 * mounts.slice(0, barrel.definition.weaponIndex).filter(Boolean).length;
        this.count = 3 * mounts.filter(Boolean).length;
    }

    public clear() {
        for (const unit of this.slots) if (unit?.hash) unit.destroy(false);
        this.slots.fill(null);
    }

    public tick(tick: number, enabled: boolean) {
        const { owner, barrel, slots } = this;
        if (!owner.hash || owner.deletionAnimation || owner.healthData.health <= 0) return this.clear();
        this.spread = Math.max(0, Math.min(8, this.spread + (enabled && owner.inputs.attemptingShot() ? 1 : -1)));
        for (const [i, unit] of slots.entries()) {
            if (!unit || unit.hash && !unit.deletionAnimation && unit.healthData.health > 0) continue;
            slots[i] = null;
            this.due[i] = (unit.lostAt ?? tick) + 62;
            if (this.type === "beast" && !this.refill) this.refill = 75 - (tick - (unit.lostAt ?? tick)) * 75 / barrel.currentReloadTime();
        }
        for (let i = 0; i < slots.length; i++) {
            let unit = slots[i];
            if (!unit && enabled) {
                if (this.type === "beast") {
                    if (this.refill) continue;
                    unit = new Beast(barrel, owner, i);
                    if (this.due[i] && slots.some((s, j) => j !== i && !s)) this.refill = 75;
                } else {
                    if (tick < this.due[i]) continue;
                    unit = new Blade(barrel, owner, this.hits);
                }
                slots[i] = unit;
                if (owner.talents) unit.applyTalents(owner.talents);
                owner.onWeaponFired();
                owner.talentShot();
                owner.game.arena.onWeaponProjectileFired?.(owner, unit.weaponIndex, unit.meterShotId);
            }
            if (unit instanceof Blade) {
                // As fast as one blade after the other may hit: 10 ticks apart, for which the price stands
                const angle = tick * .21 + 2 * Math.PI * (i + this.offset) / this.count;
                unit.place(angle, owner.physicsData.size * (1.5 + 1.7 * this.spread / 8), enabled);
            }
        }
        if (enabled && this.refill) this.refill = Math.max(0, this.refill - 75 / barrel.currentReloadTime());
    }
}

class Blade extends Bullet {
    private active = false;
    public lostAt?: number;
    public override destroy(animate = true) {
        this.lostAt ??= this.game.tick;
        super.destroy(animate);
    }

    constructor(barrel: Barrel, private owner: TankBody, private hits: WeakMap<LivingEntity, number>) {
        super(barrel, owner, owner.definition, 0);
        pitShot(this, "blade");
        this.physicsData.values.size = 20 * EXPEDITION.size[this.rarity];
        this.physicsData.values.absorbtionFactor = this.physicsData.values.pushFactor = 0;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.hasCustomCollision = true;
        this.lifeLength = Infinity;
        this.baseAccel = this.baseSpeed = 0;
    }

    public place(a: number, distance: number, enabled: boolean) {
        const { x, y } = this.owner.positionData.values;
        const dx = Math.cos(a) * distance, dy = Math.sin(a) * distance;
        const free = this.game.arena.domeGrid?.freeWay(x, y, x + dx, y + dy, this.physicsData.size) ?? 1;
        this.positionData.x = x + dx * free;
        this.positionData.y = y + dy * free;
        this.positionData.angle = a + Math.PI / 2;
        this.active = enabled && free === 1 && !wallsBetween(this.game, x, y, this.positionData.x, this.positionData.y);
    }

    public override shouldCollideWith(other: ObjectEntity) {
        const { x, y } = this.owner.positionData.values;
        return this.active && this.owner.canFireWeapons() && !this.owner.deletionAnimation &&
            !wallsBetween(this.game, x, y, other.positionData.x, other.positionData.y);
    }

    public override tryCustomImpact(other: LivingEntity) {
        if (other.isShield() || isShot(other)) return false;
        if ((this.hits.get(other) ?? 0) <= this.game.tick) {
            this.hits.set(other, this.game.tick + 10);
            this.strike(other);
        }
        return true;
    }
}

class Beast extends Drone {
    public lostAt?: number;
    public override destroy(animate = true) {
        this.lostAt ??= this.game.tick;
        super.destroy(animate);
    }
    private ready = 0;
    private crouch = 0;
    private leap = 0;
    private biting = false;
    private prey?: LivingEntity;
    private readonly struck = new Set<LivingEntity>();

    constructor(barrel: Barrel, private owner: TankBody, private side: number) {
        super(barrel, owner, owner.definition, 0);
        pitShot(this, "beast");
        this.ai.enabled = false;
        this.physicsData.values.sides = 1;
        this.physicsData.values.size = 20 * EXPEDITION.size[this.rarity];
        this.physicsData.values.pushFactor = 0;
        this.hasCustomCollision = true;
        this.baseAccel = this.baseSpeed = 0;
        this.positionData.values.x = owner.positionData.x;
        this.positionData.values.y = owner.positionData.y;
    }

    public override stopsAtWater() { return true; }
    public override onSolidWallContact() { this.leap = 0; this.biting = false; }
    public override shouldCollideWith(other: ObjectEntity) {
        if (!other.healthData) return true;
        return !this.resting && !this.owner.deletionAnimation && (other.isProjectile() || other.isShield() || this.biting);
    }

    public override tryCustomImpact(other: LivingEntity) {
        if (other.isShield() || isShot(other)) return false;
        if (this.biting && !this.struck.has(other) && !wallsBetween(this.game, this.positionData.x, this.positionData.y, other.positionData.x, other.positionData.y)) {
            this.struck.add(other);
            this.strike(other);
        }
        return true;
    }

    public override tick(tick: number) {
        this.tickMixin(tick);
        if (!this.hash || this.deletionAnimation) return;
        const { owner } = this, { x, y } = owner.positionData.values, pos = this.positionData.values;
        const distance = Math.hypot(x - pos.x, y - pos.y);
        this.biting = false;
        if (!owner.hash || !this.barrelEntity.hash || owner.deletionAnimation) return this.destroy(false);
        if (this.resting || distance > 700) {
            if (this.crouch) this.nameData!.name = "pit:beast";
            this.leap = this.crouch = 0;
            if (this.resting) return this.setVelocity(0, 0);
        } else if (this.crouch) {
            if (tick < this.crouch) return this.setVelocity(0, 0);
            this.crouch = 0;
            this.nameData!.name = "pit:beast";
            this.leap = 300;
            this.struck.clear();
            this.ready = tick + 30;
        }
        if (this.leap) {
            this.biting = true;
            this.setVelocity(pos.angle, Math.min(26, this.leap));
            this.leap = Math.max(0, this.leap - 26);
            return;
        }
        if (distance <= 700 && tick < this.ready - 6 && this.prey?.hash && !this.prey.deletionAnimation) {
            const to = this.prey.positionData.values;
            if (Math.hypot(to.x - x, to.y - y) <= 600 && !wallsBetween(this.game, pos.x, pos.y, to.x, to.y)) return this.setVelocity(0, 0);
        }
        if (distance <= 700 && tick >= this.ready - 6 && !isSeekerBlinded(owner)) {
            let nearest = 600, prey: LivingEntity | undefined;
            for (const unit of livingInCircle(this.game, x, y, nearest, u => !u.isProjectile() && !u.isShield() && !u.isPhased() &&
                u.relationsData.values.team !== owner.relationsData.values.team && u.damageReduction > 0 &&
                isTargetTargetableByAutoAim(u, pos.x, pos.y, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ))) {
                const to = unit.positionData.values, d = Math.hypot(to.x - x, to.y - y);
                if (d <= nearest && !wallsBetween(this.game, pos.x, pos.y, to.x, to.y)) { nearest = d; prey = unit; }
            }
            if (prey) {
                this.prey = prey;
                this.positionData.angle = Math.atan2(prey.positionData.y - pos.y, prey.positionData.x - pos.x);
                this.crouch = tick + 6;
                this.nameData!.name = "pit:crouch";
                return this.setVelocity(0, 0);
            }
        }
        const angle = owner.positionData.angle + (this.side ? 1 : -1) * Math.PI / 2;
        const dx = x + 150 * Math.cos(angle) - pos.x, dy = y + 150 * Math.sin(angle) - pos.y;
        this.positionData.angle = Math.atan2(dy, dx);
        this.setVelocity(this.positionData.angle, Math.min(distance > 700 ? 32 : this.barrelEntity.bulletAccel, Math.hypot(dx, dy)));
    }
}
