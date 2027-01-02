import type { CircuitShape, ProgramShot, Rarity, ShotGroup, ShotTrigger } from "../../../../shared/src";
import type { Element } from "../../../../shared/src/catalog/affinities";
import type GameServer from "../../Game";
import type LivingEntity from "../../Entity/Live";
import type Bullet from "../../Entity/Tank/Projectile/Bullet";
import type { Caster, FlyingShot, Origin, ShotEffect } from "./types";
import { CONCENTRATED_BLAST_RADIUS } from "./damage";

/** Distance in units of the launch speed. Keep the first step at the evaluator's initial speed. */
export class ShotPace {
    private constructor(private readonly rate: number) {}

    public static for(effects: ShotGroup["effects"]) {
        const net = (effects["accelerating-shot"] || 0) - (effects["decelerating-shot"] || 0);
        return net ? new ShotPace(.12 * net) : undefined;
    }

    public progress(age: number) {
        if (age <= 1) return age;
        const t = age - 1;
        return this.rate > 0 ? age + this.rate * t * t / 2 : 1 + 2 * t / (1 + Math.sqrt(1 - 2 * this.rate * t));
    }

    public step(age: number) { return this.progress(age) - this.progress(age - 1); }

    /** Inverse for landing markers and delayed drops. */
    public duration(distance: number) {
        if (distance <= 1) return distance;
        const d = distance - 1;
        return Math.ceil(this.rate < 0 ? distance - this.rate * d * d / 2 : 1 + 2 * d / (1 + Math.sqrt(1 + 2 * this.rate * d)));
    }
}

interface ScheduledPayload {
    readonly dueTick: number;
    readonly caster: Caster;
    readonly group: ShotGroup;
    readonly origin: Origin;
    readonly from: FlyingShot;
}

/** Per-game delayed payload queue for timed triggers whose instant carrier has already finished. */
class ProgramTimerQueue {
    private readonly items: ScheduledPayload[] = [];

    constructor(private readonly game: GameServer) {}

    public push(item: ScheduledPayload): void {
        this.items.push(item);
        this.game.entities.weaponAreas.add(this);
    }

    public beforeContacts(tick: number): void {
        let write = 0;
        const due: ScheduledPayload[] = [];
        for (let i = 0; i < this.items.length; i++) {
            const item = this.items[i];
            if (item.dueTick <= tick) due.push(item);
            else this.items[write++] = item;
        }
        this.items.length = write;
        if (this.items.length === 0) this.game.entities.weaponAreas.delete(this);
        for (let i = 0; i < due.length; i++) {
            const item = due[i];
            item.caster.release(item.group, item.origin, item.from);
        }
    }
}

const timerQueues = new WeakMap<GameServer, ProgramTimerQueue>();

function schedulePayload(game: GameServer, item: ScheduledPayload): void {
    let queue = timerQueues.get(game);
    if (!queue) timerQueues.set(game, queue = new ProgramTimerQueue(game));
    queue.push(item);
}

interface PendingTimer {
    readonly trigger: ShotTrigger;
    dueTick: number;
    fired: boolean;
}

const EXTRA_BLAST_DEFAULT_RADIUS = 70;

export class FlyingShotRuntime implements FlyingShot {
    /** Native fragments may inherit steering without copying triggers. */
    public guideFragment?: (child: Bullet) => void;
    public get passesWalls() {
        return this.shape === "flight" && !!(this.group.effects["drilling-shot"] || this.group.effects["hull-orbit"]);
    }
    public readonly effects: ShotEffect[] = [];
    public bounces: number;

    private readonly hitTriggers: ShotTrigger[] = [];
    private readonly timerTriggers: PendingTimer[] = [];
    private readonly expireTriggers: ShotTrigger[] = [];
    private readonly piercing: boolean;
    private readonly elementEntries: readonly [Element, number][] | null;
    private readonly extraBlastRadius: number;
    private readonly extraBlastPoints: number;

    private hasEffectTick = false;
    private afterHit?: ShotEffect[];
    private deployReady: boolean;
    private hitConsumed = false;
    private lastHitTriggerTick = -1;
    private blastDone = false;
    private ended = false;
    private suppressed = false;
    private endpoint: { x: number; y: number } | null = null;
    private elemHitTargets: WeakSet<LivingEntity> | null = null;

    constructor(
        public readonly bullet: Bullet,
        public readonly caster: Caster,
        public readonly shot: ProgramShot,
        public readonly group: ShotGroup,
        public readonly rarity: Rarity,
        public readonly siblings: readonly FlyingShot[],
        public readonly shape: CircuitShape,
        public readonly perCircuitShots: number,
        deployImmediately = true,
        public readonly layer = 0,
    ) {
        this.bounces = shape === "flight" ? Math.max(0, Math.floor(group.bounces)) : 0;
        this.piercing = (group.effects["piercing-shot"] ?? 0) > 0;
        this.deployReady = shape !== "deploy" || deployImmediately;

        const spawnTick = bullet.game.tick;
        for (let i = 0; i < shot.triggers.length; i++) {
            const tr = shot.triggers[i];
            if (tr.kind === "hit") {
                this.hitTriggers.push(tr);
            } else if (tr.kind === "timer") {
                this.timerTriggers.push({
                    trigger: tr,
                    dueTick: spawnTick + Math.max(0, Math.round(tr.ticks ?? 0)),
                    fired: false,
                });
            } else if (tr.kind === "expire") {
                this.expireTriggers.push(tr);
            }
        }

        const elems: [Element, number][] = [];
        for (const [el, pts] of Object.entries(group.elements)) {
            if (typeof pts === "number" && pts > 0) elems.push([el as Element, pts]);
        }
        this.elementEntries = elems.length > 0 ? elems : null;

        const removed = (group.effects["remove-explosion"] ?? 0) > 0;
        this.extraBlastPoints = removed ? 0 : Math.max(0, group.blastDamage);
        this.extraBlastRadius = this.extraBlastPoints === 0 ? 0
            : (group.effects["focused-blast"] ?? 0) > 0 ? CONCENTRATED_BLAST_RADIUS
            : group.blastRadius > 0 ? group.blastRadius
            : Math.max(0, EXTRA_BLAST_DEFAULT_RADIUS + group.blastRadius);
    }

    /** Populate instantiated ShotEffects and invoke their `start` hooks. */
    public initEffects(effects: ShotEffect[]): void {
        for (let i = 0; i < effects.length; i++) {
            const eff = effects[i];
            this.effects.push(eff);
            if (eff.tick) this.hasEffectTick = true;
            if (eff.execute || eff.afterHit) (this.afterHit ??= []).push(eff);
        }
        this.syncTickFlag();
        for (let i = 0; i < this.effects.length; i++) {
            if (this.ended) break;
            this.effects[i].start?.(this);
        }
    }

    public syncTickFlag(): void {
        const hasPendingTimer = this.timerTriggers.some(t => !t.fired);
        this.bullet.hasProgramTick = !this.ended && (this.hasEffectTick || hasPendingTimer);
    }

    /** The projectile applies blast modifiers to its own explosions. */
    public useNativeBlast(): void { this.blastDone = true; }

    /** Suppress all triggers and effects (e.g. when a muzzle-blocked shot is discarded before launching). */
    public suppress(): void {
        if (this.suppressed) return;
        this.suppressed = true;
        this.ended = true;
        this.bullet.hasProgramTick = false;
        for (const effect of this.effects) effect.cancel?.(this);
    }

    public setInstantEndpoint(x: number, y: number): void {
        this.endpoint = { x, y };
    }

    /** A timer can release a payload at the landing site while the carrier is still aloft. */
    public setLobLanding(point: { x: number; y: number }): void {
        this.endpoint = point;
    }

    public bonusCritPct(target?: LivingEntity): number {
        let chance = this.group.crit;
        if (target) for (const effect of this.effects) chance += effect.crit?.(this, target) ?? 0;
        return chance;
    }

    /** A thrown field or egg starts its timers at placement or hatching. */
    public waitForLanding(): void {
        this.deployReady = false;
    }

    public markDeployed(tick: number): void {
        if (this.deployReady) return;
        this.deployReady = true;
        for (let i = 0; i < this.timerTriggers.length; i++) {
            const t = this.timerTriggers[i];
            if (!t.fired) t.dueTick = tick + Math.max(0, Math.round(t.trigger.ticks ?? 0));
        }
    }

    /** Called when a lobbed shell reaches its landing point. */
    public markLanded(): void {
        if (this.ended || this.shape !== "lob") return;
        const origin = this.currentOrigin();
        if (!this.hitConsumed) {
            this.hitConsumed = true;
            for (let i = 0; i < this.hitTriggers.length; i++) {
                this.caster.release(this.hitTriggers[i].payload, origin, this);
            }
        }
        for (let i = 0; i < this.timerTriggers.length; i++) {
            const t = this.timerTriggers[i];
            if (!t.fired) {
                t.fired = true;
                this.caster.release(t.trigger.payload, origin, this);
            }
        }
        this.triggerExtraBlast(origin.x, origin.y);
        this.syncTickFlag();
        // A landing effect can consume the shell, so settle the landing payload first.
        for (const effect of this.effects) {
            effect.land?.(this);
            if (this.ended) break;
        }
    }

    public onTick(tick: number): void {
        if (this.suppressed || this.ended) return;
        if (this.hasEffectTick) {
            for (let i = 0; i < this.effects.length; i++) {
                this.effects[i].tick?.(this, tick);
                if (!this.bullet.hash || this.bullet.deletionAnimation) return;
            }
        }

        if (this.shape === "deploy" && !this.deployReady) {
            if ((this.bullet as unknown as { isGrounded?: boolean }).isGrounded) {
                this.markDeployed(tick);
            } else {
                return;
            }
        }

        if (this.timerTriggers.length > 0) {
            let firedAny = false;
            for (let i = 0; i < this.timerTriggers.length; i++) {
                const t = this.timerTriggers[i];
                if (t.fired || tick < t.dueTick) continue;
                t.fired = true;
                firedAny = true;
                const origin = this.shape === "instant" ? this.endOrigin() : this.currentOrigin();
                this.caster.release(t.trigger.payload, origin, this);
            }
            if (firedAny) this.syncTickFlag();
        }
    }

    public onHit(target: LivingEntity, damage: number): void {
        if (this.suppressed) return;
        for (let i = 0; i < this.effects.length; i++) {
            this.effects[i].hit?.(this, target, damage);
        }

        if (this.elementEntries !== null) {
            const dedupe = this.shape !== "summon";
            if (!dedupe || !this.elemHitTargets?.has(target)) {
                if (dedupe) (this.elemHitTargets ??= new WeakSet()).add(target);
                const share = 1 / this.perCircuitShots;
                for (let i = 0; i < this.elementEntries.length; i++) {
                    const [el, pts] = this.elementEntries[i];
                    this.caster.hurt(target, pts * share, el, this.rarity);
                }
            }
        }

        if (this.shape !== "lob") {
            const pos = this.bullet.positionData.values;
            this.triggerExtraBlast(pos.x, pos.y);
        }

        if (this.afterHit) {
            for (const effect of this.afterHit) effect.execute?.(this, target);
            for (const effect of this.afterHit) effect.afterHit?.(this, target);
        }
        if (this.shape === "lob") return;

        const tick = this.bullet.game.tick;
        if (this.piercing) {
            if (this.hitTriggers.length > 0 && this.lastHitTriggerTick !== tick) {
                this.lastHitTriggerTick = tick;
                const origin = this.hitOrigin(target);
                for (let i = 0; i < this.hitTriggers.length; i++) {
                    this.caster.release(this.hitTriggers[i].payload, origin, this);
                }
            }
            return;
        }

        if (this.hitConsumed) return;
        this.hitConsumed = true;
        const origin = this.hitOrigin(target);
        for (let i = 0; i < this.hitTriggers.length; i++) {
            this.caster.release(this.hitTriggers[i].payload, origin, this);
        }
        if (this.shape === "flight") {
            let firedAny = false;
            for (let i = 0; i < this.timerTriggers.length; i++) {
                const t = this.timerTriggers[i];
                if (!t.fired) {
                    t.fired = true;
                    firedAny = true;
                    this.caster.release(t.trigger.payload, origin, this);
                }
            }
            if (firedAny) this.syncTickFlag();
        }
    }

    /** Handles wall contact for program bounces and wall-hit triggers. Returns true if the shot bounced. */
    public onWallContact(nx: number, ny: number): boolean {
        if (this.ended) return false;
        const pos = this.bullet.positionData.values;
        const safeX = pos.x + nx * 2;
        const safeY = pos.y + ny * 2;

        let bounced = false;
        if (this.bounces > 0 && (nx !== 0 || ny !== 0)) {
            const vel = this.bullet.velocity;
            const angle = this.bullet.getMovementAngle();
            const dx = Math.cos(angle), dy = Math.sin(angle);
            if (vel.x * nx + vel.y * ny < 0 || dx * nx + dy * ny < 0) {
                this.bounces--;
                const into = 2 * Math.min(0, dx * nx + dy * ny);
                const nextAngle = Math.atan2(dy - into * ny, dx - into * nx);
                this.bullet.setMovementAngle(nextAngle);
                bounced = true;
                for (let i = 0; i < this.effects.length; i++) {
                    this.effects[i].bounce?.(this, nx, ny);
                }
            }
        }

        if (this.shape === "flight") {
            if (!bounced) {
                for (const effect of this.effects) effect.wall?.(this, nx, ny);
                this.triggerExtraBlast(safeX, safeY);
            }
            this.fireWallHitTriggers(safeX, safeY);
        }
        return bounced;
    }

    /** Called by Ricochet when its own bounce triggers so hit payloads and bounce effects still run. */
    public onNativeBounce(nx: number, ny: number): void {
        if (this.ended) return;
        const pos = this.bullet.positionData.values;
        this.fireWallHitTriggers(pos.x + nx * 2, pos.y + ny * 2);
        for (let i = 0; i < this.effects.length; i++) {
            this.effects[i].bounce?.(this, nx, ny);
        }
    }

    public onEnd(): void {
        if (this.ended) return;
        this.ended = true;
        this.bullet.hasProgramTick = false;
        if (this.suppressed) return;

        for (let i = 0; i < this.effects.length; i++) {
            this.effects[i].end?.(this);
        }

        if (this.bullet.domeStopped) return;

        const origin = this.endOrigin();
        this.triggerExtraBlast(origin.x, origin.y);

        if (this.shape === "instant" && this.timerTriggers.length > 0) {
            const now = this.bullet.game.tick;
            for (let i = 0; i < this.timerTriggers.length; i++) {
                const t = this.timerTriggers[i];
                if (t.fired) continue;
                t.fired = true;
                if (t.dueTick <= now) {
                    this.caster.release(t.trigger.payload, origin, this);
                } else {
                    schedulePayload(this.bullet.game, {
                        dueTick: t.dueTick,
                        caster: this.caster,
                        group: t.trigger.payload,
                        origin,
                        from: this,
                    });
                }
            }
        }

        for (let i = 0; i < this.expireTriggers.length; i++) {
            this.caster.release(this.expireTriggers[i].payload, origin, this);
        }
    }

    private fireWallHitTriggers(x: number, y: number): void {
        const tick = this.bullet.game.tick;
        const origin: Origin = { x, y, angle: this.bullet.getMovementAngle() };
        if (this.piercing) {
            if (this.hitTriggers.length > 0 && this.lastHitTriggerTick !== tick) {
                this.lastHitTriggerTick = tick;
                for (let i = 0; i < this.hitTriggers.length; i++) {
                    this.caster.release(this.hitTriggers[i].payload, origin, this);
                }
            }
            return;
        }
        if (this.hitConsumed) return;
        this.hitConsumed = true;
        for (let i = 0; i < this.hitTriggers.length; i++) {
            this.caster.release(this.hitTriggers[i].payload, origin, this);
        }
        let firedAny = false;
        for (let i = 0; i < this.timerTriggers.length; i++) {
            const t = this.timerTriggers[i];
            if (!t.fired) {
                t.fired = true;
                firedAny = true;
                this.caster.release(t.trigger.payload, origin, this);
            }
        }
        if (firedAny) this.syncTickFlag();
    }

    private triggerExtraBlast(x: number, y: number): void {
        if (this.blastDone || this.extraBlastRadius <= 0) return;
        this.blastDone = true;
        if (this.extraBlastPoints > 0) {
            this.caster.blast(x, y, this.extraBlastRadius, this.extraBlastPoints / this.perCircuitShots, null, this.rarity);
        }
    }

    private summonAngle(x: number, y: number): number {
        const foes = this.caster.enemies(x, y, 1400);
        if (foes.length > 0) {
            const p = foes[0].positionData.values;
            return Math.atan2(p.y - y, p.x - x);
        }
        return this.bullet.getMovementAngle();
    }

    private currentOrigin(): Origin {
        const { x, y } = this.shape === "lob" && this.endpoint ? this.endpoint : this.bullet.positionData.values;
        return {
            x,
            y,
            angle: this.shape === "summon" ? this.summonAngle(x, y) : this.bullet.getMovementAngle(),
        };
    }

    private hitOrigin(target: LivingEntity): Origin {
        if (this.shape === "instant") {
            const { x, y } = target.positionData.values;
            return { x, y, angle: this.bullet.getMovementAngle() };
        }
        return this.currentOrigin();
    }

    public endOrigin(): Origin {
        if (this.shape === "instant" && this.endpoint) {
            return { x: this.endpoint.x, y: this.endpoint.y, angle: this.bullet.getMovementAngle() };
        }
        return this.currentOrigin();
    }
}
