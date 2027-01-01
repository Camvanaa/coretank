import { VisualEventKind, type EffectId } from "../../../shared/src";
import { EXPEDITION as catalog, mobChargeScale, type Species } from "../../../shared/src/catalog/expedition";
import { PYRAMID_MOVES, PYRAMID_SPECIES } from "../../../shared/src/catalog/pyramidMobs";
import { HealthFlags, PhysicsFlags, StyleFlags } from "../Const/Enums";
import type { CombatActorRef } from "../coretank/damage";
import type { ApplyEffectOptions, ApplyEffectResult } from "../coretank/effects";
import type LivingEntity from "../Entity/Live";
import type { ReceiveDamageOptions } from "../Entity/Live";
import type ObjectEntity from "../Entity/Object";
import type { Fields } from "./Fields";
import { Mob } from "./Mob";
import { alive } from "./SuperSkills";

/** Light query contract exposed by server/src/expedition/Light.ts on Fields.light. */
export interface ZoneLight {
    lit(x: number, y: number): boolean;
}

/** Safe light circle exposed by Pharaoh during Blackout for Light.ts. */
export interface SafeLightZone {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
}

export function zoneLight(zone: { readonly game: Fields["game"]; readonly light?: ZoneLight | null }): ZoneLight | null {
    return zone.light ?? null;
}

class PyramidMob extends Mob {
    protected override otherCollisionDamage(other: LivingEntity): number {
        if (!this.damagePerTick && other.isProjectile()) return catalog.wear * catalog.damage[this.rarity];
        if (!other.isProjectile() && this.isBusy) return 0;
        return super.otherCollisionDamage(other);
    }

    public override destroy(animate = true) {
        this.skill?.cancel();
        this.brain?.reset();
        this.clearSummons();
        super.destroy(animate);
    }
}

/**
 * Dormant in darkness until illuminated (via Fields.light, or immediately when light is null)
 * or damaged. Awake swarms charge sequentially; Epic+ tucks into a 60% damage-reduction shell.
 */
export class Scarab extends PyramidMob {
    private static readonly packTurns = new WeakMap<object, { nextIndex: number; nextAt: number }>();
    private awake = false;
    private shellUntil = 0;
    public breakFormation?: () => void;

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.reducesHits = true;
        this.nameData.name = `${this.label}:dormant`;
    }

    public get isAwake() { return this.awake; }
    public get inShell() { return this.game.tick < this.shellUntil; }
    public override get isBusy() { return this.inShell || super.isBusy; }
    public override get canTrigger() { return this.awake && !this.inShell && super.canTrigger; }
    public override get hullAbsorption() { return !this.awake || this.inShell ? 0 : super.hullAbsorption; }

    public wake() {
        if (this.awake) return;
        this.awake = true;
        if (this.nameData.name === `${this.label}:dormant`) this.nameData.name = this.label;
    }

    public wakeImmediate() {
        this.wake();
    }

    public sleep() {
        this.awake = false;
        this.shellUntil = 0;
        this.nameData.name = `${this.label}:dormant`;
        this.halt();
    }

    public tuckShell(ticks: number = PYRAMID_MOVES.scarab.shellTicks) {
        this.shellUntil = this.game.tick + ticks;
        this.nameData.name = `${this.label}:shell`;
        this.halt();
    }

    protected override reduceHit(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        let net = super.reduceHit(source, amount, options);
        if (this.inShell && net > 0) net *= 1 - PYRAMID_MOVES.scarab.shellReduction;
        return net;
    }

    public override onPassiveDamaged(amount: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onPassiveDamaged(amount, source, actor);
        if (amount > 0) this.wake();
    }

    protected override onCrystalShieldBlocked(absorbed: number, source: LivingEntity | null, actor: CombatActorRef | null) {
        super.onCrystalShieldBlocked(absorbed, source, actor);
        if (absorbed > 0) this.wake();
    }

    public override applyEffect(...args: Parameters<Mob["applyEffect"]>) {
        const result = super.applyEffect(...args);
        if (this.jammed || this.held) this.breakFormation?.();
        return result;
    }

    public override applyPhysics() {
        if (!this.awake || this.inShell) this.halt();
        super.applyPhysics();
    }

    protected override onReturn() {
        this.shellUntil = 0;
        const light = zoneLight(this.zone);
        if (light && !light.lit(this.homeX, this.homeY)) this.sleep();
        else if (this.nameData.name === `${this.label}:shell`) this.nameData.name = this.label;
    }

    public override healAfterRest(forceReset = false) {
        this.shellUntil = 0;
        super.healAfterRest(forceReset);
        const light = zoneLight(this.zone);
        if (light && !light.lit(this.positionData.values.x, this.positionData.values.y)) this.sleep();
        else if (this.awake) this.nameData.name = this.label;
    }

    public override tick(tick: number) {
        if (this.shellUntil && tick >= this.shellUntil) {
            this.shellUntil = 0;
            if (this.awake && this.nameData.name === `${this.label}:shell`) this.nameData.name = this.label;
        }
        if (!this.awake && this.hash && !this.deletionAnimation) {
            const light = zoneLight(this.zone);
            if (!light || light.lit(this.positionData.values.x, this.positionData.values.y)) this.wake();
        }
        super.tick(tick);
    }

    private tryPackCharge(tick: number, prey: LivingEntity): boolean {
        const { interval, stagger, warn } = PYRAMID_MOVES.scarab;
        if (!this.group) {
            if (!this.moves?.event(prey)) return false;
            this.nextAttack = tick + warn + this.pace(interval, true);
            return true;
        }
        const pack = this.group.members.filter(
            (m): m is Scarab => m instanceof Scarab && alive(m) && !m.master && m.isAwake
        );
        if (!pack.length) return false;
        let state = Scarab.packTurns.get(this.group);
        if (!state) Scarab.packTurns.set(this.group, state = { nextIndex: 0, nextAt: tick });
        if (tick < state.nextAt) return false;
        const n = pack.length;
        let chosen: Scarab | undefined;
        let chosenIdx = 0;
        for (let offset = 0; offset < n; offset++) {
            const idx = (state.nextIndex + offset) % n;
            const member = pack[idx];
            if (member.moves && member.canTrigger && !member.isBusy && !member.held && tick >= member.nextAttack && tick >= member.retryAt) {
                chosen = member;
                chosenIdx = idx;
                break;
            }
        }
        if (chosen !== this) return false;
        if (!this.moves?.event(prey)) return false;
        state.nextIndex = (chosenIdx + 1) % n;
        state.nextAt = tick + stagger;
        this.nextAttack = tick + warn + this.pace(interval, true);
        return true;
    }

    protected override act(tick: number) {
        if (!this.awake || this.inShell) return this.halt();
        const target = this.seek(catalog.aggression.range);
        if (!target) return this.master ? this.halt() : this.wander(tick);
        if (this.moves && !this.held && tick >= this.nextAttack && tick >= this.retryAt) {
            const charge = this.scalesRange ? PYRAMID_MOVES.scarab.range * mobChargeScale(this.rarity) : PYRAMID_MOVES.scarab.range;
            const prey = this.moveTarget(charge);
            if (prey && this.tryPackCharge(tick, prey)) return;
        }
        this.move(this.positionData.angle = this.aim(target), PYRAMID_SPECIES.scarab.drift);
    }

    public override onPassiveDeath() {
        this.breakFormation?.();
        super.onPassiveDeath();
    }

    public override destroy(animate = true) {
        this.breakFormation?.();
        super.destroy(animate);
    }

    public override delete() {
        this.breakFormation?.();
        super.delete();
    }
}

/**
 * Relentless pursuer whose first lethal blow triggers a single timed Undying state
 * (50-125 ticks by rarity, +40% speed, health locked at 1). Kill, loot, XP, and damage
 * qualification settle exactly once on final collapse, with normal pre/post-blow attribution.
 */
export class Mummy extends PyramidMob {
    private undying = false;
    private undyingUsed = false;
    private undyingUntil = 0;
    private collapsing = false;
    private deathSettled = false;

    public get isUndying() { return this.undying; }
    public get hasUsedUndying() { return this.undyingUsed; }
    public get undyingEndTick() { return this.undyingUntil; }

    constructor(...args: ConstructorParameters<typeof Mob>) {
        super(...args);
        this.reviveProvider = {
            tryPreventDeath: (_victim, _amount, _executed, nowTick) => {
                // Triggers at most once per lifetime; execute/instant-kill cannot bypass it.
                if (this.undyingUsed || this.collapsing) return false;
                this.undyingUsed = true;
                this.undying = true;
                this.undyingUntil = nowTick + PYRAMID_MOVES.mummy.undyingTicks[this.rarity];
                this.healthData.health = 1;
                this.naturalRegen = false;
                this.clearRepairShield();
                this.nameData.name = `${this.label}:undying`;
                return true;
            },
        };
    }

    protected override get walkingSpeed(): number {
        return PYRAMID_SPECIES.mummy.drift * (this.undying ? PYRAMID_MOVES.mummy.undyingSpeed : 1);
    }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (this.undying && !this.collapsing) {
            if (amount > 0 && Number.isFinite(amount) && !(this._effects !== null && this._effects.summary.isPhased)) {
                const actor = options?.sourceActor !== undefined ? options.sourceActor : source ? source.toCombatActorRef() : null;
                if (!this.isProjectileFlag && !this.isDummy()) {
                    this.damageHistory.recordDamage(this.getSelfActorKey(), this.relationsData.values.team, actor, this.game.tick);
                }
                if (actor?.ownerTank?.hash) actor.ownerTank.lastCombatTick = this.game.tick;
                if (source && !options?.separateContact && !options?.isReaction && !this.isDummy()) {
                    this.damagedEntities.push(source);
                }
                const isDotLike = Boolean(options?.isPoison || options?.isReactionPeriodic);
                if (
                    !isDotLike &&
                    this.lastDamageAnimationTick !== this.game.tick &&
                    !(this.styleData.values.flags & StyleFlags.hasNoDmgIndicator)
                ) {
                    this.styleData.flags ^= StyleFlags.hasBeenDamaged;
                    this.lastDamageAnimationTick = this.game.tick;
                }
                this.lastDamageTick = this.game.tick;
            }
            this.healthData.health = 1;
            return;
        }
        super.receiveDamage(source, amount, options);
    }

    public override applyPhysics() {
        if (this.undying && !this.collapsing) this.healthData.health = 1;
        super.applyPhysics();
        if (this.undying && !this.collapsing && this.hash && !this.deletionAnimation) {
            this.healthData.health = 1;
        }
    }

    public override healAfterRest(forceReset = false) {
        // Never cancel undying or reset undyingUsed.
        if (this.undying || this.collapsing) return;
        super.healAfterRest(forceReset);
    }

    public override grantShield(share: number) {
        if (this.undying || this.collapsing) return;
        super.grantShield(share);
    }

    private collapse() {
        if (this.collapsing || !this.hash || this.deletionAnimation) return;
        this.collapsing = true;
        this.undying = false;
        this.nameData.name = this.label;
        this.healthData.health = 1;
        // Settle through Live.receiveDamage with isReduced + isReflected and null direct sourceActor:
        // skips hardness/Crystal Shield/duelShare, does not inflate mob.hits, and lets
        // CombatDamageHistory.buildAttribution resolve killer & assists via normal rules.
        super.receiveDamage(null, 1, { isReduced: true, isReflected: true, sourceActor: null });
        if (this.hash && !this.deletionAnimation) this.destroy(true);
    }

    public override tick(tick: number) {
        if (!this.hash || this.deletionAnimation) return;
        if (this.undying && !this.collapsing) {
            this.healthData.health = 1;
            if (tick >= this.undyingUntil) {
                this.collapse();
                return;
            }
        }
        super.tick(tick);
        if (this.undying && !this.collapsing && this.hash && !this.deletionAnimation) {
            this.healthData.health = 1;
            if (!this.staggered && this.nameData.name !== `${this.label}:undying`) {
                this.nameData.name = `${this.label}:undying`;
            }
        }
    }

    protected override act(tick: number) {
        const tank = this.seek(catalog.aggression.range);
        if (!tank) return this.wander(tick);
        this.move(this.positionData.angle = this.aim(tank), this.walkingSpeed);
    }

    public override onPassiveDeath() {
        if (this.deathSettled) return;
        this.deathSettled = true;
        this.undying = false;
        super.onPassiveDeath();
    }
}

/** Rooted hard tomb. On real destruction, 25% chance to release a normal same-rarity Mummy. */
export class Sarcophagus extends PyramidMob {
    public setAction(action = "") {
        this.nameData.name = action ? `${this.label}:${action}` : this.label;
    }

    protected override act() {
        this.halt();
    }

    public override onPassiveDeath() {
        const canRelease = this.countsAsKill() && !this.returning && this.game.arena === this.zone;
        const { x, y } = this.positionData.values;
        super.onPassiveDeath();
        if (!canRelease || this.zone.random() >= PYRAMID_MOVES.sarcophagus.releaseChance) return;
        const mummy = this.zone.spawnMob("mummy", this.rarity, x, y);
        if (this.group) {
            mummy.group = this.group;
            this.group.members.push(mummy);
        }
        this.game.emitVisualEvent({
            kind: VisualEventKind.BlastRing,
            x,
            y,
            radius: this.physicsData.values.size * 1.4,
            color: 0xd9b36c,
            durationMs: 260,
        }, undefined, undefined, undefined, mummy);
    }
}

/** Rooted hard sun-pillar that emits a built-in 500-unit light source for Light.ts. */
export class Obelisk extends PyramidMob {
    public readonly lightRadius: number = PYRAMID_MOVES.obelisk.lightRadius;

    public setAction(action = "") {
        this.nameData.name = action ? `${this.label}:${action}` : this.label;
    }

    protected override act() {
        this.halt();
    }
}

/** Elite stalker that vanishes, marks a walkable same-room rear-flank landing spot, lunges, and rests. */
export class Jackal extends PyramidMob {
    private vanished = false;
    private restUntil = 0;

    public get isVanished() { return this.vanished; }
    public get resting() { return this.game.tick < this.restUntil; }
    public override get isBusy() { return this.vanished || this.resting || super.isBusy; }
    protected override get tankContactDamage(): number {
        return this.resting ? 0 : super.tankContactDamage;
    }
    public override get hullAbsorption() { return this.vanished || this.resting ? 0 : super.hullAbsorption; }

    public vanish(on: boolean) {
        this.halt();
        this.vanished = this.hasCustomCollision = on;
        this.styleData.opacity = on ? 0 : 1;
        this.healthData.flags = on ? HealthFlags.hiddenHealthbar : 0;
        this.nameData.name = on ? `${this.label}:vanish` : this.label;
    }

    public restAfterLunge(ticks: number = PYRAMID_MOVES.jackal.rest) {
        this.restUntil = this.game.tick + ticks;
        this.nameData.name = `${this.label}:rest`;
        this.halt();
    }

    public override shouldCollideWith(other: ObjectEntity) {
        return !this.vanished || !!(other.physicsData.flags & PhysicsFlags.isSolidWall);
    }

    public override isAutoAimTargetable() { return !this.vanished; }
    public override canReceiveElements() { return !this.vanished && super.canReceiveElements(); }

    public override receiveDamage(source: LivingEntity | null, amount: number, options?: ReceiveDamageOptions) {
        if (!this.vanished) super.receiveDamage(source, amount, options);
    }

    public override applyEffect(id: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        const interrupt = (this.moves?.busy || this.skill?.active) && (id === "emp" || id === "levitate");
        if (this.vanished && !interrupt) return { applied: false, effectId: id, reason: "immune" };
        return super.applyEffect(id, options);
    }

    public override applyExternalKnockback(x: number, y: number) { if (!this.vanished) super.applyExternalKnockback(x, y); }
    public override drag(x: number, y: number) { if (!this.vanished) super.drag(x, y); }

    public override applyPhysics() {
        if (this.vanished || this.resting) this.halt();
        super.applyPhysics();
    }

    protected override onReturn() {
        this.vanish(false);
        this.restUntil = 0;
    }

    public override tick(tick: number) {
        if (this.restUntil && tick >= this.restUntil) {
            this.restUntil = 0;
            if (!this.vanished && this.nameData.name === `${this.label}:rest`) this.nameData.name = this.label;
        }
        super.tick(tick);
    }

    protected override act(tick: number) {
        if (this.vanished || this.resting) return this.halt();
        const tank = this.seek(catalog.aggression.range);
        if (!tank) return this.wander(tick);
        this.move(this.positionData.angle = this.aim(tank), PYRAMID_SPECIES.jackal.drift);
    }
}

/** Time-dilation mob that slows both sides' projectiles inside its active field. */
export class Sandglass extends PyramidMob {
    public setAction(action = "") {
        this.nameData.name = action ? `${this.label}:${action}` : this.label;
    }

    protected override act(tick: number) {
        const tank = this.seek(catalog.aggression.range);
        if (!tank) return this.wander(tick);
        this.move(this.positionData.angle = this.aim(tank), PYRAMID_SPECIES.sandglass.drift);
    }
}

/**
 * Pyramid Boss. Exposes `lightsOut` and `safeLights` for server/src/expedition/Light.ts
 * during Blackout, restoring hall lighting cleanly on end, interrupt, death, or reset.
 */
export class Pharaoh extends PyramidMob {
    private _lightsOut = false;
    private _safeLights: readonly SafeLightZone[] = [];

    public get lightsOut(): boolean { return this._lightsOut; }
    public get safeLights(): readonly SafeLightZone[] { return this._safeLights; }

    public setBlackout(zones: readonly SafeLightZone[]): void {
        this._lightsOut = true;
        this._safeLights = zones;
    }

    public clearBlackout(): void {
        this._lightsOut = false;
        this._safeLights = [];
    }

    public override resetBoss() {
        this.clearBlackout();
        super.resetBoss();
    }

    public override onPassiveDeath() {
        this.clearBlackout();
        super.onPassiveDeath();
    }

    public override destroy(animate = true) {
        this.clearBlackout();
        super.destroy(animate);
    }

    public override delete() {
        this.clearBlackout();
        super.delete();
    }
}

/** Convenience lookup for Light.ts: returns active Pharaoh blackout state if hall lights are out. */
export function activeBlackout(zone: Fields): { readonly boss: Pharaoh; readonly zones: readonly SafeLightZone[] } | null {
    for (const mob of zone.mobs) {
        if (mob instanceof Pharaoh && mob.lightsOut && alive(mob)) {
            return { boss: mob, zones: mob.safeLights };
        }
    }
    return null;
}

export const PYRAMID_CLASSES: Partial<Record<Species, typeof Mob>> = {
    scarab: Scarab,
    mummy: Mummy,
    sarcophagus: Sarcophagus,
    obelisk: Obelisk,
    jackal: Jackal,
    sandglass: Sandglass,
    pharaoh: Pharaoh,
};
