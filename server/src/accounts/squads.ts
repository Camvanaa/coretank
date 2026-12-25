import type { DatabaseSync } from "node:sqlite";
import { generateSandboxRoomCode, normalizeSandboxRoomCode } from "../../../shared/src";
import type { Squad, SquadMember } from "../../../shared/src/account";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { SQUAD, type SquadInviteOutcome, type SquadRequest, type SquadView, type SquadZone } from "../../../shared/src/squad";
import { AccountError } from "./passwords";

/** A sign of life is written this often at most, for a page at home and for a tank in a zone. */
export const SIGN_MS = 10_000;
/** Without a sign for this long, a page counts as gone and a tank as no longer in the zone. */
const SILENT_MS = 15_000;
/** `startsInMs` stays 0 for this long, so that every page sees the start between two polls. */
const START_SEEN_MS = 5000;

interface Member {
    owner: string;
    name: string;
    ready: number;
    /** Last sign of the member's page, at home or in a zone. */
    seen: number;
    /** Last sign of his tank in the squad's zone, 0 at home. */
    played: number;
}

interface State {
    code: string;
    zone: SquadZone;
    open: number;
    /** When the countdown ends or has ended. */
    starts: number | null;
    /** In joining order; the first is the leader. */
    members: Member[];
}

interface Player { id: string; name: string }

export interface SquadStore {
    db: DatabaseSync;
    now: () => number;
    transaction: <T>(run: () => T, write?: boolean) => T;
    /** The account of an access key. */
    owner: (key: string) => string;
    /** What mates may see of an account's active loadout. */
    loadout: (owner: string) => SquadMember["loadout"];
}

const online = (m: Member, now: number) => now - m.seen < SILENT_MS;
const inZone = (m: Member, now: number) => now - m.played < SILENT_MS;

function text(value: unknown): string {
    if (typeof value !== "string") throw new AccountError("badRequest");
    return value;
}
function flag(value: unknown): number {
    if (typeof value !== "boolean") throw new AccountError("badRequest");
    return value ? 1 : 0;
}
function zoneId(value: unknown): SquadZone {
    const zone = EXPEDITION.enabled.find(z => z === value);
    if (!zone) throw new AccountError("badRequest");
    if (EXPEDITION.solo.includes(zone)) throw new AccountError("squadSoloZone");
    return zone;
}
const shorten = (name: unknown) => text(name).trim().slice(0, 16);

/**
 * The squad rules (docs/plan/12-expedition.md). The home pages ask over HTTP, the zones report who plays; both meet in
 * the database. Nothing runs in the background: whatever comes due with time is settled by the next request.
 */
export class Squads {
    constructor(private readonly store: SquadStore) {}

    private run(sql: string, ...values: (string | number | null)[]) {
        return this.store.db.prepare(sql).run(...values);
    }

    /** The account's squad without the members whose time has run out. */
    private of(owner: string, now: number): State | undefined {
        const { db } = this.store, alive = now - SQUAD.offlineMs;
        const squad = db.prepare(`SELECT squads.* FROM squad_members JOIN squads USING (code)
            WHERE owner=? AND seen>?`).get(owner, alive) as unknown as Omit<State, "members"> | undefined;
        return squad && { ...squad, members: db.prepare(`SELECT owner, name, ready, seen, played FROM squad_members
            WHERE code=? AND seen>? ORDER BY rowid`).all(squad.code, alive) as unknown as Member[] };
    }

    private view({ code, open, zone, starts, members }: State, now: number): SquadView {
        return { code, open: Boolean(open), zone, startsInMs: starts === null ? null : Math.max(0, starts - now),
            members: members.map(m => ({ id: m.owner, name: m.name, loadout: this.store.loadout(m.owner), ready: Boolean(m.ready),
                inZone: inZone(m, now), offlineLeftMs: online(m, now) ? 0 : m.seen + SQUAD.offlineMs - now })) };
    }

    /** A countdown that has to begin, or a start that is over. */
    private due({ starts, members }: State, now: number): "start" | "over" | null {
        if (starts !== null) return now >= starts + START_SEEN_MS ? "over" : null;
        const home = members.filter(m => online(m, now) && !inZone(m, now));
        return home.length > 1 && home.every(m => m.ready) ? "start" : null;
    }

    private settle(owner: string, now: number): State | undefined {
        const squad = this.of(owner, now), due = squad && this.due(squad, now);
        if (!due) return squad;
        this.run("UPDATE squads SET starts=? WHERE code=?", due === "start" ? now + SQUAD.countdownMs : null, squad.code);
        // Whoever has not entered by now is asked again, or the same countdown would repeat for ever.
        if (due === "over") this.run("UPDATE squad_members SET ready=0 WHERE code=?", squad.code);
        return this.of(owner, now);
    }

    /** Ends a countdown; a start that has already happened stays. */
    private stop(code: string, now: number): void {
        this.run("UPDATE squads SET starts=NULL WHERE code=? AND starts>?", code, now);
    }

    private add(code: string, { id, name }: Player, now: number, played = 0): void {
        const { n } = this.store.db.prepare("SELECT count(*) AS n FROM squad_members WHERE code=?").get(code)!;
        if (Number(n) >= SQUAD.size) throw new AccountError("squadFull");
        this.run("INSERT INTO squad_members (owner,code,name,seen,played) VALUES (?,?,?,?,?)", id, code, name, now, played);
        this.stop(code, now);
    }

    private remove(owner: string, now: number): void {
        const row = this.store.db.prepare("SELECT code, ready FROM squad_members WHERE owner=?").get(owner);
        if (!row) return;
        const code = String(row.code);
        this.run("DELETE FROM squad_members WHERE owner=?", owner);
        if (row.ready) this.stop(code, now);
        this.run("DELETE FROM squads WHERE code=? AND NOT EXISTS (SELECT 1 FROM squad_members WHERE code=squads.code)", code);
    }

    private sweep(now: number): void {
        const gone = this.store.db.prepare("SELECT owner FROM squad_members WHERE seen<=?").all(now - SQUAD.offlineMs);
        for (const { owner } of gone) this.remove(String(owner), now);
    }

    private found(zone: SquadZone, open: number): string {
        const taken = this.store.db.prepare("SELECT 1 FROM squads WHERE code=?");
        let code;
        do code = generateSandboxRoomCode(); while (taken.get(code));
        this.run("INSERT INTO squads (code,zone,open) VALUES (?,?,?)", code, zone, open);
        return code;
    }

    private byCode(input: string): string {
        const code = normalizeSandboxRoomCode(input);
        if (!this.store.db.prepare("SELECT 1 FROM squads WHERE code=?").get(code)) throw new AccountError("squadInvalid");
        return code;
    }

    private publicSquad(owner: string, now: number): string {
        const row = this.store.db.prepare(`SELECT code FROM squads WHERE open=1
            AND code NOT IN (SELECT code FROM squad_kicks WHERE owner=?)
            AND (SELECT count(*) FROM squad_members m WHERE m.code=squads.code)<?
            AND EXISTS (SELECT 1 FROM squad_members m WHERE m.code=squads.code AND m.seen>?)
            ORDER BY random() LIMIT 1`).get(owner, SQUAD.size, now - SILENT_MS);
        if (!row) throw new AccountError("squadNone");
        return String(row.code);
    }

    /** Carries out a request of the home page and answers with the squad as it is afterwards. */
    request(key: string, body: SquadRequest): SquadView | null {
        if (body.action === "read") {
            // Once a second from every page: writes only when something has to be written.
            const answer = this.store.transaction(() => {
                const now = this.store.now(), owner = this.store.owner(key), squad = this.of(owner, now);
                if (!squad) return null;
                const me = squad.members.find(m => m.owner === owner)!;
                if (now - me.seen >= SIGN_MS || this.due(squad, now)) return;
                if (body.name !== undefined && shorten(body.name) !== me.name) return;
                return this.view(squad, now);
            }, false);
            if (answer !== undefined) return answer;
        }
        return this.store.transaction(() => {
            const now = this.store.now(), owner = this.store.owner(key);
            this.sweep(now);
            this.run("UPDATE squad_members SET seen=? WHERE owner=?", now, owner);
            this.act(owner, body, this.settle(owner, now), now);
            const squad = this.settle(owner, now);
            return squad ? this.view(squad, now) : null;
        });
    }

    private act(owner: string, body: SquadRequest, squad: State | undefined, now: number): void {
        switch (body.action) {
            case "read":
                if (squad && body.name !== undefined) this.run("UPDATE squad_members SET name=? WHERE owner=?", shorten(body.name), owner);
                return;
            case "create":
            case "join":
            case "find": {
                if (squad) throw new AccountError("squadInvalid");
                const name = shorten(body.name);
                const code = body.action === "create" ? this.found(zoneId(body.zone), flag(body.open))
                    : body.action === "join" ? this.byCode(text(body.code)) : this.publicSquad(owner, now);
                return this.add(code, { id: owner, name }, now);
            }
            case "leave":
                return this.remove(owner, now);
        }
        if (!squad) throw new AccountError("squadInvalid");
        const { code } = squad;
        if (body.action === "ready") {
            const ready = flag(body.ready);
            this.run("UPDATE squad_members SET ready=? WHERE owner=?", ready, owner);
            if (!ready) this.stop(code, now);
            return;
        }
        if (squad.members[0].owner !== owner) throw new AccountError("squadInvalid");
        switch (body.action) {
            case "start":
                this.run("UPDATE squad_members SET ready=1 WHERE owner=?", owner);
                this.run("UPDATE squads SET starts=coalesce(starts,?) WHERE code=?", now + SQUAD.countdownMs, code);
                return;
            case "move": {
                const zone = zoneId(body.zone);
                if (zone === squad.zone) return;
                // After the countdown the mates are on their way, even if none has arrived yet.
                const started = squad.starts !== null && squad.starts <= now;
                if (started || squad.members.some(m => inZone(m, now))) throw new AccountError("squadAway");
                this.run("UPDATE squads SET zone=?, starts=NULL WHERE code=?", zone, code);
                this.run("UPDATE squad_members SET ready=0 WHERE code=?", code);
                return;
            }
            case "open":
                this.run("UPDATE squads SET open=? WHERE code=?", flag(body.open), code);
                return;
            case "kick": {
                const id = text(body.id);
                if (id === owner) throw new AccountError("squadInvalid");
                if (!squad.members.some(m => m.owner === id)) return;
                this.remove(id, now);
                this.run("INSERT OR IGNORE INTO squad_kicks VALUES (?,?)", code, id);
                return;
            }
            default: throw new AccountError("badRequest");
        }
    }

    /** Who is in the account's squad, for the zones and the squad chat. */
    members(owner: string): Squad | undefined {
        const squad = this.of(owner, this.store.now());
        return squad && { code: squad.code, members: squad.members.map(m => ({ id: m.owner, name: m.name })) };
    }

    /** A tank of the account is about to spawn in `gamemode`. Anywhere but in the squad's zone he leaves the squad. */
    enter(owner: string, gamemode: string): void {
        if (!this.of(owner, this.store.now())) return;
        this.store.transaction(() => {
            const now = this.store.now(), squad = this.of(owner, now);
            if (!squad) return;
            if (gamemode !== `expedition/${squad.zone}`) return this.remove(owner, now);
            this.run("UPDATE squad_members SET ready=0, seen=?, played=? WHERE owner=?", now, now, owner);
        });
    }

    /** The account's tank has left its zone; its page may still be there. */
    goHome(owner: string): void {
        const now = this.store.now();
        if (!this.of(owner, now)) return;
        this.store.transaction(() => this.run("UPDATE squad_members SET played=0, seen=? WHERE owner=? AND played>0", now, owner));
    }

    /**
     * A zone's report every SIGN_MS: who plays in it, and who is only connected from the home page. When the zone stops
     * reporting, its marks lapse by themselves.
     */
    report(zone: string, playing: readonly string[], waiting: readonly string[]): void {
        const now = this.store.now(), member = (owner: string) => this.of(owner, now);
        const tanks = playing.filter(owner => member(owner)?.zone === zone), pages = waiting.filter(member);
        if (!tanks.length && !pages.length) return;
        this.store.transaction(() => {
            for (const owner of tanks) {
                this.run(`UPDATE squad_members SET seen=?, played=? WHERE owner=?
                    AND code IN (SELECT code FROM squads WHERE zone=?)`, now, now, owner, zone);
            }
            for (const owner of pages) this.run("UPDATE squad_members SET seen=? WHERE owner=?", now, owner);
        });
    }

    /** The squad into which `host` would invite `guest`, or why he cannot. Without a squad he founds one on acceptance. */
    invitable(host: string, guest: string): { code: string | null; members: number } | "inSquad" | "full" {
        const now = this.store.now();
        if (this.of(guest, now)) return "inSquad";
        const squad = this.of(host, now);
        if (!squad) return { code: null, members: 1 };
        return squad.members.length < SQUAD.size ? { code: squad.code, members: squad.members.length } : "full";
    }

    /** Puts `guest` into the squad of `host`, both of whom play in `zone`. */
    accept(host: Player, guest: Player, zone: SquadZone): SquadInviteOutcome {
        if (EXPEDITION.solo.includes(zone)) return "gone";
        return this.store.transaction(() => {
            const now = this.store.now();
            this.sweep(now);
            if (this.of(guest.id, now)) return "inSquad";
            const squad = this.of(host.id, now);
            // He has joined a squad of another zone in the meantime.
            if (squad && squad.zone !== zone) return "gone";
            if (squad && squad.members.length >= SQUAD.size) return "full";
            const code = squad?.code ?? this.found(zone, 0);
            if (!squad) this.add(code, host, now, now);
            this.add(code, guest, now, now);
            return "accepted";
        });
    }
}
