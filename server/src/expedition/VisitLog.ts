import { createHash } from 'node:crypto';
import type { CoreUnit } from '../../../shared/src/account';
import { EXPEDITION } from '../../../shared/src/catalog/expedition';
import type { AccountStore } from '../accounts/store';
import type Client from '../Client';
import type GameServer from '../Game';
import { getMatchLogWriter, matchLogHeader } from '../coretank/matchLog';

const anonymous = (id:string) => createHash('sha256').update(id).digest('hex').slice(0,16);
type Counts = Record<string,number[]>;

export class VisitLog {
    private readonly sessions = new Map<Client,{
        start:number;
        before:ReturnType<AccountStore['visitEconomy']>;
        units:{unit:string;core:string;level:number}[];
        kills:Counts; drops:Counts; pickups:Counts; xp:number;
        playerKills:number; bountyTiers:number[]; bountyBarrels:Counts;
    }>();

    spawn(client:Client, unit:CoreUnit) {
        const writer = getMatchLogWriter();
        if (!writer || !client.accounts) return;
        let session = this.sessions.get(client);
        if (!session) {
            session = {start:writer.now(),before:client.accounts.visitEconomy(client.accountId),units:[],
                kills:{},drops:{},pickups:{},xp:0,playerKills:0,bountyTiers:EXPEDITION.colosseum.tiers.map(() => 0),bountyBarrels:{}};
            this.sessions.set(client,session);
        }
        const id = anonymous(unit.id);
        if (session.units.at(-1)?.unit !== id) session.units.push({unit:id,core:unit.core,level:unit.level});
    }

    playerKill(client: Client, tier: number) {
        const session = this.sessions.get(client);
        if (!session) return;
        session.playerKills++;
        if (tier) session.bountyTiers[tier - 1]++;
    }

    count(client:Client, action:'kills'|'drops'|'pickups'|'bountyBarrels', kind:string, rarity:number) {
        const session = this.sessions.get(client);
        if (!session) return;
        const counts = session[action][kind] ??= Array(8).fill(0);
        counts[rarity]++;
    }

    credit(client:Client, xp:number) {
        const session = this.sessions.get(client);
        if (session) session.xp += xp;
    }

    close(client:Client, game:GameServer, zone:string) {
        const session = this.sessions.get(client), writer = getMatchLogWriter();
        this.sessions.delete(client);
        if (!session || !writer || !client.accounts) return;
        const {before,start,...stats} = session;
        const {crafts,absorbed,alloy} = client.accounts.visitEconomy(client.accountId,before.cursor);
        for (const [key,counts] of Object.entries(crafts)) {
            counts.successes -= before.crafts[key]?.successes ?? 0;
            counts.lost -= before.crafts[key]?.lost ?? 0;
            if (!counts.successes && !counts.lost) delete crafts[key];
        }
        const now = writer.now();
        writer.append({...matchLogHeader(game,'expedition',now),zone,account:anonymous(client.accountId),
            durationSec:Math.max(0,now-start)/1000,...stats,crafts,absorbed,alloy});
    }
}
