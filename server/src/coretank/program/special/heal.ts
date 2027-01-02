import { programLookOf } from "../../../../../shared/src";
import { PhysicsFlags } from "../../../Const/Enums";
import type ObjectEntity from "../../../Entity/Object";
import type TankBody from "../../../Entity/Tank/TankBody";
import { alongLine, isEntityInCircleArea } from "../../abilities/area";
import { healTank } from "../../heal";
import { alive, alliesInCircle, openOrigin, ProgramField, registerField } from "./fields";
import { registerSpecial } from "./index";
import { launchSpecial, specialAngle, SpecialBolt, specialBarrel } from "./launch";

const DEADLY_TICKS = 168;
const treatments = new WeakMap<TankBody, Treatment>();

function heal(target: TankBody, fraction: number) {
    healTank(target, target.healthData.maxHealth * fraction);
}

/** Each layer has its own last payment, even when several arrive on the same tick. */
class Treatment {
    private readonly ends: number[] = [];

    constructor(private readonly target: TankBody) {
        treatments.set(target, this);
        target.game.entities.weaponAreas.add(this);
    }

    public add() {
        if (this.ends.length === 6) this.ends.shift();
        this.ends.push(this.target.game.tick + DEADLY_TICKS);
    }

    public beforeContacts(tick: number) {
        if (alive(this.target)) {
            let layers = 0;
            for (const end of this.ends) if (tick > end - DEADLY_TICKS) layers++;
            if (layers) heal(this.target, layers * .28 / DEADLY_TICKS);
            while (this.ends.length && this.ends[0] <= tick) this.ends.shift();
            if (this.ends.length) return;
        }
        this.target.game.entities.weaponAreas.delete(this);
        treatments.delete(this.target);
    }
}

class HealingBolt extends SpecialBolt {
    private readonly deadly = programLookOf(this.styleData.values.flags) === "deadlyheal";
    private readonly touching = new Set<TankBody>();
    private occupied = false;

    constructor(...args: ConstructorParameters<typeof SpecialBolt>) {
        super(...args);
        if (!this.deadly) this.hasCustomCollision = true;
    }

    public occupy() {
        this.program!.caster.occupy(this.program!.shot.slot);
        this.occupied = true;
    }

    private vacate() {
        if (!this.occupied) return;
        this.occupied = false;
        this.program!.caster.vacate(this.program!.shot.slot);
    }

    public override destroy(animate = true) { this.vacate(); super.destroy(animate); }
    public override delete() { this.vacate(); super.delete(); }

    public override shouldCollideWith(other: ObjectEntity) {
        return this.deadly ? super.shouldCollideWith(other) : !!(other.physicsData.flags & PhysicsFlags.isSolidWall);
    }

    public override tick(tick: number) {
        if (alive(this)) {
            const { x, y } = this.positionData.values, { arena } = this.game, age = tick - this.spawnTick;
            for (const target of [this.owner, ...arena.matesOf(this.owner)]) {
                const delayed = !this.deadly && target === this.owner;
                if (!alive(target) || delayed && age < 4) continue;
                const p = target.positionData.values;
                if (arena.domeGrid?.between(this.positionData.values, p)) {
                    this.touching.delete(target);
                    continue;
                }
                const inside = isEntityInCircleArea(x, y, this.physicsData.size, target);
                // On frame four the swept segment still includes positions from before self contact was enabled.
                if (!this.touching.has(target) && (inside || (!delayed || age > 4) &&
                    alongLine(this.prevX, this.prevY, x, y, p.x, p.y).away <= this.physicsData.size + target.physicsData.size)) {
                    if (this.deadly) (treatments.get(target) ?? new Treatment(target)).add();
                    else heal(target, .0875);
                }
                if (inside) this.touching.add(target);
                else this.touching.delete(target);
            }
        }
        super.tick(tick);
    }
}

for (const id of ["healing-bolt", "deadly-heal"]) {
    registerSpecial(id, (caster, shot, group, origin, siblings) => {
        if (!openOrigin(caster, origin)) return [];
        const { tank } = caster, deadly = id === "deadly-heal";
        const barrel = specialBarrel(caster, group, {
            points: deadly ? 30 : 0, element: null, size: 12, speed: 20, life: 75, look: deadly ? "deadlyheal" : "heal",
        });
        const bolt = new HealingBolt(barrel, tank, tank.definition, specialAngle(group, origin.angle), origin);
        const runtime = launchSpecial(caster, shot, group, siblings, bolt, "flight");
        bolt.occupy();
        return [runtime];
    });
}

/** The last pulses belong to this field, but can outlive the ground object. */
class Recovery {
    private readonly left = new Map<TankBody, number>();

    constructor(private readonly owner: TankBody) {}

    public leave(unit: TankBody) {
        this.left.set(unit, this.owner.game.tick);
        this.owner.game.entities.weaponAreas.add(this);
    }

    public returnToField(unit: TankBody) { this.left.delete(unit); }

    public beforeContacts(tick: number) {
        for (const [unit, start] of this.left) {
            const elapsed = tick - start;
            if (!alive(unit)) this.left.delete(unit);
            else if (elapsed && elapsed % 15 === 0) {
                heal(unit, .025);
                if (elapsed >= 150) this.left.delete(unit);
            }
        }
        if (!this.left.size) this.owner.game.entities.weaponAreas.delete(this);
    }
}

class Vigour extends ProgramField {
    private readonly inside = new Set<TankBody>();
    private readonly recovery = new Recovery(this.owner);

    protected step(age: number) {
        const { x, y } = this.positionData.values;
        const present = alliesInCircle(this.owner, x, y, this.radius);
        for (const unit of this.inside) {
            if (present.includes(unit)) continue;
            this.inside.delete(unit);
            this.recovery.leave(unit);
        }
        for (const unit of present) {
            this.recovery.returnToField(unit);
            this.inside.add(unit);
            if (age % 15 === 0) heal(unit, .0375);
        }
    }

    public override delete() {
        for (const unit of this.inside) this.recovery.leave(unit);
        this.inside.clear();
        super.delete();
    }
}

registerField("vitality-field", "vigour", Vigour, 250, 260);
