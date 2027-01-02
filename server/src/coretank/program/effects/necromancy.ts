import { spawnGrubs } from "../special/summons";
import { registerEffect } from "./index";

registerEffect("necromancy", count => ({
    afterHit(shot, target) {
        if (target.lethalProgramHit !== shot.bullet) return;
        target.lethalProgramHit = undefined;
        spawnGrubs(shot, target, count);
    },
}));
