import { describe, expect, it, vi } from 'vitest';
import {
  installSessionCapture,
  sessionResponseJson,
} from '../empire-session-capture.js';

const URL_ =
  'https://csgoempire.com/api/v2/match-betting/betby/user-session/en/USD/EMP';

describe('sessionResponseJson', () => {
  it('đọc thân bình thường khi được', async () => {
    const page = { evaluate: vi.fn() };
    const body = { success: true, data: { token: 'a.b.c' } };
    expect(
      await sessionResponseJson(page as never, {
        json: () => Promise.resolve(body),
        url: () => URL_,
      }),
    ).toEqual(body);
    expect(page.evaluate).not.toHaveBeenCalled();
  });

  it('Playwright không đọc được thân → lấy bản trang đã chép (đúng đường dẫn)', async () => {
    const body = { success: true, data: { token: 'a.b.c' } };
    const evaluate = vi
      .fn()
      .mockResolvedValueOnce(null) // trang chưa đọc xong thân
      .mockResolvedValueOnce(JSON.stringify(body));
    const out = await sessionResponseJson(
      { evaluate } as never,
      {
        json: () =>
          Promise.reject(
            new Error(
              'Protocol error (Network.getResponseBody): No resource with given identifier found',
            ),
          ),
        url: () => URL_,
      },
      2_000,
    );
    expect(out).toEqual(body);
    expect(evaluate.mock.calls[0]?.[1]).toEqual([
      '__arbSessionBodies',
      '/api/v2/match-betting/betby/user-session/en/USD/EMP',
    ]);
  });

  it('không có bản chép → ném lỗi gốc', async () => {
    const original = new Error('No resource with given identifier found');
    await expect(
      sessionResponseJson(
        { evaluate: () => Promise.resolve(null) } as never,
        { json: () => Promise.reject(original), url: () => URL_ },
        300,
      ),
    ).rejects.toBe(original);
  });

  it('trang không hỗ trợ addInitScript: bỏ qua, không lỗi', async () => {
    await expect(installSessionCapture({})).resolves.toBeUndefined();
    const addInitScript = vi.fn(() => Promise.reject(new Error('x')));
    await expect(
      installSessionCapture({ addInitScript }),
    ).resolves.toBeUndefined();
  });
});
