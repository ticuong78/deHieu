import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page, Request } from 'playwright';
import { harEnabled, startHarRecording } from '../har-recorder.js';

type Listener = (request: Request) => void;

function fakePage() {
  const listeners = new Map<string, Listener[]>();
  const page = {
    on: vi.fn((event: string, listener: Listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    }),
    off: vi.fn((event: string, listener: Listener) => {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((l) => l !== listener),
      );
    }),
  };
  const emit = (event: string, request: Request) =>
    (listeners.get(event) ?? []).forEach((listener) => listener(request));
  return { page: page as unknown as Page, emit, listeners };
}

const timing = {
  startTime: Date.parse('2026-12-08T10:00:00Z'),
  domainLookupStart: 1,
  domainLookupEnd: 3,
  connectStart: 3,
  secureConnectionStart: 5,
  connectEnd: 9,
  requestStart: 10,
  responseStart: 40,
  responseEnd: 55,
};

function fakeRequest(options: {
  url: string;
  method?: string;
  postData?: string;
  requestHeaders?: Record<string, string>;
  status?: number;
  responseHeaders?: Record<string, string>;
  body?: Buffer;
  failure?: string;
}): Request {
  const response =
    options.status === undefined
      ? null
      : {
          status: () => options.status,
          statusText: () => 'OK',
          allHeaders: () => Promise.resolve(options.responseHeaders ?? {}),
          body: () => Promise.resolve(options.body ?? Buffer.from('')),
        };
  return {
    url: () => options.url,
    method: () => options.method ?? 'GET',
    postData: () => options.postData ?? null,
    headers: () => options.requestHeaders ?? {},
    allHeaders: () => Promise.resolve(options.requestHeaders ?? {}),
    timing: () => timing,
    response: () => Promise.resolve(response),
    frame: () => ({ url: () => 'https://csgoempire.com/match-betting' }),
    resourceType: () => 'fetch',
    failure: () => (options.failure ? { errorText: options.failure } : null),
  } as unknown as Request;
}

interface HarFile {
  log: {
    version: string;
    entries: {
      request: {
        url: string;
        headers: { name: string; value: string }[];
        postData?: { text: string };
      };
      response: {
        status: number;
        headers: { name: string; value: string }[];
        content: { text?: string; encoding?: string };
      };
      timings: { wait: number };
      _failureText?: string;
    }[];
  };
}

let dir: string | undefined;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('HAR recorder', () => {
  it('chỉ bật khi TRADING_EMPIRE_HAR=true', () => {
    expect(harEnabled({})).toBe(false);
    expect(harEnabled({ TRADING_EMPIRE_HAR: 'true' })).toBe(true);
  });

  it('ghi request thành công/thất bại, che cookie và tài khoản/mật khẩu', async () => {
    dir = await mkdtemp(join(tmpdir(), 'har-'));
    const s = fakePage();
    const har = startHarRecording(s.page, {
      secrets: ['unit-user', 'p@ss word'],
      env: { TRADING_EMPIRE_HAR_DIR: dir },
    });
    s.emit(
      'requestfinished',
      fakeRequest({
        url: 'https://csgoempire.com/api/v2/user/login',
        method: 'POST',
        postData: '{"email":"unit-user","password":"p@ss word"}',
        requestHeaders: {
          cookie: 'session=abc',
          'content-type': 'application/json',
        },
        status: 200,
        responseHeaders: {
          'content-type': 'application/json',
          'set-cookie': 'session=def',
        },
        body: Buffer.from('{"ok":true,"user":"unit-user"}'),
      }),
    );
    s.emit(
      'requestfinished',
      fakeRequest({
        url: 'https://global.frcapi.com/api/v2/captcha/widget?sitekey=FCMNIML61BALKG6F',
        status: 200,
        responseHeaders: { 'content-type': 'image/png' },
        body: Buffer.from([1, 2, 3]),
      }),
    );
    s.emit(
      'requestfailed',
      fakeRequest({
        url: 'https://global.frcapi.com/api/v2/captcha/ping',
        failure: 'net::ERR_BLOCKED_BY_CLIENT',
      }),
    );

    const path = await har.save('empire-1');
    expect(path).toMatch(/empire-1-.*\.har$/);
    expect(s.listeners.get('requestfinished')).toEqual([]);
    const raw = await readFile(path!, 'utf8');
    expect(raw).not.toContain('unit-user');
    expect(raw).not.toContain('p@ss word');
    expect(raw).not.toContain('session=abc');
    expect(raw).not.toContain('session=def');

    const file = JSON.parse(raw) as HarFile;
    expect(file.log.version).toBe('1.2');
    expect(file.log.entries).toHaveLength(3);
    const login = file.log.entries.find((e) =>
      e.request.url.endsWith('/login'),
    )!;
    expect(login.request.postData?.text).toBe(
      '{"email":"[REDACTED]","password":"[REDACTED]"}',
    );
    expect(login.request.headers).toContainEqual({
      name: 'cookie',
      value: '[REDACTED]',
    });
    expect(login.response.content.text).toBe('{"ok":true,"user":"[REDACTED]"}');
    expect(login.timings.wait).toBe(30);
    const widget = file.log.entries.find((e) =>
      e.request.url.includes('/widget'),
    )!;
    expect(widget.response.content).toMatchObject({
      text: Buffer.from([1, 2, 3]).toString('base64'),
      encoding: 'base64',
    });
    const ping = file.log.entries.find((e) => e.request.url.endsWith('/ping'))!;
    expect(ping.response.status).toBe(0);
    expect(ping._failureText).toBe('net::ERR_BLOCKED_BY_CLIENT');
  });

  it('chỉ lưu một lần và giữ TRADING_EMPIRE_HAR_KEEP file mới nhất', async () => {
    dir = await mkdtemp(join(tmpdir(), 'har-'));
    for (let i = 0; i < 3; i++)
      await writeFile(join(dir, `old-${i}.har`), '{}');
    const s = fakePage();
    const har = startHarRecording(s.page, {
      env: { TRADING_EMPIRE_HAR_DIR: dir, TRADING_EMPIRE_HAR_KEEP: '2' },
    });
    const path = await har.save('empire-1');
    expect(await har.save('empire-1')).toBeUndefined();
    const files = await readdir(dir);
    expect(files).toHaveLength(2);
    expect(files).toContain(path!.split(/[\\/]/).pop());
  });
});
