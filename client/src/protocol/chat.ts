import { ChatChannel, ChatKind, type Chat } from "../../../shared/src";
import { PacketWriter } from "./coder";
import { ServerBound } from "./constants";

export function encodeChatPacket(chat: Chat): Uint8Array<ArrayBuffer> {
    const w = new PacketWriter();
    w.u8(ServerBound.Chat).u8(chat.channel).u8(chat.kind);
    if (chat.channel === ChatChannel.Whisper) {
        w.stringNT(chat.target).stringNT(chat.text);
    } else if (chat.kind === ChatKind.Text) {
        w.stringNT(chat.text);
    } else {
        w.u8(chat.phraseId);
    }
    return w.viewBytes();
}
