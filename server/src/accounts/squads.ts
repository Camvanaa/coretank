import type { DatabaseSync } from "node:sqlite";
import { normalizeSandboxRoomCode } from "../../../shared/src";
import { secureRoomCode } from "../secureRandom";
import type { Squad, SquadMember } from "../../../shared/src/account";
import { EXPEDITION, parentZone } from "../../../shared/src/catalog/expedition";
import { SQUAD, type SquadInviteOutcome, type SquadRequest, type SquadView, type SquadZone } from "../../../shared/src/squad";
import { AccountError } from "./passwords";

/** A sign of life is written this often at most, for a page at home and for a tank in a zone. */
export const SIGN_MS = 10_000;
/** Without a sign for this long, a page counts as gone and a tank as no longer in the zone. */
const SILENT_MS = 15_000;
/** `startsInMs` stays 0 for this long, so that every page sees the start between two polls. */
const START_SEEN_MS = 5000;

interface Presence {
    /** Last sign in this member's own zone, 0 at home. */
    played: number;
    current_zone: SquadZone | null;
}

interface Member extends Presence {
    owner: string;
    name: string;
    ready: number;
    /** Last sign of the member's page, at home or in a zone. */
    seen: number;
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
    canEnter: (owner: string, zone: SquadZone) => boolean;
    /** Highest core level of an account (shared level once any core reaches 45). */
    level: (owner: string) => number;
    /** What mates may see of an account's active loadout. */
    loadout: (owner: string) => SquadMember["loadout"];
}

const online = (m: Member, now: number) => now - m.seen < SILENT_MS;
const inZone = (m: Presence, now: number) => now - m.played < SILENT_MS ? m.current_zone : null;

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
    if (parentZone(zone)) throw new AccountError("insideOnly");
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
        return squad && { ...squad, members: db.prepare(`SELECT owner, name, ready, seen, played, current_zone FROM squad_members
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
        if (members.some(m => inZone(m, now))) return null;
        const home = members.filter(m => online(m, now));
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

    private add(code: string, { id, name }: Player, now: number, zone: SquadZone | null = null): void {
        const { n } = this.store.db.prepare("SELECT count(*) AS n FROM squad_members WHERE code=?").get(code)!;
        if (Number(n) >= SQUAD.size) throw new AccountError("squadFull");
        this.run("INSERT INTO squad_members (owner,code,name,seen,played,current_zone) VALUES (?,?,?,?,?,?)", id, code, name, now, zone ? now : 0, zone);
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
        do code = secureRoomCode(); while (taken.get(code));
        this.run("INSERT INTO squads (code,zone,open) VALUES (?,?,?)", code, zone, open);
        return code;
    }

    private levelAllowed(a: string, b: string): boolean {
        return Math.abs(this.store.level(a) - this.store.level(b)) <= SQUAD.levelDiff;
    }

    private byCode(owner: string, input: string): string {
        const code = normalizeSandboxRoomCode(input);
        if (!this.store.db.prepare("SELECT 1 FROM squads WHERE code=?").get(code)) throw new AccountError("squadInvalid");
        const members = this.store.db.prepare("SELECT owner FROM squad_members WHERE code=? ORDER BY rowid").all(code);
        if (!members.length) throw new AccountError("squadInvalid");
        if (members.length >= SQUAD.size) throw new AccountError("squadFull");
        if (!this.levelAllowed(owner, String(members[0].owner))) throw new AccountError("squadLevel");
        return code;
    }

    private publicSquad(owner: string, now: number): string {
        const myLevel = this.store.level(owner);
        const rows = this.store.db.prepare(`SELECT s.code,
            (SELECT m.owner FROM squad_members m WHERE m.code=s.code ORDER BY m.rowid LIMIT 1) AS leader
            FROM squads s WHERE s.open=1
            AND s.code NOT IN (SELECT code FROM squad_kicks WHERE owner=?)
            AND (SELECT count(*) FROM squad_members m WHERE m.code=s.code)<?
            AND EXISTS (SELECT 1 FROM squad_members m WHERE m.code=s.code AND m.seen>?)
            ORDER BY random()`).all(owner, SQUAD.size, now - SILENT_MS);
        for (const row of rows) {
            if (typeof row.leader === "string" && Math.abs(this.store.level(row.leader) - myLevel) <= SQUAD.levelDiff) {
                return String(row.code);
            }
        }
        throw new AccountError("squadNone");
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
                const code = body.action === "create" ? this.found(this.startZone(owner, body.zone), flag(body.open))
                    : body.action === "join" ? this.byCode(owner, text(body.code)) : this.publicSquad(owner, now);
                return this.add(code, { id: owner, name }, now);
            }
            case "leave":
                return this.remove(owner, now);
        }
        if (!squad) throw new AccountError("squadInvalid");
        const { code } = squad;
        if (body.action === "ready") {
            const ready = flag(body.ready);
            if (ready) this.startZone(owner, squad.zone);
            this.run("UPDATE squad_members SET ready=? WHERE owner=?", ready, owner);
            if (!ready) this.stop(code, now);
            return;
        }
        if (squad.members[0].owner !== owner) throw new AccountError("squadInvalid");
        switch (body.action) {
            case "start":
                this.startZone(owner, squad.zone);
                this.run("UPDATE squad_members SET ready=1 WHERE owner=?", owner);
                this.run("UPDATE squads SET starts=coalesce(starts,?) WHERE code=?", now + SQUAD.countdownMs, code);
                return;
            case "move": {
                const zone = this.startZone(owner, body.zone);
                if (zone === squad.zone) return;
                // After the countdown the mates are on their way, even if none has arrived yet.
                const started = squad.starts !== null && squad.starts <= now;
                if (started) throw new AccountError("squadAway");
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

    private startZone(owner: string, value: unknown) {
        const zone = zoneId(value);
        if (!this.store.canEnter(owner, zone)) throw new AccountError("firstforgeLocked");
        return zone;
    }

    /** Who is in the account's squad, for the zones and the squad chat. */
    members(owner: string): Squad | undefined {
        const now = this.store.now(), alive = now - SQUAD.offlineMs;
        const rows = this.store.db.prepare(`SELECT m.code, m.owner, m.name, m.played, m.current_zone
            FROM squad_members me JOIN squad_members m USING (code)
            WHERE me.owner=? AND me.seen>? AND m.seen>? ORDER BY m.rowid`).all(owner, alive, alive) as unknown as
            (Presence & { code: string; owner: string; name: string })[];
        if (!rows.length) return;
        return { code: rows[0].code, members: rows.map(m => ({ id: m.owner, name: m.name, inZone: inZone(m, now) })) };
    }

    /** Only spawning outside co-op leaves the squad. */
    enter(owner: string, gamemode: string): void {
        const now = this.store.now(), alive = now - SQUAD.offlineMs;
        if (!this.store.db.prepare("SELECT 1 FROM squad_members WHERE owner=? AND seen>?").get(owner, alive)) return;
        const zone = EXPEDITION.enabled.find(id => gamemode === `expedition/${id}`);
        if (!zone || EXPEDITION.solo.includes(zone)) return this.store.transaction(() => this.remove(owner, now));
        this.run(`UPDATE squad_members SET ready=0, seen=?, played=?, current_zone=?
            WHERE owner=? AND seen>?`, now, now, zone, owner, alive);
    }

    /** Refresh the old mark across the gap, only if this is still the last known zone. */
    transferring(owner: string, zone: SquadZone): void {
        const now = this.store.now();
        this.run(`UPDATE squad_members SET played=?, seen=?
            WHERE owner=? AND current_zone=? AND seen>?`, now, now, owner, zone, now - SQUAD.offlineMs);
    }

    /** A late disconnect must not clear a newer arrival in another zone. */
    goHome(owner: string, zone: SquadZone): void {
        const now = this.store.now();
        this.run(`UPDATE squad_members SET played=0, current_zone=NULL, seen=?
            WHERE owner=? AND current_zone=? AND seen>?`, now, owner, zone, now - SQUAD.offlineMs);
    }

    /**
     * A zone's report every SIGN_MS: who plays in it, and who is only connected from the home page. When the zone stops
     * reporting, its marks lapse by themselves.
     */
    report(zone: SquadZone, playing: readonly string[], waiting: readonly string[]): void {
        const now = this.store.now(), alive = now - SQUAD.offlineMs;
        const lookup = this.store.db.prepare("SELECT 1 FROM squad_members WHERE owner=? AND seen>?");
        const member = (owner: string) => lookup.get(owner, alive);
        const tanks = EXPEDITION.solo.includes(zone) ? [] : playing.filter(member), pages = waiting.filter(member);
        if (!tanks.length && !pages.length) return;
        this.store.transaction(() => {
            const play = this.store.db.prepare(`UPDATE squad_members SET seen=?, played=?, current_zone=?
                WHERE owner=? AND seen>? AND (current_zone IS NULL OR current_zone=?)`);
            for (const owner of tanks) play.run(now, now, zone, owner, alive, zone);
            for (const owner of pages) this.run("UPDATE squad_members SET seen=? WHERE owner=? AND seen>?", now, owner, alive);
        });
    }

    /** The squad into which `host` would invite `guest`, or why he cannot. Without a squad he founds one on acceptance. */
    invitable(host: string, guest: string): { code: string | null; members: number } | "inSquad" | "full" | "level" {
        const now = this.store.now();
        if (this.of(guest, now)) return "inSquad";
        const squad = this.of(host, now);
        if (squad && squad.members.length >= SQUAD.size) return "full";
        if (!this.levelAllowed(host, guest)) return "level";
        return squad ? { code: squad.code, members: squad.members.length } : { code: null, members: 1 };
    }

    /** Puts `guest` into the squad of `host`. Both play in co-op zones (`guestZone` defaults to `zone`). */
    accept(host: Player, guest: Player, zone: SquadZone, guestZone: SquadZone = zone): SquadInviteOutcome {
        if (EXPEDITION.solo.includes(zone) || EXPEDITION.solo.includes(guestZone)) return "gone";
        return this.store.transaction(() => {
            const now = this.store.now();
            this.sweep(now);
            if (this.of(guest.id, now)) return "inSquad";
            const squad = this.of(host.id, now);
            if (squad && squad.members.length >= SQUAD.size) return "full";
            if (!this.levelAllowed(host.id, guest.id)) return "level";
            const homeZone = parentZone(zone) ?? zone;
            const code = squad?.code ?? this.found(homeZone, 0);
            if (!squad) this.add(code, host, now, zone);
            this.add(code, guest, now, guestZone);
            return "accepted";
        });
    }
}
