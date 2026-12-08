import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { Logger } from '@nestjs/common';
import {
  assertNoVerification,
  applyFriendlyCaptchaToken,
  handleFriendlyCaptchaChallenge,
  autoLogin,
} from '../empire-auto-login.js';

function element(visible: () => boolean = () => false) {
  let value = '';
  const result = {
    first: () => result,
    or: () => result,
    filter: () => result,
    isVisible: vi.fn(() => Promise.resolve(visible())),
    getAttribute: vi.fn((_name: string): Promise<string | null> =>
      Promise.resolve(null),
    ),
    fill: vi.fn((v: string) => {
      value = v;
      return Promise.resolve();
    }),
    pressSequentially: vi.fn((v: string, _options: { delay: number }) => {
      value += v;
      return Promise.resolve();
    }),
    inputValue: vi.fn((_o?: unknown) => Promise.resolve(value)),
    count: vi.fn(() => Promise.resolve(1)),
    click: vi.fn(() => Promise.resolve()),
    isEnabled: vi.fn((_o?: unknown) => Promise.resolve(true)),
    getByRole: (_role: string) => result,
  };
  return result;
}
function setup() {
  let submitted = false;
  const username = element(() => true);
  const password = element(() => !submitted);
  const friendlyCaptcha = element();
  friendlyCaptcha.getAttribute.mockResolvedValue(
    'https://global.frcapi.com/api/v2/captcha/widget?origin=https%3A%2F%2Fcsgoempire.com&sitekey=FCMNIML61BALKG6F',
  );
  const otherVerification = element();
  const textVerification = element();
  const alert = element();
  const submit = element(() => true);
  submit.click.mockImplementation(() => {
    submitted = true;
    return Promise.resolve();
  });
  const form = element();
  form.getByRole = () => submit;
  const header = element(() => !submitted);
  const page = {
    on: vi.fn(),
    off: vi.fn(),
    url: vi.fn(() => 'https://csgoempire.com/match-betting'),
    isClosed: () => false,
    locator: (selector: string) =>
      selector === 'form'
        ? form
        : selector === '#auth-login-submit:visible'
          ? submit
          : selector.includes('input[type="password"]')
            ? password
            : selector.includes('iframe[src*="frcapi.com"]')
              ? friendlyCaptcha
              : otherVerification,
    getByText: () => textVerification,
    getByRole: (role: string) =>
      role === 'textbox' ? username : role === 'alert' ? alert : header,
    waitForTimeout: (_ms: number): Promise<void> => Promise.resolve(),
    goto: vi.fn(() => Promise.resolve()),
  };
  const options = {
    sessionReceived: () => submitted,
    signal: new AbortController().signal,
    stage: vi.fn<(_stage: string) => void>(),
  };
  return {
    page,
    options,
    username,
    password,
    submit,
    verification: friendlyCaptcha,
    otherVerification,
    textVerification,
    alert,
    form,
  };
}
const credentials = {
  username: 'unit-user',
  password: ' password with spaces ',
};
afterEach(() => vi.useRealTimers());
describe('csgoempire automatic UI login', () => {
  it('waits through a slow login response beyond 30 seconds without resubmitting', async () => {
    vi.useFakeTimers();
    const s = setup();
    let received = false;
    let completed = false;
    s.options.sessionReceived = () => received;
    // Keep the modal visible, as with a submit button showing its spinner.
    s.submit.click.mockResolvedValue(undefined);
    s.page.waitForTimeout = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    const login = autoLogin(s.page as unknown as Page, credentials, s.options);
    const checked = expect(login).resolves.toBeUndefined();
    void login.then(() => {
      completed = true;
    });
    await vi.advanceTimersByTimeAsync(45_000);
    expect(completed).toBe(false);
    expect(s.options.stage).toHaveBeenLastCalledWith('signing_in');
    expect(s.page.goto).not.toHaveBeenCalled();
    received = true;
    await vi.advanceTimersByTimeAsync(250);
    await checked;
    expect(s.submit.click).toHaveBeenCalledOnce();
    expect(s.options.stage).toHaveBeenLastCalledWith('obtaining_session');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds a stalled submitted form to 90 seconds and does not report rejection', async () => {
    vi.useFakeTimers();
    const s = setup();
    s.options.sessionReceived = () => false;
    s.submit.click.mockResolvedValue(undefined);
    s.page.waitForTimeout = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    const login = autoLogin(s.page as unknown as Page, credentials, s.options);
    const rejected = expect(login).rejects.toThrow(
      'CSGOEMPIRE_LOGIN_NOT_CONFIRMED',
    );
    await vi.advanceTimersByTimeAsync(90_000);
    await rejected;
    expect(s.submit.click).toHaveBeenCalledOnce();
    expect(s.page.goto).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('types both fields sequentially, preserves password whitespace, and submits exactly once', async () => {
    const s = setup();
    await autoLogin(s.page as unknown as Page, credentials, s.options);
    expect(s.username.pressSequentially).toHaveBeenCalledWith(
      credentials.username,
      { delay: 70 },
    );
    expect(s.password.pressSequentially).toHaveBeenCalledWith(
      credentials.password,
      { delay: 70 },
    );
    expect(s.submit.click).toHaveBeenCalledOnce();
    expect(s.options.stage.mock.calls.map((c) => c[0])).toEqual([
      'signing_in',
      'obtaining_session',
    ]);
  });
  it('reuses a valid session without typing or submitting again', async () => {
    const s = setup();
    s.options.sessionReceived = () => true;
    await autoLogin(s.page as unknown as Page, credentials, s.options);
    expect(s.password.pressSequentially).not.toHaveBeenCalled();
    expect(s.submit.click).not.toHaveBeenCalled();
  });
  it('submits the observed email modal even when it has no form or dialog role', async () => {
    const s = setup();
    s.form.count.mockResolvedValue(0);
    await autoLogin(s.page as unknown as Page, credentials, s.options);
    expect(s.submit.click).toHaveBeenCalledOnce();
  });
  it('still supports a semantic form when the observed submit ID is absent', async () => {
    const s = setup();
    s.submit.count.mockResolvedValue(0);
    await autoLogin(s.page as unknown as Page, credentials, s.options);
    expect(s.submit.click).toHaveBeenCalledOnce();
  });
  it.each([
    'https://steamcommunity.com/login',
    'http://csgoempire.com/login',
    'https://csgoempire.com:444/login',
  ])('never types credentials on a different origin: %s', async (url) => {
    const s = setup();
    s.page.url.mockReturnValue(url);
    await expect(
      autoLogin(s.page as unknown as Page, credentials, s.options),
    ).rejects.toThrow('CSGOEMPIRE_LOGIN_ORIGIN_INVALID');
    expect(s.username.pressSequentially).not.toHaveBeenCalled();
    expect(s.password.pressSequentially).not.toHaveBeenCalled();
  });
  it('stops at visible CAPTCHA/OTP without submitting', async () => {
    const s = setup();
    s.otherVerification.isVisible.mockResolvedValue(true);
    await expect(
      autoLogin(s.page as unknown as Page, credentials, s.options),
    ).rejects.toThrow('CSGOEMPIRE_VERIFICATION_REQUIRED');
    expect(s.submit.click).not.toHaveBeenCalled();
  });
  it('returns Friendly Captcha metadata and no other verification challenge', async () => {
    const s = setup();
    s.verification.isVisible.mockResolvedValue(true);

    const challenge = await assertNoVerification(s.page as unknown as Page);

    expect(challenge).toEqual({
      type: 'frc',
      locator: s.verification,
      origin: 'https://csgoempire.com',
      sitekey: 'FCMNIML61BALKG6F',
    });
    expect(
      await assertNoVerification(setup().page as unknown as Page),
    ).toBeUndefined();
  });
  it('throws on unsupported verification text', async () => {
    const s = setup();
    s.textVerification.isVisible.mockResolvedValue(true);

    await expect(
      assertNoVerification(s.page as unknown as Page),
    ).rejects.toThrow('CSGOEMPIRE_VERIFICATION_REQUIRED');
  });
  it('throws on visible reCAPTCHA, hCAPTCHA, Cloudflare, or OTP elements', async () => {
    const s = setup();
    s.otherVerification.isVisible.mockResolvedValue(true);

    await expect(
      assertNoVerification(s.page as unknown as Page),
    ).rejects.toThrow('CSGOEMPIRE_VERIFICATION_REQUIRED');
    expect(s.submit.click).not.toHaveBeenCalled();
  });
  it('email gõ không vào đúng ô: báo rõ ô nào, không bấm Log In, không lộ nội dung', async () => {
    const s = setup();
    s.username.inputValue.mockResolvedValue('');
    const diagnostic = vi.fn();
    await expect(
      autoLogin(s.page as unknown as Page, credentials, {
        ...s.options,
        onDiagnostic: diagnostic,
      }),
    ).rejects.toThrow('CSGOEMPIRE_LOGIN_TYPING_FAILED: email');
    expect(s.submit.click).not.toHaveBeenCalled();
    const cause = String(
      diagnostic.mock.calls
        .map((c) => (c[0] as { cause?: string } | undefined)?.cause)
        .find(Boolean),
    );
    expect(cause).toContain('Ô email');
    expect(cause).not.toContain(credentials.username);
  });
  it('nút Log In bị khóa (trang chờ xác minh): báo rõ, không bấm, không chờ click hết giờ', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const s = setup();
    s.submit.isEnabled.mockResolvedValue(false);
    // mỗi lần chờ của trang = đồng hồ chạy thêm chừng đó
    s.page.waitForTimeout = (ms: number) => {
      vi.setSystemTime(Date.now() + ms);
      return Promise.resolve();
    };
    await expect(
      autoLogin(s.page as unknown as Page, credentials, s.options),
    ).rejects.toThrow('CSGOEMPIRE_LOGIN_SUBMIT_DISABLED');
    expect(s.submit.click).not.toHaveBeenCalled();
  });
  it('does not retry when the login form rejects credentials', async () => {
    const s = setup();
    s.options.sessionReceived = () => false;
    s.submit.click.mockImplementation(() => {
      s.alert.isVisible.mockResolvedValue(true);
      return Promise.resolve();
    });
    await expect(
      autoLogin(s.page as unknown as Page, credentials, s.options),
    ).rejects.toThrow('CSGOEMPIRE_LOGIN_REJECTED');
    expect(s.submit.click).toHaveBeenCalledOnce();
  });
  it('honors cancellation before entering any credentials', async () => {
    const s = setup();
    s.options.signal = AbortSignal.abort();
    await expect(
      autoLogin(s.page as unknown as Page, credentials, s.options),
    ).rejects.toThrow();
    expect(s.password.pressSequentially).not.toHaveBeenCalled();
  });
});

describe('FriendlyCaptcha ẩn (widget bị chặn, 2Captcha giải)', () => {
  const widgetSrc =
    'https://global.frcapi.com/api/v2/captcha/widget?origin=https%3A%2F%2Fcsgoempire.com&sitekey=FCMNIML61BALKG6F';

  function frcPage(initial: string) {
    const state = { value: initial };
    const iframe = {
      first: () => iframe,
      isVisible: vi.fn(() => Promise.resolve(false)),
      count: vi.fn(() => Promise.resolve(1)),
      getAttribute: vi.fn(() => Promise.resolve(widgetSrc)),
      boundingBox: vi.fn(() => Promise.resolve(null)),
      evaluateAll: vi.fn(() => Promise.resolve([widgetSrc])),
    };
    const input = {
      count: vi.fn(() => Promise.resolve(1)),
      nth: () => ({ inputValue: () => Promise.resolve(state.value) }),
      // Có token: ghi vào ô; không có: đọc giá trị ô (như widgetSolved).
      evaluateAll: vi.fn((_fn: unknown, token?: string) => {
        if (token === undefined) return Promise.resolve([state.value]);
        state.value = token;
        return Promise.resolve(1);
      }),
    };
    const nothing = {
      first: () => nothing,
      filter: () => nothing,
      isVisible: () => Promise.resolve(false),
      evaluateAll: () => Promise.resolve([] as string[]),
    };
    const page = {
      locator: (selector: string) =>
        selector === 'iframe[src*="frcapi.com"]'
          ? iframe
          : selector === 'input[name="frc_captcha_response"]'
            ? input
            : nothing,
      getByRole: () => nothing,
      getByText: () => nothing,
      url: () => 'https://csgoempire.com/match-betting',
    } as unknown as Page;
    return { page, input, state };
  }

  function stubTwoCaptcha(...responses: unknown[]) {
    const fetchMock = vi.fn((_url: string, _init?: { body?: string }) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(responses.shift()),
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('log sitekey và tham số widget một lần cho mỗi widget, giải mã chi tiết lỗi', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    stubTwoCaptcha();
    const detail = Buffer.from(
      '{"sdk_v":"0.1.33","code":"unreachable"}',
    ).toString('base64');
    const s = frcPage(`.ERROR.UNREACHABLE~${detail}`);
    await handleFriendlyCaptchaChallenge(s.page);
    await handleFriendlyCaptchaChallenge(s.page);
    const widgetLogs = log.mock.calls
      .map(([m]) => String(m))
      .filter((m) => m.startsWith('Widget mới'));
    expect(widgetLogs).toHaveLength(1);
    expect(widgetLogs[0]).toContain('sitekey=FCMNIML61BALKG6F');
    expect(widgetLogs[0]).toContain('origin=https://csgoempire.com');
    expect(widgetLogs[0]).not.toContain('\n');
    expect(warn.mock.calls.map(([m]) => String(m)).join()).toContain(
      'chi tiết lỗi widget: {"sdk_v":"0.1.33","code":"unreachable"}',
    );
    log.mockRestore();
    warn.mockRestore();
  });

  it('mặc định tắt 2Captcha: chỉ log, không gọi dịch vụ, không đụng vào ô', async () => {
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', '');
    vi.stubEnv('TWOCAPTCHA_API_KEY', 'unit-key');
    const fetchMock = stubTwoCaptcha();
    const s = frcPage('.UNACTIVATED');
    await handleFriendlyCaptchaChallenge(s.page, { solveHidden: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(s.input.evaluateAll).not.toHaveBeenCalled();
    expect(s.state.value).toBe('.UNACTIVATED');
  });

  it('không gọi 2Captcha cho captcha ẩn ở các vòng chờ thường', async () => {
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    const fetchMock = stubTwoCaptcha();
    const s = frcPage('.SOLVING');
    await handleFriendlyCaptchaChallenge(s.page);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(s.state.value).toBe('.SOLVING');
  });

  it('trước khi bấm Log In: giải v2 bằng sitekey trong iframe, điền token, widget ghi đè thì điền lại không trả tiền lần hai', async () => {
    vi.useFakeTimers();
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    vi.stubEnv('TRADING_EMPIRE_BLOCK_FRCAPI', 'true');
    vi.stubEnv('TWOCAPTCHA_API_KEY', 'unit-key');
    const fetchMock = stubTwoCaptcha(
      { errorId: 0, taskId: 7 },
      { errorId: 0, status: 'ready', solution: { token: 'frc-token' } },
    );
    const s = frcPage('.UNCONNECTED');

    const solving = handleFriendlyCaptchaChallenge(s.page, {
      solveHidden: true,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await solving;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.2captcha.com/createTask');
    expect(JSON.parse(init?.body ?? '{}')).toEqual({
      clientKey: 'unit-key',
      task: {
        type: 'FriendlyCaptchaTaskProxyless',
        websiteURL: 'https://csgoempire.com',
        websiteKey: 'FCMNIML61BALKG6F',
        version: 'v2',
      },
    });
    expect(s.state.value).toBe('frc-token');

    s.state.value = '.ERROR';
    await handleFriendlyCaptchaChallenge(s.page, { solveHidden: true });
    expect(s.state.value).toBe('frc-token');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('widget bị chặn, 2Captcha báo lỗi: ném lỗi rõ mã, không điền gì', async () => {
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    vi.stubEnv('TRADING_EMPIRE_BLOCK_FRCAPI', 'true');
    vi.stubEnv('TWOCAPTCHA_API_KEY', 'unit-key');
    stubTwoCaptcha({
      errorId: 10,
      errorCode: 'ERROR_ZERO_BALANCE',
      errorDescription: 'balance is zero',
    });
    const s = frcPage('.UNACTIVATED');
    await expect(
      handleFriendlyCaptchaChallenge(s.page, { solveHidden: true }),
    ).rejects.toThrow('2CAPTCHA_ERROR_ZERO_BALANCE');
    expect(s.input.evaluateAll).not.toHaveBeenCalled();
  });

  it('2Captcha UNSOLVABLE: tạo task mới, lần sau có token thì điền', async () => {
    vi.useFakeTimers();
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    vi.stubEnv('TRADING_EMPIRE_BLOCK_FRCAPI', 'true');
    vi.stubEnv('TWOCAPTCHA_API_KEY', 'unit-key');
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const fetchMock = stubTwoCaptcha(
      { errorId: 0, taskId: 1 },
      {
        errorId: 12,
        errorCode: 'ERROR_CAPTCHA_UNSOLVABLE',
        errorDescription: 'Workers could not solve the Captcha',
      },
      { errorId: 0, taskId: 2 },
      { errorId: 0, status: 'ready', solution: { token: 'frc-token-2' } },
    );
    const s = frcPage('.UNCONNECTED');
    const solving = handleFriendlyCaptchaChallenge(s.page, {
      solveHidden: true,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await solving;
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls.filter((u) => u.endsWith('/createTask'))).toHaveLength(2);
    expect(s.state.value).toBe('frc-token-2');
    expect(warn.mock.calls.map(([m]) => String(m)).join()).toContain(
      'lần 1/6 không giải được',
    );
    warn.mockRestore();
  });

  it('có TWOCAPTCHA_FRC_PROXY: gửi FriendlyCaptchaTask kèm proxy, mỗi task một session, không log mật khẩu', async () => {
    vi.useFakeTimers();
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    vi.stubEnv('TRADING_EMPIRE_BLOCK_FRCAPI', 'true');
    vi.stubEnv('TWOCAPTCHA_API_KEY', 'unit-key');
    vi.stubEnv(
      'TWOCAPTCHA_FRC_PROXY',
      'http://user-zone-custom-region-my-session-Fixed1-sessTime-20:secret-pass@ap.proxy.example:2334',
    );
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const unsolvable = {
      errorId: 12,
      errorCode: 'ERROR_CAPTCHA_UNSOLVABLE',
      errorDescription: 'Workers could not solve the Captcha',
    };
    const fetchMock = stubTwoCaptcha(
      { errorId: 0, taskId: 1 },
      unsolvable,
      { errorId: 0, taskId: 2 },
      { errorId: 0, status: 'ready', solution: { token: 'frc-token' } },
    );
    const s = frcPage('.UNCONNECTED');
    const solving = handleFriendlyCaptchaChallenge(s.page, {
      solveHidden: true,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await solving;

    const tasks = fetchMock.mock.calls
      .filter(([url]) => url.endsWith('/createTask'))
      .map(
        ([, init]) =>
          (JSON.parse(init?.body ?? '{}') as { task: Record<string, unknown> })
            .task,
      );
    expect(tasks).toHaveLength(2);
    for (const task of tasks) {
      expect(task).toMatchObject({
        type: 'FriendlyCaptchaTask',
        version: 'v2',
        proxyType: 'http',
        proxyAddress: 'ap.proxy.example',
        proxyPort: 2334,
        proxyPassword: 'secret-pass',
      });
      expect(task.proxyLogin).toMatch(
        /^user-zone-custom-region-my-session-[a-z0-9]+-sessTime-20$/,
      );
      expect(task.proxyLogin).not.toContain('Fixed1');
    }
    expect(tasks[0].proxyLogin).not.toBe(tasks[1].proxyLogin);
    expect(s.state.value).toBe('frc-token');
    const logged = [...log.mock.calls, ...warn.mock.calls]
      .map(([m]) => String(m))
      .join('\n');
    expect(logged).toContain('dùng proxy http://ap.proxy.example:2334 session=');
    expect(logged).not.toContain('secret-pass');
    expect(logged).not.toContain('user-zone');
    log.mockRestore();
    warn.mockRestore();
  });

  it('2Captcha UNSOLVABLE mãi: dừng ở TWOCAPTCHA_FRC_MAX_ATTEMPTS và ném lỗi', async () => {
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    vi.stubEnv('TRADING_EMPIRE_BLOCK_FRCAPI', 'true');
    vi.stubEnv('TWOCAPTCHA_API_KEY', 'unit-key');
    vi.stubEnv('TWOCAPTCHA_FRC_MAX_ATTEMPTS', '2');
    const unsolvable = {
      errorId: 12,
      errorCode: 'ERROR_CAPTCHA_UNSOLVABLE',
      errorDescription: 'Workers could not solve the Captcha',
    };
    const fetchMock = stubTwoCaptcha(unsolvable, unsolvable, unsolvable);
    const s = frcPage('.UNACTIVATED');
    await expect(
      handleFriendlyCaptchaChallenge(s.page, { solveHidden: true }),
    ).rejects.toThrow('2CAPTCHA_ERROR_CAPTCHA_UNSOLVABLE');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(s.input.evaluateAll).not.toHaveBeenCalled();
  });

  it('widget không bị chặn, 2Captcha báo lỗi: không làm hỏng đăng nhập, để widget tự giải', async () => {
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    vi.stubEnv('TWOCAPTCHA_API_KEY', 'unit-key');
    vi.stubEnv('TWOCAPTCHA_FRC_MAX_ATTEMPTS', '1');
    stubTwoCaptcha({
      errorId: 12,
      errorCode: 'ERROR_CAPTCHA_UNSOLVABLE',
      errorDescription: 'Workers could not solve the Captcha',
    });
    const s = frcPage('.SOLVING');
    await expect(
      handleFriendlyCaptchaChallenge(s.page, { solveHidden: true }),
    ).resolves.toBeUndefined();
    expect(s.state.value).toBe('.SOLVING');
  });

  it('widget không bị chặn tự giải xong trước: bỏ chờ 2Captcha, giữ token của widget', async () => {
    vi.useFakeTimers();
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    vi.stubEnv('TWOCAPTCHA_API_KEY', 'unit-key');
    const fetchMock = stubTwoCaptcha({ errorId: 0, taskId: 9 });
    const s = frcPage('.SOLVING');
    const solving = handleFriendlyCaptchaChallenge(s.page, {
      solveHidden: true,
    });
    await vi.advanceTimersByTimeAsync(0);
    s.state.value = 'widget-own-token';
    await vi.advanceTimersByTimeAsync(5_000);
    await solving;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(s.state.value).toBe('widget-own-token');
  });

  it('thiếu TWOCAPTCHA_API_KEY: ném lỗi trước khi gọi 2Captcha', async () => {
    vi.stubEnv('TWOCAPTCHA_FRC_ENABLED', 'true');
    vi.stubEnv('TWOCAPTCHA_API_KEY', '');
    const fetchMock = stubTwoCaptcha();
    const s = frcPage('.UNACTIVATED');
    await expect(
      handleFriendlyCaptchaChallenge(s.page, { solveHidden: true }),
    ).rejects.toThrow('TWOCAPTCHA_API_KEY');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('applyFriendlyCaptchaToken (chạy trong trình duyệt)', () => {
  it('điền ô và phát frc:widget.complete nổi lên phần tử widget, như SDK', () => {
    // Widget của trang: listener gắn trên phần tử chứa, ô ẩn nằm bên trong.
    const widgetElement = new EventTarget();
    const input = Object.assign(new EventTarget(), { value: '.SOLVING' });
    input.dispatchEvent = (event: Event) => {
      EventTarget.prototype.dispatchEvent.call(input, event);
      if (event.bubbles) widgetElement.dispatchEvent(event);
      return true;
    };
    const tokens: string[] = [];
    widgetElement.addEventListener('frc:widget.complete', (event) =>
      tokens.push((event as CustomEvent<{ response: string }>).detail.response),
    );
    const changes = vi.fn();
    widgetElement.addEventListener('change', changes);

    const count = applyFriendlyCaptchaToken(
      [input as unknown as Element],
      'frc-token',
    );

    expect(count).toBe(1);
    expect(input.value).toBe('frc-token');
    expect(tokens).toEqual(['frc-token']);
    expect(changes).toHaveBeenCalledOnce();
  });
});
