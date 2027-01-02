import { programLookOf, SERVER_TPS } from "../../../../../shared/src";
import type LivingEntity from "../../../Entity/Live";
import Bullet from "../../../Entity/Tank/Projectile/Bullet";
import TankBody from "../../../Entity/Tank/TankBody";
import { canHitInArea, isEntityInCircleArea, livingOnLine } from "../../abilities/area";
import { alive, canRelocate, openOrigin, ProgramField, registerField, relocate } from "./fields";
import { registerSpecial } from "./index";
import { launchSpecial, specialAngle, specialBarrel, SpecialBolt } from "./launch";

function summon(unit: LivingEntity) {
    return unit.isDrone() || unit instanceof Bullet && unit.program?.shape === "summon";
}

class TravelBolt extends SpecialBolt {
    private readonly look = programLookOf(this.styleData.values.flags);
    private version = this.owner.travelVersion;
    private home = { x: this.positionData.x, y: this.positionData.y };
    private recalled = false;
    private finished = false;

    protected override inherit(from: this) {
        super.inherit(from);
        this.version = from.version;
        this.home = from.home;
        this.recalled = from.recalled;
    }

    private get present() { return this.version === this.owner.travelVersion && alive(this.owner); }

    private swap(unit: LivingEntity) {
        if (!this.present || !canRelocate(this.owner) || !canRelocate(unit)) return;
        const { x, y } = this.owner.positionData.values;
        const { x: tx, y: ty } = unit.positionData.values;
        relocate(unit, x, y);
        relocate(this.owner, tx, ty);
    }

    public override tryCustomImpact(unit: LivingEntity) {
        if (this.look !== "hook" && !unit.isCover() && (!unit.isProjectile() || summon(unit)) && canHitInArea(this, unit)) {
            // Zero damage skips the normal weapon hit callback.
            if (!this.damagePerTick) this.program?.onHit(unit, 0);
            if (this.look === "recall" && !this.recalled) {
                this.recalled = true;
                if (this.present && canRelocate(unit)) relocate(unit, this.home.x, this.home.y);
            } else if (this.look === "swap") this.swap(unit);
        }
        return super.tryCustomImpact(unit);
    }

    public override tick(tick: number) {
        // Allied shots are omitted from the normal collision pass.
        if (this.look === "swap" && alive(this) && this.present) {
            const { x, y } = this.positionData.values;
            const units = livingOnLine(this.game, this.prevX, this.prevY, x, y, this.physicsData.size,
                u => summon(u) && u.duelOwner === this.owner && !this.game.arena.domeGrid?.between({ x, y }, u.positionData.values));
            for (const unit of units) this.swap(unit);
        }
        super.tick(tick);
    }

    private finish() {
        if (this.finished) return;
        this.finished = true;
        if (!this.present) return;
        const { x, y } = this.positionData.values;
        if (this.look === "teleport" && canRelocate(this.owner)) relocate(this.owner, x, y);
        if (this.look === "hook") {
            const dx = x - this.owner.positionData.x, dy = y - this.owner.positionData.y;
            // With 0.9 velocity retention the impulse travels 35 / (1 - 0.9) units.
            if (dx || dy) this.owner.addVelocity(Math.atan2(dy, dx), 35);
        }
    }

    public override destroy(animate = true) { this.finish(); super.destroy(animate); }
    public override delete() { this.finish(); super.delete(); }
}

for (const [id, look, speed, life, points] of [
    ["teleport-bolt", "teleport", 2200 / 40, 40, 0],
    ["short-teleport-bolt", "teleport", 1130 / 8, 8, 0],
    ["recall-bolt", "recall", 20, 75, 0],
    ["swap-bolt", "swap", 20, 75, 0],
    ["hook-bolt", "hook", 20, 75, 7.5],
] as const) {
    registerSpecial(id, (caster, shot, group, origin, siblings) => {
        if (!openOrigin(caster, origin)) return [];
        const { tank } = caster;
        const barrel = specialBarrel(caster, group, { points, element: null, size: 12, speed, life, look });
        const bolt = new TravelBolt(barrel, tank, tank.definition, specialAngle(group, origin.angle), origin);
        return [launchSpecial(caster, shot, group, siblings, bolt, "flight")];
    });
}

class ReturnMark extends ProgramField {
    private readonly version = this.owner.travelVersion;

    public override deploy() {
        const muzzle = this.caster.muzzle();
        if (this.positionData.x === muzzle.x && this.positionData.y === muzzle.y) {
            this.positionData.x = this.prevX = this.owner.positionData.x;
            this.positionData.y = this.prevY = this.owner.positionData.y;
        }
        return super.deploy();
    }

    protected step() {} // A mark acts only when removed.

    public override delete() {
        if (!this.hash) return;
        const { x, y } = this.positionData.values;
        super.delete();
        if (this.isGrounded && this.owner.travelVersion === this.version && canRelocate(this.owner)) relocate(this.owner, x, y);
    }
}

const DISPLACEMENT_TICKS = 5 * SERVER_TPS;

function jump(unit: LivingEntity) {
    const angle = Math.random() * 2 * Math.PI, distance = 700 + Math.random() * 700;
    relocate(unit, unit.positionData.x + Math.cos(angle) * distance, unit.positionData.y + Math.sin(angle) * distance);
}

/** The remaining two jumps follow the unit even after it leaves the circle. */
class Displacement {
    private readonly version: number | undefined;

    constructor(private readonly unit: LivingEntity, private readonly start: number) {
        this.version = TankBody.isTank(unit) ? unit.travelVersion : undefined;
        unit.game.entities.weaponAreas.add(this);
        jump(unit);
    }

    public beforeContacts(tick: number) {
        const { unit } = this, age = tick - this.start;
        if (alive(unit) && (!TankBody.isTank(unit) || this.version === unit.travelVersion)) {
            if ((age === Math.floor(DISPLACEMENT_TICKS / 2) || age === DISPLACEMENT_TICKS) && canRelocate(unit)) jump(unit);
            if (age < DISPLACEMENT_TICKS) return;
        }
        unit.game.entities.weaponAreas.delete(this);
    }
}

class DisplacementField extends ProgramField {
    private touching = new Set<LivingEntity>();

    protected step() {
        const { x, y } = this.positionData.values;
        const present = this.enemies();
        if (isEntityInCircleArea(x, y, this.radius, this.owner) &&
            !this.game.arena.domeGrid?.between({ x, y }, this.owner.positionData.values)) present.push(this.owner);
        const contacts = new Set<LivingEntity>();
        for (const unit of present) {
            if (!this.touching.has(unit)) {
                if (!canRelocate(unit)) continue;
                new Displacement(unit, this.game.tick);
                if (unit !== this.owner) this.program?.onHit(unit, 0);
            }
            contacts.add(unit);
        }
        this.touching = contacts;
    }
}

registerField("return", "return", ReturnMark, 40, 240);
registerField("displacement-field", "displacement", DisplacementField);
