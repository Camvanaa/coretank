import { SERVER_TPS, VisualEventKind } from "../../../../../shared/src";
import { EntityTags, PhysicsFlags } from "../../../Const/Enums";
import { cableContact, resolveCableContact } from "../../../Physics/HullContact";
import { freeWay, wallsBetween } from "../../../Physics/SolidWalls";
import { livingInCircle } from "../../../coretank/abilities/area";
import type { Mob } from "../../../expedition/Mob";
import LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import { barrelKey } from "../barrelKey";
import type TankBody from "../TankBody";
import type Bullet from "./Bullet";
import { FrozenGround } from "./FrozenGround";

interface AnchorChain { readonly slowKey: string; readonly anchors: FrostAnchor[] }

/** The standing anchors of each gun, oldest first. Its cables share one slow; those of other guns add to it. */
const chains = new WeakMap<object, AnchorChain>();
let lastChain = 0;

function chainOf(barrel: FrostAnchor["barrelEntity"]): AnchorChain {
    const key = barrelKey(barrel);
    let chain = chains.get(key);
    if (!chain) chains.set(key, chain = { slowKey: `cable:${++lastChain}`, anchors: [] });
    return chain;
}

export class FrostAnchor extends FrozenGround {
    private readonly rules = this.barrelEntity.definition.bullet.anchor!;
    public readonly cables = new Set<IceCable>();
    public readonly chain = chainOf(this.barrelEntity);
    public expires = 0;

    constructor(...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.clipMuzzle();
    }

    public override open() {
        super.open();
        const { mouse } = this.owner.inputs, to = this.positionData.values;
        if (this.customOrigin) {
            this.remaining = Math.min(this.remaining, Math.hypot(mouse.x - to.x, mouse.y - to.y));
            return;
        }
        const { x, y } = this.owner.positionData.values;
        const dx = to.x - x, dy = to.y - y, r = Math.min(this.remaining, Math.hypot(mouse.x - x, mouse.y - y));
        const along = dx * Math.cos(this.movementAngle) + dy * Math.sin(this.movementAngle);
        this.remaining = Math.max(0, Math.sqrt(Math.max(0, r * r - dx * dx - dy * dy + along * along)) - along);
    }

    public override stopsAtWater() { return true; }
    public override shouldCollideWith(other: ObjectEntity) {
        return !this.grounded && (!!other.barrelData || !!(other.physicsData.flags & PhysicsFlags.isSolidWall) || other.isProjectile() || other.isShield());
    }

    protected override end() {
        const { x, y } = this.positionData.values, { min, max, duration, radius, slow, slowSec } = this.rules;
        if (!this.allowed || this.game.arena.shores?.isWall(x, y) || this.game.arena.shortcutAt(x, y) || this.game.arena.domeGrid?.at(x, y)) return this.destroy(false);
        const { anchors } = this.chain;
        const prev = anchors.filter(a => a.hash && !a.deletionAnimation && a.expires > this.game.tick && a.allowed).pop();
        if (!this.land("anchor", this.physicsData.size)) return;
        this.program?.markDeployed(this.game.tick);
        this.expires = this.game.tick + Math.ceil(duration * SERVER_TPS);
        anchors.push(this);
        if (!this.owner.isPhased()) {
            this.game.emitVisualEvent({ kind: VisualEventKind.FrozenBurst, x, y, radius, color: 0xaadfff, durationMs: 220 });
            for (const unit of livingInCircle(this.game, x, y, radius, u => this.target(u))) {
                if (this.hit(unit, 1, "explosion") && unit.healthData.health > 0 && unit.isTankLikeTarget()) {
                    unit.applyEffect("slow", { amount: slow, durationSec: slowSec, sourceKey: "anchor" });
                }
            }
        }
        if (!prev?.hash || prev.deletionAnimation || prev.expires <= this.game.tick) return;
        const a = prev.positionData.values, d = Math.hypot(x - a.x, y - a.y);
        if (d < min || d > max || wallsBetween(this.game, x, y, a.x, a.y) || this.game.arena.shores?.crosses(x, y, a.x, a.y)) return;
        const cable = new IceCable(prev, this, this.barrelEntity, this.tank, this.tankDefinition, Math.atan2(y - a.y, x - a.x));
        cable.open();
    }

    protected update(tick: number) { if (tick >= this.expires) this.destroy(false); }
    public override delete() {
        const { anchors } = this.chain, index = anchors.indexOf(this);
        if (index >= 0) anchors.splice(index, 1);
        for (const cable of Array.from(this.cables)) cable.destroy(false);
        super.delete();
    }
}

export class IceCable extends FrozenGround {
    private readonly rules = this.barrelEntity.definition.bullet.anchor!;
    private readonly nextSlow = new WeakMap<LivingEntity, number>();

    constructor(private readonly a: FrostAnchor, private readonly b: FrostAnchor, ...args: ConstructorParameters<typeof Bullet>) {
        super(...args);
        this.damagePerTick = 0;
        this.healthData.health = this.healthData.maxHealth = b.healthData.maxHealth * this.rules.durability;
    }

    public override open() {
        const a = this.a.positionData.values, b = this.b.positionData.values;
        this.positionData.x = (a.x + b.x) / 2;
        this.positionData.y = (a.y + b.y) / 2;
        if (!this.land("cable", Math.hypot(b.x - a.x, b.y - a.y) / 2)) return;
        if (!this.a.hash || !this.b.hash) return this.destroy(false);
        this.a.cables.add(this);
        this.b.cables.add(this);
        this.game.entities.cables.set(this.id, this);
    }

    protected update(tick: number) {
        this.damagedEntities.length = 0;
        const a = this.a.positionData.values, b = this.b.positionData.values;
        if (!this.a.hash || !this.b.hash || tick >= this.a.expires || tick >= this.b.expires || this.game.entities.hasSolidWalls && freeWay(this.game, a.x, a.y, b.x, b.y) < 1) {
            this.destroy(false);
        }
    }

    public touch(unit: LivingEntity, x: number, y: number, scripted = false) {
        if (!this.hash || !this.allowed || this.owner.isPhased() || unit.healthData.health <= 0 || unit.damageReduction <= 0 ||
            unit.relationsData.values.team === this.relationsData.values.team || unit.isProjectile() && unit.hasCustomCollision && !unit.shouldCollideWith(this)) return;
        const hit = cableContact(this, unit, x, y);
        if (!hit || wallsBetween(this.game, x, y, hit.ax, hit.ay)) return;
        if (unit.isProjectile()) { LivingEntity.handleCollision(unit, this); return; }
        const { depth, nx, ny } = hit, tick = this.game.tick;
        if (depth < 0) return;
        if ((this.nextSlow.get(unit) ?? 0) <= tick) {
            const { wireSlow, slowSec } = this.rules;
            unit.applyEffect("slow", { amount: wireSlow, durationSec: slowSec, sourceKey: this.a.chain.slowKey });
            this.nextSlow.set(unit, tick + Math.ceil(slowSec * SERVER_TPS));
        }
        if (this.a.program !== null) this.a.program.onHit(unit, 0);
        if (this.b.program !== null) this.b.program.onHit(unit, 0);
        if (unit.isExpeditionBoss()) return;
        if (unit.entityTags & EntityTags.isMob && (unit as Mob).rooted) {
            this.destroy(false);
            return;
        }
        if (unit.entityTags & EntityTags.isTank) (unit as TankBody).dash?.stop();
        if (!scripted && unit.entityTags & EntityTags.isMob) (unit as Mob).stopAtCable();
        if (!resolveCableContact(unit, nx, ny, depth)) { this.destroy(false); return; }
        LivingEntity.handleCollision(unit, this);
        return true;
    }

    public override onPassiveDeath() { this.destroy(false); }
    public override delete() {
        this.a.cables.delete(this);
        this.b.cables.delete(this);
        this.game.entities.cables.delete(this.id);
        super.delete();
    }
}
