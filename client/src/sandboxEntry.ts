import { HangarRecommenderPanel } from "./hangar/recommenderPanel";
import { SandboxToolbar } from "./hud/sandboxToolbar";
import { TuningPanel } from "./hud/tuningPanel";
import { zhCN } from "./i18n/zh-CN";
import { warpLazyController } from "./ui/warp/warpOverlayImpl";

declare const __CORETANK_SANDBOX_VERSION__: string | undefined;

const version = typeof __CORETANK_SANDBOX_VERSION__ === "string" ? __CORETANK_SANDBOX_VERSION__ : "";
const host = globalThis.__CORETANK_SANDBOX__;
if (host && version) {
    host.register(version, () => ({
        zhCN,
        warp: warpLazyController,
        createToolbar: (net, loadouts, onOpenHangar, onSelectLoadout, onToggleTuning, onCollapseChange) =>
            new SandboxToolbar(net, loadouts, onOpenHangar, onSelectLoadout, onToggleTuning, onCollapseChange),
        createTuningPanel: (net, loadouts, onOpenChange) =>
            new TuningPanel(net, loadouts, onOpenChange),
        createRecommenderPanel: (sprites, palette, callbacks) =>
            new HangarRecommenderPanel(sprites, palette, callbacks),
    }));
}
