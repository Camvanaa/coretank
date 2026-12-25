/**
 * Damping adapted from gardn, Server/Process/Motion.cc (MIT; see NOTICE).
 * https://github.com/trigonal-bacon/gardn/tree/09070c97167168e4eac15a05db5db49572c366b7
 * Copyright (c) 2026 trigonal-bacon
 * Playback constants adapted from florr_clone, cpp/client/{interpolation,ease}.h (AGPL-3.0).
 * https://github.com/flowrix-io/florr_clone/tree/d97b5e9f4c27b2fbbe05f5ac07a390faf87ee503
 * Copyright (c) 2026 sussybite8888
 */
import { SERVER_TPS } from "./loadout/stats";

export type Feel = "diep" | "florr" | "florrPredicted";
export const FEELS: readonly Feel[] = ["diep", "florr", "florrPredicted"];
export function isFeel(value: unknown): value is Feel {
    return value === "diep" || value === "florr" || value === "florrPredicted";
}

export const TICK_MS = 1000 / SERVER_TPS;
const decay = Math.pow(0.992, TICK_MS);
const diep = { decay: 0.9, friction: 0.1, gain: 1 } as const;
const florr = { decay, friction: 1 - decay, gain: (1 - decay) / diep.friction } as const;

/** Drive and impulses are in diep units. Velocity always means distance per tick. */
export function tankMotion(feel: Feel) {
    return feel === "florr" || feel === "florrPredicted" ? florr : diep;
}

export const TELEPORT_DISTANCE = 400;
const cadence = TICK_MS / 50; // 20 snapshots/s upstream, 25 here
export const PLAYBACK = {
    capacity: Math.ceil(15 / cadence),
    minimum: TICK_MS, maximum: 200 * cadence, margin: 15 * cadence,
    tankMaximum: 120 * cadence, age: 8 * TICK_MS / (1000 / 30),
    memory: 0.993 ** cadence, offsetWeight: 1 - (1 - 0.0133) ** cadence, reanchor: 2000,
    grow: 0.15, shrink: 0.03,
    tau: -1000 / (60 * Math.log(1 - 0.25)), easeFloor: 0.25, settle: 0.01,
    period: 1000 / 60, maxStep: 100, smoothing: 0.05, nudge: 0.02, relearn: 30,
} as const;
