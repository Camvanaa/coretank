/*
    DiepCustom - custom tank game server that shares diep.io's WebSocket protocol
    Copyright (C) 2022 ABCxFF (github.com/ABCxFF)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program. If not, see <https://www.gnu.org/licenses/>
*/

import GameServer from "../Game";
import Vector, { VectorAbstract } from "../Physics/Vector";
import LivingEntity from "./Live";
import ObjectEntity from "./Object";

import { InputFlags, PhysicsFlags } from "../Const/Enums";
import { movementAngle } from "../../../shared/src";
import { Entity } from "../Native/Entity";
import { PhysicsGroup, PositionGroup, RelationsGroup } from "../Native/FieldGroups";
import PackedEntitySet from "../Physics/PackedEntitySet";
import {
    AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ,
    AUTO_AIM_TIE_EPSILON,
    canAutoAimTarget,
    isBetterAutoAimCandidate,
    isSeekerBlinded,
    resolveSeekerOwner,
    isTargetTargetableByAutoAim,
} from "../coretank/vision";

const EXISTING_TARGET_FILTER_OPTS = { isNewTarget: false } as const;

// Beware
// The logic in this file is somewhat messed up

/**
 * Used for simplifying the current state of the AI.
 * - `idle`: When the AI is idle
 * - `target`: When the AI has found a target
 */
export const enum AIState {
    idle = 0,
    hasTarget = 1,
    possessed = 3
}

/**
 * Inputs are the shared thing between AIs and Clients. Both use inputs
 * and both can replace eachother.
 */
export class Inputs {
    /**
     * InputFlags.
     */
    public flags = 0;
    /** Mouse position */
    public mouse: Vector = new Vector();
    /** Movement direction */
    public movement: Vector = new Vector();
    /** Whether the inputs are deleted or not. */
    public deleted = false;

    /** Rising/falling edge latches for InputFlags.ability so short taps within one tick are never dropped. */
    public abilityPressedEdge = false;
    public abilityReleasedEdge = false;
    public abilityHeld = false;
    private abilityLastRaw = false;
    private abilityRecordedFromWire = false;
    public dashHeld = false;
    private dashFromWire = false;
    public dashPress?: { x: number; y: number; move?: number };

    public recordDashFlag(held: boolean) {
        this.dashFromWire = true;
        const pressed = held && !this.dashHeld;
        this.dashHeld = held;
        return pressed;
    }

    public consumeDash() {
        if (this.dashFromWire) {
            const press = this.dashPress;
            this.dashPress = undefined;
            return press;
        }
        const held = !!(this.flags & InputFlags.dash), pressed = held && !this.dashHeld;
        this.dashHeld = held;
        if (!pressed) return;
        const { x, y } = this.mouse;
        return { x, y, move: this.movement.magnitude ? this.movement.angle : movementAngle(this.flags) };
    }

    /** Latest client-sent level state for InputFlags.autoTurretOff (last packet in tick wins). */
    public autoTurretOffLatest = false;
    public autoTurretOffRecordedFromWire = false;

    public constructor() { }

    /** Record level state for InputFlags.autoTurretOff from every incoming Input packet. */
    public recordAutoTurretOff(off: boolean): void {
        this.autoTurretOffRecordedFromWire = true;
        this.autoTurretOffLatest = off;
    }

    /** Whether the player has disabled auto-turret autonomous targeting/firing (R key, bit 1 << 13). */
    public isAutoTurretOff(): boolean {
        return (this.flags & InputFlags.autoTurretOff) !== 0;
    }

    /** Record raw ability bit from every incoming Input packet (including intra-tick packets). */
    public recordAbilityFlag(held: boolean): void {
        this.abilityRecordedFromWire = true;
        if (held && !this.abilityLastRaw) this.abilityPressedEdge = true;
        if (!held && this.abilityLastRaw) this.abilityReleasedEdge = true;
        this.abilityLastRaw = held;
        this.abilityHeld = held;
    }

    /** Reset ability edges (e.g. on spawn/respawn so lobby presses or stale input flags do not trigger in-game). */
    public resetAbilityEdges(): void {
        this.dashPress = undefined;
        this.flags &= ~(InputFlags.ability | InputFlags.dash);
        this.abilityPressedEdge = false;
        this.abilityReleasedEdge = false;
        this.abilityHeld = false;
        this.abilityLastRaw = false;
        this.abilityRecordedFromWire = false;
    }

    /** Consume ability edge state once per server tick; falls back to `this.flags` for AI/in-process tests. */
    public consumeAbilityEdges(): { pressed: boolean; released: boolean; held: boolean } {
        if (!this.abilityRecordedFromWire) {
            const raw = (this.flags & InputFlags.ability) !== 0;
            if (raw && !this.abilityLastRaw) this.abilityPressedEdge = true;
            if (!raw && this.abilityLastRaw) this.abilityReleasedEdge = true;
            this.abilityLastRaw = raw;
            this.abilityHeld = raw;
        }
        const pressed = this.abilityPressedEdge;
        const released = this.abilityReleasedEdge;
        const held = this.abilityHeld;
        this.abilityPressedEdge = false;
        this.abilityReleasedEdge = false;
        return { pressed, released, held };
    }

    public attemptingShot(): boolean {
        return !!(this.flags & InputFlags.leftclick);
    }
    public attemptingRepel(): boolean {
        return !!(this.flags & InputFlags.rightclick);
    }
}

/**
 * The Intelligence behind Auto Turrets.
 */
export class AI {
    /** Default static rotation that Auto Turrets rotate when in passive mode. */
    public static PASSIVE_ROTATION = 0.01;
    /** Whether a player < FullAccess can claim */
    public isClaimable: boolean = false;

    /** Specific rotation of the AI in passive mode. */
    public passiveRotation = Math.random() < .5 ? AI.PASSIVE_ROTATION : -AI.PASSIVE_ROTATION;
    /** View range in diep units. */
    public viewRange = 1700;
    /** The state of the AI. */
    public state = AIState.idle;

    /** When false (e.g. player toggled auto-turret auto-fire OFF via R), AI skips target scanning and stays idle. */
    public enabled = true;

    /** The inputs, which are more like outputs for the AI. */
    public inputs: Inputs = new Inputs();
    /** The entity's whose AI is `this`. */
    public owner: ObjectEntity;
    /** The current game. */
    public game: GameServer;
    /** The AI's target. */
    public target: ObjectEntity | null = null;
    /** The speed at which the ai's owner can move. */
    public movementSpeed = 1;
    /** The speed at which the ai can reach the target. */
    public aimSpeed = 1;
    /** If the AI should predict enemy's movements, and aim accordingly. */
    public doAimPrediction: boolean = false;

    /** Optionally filter targets for health */
    public targetFilterNonLiving = true;
    /** Target filter letting owner classes filter what can't be a target by position - false = not valid target */
    public targetFilter: (possibleTargetPos: VectorAbstract) => boolean;

    /** Stores a per-AI hash used to optimize ticking */
    private _aiHash: number;
    private static _aiHashCounter = 0;

    private _findTargetInterval: number = 2;

    public constructor(owner: ObjectEntity, claimable?: boolean) {
        this.owner = owner;
        this.game = owner.game;
        this._aiHash = (AI._aiHashCounter++) % 16384;

        this.inputs.mouse.set({
            x: 0,
            y: 0
        });

        this.targetFilter = () => true;
        if (claimable) this.isClaimable = true;

        this.game.entities.AIs.push(this);
    }

    /* Finds the closest entity in a different team */
    public findTarget(tick: number) {
        const seekerOwner = resolveSeekerOwner(this.owner);
        if (seekerOwner?._effects?.jammed) return this.target = null;
        const rootPos = this.owner.rootParent.positionData.values;
        const anthill = LivingEntity.anthillHooks;
        const hasMarked = Boolean(anthill && seekerOwner && anthill.hasMarks(seekerOwner, tick));

        // Immediately drop lock if an existing target stealthed beyond 150 units
        if (Entity.exists(this.target)) {
            if (!canAutoAimTarget(this.owner, this.target, rootPos, EXISTING_TARGET_FILTER_OPTS)) {
                this.target = null;
            }
        }

        // If there's a target interval, wait a cycle till looking for new target
        if (this._findTargetInterval !== 0 && ((tick + this._aiHash) % this._findTargetInterval) !== 1) {
            return Entity.exists(this.target) ? this.target : (this.target = null);
        }

        const team = this.owner.relationsData.values.team;

        // Keep scanning while training (or while own pheromone marks exist and current target is unmarked) so priority targets win.
        if (Entity.exists(this.target) && !this.target.isDummy() && (!hasMarked || anthill!.isMarkedBy(seekerOwner!, this.target, tick))) {

            // If the AI already has a valid target within view distance, it's not necessary to find a new one

            // Make sure the target hasn't changed teams, and is existant (sides != 0)
            if (team !== this.target.relationsData.values.team && this.target.physicsData.values.sides !== 0) {
                // confirm its within range
                const targetDistSq = (this.target.positionData.values.x - rootPos.x) ** 2 + (this.target.positionData.values.y - rootPos.y) ** 2;
                if (this.targetFilter(this.target.positionData.values) && targetDistSq < (this.viewRange ** 2) * 2) return this.target; // this range is inaccurate i think

            }
        }

        // Blinded owners cannot acquire new auto-aim targets (02-combat.md)
        if (isSeekerBlinded(this.owner)) {
            return this.target = null;
        }

        // const entities = this.game.entities.inner.slice(0, this.game.entities.lastId);
        const root = (this.owner.rootParent === this.owner && (this.owner.relationsData.values.owner as ObjectEntity)?.positionData) ? this.owner.relationsData.values.owner as ObjectEntity : this.owner.rootParent;
        const isFullSet = this.viewRange === Infinity;
        const entities = isFullSet
            ? PackedEntitySet.FULL_SET
            : this.game.entities.collisionManager.retrieve(
                root.positionData.values.x, root.positionData.values.y,
                this.viewRange, this.viewRange
            );

        let closestEntity: ObjectEntity | null = null;
        let closestDist = Infinity;
        let maxInterestingDistSq = this.viewRange * this.viewRange;
        let bestPriority = -Infinity;
        let bestMarked = false;
        const rootX = rootPos.x;
        const rootY = rootPos.y;
        const entitiesInner = this.game.entities.inner;
        const data = entities.data;
        const maxWord = Math.min(entities.maxWord, this.game.entities.lastId >>> 5);
        const filterNonLiving = this.targetFilterNonLiving;
        const targetFilter = this.targetFilter;

        for (let i = 0; i <= maxWord; ++i) {
            let chunk = data[i];

            while (chunk) {
                const bitValue = chunk & -chunk;
                const bitIdx = 31 - Math.clz32(bitValue);
                chunk ^= bitValue;
                const id = (i << 5) + bitIdx;

                const raw = entitiesInner[id];
                if (!raw || raw.hash === 0) continue;
                if (isFullSet && (!raw.physicsData || !(raw as ObjectEntity).isPhysical)) continue;
                const entity = raw as ObjectEntity;

                // All bullets/traps/drones/minions/rockets have owner.positionData so they are never AI-targetable
                if (entity.isProjectileFlag) continue;
                // Check if target is own team
                if (entity.relationsData.values.team === team) continue;
                // Check if the target is living
                if (filterNonLiving && !entity.healthData) continue;
                const phys = entity.physicsData.values;
                // Check if target has a collider or is a base
                if (phys.sides === 0 || (phys.flags & PhysicsFlags.isBase) !== 0) continue;

                // Distance check BEFORE virtual auto-aim/stealth/filter checks (rejects far candidates early!)
                const pos = entity.positionData.values;
                const dX = pos.x - rootX;
                const dY = pos.y - rootY;
                const distSq = dX * dX + dY * dY;
                if (distSq >= maxInterestingDistSq) continue;

                // Targetability & stealth check (seeker blindness was already checked above)
                if (!isTargetTargetableByAutoAim(entity, rootX, rootY, AUTO_AIM_STEALTH_REVEAL_RADIUS_SQ)) continue;
                // Custom check
                if (!targetFilter(pos)) continue;

                const dist = Math.sqrt(distSq);
                const pri = entity.getAutoAimPriority();
                const marked = hasMarked && anthill!.isMarkedBy(seekerOwner!, entity, tick);
                const better = !closestEntity ||
                    (marked !== bestMarked ? marked : isBetterAutoAimCandidate(dist, pri, closestDist, bestPriority));
                if (better) {
                    closestEntity = entity;
                    closestDist = dist;
                    bestPriority = pri;
                    bestMarked = marked;
                    if (pri < 0) continue;
                    if (!hasMarked || bestMarked) {
                        // Any candidate strictly farther than closestDist + tieEpsilon can never beat closestEntity
                        const bound = dist + AUTO_AIM_TIE_EPSILON;
                        const boundSq = bound * bound;
                        if (boundSq < maxInterestingDistSq) {
                            maxInterestingDistSq = boundSq;
                        }
                    }
                }
            }
        }

        return this.target = closestEntity;
    }

    /** Aims and predicts at the target. */
    public aimAtTarget() {
        if(!this.target) return;

        const movementSpeed = this.aimSpeed * 1.6;
        const ownerPos = this.owner.getWorldPosition();

        const pos = {
            x: this.target.positionData.values.x,
            y: this.target.positionData.values.y,
        }

        if (movementSpeed <= 0.001) { // Pls no weirdness

            this.inputs.movement.set({
                x: pos.x - ownerPos.x,
                y: pos.y - ownerPos.y
            });

            this.inputs.mouse.set(pos);

            // this.inputs.movement.angle = Math.atan2(delta.y, delta.x);
            this.inputs.movement.magnitude = 1;
            return;
        }
        if (this.doAimPrediction) {
            const delta = {
                x: pos.x - ownerPos.x,
                y: pos.y - ownerPos.y
            }

            let dist = Math.sqrt(delta.x ** 2 + delta.y ** 2);
            if (dist === 0) dist = 1;

            const unitDistancePerp = {
                x: delta.y / dist,
                y: -delta.x / dist
            }

            let entPerpComponent = unitDistancePerp.x * this.target.velocity.x + unitDistancePerp.y * this.target.velocity.y;

            if (entPerpComponent > movementSpeed * 0.9) entPerpComponent = movementSpeed * 0.9;

            if (entPerpComponent < movementSpeed * -0.9) entPerpComponent = movementSpeed * -0.9;

            const directComponent = Math.sqrt(movementSpeed ** 2 - entPerpComponent ** 2);
            const offset = (entPerpComponent / directComponent * dist) / 2;

            this.inputs.mouse.set({
                x: pos.x + offset * unitDistancePerp.x,
                y: pos.y + offset * unitDistancePerp.y
            });

        } else {
            this.inputs.mouse.set({
                x: pos.x,
                y: pos.y
            });
        }

        this.inputs.movement.magnitude = 1;
        this.inputs.movement.angle = Math.atan2(this.inputs.mouse.y - ownerPos.y, this.inputs.mouse.x - ownerPos.x);
    }

    public tick(tick: number) {
        // If its being posessed, but its possessor is deleted... then just restart;
        if (this.state === AIState.possessed) {
            if (!this.inputs.deleted) return;

            this.inputs = new Inputs();
        }

        if (!this.enabled) {
            this.target = null;
            return;
        }

        const target = this.findTarget(tick);

        if (!target) {
            this.inputs.flags = 0;
            this.state = AIState.idle;
            const angle = this.inputs.mouse.angle + this.passiveRotation;

            this.inputs.mouse.set({
                x: Math.cos(angle) * 100,
                y: Math.sin(angle) * 100
            });
        } else {
            this.state = AIState.hasTarget;
            this.inputs.flags |= InputFlags.leftclick;
            this.aimAtTarget();
        }
    }
}
