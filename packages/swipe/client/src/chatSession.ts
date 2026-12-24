import type { PromptHistoryEntry, VersionPayload } from './redesignClient';

export type ChatMessage = {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  imageUri?: string;
};

export type ChatSession = {
  messages: ChatMessage[];
  versions: VersionPayload[];
  history: string[];
};

export type ChatSessions = ReadonlyMap<string, ChatSession>;

export const MAX_CHAT_MESSAGES = 20;
export const MAX_CHAT_VERSIONS = 4;
export const MAX_CHAT_HISTORY = 20;
export const MAX_CHAT_SESSIONS = 10;
export const MAX_CHAT_IMAGE_MESSAGES = 4;
// POST /redesign refuses a longer history.
export const MAX_SENT_MESSAGES = 50;

export const emptyChatSession: ChatSession = { messages: [], versions: [], history: [] };

function lastOf<T>(items: T[], max: number): T[] {
  return items.length > max ? items.slice(items.length - max) : items;
}

function isEmpty(session: ChatSession): boolean {
  return session.messages.length === 0 && session.versions.length === 0 && session.history.length === 0;
}

export function boundMessageImages(messages: ChatMessage[]): ChatMessage[] {
  const firstKept = messages.length - MAX_CHAT_IMAGE_MESSAGES;
  return messages.map((message, index) => {
    if (index >= firstKept || message.imageUri === undefined) return message;
    const { imageUri: _dropped, ...rest } = message;
    return rest;
  });
}

export function boundChatSession(session: ChatSession): ChatSession {
  return {
    messages: boundMessageImages(lastOf(session.messages, MAX_CHAT_MESSAGES)),
    versions: lastOf(session.versions, MAX_CHAT_VERSIONS),
    history: lastOf(session.history, MAX_CHAT_HISTORY),
  };
}

export function chatSessionFor(sessions: ChatSessions, componentId: string): ChatSession {
  return sessions.get(componentId) ?? emptyChatSession;
}

export function saveChatSession(
  sessions: ChatSessions,
  componentId: string,
  session: ChatSession,
): ChatSessions {
  const next = new Map(sessions);
  next.delete(componentId);
  if (!isEmpty(session)) next.set(componentId, boundChatSession(session));
  return new Map(lastOf([...next], MAX_CHAT_SESSIONS));
}

export function clearChatSessions(): ChatSessions {
  return new Map();
}

export function lastMessageId(messages: ChatMessage[]): number {
  return messages.reduce((highest, message) => Math.max(highest, message.id), 0);
}

export function lastRequest(history: string[]): string | null {
  return history.at(-1) ?? null;
}

export function recordRequest(history: string[], text: string): string[] {
  return lastOf([...history, text], MAX_CHAT_HISTORY);
}

export function sentHistory(messages: ChatMessage[]): PromptHistoryEntry[] {
  return lastOf(messages, MAX_SENT_MESSAGES).map(({ role, text }) => ({ role, text }));
}

// The versions a follow-up sends as context: the ones on screen, or, once the
// panel has been closed and reopened, the ones carried over from last time.
export function sessionVersions(showing: VersionPayload[], carried: VersionPayload[]): VersionPayload[] {
  return lastOf(showing.length > 0 ? showing : carried, MAX_CHAT_VERSIONS);
}
