import { VisualEventKind, type LobParams } from "../../../../../shared/src";
import { livingInCircle } from "../../../coretank/abilities/area";
import { computeSettledDamage } from "../../../coretank/damage";
import { SHIELD_REFERENCE_BODY_DAMAGE, computeProjectileAttackMultiplier } from "../../../coretank/shields/absorption";
import { Color, PositionFlags } from "../../../Const/Enums";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import type LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import type { BarrelBase } from "../TankBody";
import Bullet from "./Bullet";

const DARK_IRON = 33 as Color;
const OWN_MARK = 0x00b2e1;
const FOE_MARK = 0xf14e54;
const BLAST = 0xf2762e;
/** Above every other unit, as it flies over them. */
const TOP = 0x3fffffff;
/** The shortest flight, in ticks. */
const MIN_FLIGHT = 10;

/** Flies over walls and units to a point marked on the ground, touches nothing on its way, and explodes there. */
export default class MortarShell extends Bullet {
    private readonly from: { readonly x: number; readonly y: number };
    private readonly flight: number;
    private readonly radius: number;

    /** Where a barrel would send its shell: at the cursor, or the nearest point to it that is allowed. None in a shortcut. */
    public static target(barrel: Barrel, tank: BarrelBase): { x: number; y: number } | null {
        const { definition, game } = barrel, { bullet } = definition, { minRange } = bullet.lob!;
        const { x, y } = tank.getWorldPosition(), { mouse } = tank.inputs;
        const lifetime = 1 + ((tank.rootParent as LivingEntity).talents?.range?.lifetime ?? 0) / 100;
        const range = barrel.bulletAccel * bullet.lifeLength * 75 * lifetime;
        // A barrel that does not point forwards fires as far as the cursor is away, but its own way
        const angle = tank.getWorldAngle() + definition.angle;
        const at = (d: number) => ({ x: x + d * Math.cos(angle), y: y + d * Math.sin(angle) });
        for (let d = Math.max(minRange, Math.min(range, Math.hypot(mouse.x - x, mouse.y - y))); d >= minRange; d -= 25) {
            const point = at(d);
            if (!game.arena.shortcutAt(point.x, point.y)) return point;
        }
        return null;
    }

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number,
        private readonly to: { readonly x: number; readonly y: number }) {
        super(barrel, tank, tankDefinition, shootAngle);
        const { x, y } = this.positionData.values;
        this.from = { x, y };
        this.radius = this.physicsData.values.size;
        this.flight = Math.max(MIN_FLIGHT, Math.ceil(Math.hypot(to.x - x, to.y - y) / barrel.bulletAccel));
        this.lifeLength = Infinity;
        this.baseSpeed = this.baseAccel = 0;
        this.hasCustomCollision = true;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.styleData.values.color = DARK_IRON;
        this.styleData.values.zIndex = TOP;
        this.game.emitVisualEvent({
            kind: VisualEventKind.LandingMark, ...to, radius: this.lob.radius, color: OWN_MARK, durationMs: this.flight * 40,
        }, { team: this.relationsData.values.team, color: FOE_MARK });
    }

    private get lob(): LobParams { return this.barrelEntity.definition.bullet.lob!; }

    public override shouldCollideWith(_other: ObjectEntity) { return false; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}

    public override tick(tick: number) {
        super.tick(tick);
        if (this.deletionAnimation || this.hash === 0) return;
        const { from, to } = this, t = Math.min(1, (tick - this.spawnTick) / this.flight);
        this.positionData.x = from.x + t * (to.x - from.x);
        this.positionData.y = from.y + t * (to.y - from.y);
        // Nearer to the eye in the middle of its way
        this.physicsData.size = this.radius * (1 + Math.sin(t * Math.PI));
        if (t < 1) return;
        this.explode();
        this.destroy(false);
    }

    private explode() {
        const { x, y } = this.positionData.values, { radius, falloff } = this.lob, { team } = this.relationsData.values;
        this.setVelocity(0, 0);
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius, color: BLAST, durationMs: 420 });
        const { arena } = this.game;
        const targets = livingInCircle(this.game, x, y, radius, unit =>
            (team === null || unit.relationsData.values.team !== team) && !unit.isShield() && unit.damageReduction > 0 &&
            (!unit.isProjectile() || unit.isDrone()) && !arena.shortcutAt(unit.positionData.values.x, unit.positionData.values.y));
        for (const target of targets) {
            const pos = target.positionData.values, d = Math.max(0, Math.hypot(pos.x - x, pos.y - y) - target.physicsData.values.size);
            this.strike(target, 1 - falloff * Math.min(1, d / radius));
        }
    }

    /** All the damage that a shot of this strength would do by touch, at once. */
    private strike(target: LivingEntity, share: number) {
        if (target.hash === 0 || target.deletionAnimation || target.healthData.values.health <= 0.0001) return;
        const { tick } = this.game, full = share * this.damagePerTick * this.healthData.values.health;
        const threat = full / SHIELD_REFERENCE_BODY_DAMAGE * computeProjectileAttackMultiplier(this);
        const passed = target.shieldProvider?.absorbBlast?.(this, threat, tick) ?? 1;
        const attacker = this.resolveCombatOwnerLiving()?._effects?.summary, state = target._effects?.summary;
        const settled = computeSettledDamage({
            // A shot wears off sooner on a unit whose touch does more damage
            rawDamage: passed * full / Math.max(SHIELD_REFERENCE_BODY_DAMAGE, target.getCollisionDamageAgainst(this)) * target.damageReduction,
            attackerDamageBoost: (attacker?.damageBoost ?? 0) + this.projectileBonus(target),
            attackerSuppression: attacker?.suppression ?? 0,
            attackerPhased: attacker?.isPhased,
            attackerShieldbreaker: attacker?.hasShieldbreaker,
            targetVulnerability: state?.vulnerability ?? 0,
            targetDefensePoints: target.getEffectiveDefensePoints(),
            targetForcefieldReduction: target.getForcefieldReduction(),
            targetPhased: state?.isPhased,
        });
        if (settled.finalDamage <= 0) return;
        if (settled.forcefieldAbsorbed > 0) target.forcefieldProvider?.onAbsorb?.(settled.forcefieldAbsorbed, tick);
        target.receiveDamage(this, settled.finalDamage, { isWeapon: true, isSkill: false, preMitigationDamage: settled.preMitigationDamage });
    }
}
