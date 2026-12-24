import { describe, expect, it } from 'bun:test';
import {
  MAX_CHAT_HISTORY,
  MAX_CHAT_IMAGE_MESSAGES,
  MAX_CHAT_MESSAGES,
  MAX_CHAT_SESSIONS,
  MAX_CHAT_VERSIONS,
  boundChatSession,
  boundMessageImages,
  chatSessionFor,
  clearChatSessions,
  emptyChatSession,
  lastMessageId,
  lastRequest,
  recordRequest,
  saveChatSession,
  sessionVersions,
  type ChatMessage,
  type ChatSession,
} from './chatSession';
import type { VersionPayload } from './redesignClient';

const CARD = 'components/Card.tsx:Card';
const BUTTON = 'components/Button.tsx:Button';
const UNKNOWN = 'components/Missing.tsx:Missing';

function message(id: number, role: ChatMessage['role'] = 'user'): ChatMessage {
  return { id, role, text: `message ${id}` };
}

function messages(count: number): ChatMessage[] {
  return Array.from({ length: count }, (_, index) =>
    message(index + 1, index % 2 === 0 ? 'user' : 'assistant'),
  );
}

function version(index: number, direction = `direction ${index}`): VersionPayload {
  return {
    index,
    code: `module.exports = ${index};`,
    source: `export function Card() { return ${index}; }`,
    signature: 'props',
    name: 'Card',
    direction,
  };
}

function versions(count: number): VersionPayload[] {
  return Array.from({ length: count }, (_, index) => version(index));
}

function requests(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `request ${index + 1}`);
}

const CARD_SESSION: ChatSession = {
  messages: [message(1, 'user'), message(2, 'assistant')],
  versions: [version(0, 'Bolder'), version(1, 'Softer')],
  history: ['make it pop'],
};

describe('boundChatSession', () => {
  it('keeps a session under every bound unchanged', () => {
    expect(boundChatSession(CARD_SESSION)).toEqual(CARD_SESSION);
  });

  it.each([
    ['messages', MAX_CHAT_MESSAGES, 20],
    ['versions', MAX_CHAT_VERSIONS, 4],
    ['history', MAX_CHAT_HISTORY, 20],
  ] as const)('caps %s at %i, the documented bound', (_field, max, documented) => {
    expect(max).toBe(documented);
  });

  it('keeps the last 20 messages, dropping the oldest', () => {
    const extra = 5;
    const bounded = boundChatSession({ ...emptyChatSession, messages: messages(MAX_CHAT_MESSAGES + extra) });

    expect(bounded.messages).toHaveLength(MAX_CHAT_MESSAGES);
    expect(bounded.messages[0]).toEqual(message(extra + 1, 'assistant'));
    expect(bounded.messages.at(-1)?.id).toBe(MAX_CHAT_MESSAGES + extra);
  });

  it('keeps the last 4 versions, dropping the oldest', () => {
    const extra = 3;
    const bounded = boundChatSession({ ...emptyChatSession, versions: versions(MAX_CHAT_VERSIONS + extra) });

    expect(bounded.versions.map((entry) => entry.index)).toEqual([3, 4, 5, 6]);
  });

  it('keeps the last 20 requests, dropping the oldest', () => {
    const bounded = boundChatSession({ ...emptyChatSession, history: requests(MAX_CHAT_HISTORY + 1) });

    expect(bounded.history).toHaveLength(MAX_CHAT_HISTORY);
    expect(bounded.history[0]).toBe('request 2');
    expect(bounded.history.at(-1)).toBe(`request ${MAX_CHAT_HISTORY + 1}`);
  });
});

describe('boundMessageImages', () => {
  const pictured = (count: number): ChatMessage[] =>
    messages(count).map((entry) => ({ ...entry, imageUri: `data:image/png;base64,${entry.id}` }));

  it('drops the image of every message but the last 4 and keeps all the text', () => {
    const before = pictured(MAX_CHAT_IMAGE_MESSAGES + 2);
    const after = boundMessageImages(before);

    expect(after.map((entry) => entry.imageUri !== undefined)).toEqual([false, false, true, true, true, true]);
    expect(after.map(({ id, role, text }) => ({ id, role, text }))).toEqual(messages(before.length));
    expect(before.every((entry) => entry.imageUri !== undefined)).toBe(true);
  });

  it('is applied to the session that is remembered', () => {
    const saved = boundChatSession({ ...emptyChatSession, messages: pictured(MAX_CHAT_MESSAGES) });

    expect(saved.messages.filter((entry) => entry.imageUri)).toHaveLength(MAX_CHAT_IMAGE_MESSAGES);
  });
});

describe('chatSessionFor', () => {
  it('seeds an unknown component with an empty session', () => {
    expect(chatSessionFor(new Map(), UNKNOWN)).toEqual(emptyChatSession);
  });

  it('seeds a known component with its saved session', () => {
    const sessions = saveChatSession(new Map(), CARD, CARD_SESSION);

    expect(chatSessionFor(sessions, CARD)).toEqual(CARD_SESSION);
    expect(chatSessionFor(sessions, UNKNOWN)).toEqual(emptyChatSession);
  });
});

describe('saveChatSession', () => {
  it('returns a new map and leaves the previous one untouched', () => {
    const before = new Map<string, ChatSession>();
    const after = saveChatSession(before, CARD, CARD_SESSION);

    expect(after).not.toBe(before);
    expect(before.size).toBe(0);
    expect(after.size).toBe(1);
  });

  it('bounds the session it stores', () => {
    const sessions = saveChatSession(new Map(), CARD, {
      messages: messages(MAX_CHAT_MESSAGES * 2),
      versions: versions(MAX_CHAT_VERSIONS * 2),
      history: requests(MAX_CHAT_HISTORY * 2),
    });
    const saved = chatSessionFor(sessions, CARD);

    expect(saved.messages).toHaveLength(MAX_CHAT_MESSAGES);
    expect(saved.versions).toHaveLength(MAX_CHAT_VERSIONS);
    expect(saved.history).toHaveLength(MAX_CHAT_HISTORY);
  });

  it('keeps each component separate when switching between them', () => {
    const buttonSession: ChatSession = {
      messages: [message(1)],
      versions: [],
      history: ['rounder corners'],
    };
    let sessions = saveChatSession(new Map(), CARD, CARD_SESSION);
    sessions = saveChatSession(sessions, BUTTON, buttonSession);

    expect(chatSessionFor(sessions, CARD)).toEqual(CARD_SESSION);
    expect(chatSessionFor(sessions, BUTTON)).toEqual(buttonSession);
  });

  it('replaces a component session with its latest state', () => {
    const later: ChatSession = {
      ...CARD_SESSION,
      messages: [...CARD_SESSION.messages, message(3)],
      history: [...CARD_SESSION.history, 'smaller title'],
    };
    let sessions = saveChatSession(new Map(), CARD, CARD_SESSION);
    sessions = saveChatSession(sessions, CARD, later);

    expect(sessions.size).toBe(1);
    expect(chatSessionFor(sessions, CARD)).toEqual(later);
  });

  it('drops the entry when the session is empty', () => {
    const sessions = saveChatSession(saveChatSession(new Map(), CARD, CARD_SESSION), CARD, emptyChatSession);

    expect(sessions.has(CARD)).toBe(false);
    expect(chatSessionFor(sessions, CARD)).toEqual(emptyChatSession);
  });

  it('does not store an empty session for a component that never chatted', () => {
    expect(saveChatSession(new Map(), UNKNOWN, emptyChatSession).size).toBe(0);
  });
});

describe('saveChatSession with many components', () => {
  const ids = Array.from({ length: MAX_CHAT_SESSIONS + 1 }, (_, index) => `components/C${index}.tsx:C${index}`);
  const saveAll = (order: string[]) =>
    order.reduce((sessions, id) => saveChatSession(sessions, id, CARD_SESSION), clearChatSessions());

  it('remembers the 10 components saved last', () => {
    expect([...saveAll(ids).keys()]).toEqual(ids.slice(1));
    expect(MAX_CHAT_SESSIONS).toBe(10);
  });

  it('forgets the least recently used component, not the oldest one', () => {
    const [first, second, ...others] = ids;
    const sessions = saveAll([first, second, ...others.slice(0, -1), first, ...others.slice(-1)]);

    expect(sessions.has(first)).toBe(true);
    expect(sessions.has(second)).toBe(false);
    expect(sessions.size).toBe(MAX_CHAT_SESSIONS);
  });
});

describe('clearChatSessions', () => {
  it('forgets every component', () => {
    let sessions = saveChatSession(new Map(), CARD, CARD_SESSION);
    sessions = saveChatSession(sessions, BUTTON, CARD_SESSION);
    sessions = clearChatSessions();

    expect(sessions.size).toBe(0);
    expect(chatSessionFor(sessions, CARD)).toEqual(emptyChatSession);
    expect(chatSessionFor(sessions, BUTTON)).toEqual(emptyChatSession);
  });
});

describe('lastMessageId', () => {
  it('is 0 for an empty chat so the first new message gets id 1', () => {
    expect(lastMessageId([])).toBe(0);
  });

  it('is the highest id so new messages never reuse a seeded id', () => {
    expect(lastMessageId([message(7), message(3), message(5)])).toBe(7);
  });
});

describe('lastRequest', () => {
  it('is null before any request', () => {
    expect(lastRequest([])).toBeNull();
  });

  it('is the most recent request', () => {
    expect(lastRequest(['make it pop', 'smaller title'])).toBe('smaller title');
  });
});

describe('recordRequest', () => {
  it('appends the request without changing the input', () => {
    const history = ['make it pop'];

    expect(recordRequest(history, 'smaller title')).toEqual(['make it pop', 'smaller title']);
    expect(history).toEqual(['make it pop']);
  });

  it('keeps only the last 20 requests', () => {
    const next = recordRequest(requests(MAX_CHAT_HISTORY), 'newest');

    expect(next).toHaveLength(MAX_CHAT_HISTORY);
    expect(next[0]).toBe('request 2');
    expect(next.at(-1)).toBe('newest');
  });
});

describe('sessionVersions', () => {
  it('uses the versions on screen when there are any', () => {
    const showing = [version(0, 'Bolder')];

    expect(sessionVersions(showing, [version(9, 'Older')])).toEqual(showing);
  });

  it('falls back to the carried versions when nothing is on screen', () => {
    const carried = [version(0, 'Bolder'), version(1, 'Softer')];

    expect(sessionVersions([], carried)).toEqual(carried);
  });

  it('is empty when neither has versions', () => {
    expect(sessionVersions([], [])).toEqual([]);
  });

  it('keeps only the last 4', () => {
    expect(sessionVersions(versions(MAX_CHAT_VERSIONS + 2), []).map((entry) => entry.index)).toEqual([
      2, 3, 4, 5,
    ]);
  });
});
