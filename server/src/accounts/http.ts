import type { TemplatedApp } from "uWebSockets.js";
import type { SquadRequest } from "../../../shared/src/squad";
import { IssueStore } from "./issues";
import { AccountError, AccountStore } from "./store";

export async function dispatch(
    store: AccountStore,
    action: string,
    key: string,
    body: Record<string, unknown>,
    ip: string,
    issues?: IssueStore,
) {
    const field = (name: string): string => {
        const value = body[name];
        if (typeof value !== "string") throw new AccountError("badRequest");
        return value;
    };
    switch (action) {
        case "guest": return store.guest();
        case "read": return { account: store.read(key) };
        case "squad": return { squad: store.squads.request(key, body as unknown as SquadRequest) };
        case "spiral-ranks": return { ranks: store.spiralRanks(key) };
        case "check-in": return { account: store.checkIn(key) };
        case "starter": return { account: store.start(key, field("core")) };
        case "buy": return { account: store.buy(key, field("type"), field("item")) };
        case "craft": return store.craft(key, field("kind"), body.rarity, body.all, body.count, body.name);
        case "craft-all": return store.craftAll(key, body.name);
        case "absorb": return { account: store.absorb(key, body.stacks ?? [body]) };
        case "convert": return { account: store.convert(key, body.stacks ?? [body]) };
        case "warp": return store.warp(key, field("banner"), body.count);
        case "warp-exchange": return { account: store.warpExchange(key, body.essence) };
        case "warp-select": return store.warpSelect(key, field("core"));
        case "warp-history": return { history: store.warpHistory(key, body.banner, body.limit) };
        case "case-open": return store.caseOpen(key, field("caseId"), body.count);
        case "case-tradeup": return store.caseTradeUp(key, field("caseId"), body.instanceIds);
        case "case-lock": return { account: store.caseLock(key, field("id"), body.locked) };
        case "case-dismantle": return store.caseDismantle(key, field("id"));
        case "case-history": return { history: store.caseHistory(key, body.caseId, body.limit) };
        case "etch": return store.etch(key, body.count);
        case "etch-reforge": return store.etchReforge(key, field("id"), body.count);
        case "etch-reforge-pick": return store.etchReforgePick(key, field("id"), field("pick"), body.index);
        case "etch-merge": return store.etchMerge(key, body.ids, body.batch);
        case "etch-dismantle": return store.etchDismantle(key, body);
        case "etch-lock": return store.etchLock(key, body);
        case "inscribe": return store.inscribe(key, body);
        case "program-save": return store.programSave(key, field("id"), body.program);
        case "etch-history": return { history: store.etchHistory(key, body.limit) };
        case "save-loadout": return { account: store.saveLoadout(key, body) };
        case "active-loadout": return { account: store.chooseLoadout(key, body.id === null ? null : field("id")) };
        case "start-checkpoint": return { account: store.chooseCheckpoint(key, field("zone"), body.checkpoint) };
        case "remove-loadout": return { account: store.removeLoadout(key, field("id")) };
        case "upgrade": return { account: store.upgrade(key, field("unit"), body.alloy) };
        case "temper": return { account: store.activateTemper(key, field("unit"), body.tier) };
        case "talents": return { account: store.talents(key, field("unit"), field("action"), field("value"),
            body.inUse === undefined ? undefined : field("inUse"),
            body.loadout === undefined ? undefined : field("loadout")) };
        case "bind": return { account: await store.bind(key, field("username"), field("password")) };
        case "login": return store.login(field("username"), field("password"), ip);
        case "password": return { account: await store.password(key, field("previous"), field("password"), ip) };
        case "issue": {
            const owner = store.owner(key);
            if (!issues) throw new AccountError("unavailable");
            return { issue: await issues.submit(owner, body, ip) };
        }
        default: throw new AccountError("badRequest");
    }
}

export function registerAccounts(
    app: TemplatedApp,
    store: AccountStore,
    trustProxy: boolean,
    issues: IssueStore = new IssueStore(null),
): void {
    const makeHandler = (actionParamIndex: number) => (res: Parameters<Parameters<TemplatedApp["post"]>[1]>[0], req: Parameters<Parameters<TemplatedApp["post"]>[1]>[1]) => {
        const action = req.getParameter(actionParamIndex) ?? "";
        const auth = req.getHeader("authorization");
        const key = auth.startsWith("Bearer ") ? auth.slice(7) : "";
        const ip = (trustProxy && req.getHeader("x-real-ip")) || Buffer.from(res.getRemoteAddressAsText()).toString();
        let done = false;
        res.onAborted(() => { done = true; });
        const reply = (status: string, data: unknown) => {
            if (done) return;
            done = true;
            res.cork(() => res.writeStatus(status).writeHeader("Content-Type", "application/json")
                .writeHeader("Cache-Control", "no-store").end(JSON.stringify(data)));
        };
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.onData((chunk, last) => {
            if (done) return;
            bytes += chunk.byteLength;
            if (bytes > 16384) return reply("413 Payload Too Large", { error: "badRequest" });
            if (chunk.byteLength) chunks.push(Buffer.from(new Uint8Array(chunk)));
            if (!last) return;
            let body;
            try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}"); }
            catch { return reply("400 Bad Request", { error: "badRequest" }); }
            if (!body || typeof body !== "object" || Array.isArray(body)) return reply("400 Bad Request", { error: "badRequest" });
            dispatch(store, action, key, body, ip, issues).then(data => reply("200 OK", data), error => {
                if (!(error instanceof AccountError)) return reply("503 Service Unavailable", { error: "unavailable" });
                const status = error.message === "rateLimited" ? "429 Too Many Requests"
                    : error.message === "invalidKey" ? "401 Unauthorized"
                    : error.message === "unavailable" ? "503 Service Unavailable"
                    : "400 Bad Request";
                reply(status, { error: error.message });
            });
        });
    };
    app.post("/api/account/:action", makeHandler(0));
    app.post("/demo/:slug/api/account/:action", makeHandler(1));
}
