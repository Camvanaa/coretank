import { OVERHEAT_LOCK, SERVER_TPS, type WeaponProfile } from "../../../../shared/src";

/** Heat and spin have different rise times. Losing the trigger cools both, even during EMP. */
export class Overheater {
    private heat = 0;
    private spin = 0;
    private unlock = 0;

    constructor(private readonly rules: NonNullable<WeaponProfile["heat"]>) {}

    public get locked() { return this.unlock !== 0; }
    public get meter() { return Math.round(this.heat * 100) | (this.locked ? OVERHEAT_LOCK : 0); }
    public get rate() { return this.rules.start + (this.rules.peak - this.rules.start) * this.spin; }

    public tick(tick: number, firing: boolean) {
        const { rampSec, fireSec, lockSec, coolSec } = this.rules;
        if (this.locked) {
            this.heat = Math.max(0, this.unlock - tick) / Math.ceil(lockSec * SERVER_TPS);
            if (tick < this.unlock) return;
            this.unlock = 0;
        }
        if (!firing) {
            const loss = 1 / (coolSec * SERVER_TPS);
            this.heat = Math.max(0, this.heat - loss);
            this.spin = Math.max(0, this.spin - loss);
            return;
        }
        this.heat += 1 / (fireSec * SERVER_TPS);
        this.spin = Math.min(1, this.spin + 1 / (rampSec * SERVER_TPS));
        if (this.heat >= 1 - 1e-9) {
            this.unlock = tick + Math.ceil(lockSec * SERVER_TPS);
            this.heat = 1;
            this.spin = 0;
        }
    }
}
