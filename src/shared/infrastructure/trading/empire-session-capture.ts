import type { Page, Response } from 'playwright';

/**
 * Playwright đôi khi không đọc được thân phản hồi phiên BetBy ("Network.getResponseBody: No resource
 * with given identifier found") dù sàn đã trả JWT (2026-12-09: 3/4 lần). App tưởng chưa có JWT, đi
 * tìm form đăng nhập trên trang ĐÃ đăng nhập → CSGOEMPIRE_LOGIN_FORM_UNSUPPORTED, rồi mở Chrome lại
 * (~300 request/lần) tới khi bị 429.
 *
 * Script này chạy trong trang (trước script của sàn): chép thân phản hồi user-session của CHÍNH
 * request trang gửi (fetch / XHR) vào một biến, không gửi thêm request nào. Đọc thân bị lỗi thì lấy
 * bản chép.
 */
const SESSION_PATH = '/api/v2/match-betting/betby/user-session/';
const STORE = '__arbSessionBodies';

const captureScript = `(() => {
  const PATH = ${JSON.stringify(SESSION_PATH)};
  const STORE = ${JSON.stringify(STORE)};
  if (window[STORE]) return;
  const list = [];
  Object.defineProperty(window, STORE, { value: list, enumerable: false });
  const keep = (url, text) => {
    try {
      if (!String(url).includes(PATH) || typeof text !== 'string') return;
      list.push({ url: new URL(url, location.href).pathname, text });
      if (list.length > 10) list.shift();
    } catch {}
  };
  const disguise = (fn, original) => {
    try {
      Object.defineProperty(fn, 'toString', {
        value: () => Function.prototype.toString.call(original),
      });
    } catch {}
    return fn;
  };
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = disguise(function (input, init) {
      const p = originalFetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : input && input.url;
        if (url && String(url).includes(PATH))
          p.then((r) => r.clone().text().then((t) => keep(url, t))).catch(() => {});
      } catch {}
      return p;
    }, originalFetch);
  }
  const proto = XMLHttpRequest.prototype;
  const open = proto.open;
  const send = proto.send;
  proto.open = disguise(function (method, url) {
    this.__arbUrl = url;
    return open.apply(this, arguments);
  }, open);
  proto.send = disguise(function () {
    try {
      if (this.__arbUrl && String(this.__arbUrl).includes(PATH))
        this.addEventListener('load', () => {
          try {
            const t = this.responseType === '' || this.responseType === 'text'
              ? this.responseText
              : this.responseType === 'json'
                ? JSON.stringify(this.response)
                : null;
            keep(this.__arbUrl, t);
          } catch {}
        });
    } catch {}
    return send.apply(this, arguments);
  }, send);
})();`;

/** Gắn trước khi mở trang (áp dụng cho mọi lần điều hướng sau đó của tab). */
export async function installSessionCapture(
  page: Partial<Pick<Page, 'addInitScript'>>,
): Promise<void> {
  try {
    await page.addInitScript?.(captureScript);
  } catch {
    // không chép được thì vẫn đọc thân phản hồi như trước
  }
}

/**
 * JSON của phản hồi user-session: đọc thân như bình thường; lỗi thì lấy bản trang đã chép (chờ tối
 * đa `waitMs` vì trang đọc thân sau khi sự kiện response tới).
 */
export async function sessionResponseJson(
  page: Pick<Page, 'evaluate'>,
  response: Pick<Response, 'json' | 'url'>,
  waitMs = 5_000,
): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    const path = new URL(response.url()).pathname;
    const deadline = Date.now() + waitMs;
    for (;;) {
      const text = await page
        .evaluate(
          ([store, wanted]) => {
            const list = (
              window as unknown as Record<
                string,
                { url: string; text: string }[] | undefined
              >
            )[store];
            if (!list) return null;
            for (let i = list.length - 1; i >= 0; i--)
              if (list[i].url === wanted) return list[i].text;
            return null;
          },
          [STORE, path] as const,
        )
        .catch(() => null);
      if (typeof text === 'string') return JSON.parse(text) as unknown;
      if (Date.now() >= deadline) throw error;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}
