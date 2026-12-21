import { EXPEDITION as catalog, type Species, type Trait } from "../../../shared/src/catalog/expedition";
import type { EffectId } from "../../../shared/src";
import type { ApplyEffectOptions, ApplyEffectResult } from "../coretank/effects";
import type { CombatActorRef } from "../coretank/damage";
import { NameGroup } from "../Native/FieldGroups";
import LivingEntity, { type ReceiveDamageOptions } from "../Entity/Live";
import { Color, NameFlags } from "../Const/Enums";
import type { Fields } from "./Fields";

const colors = { square: Color.EnemySquare, triangle: Color.EnemyTriangle, pentagon: Color.EnemyPentagon };

export class Mob extends LivingEntity {
    public nameData: NameGroup = new NameGroup(this);
    public readonly hits = new Map<LivingEntity, { damage: number; tick: number }>();
    private readonly hardness: number;
    private charge = -Infinity;
    private direction = 0;
    private readonly label = `mob:${this.kind}:${this.rarity}`;

    constructor(private zone: Fields, public kind: Species, public rarity: number,
                private homeX: number, private homeY: number,
                private traits: readonly Trait[] = catalog.species[kind].traits) {
        super(zone.game);
        const spec = catalog.species[kind];
        this.relationsData.values.team = zone;
        this.nameData.values.name = this.label;
        this.nameData.values.flags = NameFlags.hiddenName;
        this.physicsData.values.size = spec.radius * catalog.size[rarity];
        this.physicsData.values.sides = spec.sides;
        this.physicsData.values.absorbtionFactor = traits.includes("heavy") ? .01 : .3;
        this.styleData.values.color = colors[kind];
        this.healthData.values.health = this.healthData.values.maxHealth = spec.hp * catalog.hp[rarity];
        this.damagePerTick = spec.damage * catalog.damage[rarity];
        this.hardness = catalog.hardness[rarity] * (traits.includes("extraHard") ? catalog.extraHardMultiplier : Number(traits.includes("hard")));
        this.positionData.values.x = homeX;
        this.positionData.values.y = homeY;
    }

    public override countsAsKill() { return true; }
    public override getAutoAimPriority() { return 1; }
    public override isTankLikeTarget() { return true; }

    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        if (effectId === "freeze" && this.traits.includes("immuneFreeze") || effectId === "poison" && this.traits.includes("immunePoison")) {
            return { applied: false, effectId, reason: "immune" };
        }
        return super.applyEffect(effectId, options);
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (!options?.isPoison && this.hardness) {
            const drill = options?.isWeapon ? source?.resolveCombatOwnerLiving()?.talents?.drill : null;
            amount -= this.hardness * (1 - (drill?.hardness ?? 0) / 100);
        }
        if (amount > 0) super.receiveDamage(source, amount, options);
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        const tank = actor?.ownerTank;
        if (!tank || !tank.hash || amount <= 0) return;
        const tick = this.game.tick;
        const hit = this.hits.get(tank);
        this.hits.set(tank, { damage: amount + (hit && tick - hit.tick < 1500 ? hit.damage : 0), tick });
        if (this.traits.includes("charge") && tick - this.charge >= catalog.charge.cooldown) {
            this.charge = tick;
            const { x, y } = tank.positionData.values;
            this.direction = Math.atan2(y - this.positionData.y, x - this.positionData.x);
            this.positionData.angle = this.direction;
            this.nameData.name = this.label + ":charge";
        }
    }

    public override tick(tick: number) {
        super.tick(tick);
        if (!this.hash || this.deletionAnimation) return;
        const age = tick - this.charge;
        const { warn, ticks, speed } = catalog.charge;
        if (age < warn + ticks) {
            const magnitude = age < warn ? 0 : speed;
            this.velocity.x = magnitude * Math.cos(this.direction);
            this.velocity.y = magnitude * Math.sin(this.direction);
            if (age === warn) this.nameData.name = this.label;
        } else {
            const dx = this.homeX - this.positionData.x, dy = this.homeY - this.positionData.y;
            if (dx*dx + dy*dy > catalog.spawn.leash ** 2) {
                const angle = Math.atan2(dy, dx);
                this.velocity.x = 6 * Math.cos(angle);
                this.velocity.y = 6 * Math.sin(angle);
            } else if (age === warn + ticks) this.velocity.x = this.velocity.y = 0;
            else this.velocity.x += catalog.species[this.kind].drift * .1 * Math.cos(tick / 80);
        }
    }

    public override onPassiveDeath() { this.zone.reward(this); }
    public override delete() { this.zone.mobs.delete(this); super.delete(); }
}
