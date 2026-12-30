import { EXPEDITION, type BossKind, type Species } from "../../../shared/src/catalog/expedition";
import { CHAPTERS, type StoryStep } from "../../../shared/src/catalog/story";
import type { ZoneState } from "../../../shared/src/expedition";
import type { ZoneId } from "../../../shared/src/layeredMap";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { SERVER_TPS } from "../../../shared/src/loadout/stats";
import { currentStep, stepMet, textNear, textPlaces, type StoryFacts, type StoryUpdate } from "../../../shared/src/story";
import type { AccountStore, StoryCount } from "../accounts/store";
import type Client from "../Client";
import Writer from "../Coder/Writer";
import { ClientBound } from "../Const/Enums";
import type TankBody from "../Entity/Tank/TankBody";
import type { Mob } from "./Mob";
import type { VisitLog } from "./VisitLog";

type Visit = ReturnType<AccountStore["readStory"]> & StoryFacts & {
    step?: StoryStep;
    hasUnit: boolean;
    changed: boolean;
    adjusted?: boolean;
    retryAt: number;
    sendAt: number;
    pendingText?: string;
    events: NonNullable<StoryUpdate["events"]>;
};

export class Story {
    private readonly visits = new WeakMap<Client, Visit>();
    private readonly places;
    /** Kept with the zone's bestiary batch until the same commit succeeds. */
    public readonly counts = new Map<string, StoryCount>();

    constructor(private readonly zone: ZoneId, private readonly map: ZoneMap, private readonly log: VisitLog) {
        this.places = textPlaces(zone, map.width);
    }

    public enter(client: Client, pendingKills?: ReadonlyMap<Species, number[]>) {
        try {
            const progress = client.accounts!.readStory(client.accountId, this.zone);
            // A disconnect may have failed to flush the previous visit.
            if (pendingKills) for (const kind of pendingKills.keys()) {
                if (kind in EXPEDITION.bosses) progress.bosses.add(kind as BossKind);
            }
            const pending = this.counts.get(client.accountId);
            if (pending && pending.steps === progress.steps[this.zone]) progress.kills = Math.max(progress.kills, pending.kills);
            this.visits.set(client, { ...progress, step: currentStep(this.zone, progress.steps),
                reached: false,
                read: id => progress.texts.has(id), beaten: kind => progress.bosses.has(kind), checkpoint: false,
                hasUnit: true, changed: true, retryAt: 0, sendAt: 0, events: [] });
        } catch (err) { console.warn("Reading story progress failed", err); }
    }

    public steps(client: Client) {
        return this.visits.get(client)?.steps;
    }

    public setUnitAvailable(client: Client, available: boolean) {
        const visit = this.visits.get(client);
        if (visit) visit.hasUnit = available;
    }

    public adjust(client: Client, zone: ZoneId, done: number) {
        const visit = this.visits.get(client);
        if (!visit) return false;
        visit.steps = client.accounts!.setStorySteps(client.accountId, zone, done);
        if (zone === this.zone) {
            visit.kills = 0;
            this.counts.delete(client.accountId);
        }
        visit.step = currentStep(this.zone, visit.steps);
        visit.adjusted = true;
        visit.sendAt = 0;
        this.send(client, visit, client.game.tick);
        return true;
    }

    public kill(client: Client, mob: Mob) {
        const visit = this.visits.get(client);
        if (!visit) return;
        if (mob.isBoss) visit.bosses.add(mob.kind as BossKind);
        if (!visit.step?.kills || mob.rarity < visit.step.kills.from) return;
        visit.kills++;
        visit.changed = true;
        this.counts.set(client.accountId, { zone: this.zone, steps: visit.steps[this.zone] ?? 0, kills: visit.kills });
    }

    private advance(client: Client, visit: Visit, state: ZoneState, tank: TankBody): boolean {
        const store = client.accounts!, owner = client.accountId, unit = state.unit.id;
        const { x, y } = tank.positionData.values;
        let grantedPoints = false;
        const id = visit.pendingText ?? textNear(this.places, x, y)?.id;
        if (id && !visit.texts.has(id)) {
            visit.pendingText = id;
            const { rewarded, xp, points } = store.readText(owner, unit, id);
            visit.pendingText = undefined;
            visit.texts.add(id);
            if (rewarded) {
                visit.events.push(points ? { text: id, points } : { text: id });
                this.log.credit(client, xp);
                if (points) grantedPoints = true;
            }
        }
        if (!visit.step) return grantedPoints;
        visit.checkpoint = !!state.open?.some(index => index !== 0);
        for (let left = CHAPTERS[this.zone]!.steps.length; left && visit.step; left--) {
            if (visit.step.reach) {
                const cell = this.map.at(x, y);
                visit.reached = !!cell && cell.tile !== "=" && visit.step.reach.some(([col, row]) => this.map.layers.area(col, row) === cell.area);
            }
            if (!stepMet(this.zone, visit.step, visit)) break;
            const step = visit.steps[this.zone] ?? 0;
            const prevStep = visit.step;
            const result = store.completeStep(owner, unit, this.zone, step);
            visit.steps = result.steps;
            visit.kills = result.kills;
            visit.step = currentStep(this.zone, visit.steps);
            visit.changed = true;
            this.counts.delete(owner);
            if (!result.applied) break;
            if (result.rewarded) {
                visit.events.push({ step });
                this.log.credit(client, result.xp);
                if (prevStep.points) grantedPoints = true;
            }
        }
        return grantedPoints;
    }

    public tick(client: Client, state: ZoneState, tank: TankBody | undefined, tick: number): boolean {
        const visit = this.visits.get(client);
        if (!visit) return false;
        let grantedPoints = false;
        if (!visit.adjusted && tank && visit.hasUnit && state.unit?.id && client.camera?.cameraData.values.player === tank &&
            !client.inputs.isPossessing && tick >= visit.retryAt) {
            try { grantedPoints = this.advance(client, visit, state, tank); }
            catch (err) {
                visit.retryAt = tick + SERVER_TPS;
                console.warn("Saving story progress failed", err);
            }
        }
        if (visit.changed || visit.adjusted || visit.events.length) this.send(client, visit, tick);
        return grantedPoints;
    }

    private send(client: Client, visit: Visit, tick: number) {
        if (tick < visit.sendAt) return;
        const update: StoryUpdate = { steps: visit.steps, kills: visit.step?.kills ? visit.kills : 0 };
        if (visit.events.length) update.events = visit.events;
        client.send(new Writer().u8(ClientBound.Story).stringNT(JSON.stringify(update)).write());
        visit.events.length = 0;
        visit.changed = false;
        visit.adjusted = false;
        visit.sendAt = tick + 5;
    }
}
