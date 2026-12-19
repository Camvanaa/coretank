import * as esbuild from "esbuild";
import { fileURLToPath } from "url";
import path from "path";

const here = path.dirname(fileURLToPath(import.meta.url));

await esbuild.build({
    entryPoints: [path.join(here, "src/index.ts")],
    outfile: path.join(here, "out/server.js"),
    tsconfig: path.join(here, "tsconfig.json"),
    bundle: true,
    platform: "node",
    target: "es2021",
    format: "cjs",
    external: ["uWebSockets.js"],
    logLevel: "warning",
});
