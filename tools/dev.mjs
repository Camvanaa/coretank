// Local loopback-only dev launcher: starts server/out/server.js and client/dev-proxy.mjs on 127.0.0.1.
import { spawn } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const backendPort = process.env.PORT || "8080";
const clientPort = process.env.CLIENT_PORT || "18080";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
const dir = mkdtempSync(path.join(tmpdir(), "coretank-dev-"));
process.env.CORETANK_DB ||= path.join(dir, "accounts.sqlite");
const children = [];
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
let shuttingDown = false;

function shutdown(exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) {
        if (child.exitCode === null) child.kill("SIGTERM");
    }
    setTimeout(() => process.exit(exitCode), 50).unref();
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

// The server asks the zones for their player counts, so it needs their ports from the start.
const taken = new Set([backendPort, clientPort]);
for (const key of ["EXPEDITION_PORT", "PORT_WASTES", "PORT_RUINS", "PORT_CITADEL", "PORT_COLOSSEUM", "PORT_STORMHEIGHTS", "PORT_FROZENSEA", "PORT_FIRSTFORGE", "PORT_ANTHILL", "PORT_PYRAMID"]) {
    while (!process.env[key] || taken.has(process.env[key])) {
        const server = createServer();
        await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
        process.env[key] = String(server.address().port);
        await new Promise(resolve => server.close(resolve));
    }
    taken.add(process.env[key]);
}

const backend = spawn(process.execPath, [path.join(root, "server", "out", "server.js")], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: backendPort },
    stdio: "inherit",
});
children.push(backend);
backend.on("exit", (code, signal) => {
    if (!shuttingDown) {
        console.error(`[dev] server exited unexpectedly (code=${code}, signal=${signal})`);

    }
});

async function waitForBackend(timeoutMs = 60_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (backend.exitCode !== null) throw new Error("Backend exited before becoming ready");
        try {
            const res = await fetch(`http://127.0.0.1:${backendPort}/api/servers`);
            if (res.ok) return;
        } catch {}
        await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for backend on 127.0.0.1:${backendPort}`);
}

try {
    await waitForBackend();
} catch (err) {
    console.error(`[dev] ${err.message}`);
    shutdown(1);
    process.exit(1);
}

children.push(spawn(process.execPath, [path.join(root, "server/out/server.js"), "--expedition"], {
    cwd: root, env: { ...process.env, HOST: "127.0.0.1", PORT: process.env.EXPEDITION_PORT }, stdio: "inherit",
}));

const proxy = spawn(
    process.execPath,
    [path.join(root, "client", "dev-proxy.mjs"), clientPort, backendPort],
    {
        cwd: root,
        env: { ...process.env, HOST: "127.0.0.1", PORT: backendPort, CLIENT_PORT: clientPort },
        stdio: "inherit",
    }
);
children.push(proxy);
proxy.on("exit", (code, signal) => {
    if (!shuttingDown) {
        console.error(`[dev] client proxy exited unexpectedly (code=${code}, signal=${signal})`);
        shutdown(code || 1);
    }
});
