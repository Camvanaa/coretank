import type { Drop, LootUpdate } from "../../../shared/src/expedition";

/** Share of the way from the mob to the resting place that is left after one second is e^-9. */
const UNFOLD_RATE = 9;
const POP_MS = 340;
const FLIGHT_MS = 320;
const MAX_FLIGHT_MS = 500;
const VANISH_MS = 180;
const MAX_TILT = 0.1;

interface Card {
    drop: Drop;
    from: { x: number; y: number };
    born: number;
    /** When it was saved or disappeared; 0 while it lies on the ground. */
    left: number;
    collected: boolean;
    flightMs?: number;
}

/** One card as it is to be drawn now. */
export interface CardPose {
    drop: Drop;
    x: number;
    y: number;
    scale: number;
    angle: number;
    alpha: number;
    /** Still there for the player to take. */
    onGround: boolean;
}

/** From 0 to 1 with a slight overshoot. */
function pop(t: number): number {
    const u = Math.min(1, t) - 1;
    return 1 + 2.3 * u * u * u + 1.3 * u * u;
}

/**
 * Loot cards, animated at display rate. The server says what lies where, what was saved and what is gone. A card flies to
 * the player only after its drop was saved.
 */
export class GroundDrops {
    private readonly cards = new Map<number, Card>();
    private readonly pose: CardPose = { drop: undefined!, x: 0, y: 0, scale: 1, angle: 0, alpha: 1, onGround: true };
    /** Cards collected since the zone was entered. */
    public collected = 0;

    public get size(): number {
        return this.cards.size;
    }

    public clear(): void {
        this.cards.clear();
        this.collected = 0;
    }

    public receive({ drops, picked, from }: LootUpdate, now: number): void {
        const lying = new Set<number>();
        for (const drop of drops) {
            lying.add(drop.id);
            if (!this.cards.has(drop.id)) this.cards.set(drop.id, { drop, from: from ?? drop, born: now, left: 0, collected: false });
        }
        for (const [id, card] of this.cards) {
            if (card.left || lying.has(id)) continue;
            card.left = now;
            card.collected = picked?.id === id;
        }
        if (picked) this.collected++;
    }

    /** Visits every card; the pose is reused. Collected cards fly to `collector`, wherever it is by then. */
    public forEach(now: number, collector: { x: number; y: number } | null, visit: (pose: CardPose) => void): void {
        const { pose } = this;
        for (const [id, card] of this.cards) {
            const { drop, from, born, left, collected } = card;
            const age = Math.max(0, now - born);
            const unfold = Math.exp((-UNFOLD_RATE * age) / 1000);
            pose.drop = drop;
            pose.x = drop.x + (from.x - drop.x) * unfold;
            pose.y = drop.y + (from.y - drop.y) * unfold;
            pose.scale = pop(age / POP_MS) * (1 + 0.03 * Math.sin(now * 0.005 + id));
            pose.angle = MAX_TILT * Math.sin(id * 2.4);
            pose.alpha = 1;
            pose.onGround = !left;
            if (left) {
                // Fix duration at takeoff so driving away cannot reverse a card in mid-flight.
                if (collected && collector && card.flightMs === undefined) {
                    const distance = Math.hypot(collector.x - pose.x, collector.y - pose.y);
                    card.flightMs = Math.min(MAX_FLIGHT_MS, FLIGHT_MS + Math.max(0, distance - 150) / 10);
                }
                const t = Math.max(0, now - left) / (collected ? card.flightMs ?? FLIGHT_MS : VANISH_MS);
                if (t >= 1) {
                    this.cards.delete(id);
                    continue;
                }
                if (collected && collector) {
                    const way = 1 - (1 - t) * (1 - t);
                    pose.x += (collector.x - pose.x) * way;
                    pose.y += (collector.y - pose.y) * way;
                    pose.scale *= 1 - t * t;
                } else {
                    pose.scale *= 1 - 0.5 * t;
                    pose.alpha = 1 - t;
                }
            }
            visit(pose);
        }
    }
}
