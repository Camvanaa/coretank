import { scrypt, timingSafeEqual } from "node:crypto";

export class AccountError extends Error {}

export function derive(password: string, salt: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(password, salt, 32, { N: 32768, maxmem: 64 * 1024 * 1024 }, (error, result) => {
            if (error) reject(error);
            else resolve(result);
        });
    });
}

type Attempts = { pending: number; failed: number[] };

/** Reserve a slot before hashing so parallel failures cannot bypass the sliding window. */
export class PasswordChecks {
    private readonly attempts = new Map<string, Attempts>();
    private nextSweep = 0;

    constructor(private readonly now: () => number) {}

    async verify(ip: string, password: string, salt?: string, expected?: string): Promise<void> {
        const now = this.now();
        if (now >= this.nextSweep) {
            for (const [address, record] of this.attempts) {
                if (!record.pending && !record.failed.some(time => time > now - 60000)) this.attempts.delete(address);
            }
            this.nextSweep = now + 60000;
        }
        const record: Attempts = this.attempts.get(ip) ?? { pending: 0, failed: [] };
        record.failed = record.failed.filter(time => time > now - 60000);
        if (record.pending + record.failed.length >= 10) throw new AccountError("rateLimited");
        this.attempts.set(ip, record);
        record.pending++;
        try {
            const actual = await derive(password, salt ?? "0".repeat(32));
            if (!expected || !timingSafeEqual(actual, Buffer.from(expected, "hex"))) {
                record.failed.push(this.now());
                throw new AccountError("credentials");
            }
        } finally {
            record.pending--;
        }
    }
}
