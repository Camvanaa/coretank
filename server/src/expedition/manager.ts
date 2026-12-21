import { fork, type ChildProcess } from "node:child_process";

export function supervise() {
    let stopping = false;
    const children = new Set<ChildProcess>();
    const stop = () => {
        stopping = true;
        for (const child of children) child.kill();
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
    function launch(zone: string) {
        if (stopping) return;
        const child = fork(process.argv[1], ["--zone", zone]);
        console.log(`${zone} pid=${child.pid}`);
        children.add(child);
        child.on("error", console.error);
        child.once("close", () => {
            children.delete(child);
            if (stopping) return;
            console.log(`${zone} restarting`);
            setTimeout(() => launch(zone), 1000);
        });
    }
    launch("fields");
}
