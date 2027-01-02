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
import type { Origin } from "../../../coretank/program/types";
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
    public static target(barrel: Barrel, tank: BarrelBase, origin?: Origin, fromPayload = false): { x: number; y: number } | null {
        const { definition, game } = barrel, { bullet } = definition, minRange = bullet.lob?.minRange ?? 0;
        const basePos = fromPayload && origin ? origin : tank.getWorldPosition();
        const { x, y } = basePos, { mouse } = tank.inputs;
        const lifetime = 1 + ((tank.rootParent as LivingEntity).talents?.range?.lifetime ?? 0) / 100;
        const { leftX, rightX, topY, bottomY } = game.arena.arenaData.values;
        const clampedX = Math.max(leftX, Math.min(rightX, mouse.x));
        const clampedY = Math.max(topY, Math.min(bottomY, mouse.y));
        const range = bullet.fog ? Math.hypot(clampedX - x, clampedY - y)
            : (Math.max(1, barrel.bulletAccel) * bullet.lifeLength * 75) * lifetime;
        // A barrel that does not point forwards fires as far as the cursor is away, but its own way
        const angle = origin ? origin.angle : tank.getWorldAngle() + definition.angle;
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
        private readonly to: { readonly x: number; readonly y: number }, origin?: Origin) {
        super(barrel, tank, tankDefinition, shootAngle, origin);
        const { x, y } = this.positionData.values;
        this.from = { x, y };
        this.radius = this.physicsData.values.size;
        this.flight = Math.max(MIN_FLIGHT, Math.ceil(Math.hypot(to.x - x, to.y - y) / Math.max(1, barrel.bulletAccel)));
        this.lifeLength = Infinity;
        this.baseSpeed = this.baseAccel = 0;
        this.hasCustomCollision = true;
        this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
        this.styleData.values.zIndex = TOP;
        this.blast = this.lob.radius[this.rarity];
        if (to !== origin) markLanding(this, to, this.blast, barrel.programPace?.duration(this.flight) ?? this.flight);
    }

    private get lob(): LobParams { return this.barrelEntity.definition.bullet.lob!; }

    public override canDirectTriggerDendroCore() { return false; }
    public override shouldCollideWith(_other: ObjectEntity) { return false; }
    public override collidesWithOutline() { return false; }
    public override applyPhysics() {}

    public override tick(tick: number) {
        super.tick(tick);
        if (this.deletionAnimation || this.hash === 0) return;
        const age = tick - this.spawnTick;
        const t = Math.min(1, (this.barrelEntity.programPace?.progress(age) ?? age) / this.flight);
        fly(this, this.from, this.to, t, this.radius);
        if (t < 1) return;
        this.detonateInPlace();
    }

    public override detonateInPlace() {
        this.explode();
        this.destroy(false);
    }

    private explode() {
        const { x, y } = this.positionData.values, { falloff } = this.lob, radius = this.blast;
        this.setVelocity(0, 0);
        this.program?.markLanded();
        if (!this.hash) return;
        this.game.emitVisualEvent({ kind: VisualEventKind.ShellBurst, x, y, radius, color: BLAST, durationMs: 420 });
        triggerDendroCoresInCircle(this.game, this, x, y, radius, this.game.tick);
        const targets = livingInCircle(this.game, x, y, radius, unit => canHitInArea(this, unit));
        for (const target of targets) {
            if (target.hash === 0 || target.deletionAnimation || target.healthData.values.health <= 0.0001) continue;
            const share = blastShare(this, radius, falloff, target);
            if (isShot(target)) {
                const to = target.positionData.values;
                if (!wallsBetween(this.game, x, y, to.x, to.y)) this.strike(target, share, undefined, false, "explosion");
                continue;
            }
            const threat = share * this.getShieldThreatBase() * computeProjectileAttackMultiplier(this);
            this.strike(target, share * pastShields(target, this, threat), undefined, false, "explosion");
        }
    }
}
