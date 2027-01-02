import { SERVER_TPS } from "../../../../../shared/src";
import { PositionFlags } from "../../../Const/Enums";
import { fly, TOP } from "../../../Entity/Tank/Projectile/lob";
import { StormShot } from "../../../Entity/Tank/Projectile/StormShots";
import { MobChange, mobZone, ordinarySpecies, present } from "../../../expedition/allegiance";
import { Mob } from "../../../expedition/Mob";
import { solidContact } from "../../../Physics/SolidWalls";
import { livingInCircle } from "../../abilities/area";
import type { Caster, Origin, SpecialFactory } from "../types";
import { openOrigin } from "./fields";
import { registerSpecial } from "./index";
import { launchSpecial, specialAngle, specialBarrel } from "./launch";

type Point = { x: number; y: number };

function legal(caster: Caster, from: Point, to: Point) {
    const { game } = caster.tank, { arena } = game, { x, y } = to;
    return !arena.walls?.isWall(x, y) && !solidContact(game, x, y, 0) && !arena.shortcutAt(x, y) &&
        !arena.domeGrid?.at(x, y) && !arena.domeGrid?.between(from, to);
}

/** Fire along the barrel as far as the cursor, stopping at the edge of the arena. */
function landing(caster: Caster, from: Origin, angle: number): Point | undefined {
    const { tank } = caster, { mouse } = tank.inputs;
    const { leftX, rightX, topY, bottomY } = tank.game.arena.arenaData.values;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    let d = Math.hypot(mouse.x - from.x, mouse.y - from.y);
    if (from.x + d * dx < leftX) d = (leftX - from.x) / dx;
    if (from.x + d * dx > rightX) d = (rightX - from.x) / dx;
    if (from.y + d * dy < topY) d = (topY - from.y) / dy;
    if (from.y + d * dy > bottomY) d = (bottomY - from.y) / dy;
    const to = { x: from.x + d * dx, y: from.y + d * dy };
    if (legal(caster, from, to)) return to;
}

function canThrow(caster: Caster) {
    const from = caster.muzzle();
    return !!landing(caster, from, from.angle);
}

abstract class Thrown extends StormShot {
    private readonly from = { x: this.positionData.x, y: this.positionData.y };
    private readonly size = this.physicsData.size;
    private to?: Point;
    private flight = 0;

    public throwTo(to: Point) {
        this.to = to;
        this.flight = Math.ceil(Math.hypot(to.x - this.from.x, to.y - this.from.y) / this.baseAccel);
        this.positionData.flags |= PositionFlags.canMoveThroughWalls;
        this.styleData.zIndex = TOP;
        this.hasCustomCollision = true;
        this.program!.waitForLanding();
        this.program!.caster.occupy(this.program!.shot.slot);
    }

    public override applyPhysics() {}
    public override shouldCollideWith() { return false; }
    public override collidesWithOutline() { return false; }
    public override canDirectTriggerDendroCore() { return false; }
    public override destroy() { super.destroy(false); }

    public override tick(tick: number) {
        if (!present(this.owner)) return this.destroy();
        if (this.to) {
            const age = tick - this.spawnTick;
            if (age < this.flight) return fly(this, this.from, this.to, age / this.flight, this.size);
            if (!legal(this.program!.caster, this.from, this.to)) return this.destroy();
            fly(this, this.from, this.to, 1, this.size);
            this.to = undefined;
            this.program!.markDeployed(tick);
            if (!this.land(tick)) return this.destroy();
        }
        if (this.hasProgramTick) this.program!.onTick(tick);
    }

    protected abstract land(tick: number): boolean;

    public override delete() {
        if (this.hash && this.program) this.program.caster.vacate(this.program.shot.slot);
        super.delete();
    }
}

/** The egg remains as the invisible program carrier at the live summon. */
class Egg extends Thrown {
    private hatchling?: MobChange;

    protected land() {
        if (!this.game.entities.canSpawnProgramShot()) return false;
        const zone = mobZone(this.game), { x, y } = this.positionData.values;
        const mob = zone.spawnMob(ordinarySpecies(zone), this.program!.rarity, x, y);
        if (!mob.hash) return false;
        this.hatchling = new MobChange(mob);
        this.physicsData.sides = 0;
        this.styleData.opacity = 0;
        this.hatchling.hatch(this.program!);
        return true;
    }

    public override delete() {
        const mob = this.hatchling?.mob;
        this.hatchling = undefined;
        super.delete();
        if (mob?.hash && mob.change?.egg === this.program) mob.destroy(false);
    }
}

registerSpecial("mob-egg", (caster, shot, group, origin, siblings) => {
    const angle = specialAngle(group, origin.angle), to = landing(caster, origin, angle);
    if (!to) return [];
    const barrel = specialBarrel(caster, group, { points: 0, element: null, size: 18, speed: 35, life: Infinity, look: "egg" });
    const egg = new Egg(barrel, caster.tank, caster.tank.definition, angle, origin);
    const runtime = launchSpecial(caster, shot, group, siblings, egg, "summon");
    egg.throwTo(to);
    return [runtime];
}, canThrow);

type FieldKind = "fervour" | "transmogrify" | "metamorphosis" | "polymorph";
const fieldLife = 120 * SERVER_TPS;

class ChangeField extends Thrown {
    public kind!: FieldKind;
    private until = 0;
    private readonly raging = new Set<MobChange>();

    protected land(tick: number) {
        const pulse = this.kind === "polymorph";
        if (!this.place(this.kind, pulse ? 1400 : 250, 0, "program")) return false;
        this.styleData.opacity = 1;
        this.until = tick + (pulse ? 10 * SERVER_TPS : Math.min(fieldLife, this.lifeLength));
        if (pulse) {
            this.owner.polymorph(this.until);
            this.transform(1400);
        }
        this.game.entities.weaponAreas.add(this);
        return true;
    }

    private transform(radius: number) {
        const { x, y } = this.positionData.values;
        for (const mob of mobsIn(this, x, y, radius)) {
            if (!mob.hash || mob.isSuperMob() || mob.visitedFields?.has(this)) continue;
            (mob.visitedFields ??= new WeakSet()).add(this);
            this.affect(mob);
            if (mob.hash && !mob.deletionAnimation && mob.healthData.health > 0) {
                const kind = this.kind === "metamorphosis" ? ordinarySpecies(mobZone(this.game), mob.kind) : undefined;
                (mob.change ?? new MobChange(mob)).transform(kind);
            }
            if (!this.hash) return;
        }
    }

    public beforeContacts(tick: number) {
        if (tick >= this.until || !present(this.owner)) return this.destroy();
        if (this.kind === "polymorph") return;
        if (this.kind !== "fervour") return this.transform(250);
        const { x, y } = this.positionData.values;
        const current = new Set<MobChange>();
        for (const mob of mobsIn(this, x, y, 250)) {
            if (mob.rooted) continue;
            const change = mob.change ?? new MobChange(mob);
            current.add(change);
            if (this.raging.has(change)) continue;
            this.raging.add(change);
            change.enterFervour();
            this.affect(mob);
            if (!this.hash) return;
        }
        for (const change of this.raging) if (!current.has(change)) {
            this.raging.delete(change);
            if (change.mob.change === change) change.leaveFervour();
        }
    }

    private affect(mob: Mob) {
        const program = this.program!;
        if (mob.relationsData.values.team === this.relationsData.values.team) return;
        if (program.group.damage > 0) program.caster.hurt(mob, program.group.damage, null, program.rarity);
        program.onHit(mob, 0);
    }

    public override delete() {
        this.game.entities.weaponAreas.delete(this);
        for (const change of this.raging) if (change.mob.change === change) change.leaveFervour();
        this.raging.clear();
        super.delete();
    }
}

function mobsIn(field: StormShot, x: number, y: number, radius: number) {
    const { game } = field;
    return livingInCircle(game, x, y, radius, unit => unit instanceof Mob && !unit.isProjectile() && !unit.isBoss &&
        !game.arena.domeGrid?.between({ x, y }, unit.positionData.values)) as Mob[];
}

function field(kind: FieldKind): SpecialFactory {
    return (caster, shot, group, origin, siblings) => {
        if (!openOrigin(caster, origin)) return [];
        const barrel = specialBarrel(caster, group, { points: 0, element: null, size: 18, speed: 35, life: fieldLife, look: "egg" });
        const area = new ChangeField(barrel, caster.tank, caster.tank.definition, origin.angle, origin);
        area.kind = kind;
        // It opens where it is cast, once the effects of its group are attached.
        area.styleData.opacity = 0;
        const runtime = launchSpecial(caster, shot, group, siblings, area, "deploy");
        area.throwTo(origin);
        return [runtime];
    };
}

registerSpecial("fury-field", field("fervour"));
registerSpecial("morph-field", field("transmogrify"));
registerSpecial("random-morph-field", field("metamorphosis"));
registerSpecial("mass-morph", field("polymorph"));
