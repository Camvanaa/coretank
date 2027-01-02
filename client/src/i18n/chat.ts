import { ChatKind, type Chat, type ChatMessage } from "../../../shared/src";
import { t } from "./index";

const phrases = ["chat.phrase.1", "chat.phrase.2", "chat.phrase.3", "chat.phrase.4",
    "chat.phrase.5", "chat.phrase.6", "chat.phrase.7", "chat.phrase.8"] as const;

export function phraseText(id: number): string {
    const key = phrases[id - 1];
    return key ? t(key) : "";
}

export function chatText(message: Chat | ChatMessage): string {
    return message.kind === ChatKind.Text ? message.text : phraseText(message.phraseId);
}
