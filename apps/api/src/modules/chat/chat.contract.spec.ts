import { randomUUID } from 'node:crypto';
import { historyInput, parse, roomInput, sendInput, textInput } from './chat.contract';
describe('Chat wire contracts', () => {
  it('rejects sender overrides and client rooms', () => {
    expect(() =>
      parse(sendInput, {
        conversationId: randomUUID(),
        senderId: randomUUID(),
        body: 'Synthetic',
        clientMessageId: randomUUID(),
      }),
    ).toThrow();
    expect(() => parse(roomInput, { room: 'global' })).toThrow();
  });
  it('bounds text and rejects empty messages', () => {
    for (const body of [' ', '\0', 'x'.repeat(4001)])
      expect(() => parse(textInput, { body, clientMessageId: randomUUID() })).toThrow();
  });
  it('bounds history and rejects ambiguous cursor direction', () => {
    for (const q of [{ limit: 101 }, { limit: 0 }, { after: randomUUID(), before: randomUUID() }])
      expect(() => parse(historyInput, q)).toThrow();
    expect(parse(historyInput, {}).limit).toBe(30);
  });
});
