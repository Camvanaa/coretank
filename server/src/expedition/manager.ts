import { fork, type ChildProcess } from "node:child_process";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";

/** PORT_<ZONE> overrides the port that follows from the zone's place in the list. */
export function zonePort(zone: string, port: number): number {
    return Number(process.env[`PORT_${zone.toUpperCase()}`] || port);
}

export function supervise() {
    let stopping = false;
    const children = new Set<ChildProcess>();
    const stop = () => {
        stopping = true;
        for (const child of children) child.kill();
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
    function launch(zone: string, index: number) {
        if (stopping) return;
        const port = String(zonePort(zone, Number(process.env.PORT || 18301) + index));
        const child = fork(process.argv[1], ["--zone", zone], {env: {...process.env, PORT: port}});
        console.log(`${zone} pid=${child.pid}`);
        children.add(child);
        child.on("error", console.error);
        child.once("close", () => {
            children.delete(child);
            if (stopping) return;
            console.log(`${zone} restarting`);
            setTimeout(() => launch(zone, index), 1000);
        });
    }
    EXPEDITION.enabled.forEach(launch);
}
