import { describe, expect, it } from 'vitest';
import { probe } from './backend';

const answer = (status: number, body: string, type = 'application/json') => (async () => new Response(body, { status, headers: { 'content-type': type } })) as typeof fetch;

describe('probe', () => {
  it('recognises a full server and a relay', async () => {
    expect(await probe(answer(200, '{"ok":true,"demo":false,"llm":true}'))).toMatchObject({ kind: 'server', health: { llm: true } });
    const relay = { access: 'password', signedIn: false, problem: null, realData: null };
    expect(await probe(answer(200, JSON.stringify({ ok: true, relay })))).toEqual({ kind: 'relay', relay });
  });

  it('recognises hosting without a server: 404 or the page itself', async () => {
    expect(await probe(answer(404, 'The page could not be found', 'text/plain'))).toEqual({ kind: 'absent' });
    expect(await probe(answer(200, '<!doctype html>', 'text/html'))).toEqual({ kind: 'absent' });
  });

  it('treats errors and broken answers as unreachable', async () => {
    expect(await probe(answer(500, '{"error":"x"}'))).toEqual({ kind: 'unreachable' });
    expect(await probe(answer(502, 'Bad Gateway', 'text/html'))).toEqual({ kind: 'unreachable' });
    expect(await probe(answer(200, 'not json'))).toEqual({ kind: 'unreachable' });
    expect(await probe((async () => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch)).toEqual({ kind: 'unreachable' });
  });
});
