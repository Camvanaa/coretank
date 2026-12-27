import {
    SANDBOX_DUMMY_DEFENSE_MAX,
    SANDBOX_DUMMY_DEFENSE_MIN,
    SANDBOX_DUMMY_DPS_WINDOW_SEC,
    SANDBOX_DUMMY_MOVE_RADIUS,
    SANDBOX_DUMMY_SPEED_PER_TICK,
    type DamageNumberEvent,
    type DummyDpsEntry,
    type DummyMoveMode,
    type EffectId,
    type Rarity,
} from "../../../../shared/src";
import { EXPEDITION, mobRadius } from "../../../../shared/src/catalog/expedition";
import { TRAINING } from "../../../../shared/src/expedition";
import { tps as SERVER_TPS } from "../../config";
import { Color, EntityTags, HealthFlags, PhysicsFlags, PositionFlags } from "../../Const/Enums";
import type Client from "../../Client";
import LivingEntity from "../../Entity/Live";
import type ArenaEntity from "../../Native/Arena";
import type { CameraEntity } from "../../Native/Camera";
import { NameGroup } from "../../Native/FieldGroups";
import type { CombatActorRef } from "../damage";
import type { ApplyEffectOptions, ApplyEffectResult } from "../effects";
import { clearElementState } from "../elementCombat";
import { encodeDamageNumbersPacket } from "./packets";
import { constrain } from "../../util";

export interface TargetDummyConfig {
    readonly rarity?: Rarity;
    readonly defensePoints?: number;
    readonly moveMode?: DummyMoveMode;
    readonly allowEffects?: boolean;
    readonly anchorX: number;
    readonly anchorY: number;
}

const windowTicks = SANDBOX_DUMMY_DPS_WINDOW_SEC * SERVER_TPS;

/** One slot per tick, allocated only for attackers. */
class DamageWindow {
    private readonly slots = new Float64Array(windowTicks);
    public sum = 0;

    constructor(private tick: number) {}

    public advance(now: number) {
        if (now - this.tick >= windowTicks) {
            this.slots.fill(0);
            this.sum = 0;
            this.tick = now;
        }
        while (this.tick < now) {
            const index = ++this.tick % windowTicks;
            this.sum -= this.slots[index];
            this.slots[index] = 0;
        }
    }

    public add(now: number, amount: number) {
        this.advance(now);
        this.slots[now % windowTicks] += amount;
        this.sum += amount;
    }

    public hit(now: number) { return this.tick === now ? this.slots[now % windowTicks] : 0; }
}

function liveCamera(actor: CombatActorRef | null) {
    const camera = actor?.ownerCamera, tank = actor?.ownerTank;
    if (!camera?.hash || !tank?.hash || camera.cameraData.values.player !== tank) return;
    if (!tank.inTransit && !tank.deletionAnimation && tank.healthData.health > .0001) return camera;
}

/** A Square's contact damage against weapons, on a fixed track and outside the mob population. */
export class TargetDummy extends LivingEntity {
    public nameData: NameGroup = new NameGroup(this);

    public readonly rarity: Rarity;
    public readonly hullAbsorption = 0;
    public readonly defensePoints: number;
    public readonly moveMode: DummyMoveMode;
    public readonly allowEffects: boolean;
    public readonly anchorX: number;
    public readonly anchorY: number;

    private strafeDir: 1 | -1 = 1;
    private orbitAngleRad = 0;

    private damage = new WeakMap<CameraEntity, DamageWindow>();
    private readonly shown = new WeakMap<CameraEntity, { tick: number; dps: number }>();

    public static training(room: ArenaEntity, center: { x: number; y: number }) {
        return TRAINING.dummies.map(({ rarity, x, y }) => new TargetDummy(room, {
            rarity, anchorX: center.x + x, anchorY: center.y + y,
        }));
    }

    public constructor(room: ArenaEntity, config: TargetDummyConfig) {
        super(room.game);

        this.rarity = config.rarity ?? 6;
        this.defensePoints = constrain(
            Math.round(Number.isFinite(config.defensePoints ?? 0) ? (config.defensePoints ?? 0) : 0),
            SANDBOX_DUMMY_DEFENSE_MIN,
            SANDBOX_DUMMY_DEFENSE_MAX
        );
        this.moveMode = config.moveMode ?? "static";
        this.allowEffects = config.allowEffects !== false;

        const spec = EXPEDITION.species[TRAINING.species];
        const radius = mobRadius(TRAINING.species, this.rarity);
        const arena = room.arenaData.values;
        const minX = arena.leftX + radius;
        const maxX = arena.rightX - radius;
        const minY = arena.topY + radius;
        const maxY = arena.bottomY - radius;
        this.anchorX = constrain(config.anchorX, minX, maxX);
        this.anchorY = constrain(config.anchorY, minY, maxY);

        this.relationsData.values.team = room;
        this.relationsData.values.owner = room;

        this.physicsData.values.sides = 1;
        this.physicsData.values.size = radius;
        this.physicsData.values.absorbtionFactor = .3;
        this.broadphasePadding = EXPEDITION.contact.gap;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.physicsData.values.flags |= PhysicsFlags.noOwnTeamCollision;

        this.styleData.values.color = Color.EnemyTank;
        this.styleData.values.borderWidth = 7.5;

        this.healthData.values.flags |= HealthFlags.hiddenHealthbar;
        this.damagePerTick = spec.damage * EXPEDITION.damage[this.rarity];

        const tags = [`dummy:${this.rarity}`];
        if (this.defensePoints > 0) tags.push(`DP${this.defensePoints}`);
        if (!this.allowEffects) tags.push("nofx");
        this.nameData.values.name = tags.join(":");

        if (this.moveMode === "orbit") {
            this.positionData.values.x = constrain(this.anchorX + SANDBOX_DUMMY_MOVE_RADIUS, minX, maxX);
            this.positionData.values.y = this.anchorY;
            this.positionData.values.angle = Math.PI / 2;
        } else {
            this.positionData.values.x = this.anchorX;
            this.positionData.values.y = this.anchorY;
            this.positionData.values.angle = 0;
        }
    }

    public get entityKey(): number {
        return ((this.hash & 0xffff) << 16) | (this.id & 0xffff);
    }

    public override isDummy(): boolean {
        return true;
    }

    public override isUnkillable(): boolean {
        return true;
    }

    public override isDamageMeterUnit(): boolean {
        return true;
    }

    public override canReceiveElements(): boolean {
        return this.allowEffects && this.hash !== 0 && !this.deletionAnimation;
    }

    public override countsAsKill(): boolean {
        return false;
    }

    public override isAutoAimTargetable(): boolean {
        return !this.deletionAnimation;
    }

    public override getAutoAimPriority() { return -1; }

    public override getBaseDefensePoints(): number {
        return this.defensePoints;
    }

    public override getCollisionDamageAgainst(other: LivingEntity) {
        return other.entityTags & EntityTags.isTank ? 0 : this.damagePerTick;
    }

    public override outweighs() { return true; }
    protected override receiveKnockback() {}
    public override drag() {}
    public override applyExternalKnockback(_vx: number, _vy: number): void {}

    public override applyPhysics() {
        this.velocity.x = this.velocity.y = 0;
        super.applyPhysics();
    }

    public override applyEffect(effectId: EffectId, options: ApplyEffectOptions = {}): ApplyEffectResult {
        if (!this.allowEffects || effectId === "poison" && options.sourceActor && !liveCamera(options.sourceActor)) {
            return { applied: false, effectId, reason: "invalid" };
        }
        return super.applyEffect(effectId, options);
    }

    /** After mitigation and Duel Crest, including poison, burning and reflected damage. */
    public override onPassiveDamaged(amount: number, _source: LivingEntity | null, actor: CombatActorRef | null) {
        const camera = liveCamera(actor);
        if (!camera) return;
        let window = this.damage.get(camera);
        if (!window) this.damage.set(camera, window = new DamageWindow(this.game.tick));
        window.add(this.game.tick, amount);
    }

    /** A loadout change affects its owner alone. Room-wide tuning starts everyone over. */
    public resetDps(camera?: CameraEntity) {
        if (camera) {
            this.damage.delete(camera);
            if (camera.getClient()?.terminated) this.shown.delete(camera);
        } else {
            this.damage = new WeakMap();
            clearElementState(this);
        }
        this._effects?.clearPoison(this.game.tick, camera);
    }

    public getRollingDps(camera: CameraEntity, tick = this.game.tick) {
        const window = this.damage.get(camera);
        if (!window) return 0;
        window.advance(tick);
        if (window.sum > 1e-6) return window.sum / SANDBOX_DUMMY_DPS_WINDOW_SEC;
        this.damage.delete(camera);
        return 0;
    }

    /** After camera updates, send at most one 0x12 per viewer for all visible targets. */
    public static sendDamage(client: Client, dummies: readonly TargetDummy[], tick: number) {
        const camera = client.camera;
        if (!camera || client.terminated || !client.ws) return;
        let hits: DamageNumberEvent[] | undefined, entries: DummyDpsEntry[] | undefined;
        for (const dummy of dummies) {
            if (!camera.sees(dummy)) {
                dummy.shown.delete(camera);
                continue;
            }
            const entityKey = dummy.entityKey, amount = dummy.damage.get(camera)?.hit(tick);
            if (amount) {
                const { x, y } = dummy.positionData.values;
                (hits ??= []).push({ entityKey, amount, x, y });
            }
            const last = dummy.shown.get(camera);
            if (last && tick - last.tick < 5) continue;
            const dps = last ? Math.fround(dummy.getRollingDps(camera, tick)) : 0;
            if (last && dps === last.dps) {
                last.tick = tick;
                continue;
            }
            dummy.shown.set(camera, { tick, dps });
            (entries ??= []).push({ entityKey, dps });
        }
        if (hits || entries) client.send(encodeDamageNumbersPacket(hits ?? [], entries ?? []));
    }

    public override tick(tick: number): void {
        super.tick(tick);
        if (this.deletionAnimation || this.moveMode === "static") return;

        const speed = this.effects.summary.canMove && !this.isElementallyFrozen(tick)
            ? SANDBOX_DUMMY_SPEED_PER_TICK * this.effects.summary.speedMul
            : 0;

        if (speed <= 0) {
            return;
        }

        const radius = this.physicsData.values.size;
        const arena = this.game.arena.arenaData.values;
        const minArenaX = arena.leftX + radius;
        const maxArenaX = arena.rightX - radius;
        const minArenaY = arena.topY + radius;
        const maxArenaY = arena.bottomY - radius;

        if (this.moveMode === "strafe") {
            const leftBound = Math.max(minArenaX, this.anchorX - SANDBOX_DUMMY_MOVE_RADIUS);
            const rightBound = Math.min(maxArenaX, this.anchorX + SANDBOX_DUMMY_MOVE_RADIUS);
            if (rightBound <= leftBound + 1e-3) {
                this.positionData.x = leftBound;
                return;
            }
            let nextX = this.positionData.values.x + this.strafeDir * speed;
            while (nextX > rightBound || nextX < leftBound) {
                if (nextX > rightBound) {
                    nextX = rightBound - (nextX - rightBound);
                    this.strafeDir = -1;
                } else if (nextX < leftBound) {
                    nextX = leftBound + (leftBound - nextX);
                    this.strafeDir = 1;
                }
            }
            this.positionData.x = nextX;
            this.positionData.y = this.anchorY;
            this.positionData.angle = this.strafeDir >= 0 ? 0 : Math.PI;
        } else if (this.moveMode === "orbit") {
            const omega = speed / SANDBOX_DUMMY_MOVE_RADIUS;
            this.orbitAngleRad = (this.orbitAngleRad + omega) % (Math.PI * 2);
            const nextX = constrain(
                this.anchorX + Math.cos(this.orbitAngleRad) * SANDBOX_DUMMY_MOVE_RADIUS,
                minArenaX,
                maxArenaX
            );
            const nextY = constrain(
                this.anchorY + Math.sin(this.orbitAngleRad) * SANDBOX_DUMMY_MOVE_RADIUS,
                minArenaY,
                maxArenaY
            );
            this.positionData.x = nextX;
            this.positionData.y = nextY;
            this.positionData.angle = this.orbitAngleRad + Math.PI / 2;
        }
    }
}
