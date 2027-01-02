/*
    DiepCustom - custom tank game server that shares diep.io's WebSocket protocol
    Copyright (C) 2022 ABCxFF (github.com/ABCxFF)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program. If not, see <https://www.gnu.org/licenses/>
*/

import { writtenBufferChunkSize } from "../config";

/**
 * UNDOCUMENTED FILE
 **/

const convo = new ArrayBuffer(4);
const i32 = new Int32Array(convo);
const f32 = new Float32Array(convo);

const endianSwap = (num: number) =>
    ((num & 0xff) << 24) |
    ((num & 0xff00) << 8) |
    ((num >> 8) & 0xff00) |
    ((num >> 24) & 0xff);

export default class Writer {
    // TODO(ABC):
    // Code a compressor (The previous was not OOP and used lz4js code)
    // If this code gets out of bounds (only happens if you play around with dev too much), the server crashes [better than out of bounds r/w].
    // 
    // TEMP FIX - 2022/11/11:
    //   OUTPUT_BUFFER now gets resized if running out of space for the packet
    //
    // TEMP FIX 2 - 2022/11/13:
    //   OUTPUT_BUFFER gets sent out in chunks (see Client.ts for more info)
    protected static OUTPUT_BUFFER = Buffer.alloc(writtenBufferChunkSize);
    protected _at: number = 0;

    protected get at() {
        return this._at;
    }

    protected set at(v) {
        this._at = v;
        if (Writer.OUTPUT_BUFFER.length <= this._at + 5) {
            this.ensure(5);
        }
    }

    public get offset(): number {
        return this._at;
    }

    public reset(): this {
        this._at = 0;
        return this;
    }

    public get buffer(): Buffer {
        return Writer.OUTPUT_BUFFER;
    }

    protected ensure(extra: number): Buffer {
        let buf = Writer.OUTPUT_BUFFER;
        const needed = this._at + extra;
        if (needed > buf.length) {
            let newLen = buf.length;
            while (newLen < needed) newLen += writtenBufferChunkSize;
            const newBuffer = Buffer.allocUnsafe(newLen);
            newBuffer.set(buf.subarray(0, this._at), 0);
            Writer.OUTPUT_BUFFER = buf = newBuffer;
        }
        return buf;
    }

    public u8(val: number) {
        const at = this._at;
        const buf = at + 1 <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(1);
        buf[at] = val & 0xFF;
        this._at = at + 1;
        return this;
    }
    public u8x2(a: number, b: number) {
        const at = this._at;
        const buf = at + 2 <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(2);
        buf[at] = a & 0xFF;
        buf[at + 1] = b & 0xFF;
        this._at = at + 2;
        return this;
    }
    public u16(val: number) {
        const at = this._at;
        const buf = at + 2 <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(2);
        buf[at] = val & 0xFF;
        buf[at + 1] = (val >>> 8) & 0xFF;
        this._at = at + 2;
        return this;
    }
    public u32(val: number) {
        const at = this._at;
        const buf = at + 4 <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(4);
        buf[at] = val & 0xFF;
        buf[at + 1] = (val >>> 8) & 0xFF;
        buf[at + 2] = (val >>> 16) & 0xFF;
        buf[at + 3] = (val >>> 24) & 0xFF;
        this._at = at + 4;
        return this;
    }
    public float(val: number) {
        const at = this._at;
        const buf = at + 4 <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(4);
        f32[0] = val;
        const bits = i32[0];
        buf[at] = bits & 0xFF;
        buf[at + 1] = (bits >>> 8) & 0xFF;
        buf[at + 2] = (bits >>> 16) & 0xFF;
        buf[at + 3] = (bits >>> 24) & 0xFF;
        this._at = at + 4;
        return this;
    }
    public vf(val: number) {
        f32[0] = val;

        return this.vi(endianSwap(i32[0]));
    }
    public vu(val: number) {
        val |= 0;
        let at = this._at;
        const buf = at + 5 <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(5);

        do {
            let part = val;
            val >>>= 7;
            if (val) part |= 0x80;
            buf[at++] = part & 0xFF;
        } while (val);

        this._at = at;
        return this;
    }
    public vi(val: number) {
        val |= 0;
        return this.vu((0 - (val < 0 ? 1 : 0)) ^ (val << 1)); // varsint trick
    }
    public bytes(buffer: Uint8Array) {
        const len = buffer.byteLength;
        if (len === 0) return this;
        const at = this._at;
        const buf = at + len <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(len);
        buf.set(buffer, at);
        this._at = at + len;
        return this;
    }
    public bytesRange(src: Uint8Array, start: number, end: number) {
        const len = end - start;
        if (len <= 0) return this;
        const at = this._at;
        const buf = at + len <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(len);
        if (len <= 32) {
            for (let i = 0; i < len; ++i) {
                buf[at + i] = src[start + i];
            }
        } else {
            buf.set(src.subarray(start, end), at);
        }
        this._at = at + len;
        return this;
    }
    public raw(...data: number[]) {
        const len = data.length;
        if (len === 0) return this;
        const at = this._at;
        const buf = at + len <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(len);
        for (let i = 0; i < len; ++i) {
            buf[at + i] = data[i] & 0xFF;
        }
        this._at = at + len;
        return this;
    }
    public float64Precision(float: number) {
        return this.vi(Math.round(float * 64));
    }
    public degrees(degrees: number) {
        degrees *= Math.PI / 180;
        return this.vi(degrees * 64);
    }
    public stringNT(str: string) {
        const len = str.length;
        if (len === 0) return this.u8(0);
        const at = this._at;
        const maxBytes = len * 3 + 1;
        const buf = at + maxBytes <= Writer.OUTPUT_BUFFER.length ? Writer.OUTPUT_BUFFER : this.ensure(maxBytes);
        const written = buf.write(str, at, "utf8");
        buf[at + written] = 0;
        this._at = at + written + 1;
        return this;
    }
    public entid(entity: null | {hash: number, id: number}) {
        if (!entity || entity.hash === 0) return this.u8(0);
        return this.vu(entity.hash).vu(entity.id);
    }
    public entidRaw(hash: number, id: number) {
        if (hash === 0) return this.u8(0);
        return this.vu(hash).vu(id);
    }
    public write(slice: boolean=false) {
        if (slice) return Writer.OUTPUT_BUFFER.slice(0, this._at);
        
        return Writer.OUTPUT_BUFFER.subarray(0, this._at);
    }
}
