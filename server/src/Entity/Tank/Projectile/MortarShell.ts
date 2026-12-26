import { VisualEventKind, type LobParams } from "../../../../../shared/src";
import { canHitInArea, isShot, livingInCircle } from "../../../coretank/abilities/area";
import { triggerDendroCoresInCircle } from "../../../coretank/elementCombat";
import { computeProjectileAttackMultiplier, pastShields } from "../../../coretank/shields/absorption";
import { PositionFlags } from "../../../Const/Enums";
import type { TankDefinition } from "../../../Const/TankDefinitions";
import { wallsBetween } from "../../../Physics/SolidWalls";
import type LivingEntity from "../../Live";
import type ObjectEntity from "../../Object";
import type Barrel from "../Barrel";
import type { BarrelBase } from "../TankBody";
import Bullet from "./Bullet";
import { TOP, blastShare, fly, markLanding } from "./lob";

const BLAST = 0xf2762e;
/** The shortest flight, in ticks. */
const MIN_FLIGHT = 10;

/** Flies over walls and units to a point marked on the ground, touches nothing on its way, and explodes there. */
export default class MortarShell extends Bullet {
    private readonly from: { readonly x: number; readonly y: number };
    private readonly flight: number;
    private readonly radius: number;
    private readonly blast: number;

    /** Where a barrel would send its shell: at the cursor, or the nearest point to it that is allowed. None in a shortcut. */
    public static target(barrel: Barrel, tank: BarrelBase): { x: number; y: number } | null {
        const { definition, game } = barrel, { bullet } = definition, minRange = bullet.lob?.minRange ?? 0;
        const { x, y } = tank.getWorldPosition(), { mouse } = tank.inputs;
        const lifetime = 1 + ((tank.rootParent as LivingEntity).talents?.range?.lifetime ?? 0) / 100;
        const { leftX, rightX, topY, bottomY } = game.arena.arenaData.values;
        const clampedX = Math.max(leftX, Math.min(rightX, mouse.x));
        const clampedY = Math.max(topY, Math.min(bottomY, mouse.y));
        const range = bullet.fog ? Math.hypot(clampedX - x, clampedY - y)
            : (barrel.bulletAccel * bullet.lifeLength * 75) * lifetime;
        // A barrel that does not point forwards fires as far as the cursor is away, but its own way
        const angle = tank.getWorldAngle() + definition.angle;
        const at = (d: number) => ({ x: x + d * Math.cos(angle), y: y + d * Math.sin(angle) });
        for (let d = Math.max(minRange, Math.min(range, Math.hypot(mouse.x - x, mouse.y - y))); d >= minRange; d -= 25) {
            const point = at(d);
            if (bullet.fog && (point.x < leftX || point.x > rightX || point.y < topY || point.y > bottomY)) continue;
            if (game.arena.domeGrid?.between({x,y}, point)) return null;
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
        this.styleData.values.zIndex = TOP;
        this.blast = this.lob.radius[this.rarity];
        markLanding(this, to, this.blast, this.flight);
    }

    private get lob(): LobParams { return this.barrelEntity.definition.bullet.lob!; }

    public override canDirectTriggerDendroCore() { return false; }
    public override shouldCollideWith(_other: ObjectEntity) { return false; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}

    public override tick(tick: number) {
        super.tick(tick);
        if (this.deletionAnimation || this.hash === 0) return;
        const t = Math.min(1, (tick - this.spawnTick) / this.flight);
        fly(this, this.from, this.to, t, this.radius);
        if (t < 1) return;
        this.explode();
        this.destroy(false);
    }

    private explode() {
        const { x, y } = this.positionData.values, { falloff } = this.lob, radius = this.blast;
        this.setVelocity(0, 0);
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius, color: BLAST, durationMs: 420 });
        triggerDendroCoresInCircle(this.game, this, x, y, radius, this.game.tick);
        const targets = livingInCircle(this.game, x, y, radius, unit => canHitInArea(this, unit));
        for (const target of targets) {
            if (target.hash === 0 || target.deletionAnimation || target.healthData.values.health <= 0.0001) continue;
            const share = blastShare(this, radius, falloff, target);
            if (isShot(target)) {
                const to = target.positionData.values;
                if (!wallsBetween(this.game, x, y, to.x, to.y)) this.strike(target, share);
                continue;
            }
            const threat = share * this.getShieldThreatBase() * computeProjectileAttackMultiplier(this);
            this.strike(target, share * pastShields(target, this, threat));
        }
    }
}
