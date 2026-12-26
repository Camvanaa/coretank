import { SERVER_TPS } from "../../../../shared/src";
import type LivingEntity from "../Live";
import type Barrel from "./Barrel";
import type TankBody from "./TankBody";
import Bullet from "./Projectile/Bullet";

/** One charging clock per hull. A stowed or delayed barrel keeps its own cells when its neighbours fire. */
export class Capacitors {
    private readonly rules;
    private nextHit = -Infinity;
    private active: number;
    private next: number;
    private readonly charges = new Map<number, number>();

    constructor(barrels: Barrel[], tick: number) {
        this.rules = barrels[0].definition.bullet.capacitor!;
        for (const barrel of barrels) this.charges.set(barrel.definition.weaponIndex!, 0);
        this.active = tick;
        this.next = tick + this.rules.selfSec * SERVER_TPS;
    }

    private add() {
        for (const [index, cells] of this.charges) if (cells < this.rules.cells) this.charges.set(index, cells + 1);
    }

    public charge(index: number) { return this.charges.get(index) ?? 0; }

    public consume(index: number) {
        if (this.charge(index) < this.rules.cells) return false;
        this.charges.set(index, 0);
        return true;
    }

    public hit(source: LivingEntity, tick: number) {
        if (!(source instanceof Bullet) || !source.chargesCapacitors) return;
        this.active = tick;
        if (tick < this.nextHit) return;
        // Keep sub-tick remainder during sustained hits so fractional tick intervals (e.g. 2.5 = 0.1s) hold their average rate.
        const base = tick - this.nextHit < 1 ? this.nextHit : tick;
        this.nextHit = Math.max(tick + 1, base + this.rules.interval);
        this.next = tick + this.rules.selfSec * SERVER_TPS;
        this.add();
    }

    public tick(tank: TankBody, tick: number) {
        if (tank.inputs.attemptingShot() && tank.canFireWeapons()) this.active = tick;
        if (tick - Math.max(this.active, tank.lastCombatTick) >= this.rules.restSec * SERVER_TPS) {
            if (this.next !== Infinity) for (const index of this.charges.keys()) this.charges.set(index, 0);
            this.next = Infinity;
        } else if (this.next === Infinity) this.next = tick + this.rules.selfSec * SERVER_TPS;
        else if (tick >= this.next && tick >= this.nextHit) {
            this.nextHit = tick + this.rules.interval;
            this.next += this.rules.selfSec * SERVER_TPS;
            this.add();
        }
    }
}
