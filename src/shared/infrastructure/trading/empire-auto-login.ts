import { Logger } from '@nestjs/common';
import type { Locator, Page } from 'playwright';
import type {
  EmpireCredentials,
  EmpireLoginStage,
  EmpireLoginDiagnostic,
} from '../../application/empire-login.js';
import { observeLoginNetwork } from './empire-login-network.js';

const loginName = /^(log\s*in|sign\s*in|đăng nhập)$/i;
const visiblePassword = 'input[type="password"]:visible';
const visibleUsername =
  'input[autocomplete="username"]:visible, input[autocomplete="email"]:visible, input[name="username"]:visible, input[name="email"]:visible, input[name="login"]:visible, input[type="email"]:visible';

export interface FriendlyCaptchaChallenge {
  type: 'frc';
  locator: Locator;
  origin: string;
  sitekey: string;
}

export async function extractFriendlyCaptchaChallenge(
  locator: Locator,
): Promise<FriendlyCaptchaChallenge> {
  const src = await locator.getAttribute('src');
  if (!src) throw new Error('CSGOEMPIRE_FRC_METADATA_INVALID');

  let challengeUrl: URL;
  try {
    challengeUrl = new URL(src);
  } catch {
    throw new Error('CSGOEMPIRE_FRC_METADATA_INVALID');
  }

  const configuredOrigin = challengeUrl.searchParams.get('origin');
  let origin: string | null = null;
  if (configuredOrigin) {
    try {
      origin = new URL(configuredOrigin).origin;
    } catch {
      origin = null;
    }
  }
  origin ??= challengeUrl.origin;

  const sitekey = challengeUrl.searchParams.get('sitekey');
  if (!sitekey) throw new Error('CSGOEMPIRE_FRC_METADATA_INVALID');

  return { type: 'frc', locator, origin, sitekey };
}

export async function assertNoVerification(
  page: Page,
): Promise<FriendlyCaptchaChallenge | undefined> {
  const frc = page.locator('iframe[src*="frcapi.com"]').first();
  if (await frc.isVisible()) return extractFriendlyCaptchaChallenge(frc);
  if (
    await page
      .getByRole('alert')
      .filter({ hasText: /invalid|incorrect|wrong password|sai mật khẩu/i })
      .first()
      .isVisible()
  )
    throw new Error('CSGOEMPIRE_LOGIN_REJECTED');
  if (
    (await page
      .getByText(
        /verify (?:you are|you're) human|complete the captcha|enter (?:the )?(?:verification|authentication) code|two.factor authentication|xác minh bạn|mã xác thực/i,
      )
      .first()
      .isVisible()) ||
    (await page
      .locator(
        'iframe[src*="recaptcha"]:visible, iframe[src*="hcaptcha"]:visible, iframe[src*="challenges.cloudflare.com"]:visible, input[autocomplete="one-time-code"]:visible',
      )
      .first()
      .isVisible())
  )
    throw new Error('CSGOEMPIRE_VERIFICATION_REQUIRED');
}

// Log chạy trong Node (journalctl -u arb-backend), không phải console của Chrome.
// Hàm này bị gọi lặp mỗi ~250ms khi chờ đăng nhập nên chỉ log khi thật sự gặp captcha,
// và log "iframe bị ẩn" chỉ khi trạng thái widget đổi (số iframe, giá trị frc_captcha_response).
const frcLogger = new Logger('FriendlyCaptcha');
const frcHiddenState = new WeakMap<Page, string>();

// Giá trị trạng thái của widget (".UNACTIVATED", ".FETCHING", ".ERROR"...) in nguyên văn;
// token thật chỉ in độ dài.
function describeFrcValue(value: string | null) {
  if (value === null) return 'không đọc được';
  if (!value) return '(rỗng)';
  return value.startsWith('.')
    ? value.slice(0, 40)
    : `token ${value.length} ký tự`;
}

const twoCaptchaApi = 'https://api.2captcha.com';

interface TwoCaptchaResponse {
  errorId?: number;
  errorCode?: string;
  errorDescription?: string;
  taskId?: number;
  status?: 'processing' | 'ready';
  solution?: { token?: unknown };
}

async function twoCaptchaCall(
  method: 'createTask' | 'getTaskResult',
  body: Record<string, unknown>,
): Promise<TwoCaptchaResponse> {
  const response = await fetch(`${twoCaptchaApi}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(`2CAPTCHA_HTTP_${response.status} (${method})`);
  const data = (await response.json()) as TwoCaptchaResponse;
  if (data.errorId)
    throw new Error(
      `2CAPTCHA_${data.errorCode ?? 'ERROR'}: ${data.errorDescription ?? method}`,
    );
  return data;
}

// API createTask (không qua thư viện): thư viện @2captcha/captcha-solver dùng in.php cũ,
// không có tham số `version`, mà widget của csgoempire là FriendlyCaptcha v2 (frcapi.com/api/v2).
// 2Captcha có thể xếp hàng FriendlyCaptcha v2 rất lâu (dashboard thấy tới ~300s rồi UNSOLVABLE).
const TWOCAPTCHA_SOLVE_TIMEOUT_MS = 8 * 60_000;
const TWOCAPTCHA_POLL_MS = 5_000;

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Proxy cho worker 2Captcha: TWOCAPTCHA_FRC_PROXY=http://login:password@host:port
 * (http, socks4, socks5). Nếu login có "-session-<id>" (proxy residential sticky), mỗi
 * task dùng một session mới để lần thử lại ra IP khác. Không log login/password.
 */
export function twoCaptchaProxy(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.TWOCAPTCHA_FRC_PROXY?.trim();
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('TWOCAPTCHA_FRC_PROXY không phải URL hợp lệ');
  }
  const proxyType = url.protocol.replace(/:$/, '');
  if (!['http', 'socks4', 'socks5'].includes(proxyType) || !url.port)
    throw new Error('TWOCAPTCHA_FRC_PROXY cần dạng http://login:password@host:port');
  const session = Math.random().toString(36).slice(2, 12);
  const login = decodeURIComponent(url.username).replace(
    /-session-[A-Za-z0-9]+/,
    `-session-${session}`,
  );
  const sticky = login.includes(`-session-${session}`);
  return {
    label: `${proxyType}://${url.hostname}:${url.port}${sticky ? ` session=${session}` : ''}`,
    task: {
      proxyType,
      proxyAddress: url.hostname,
      proxyPort: Number(url.port),
      ...(login ? { proxyLogin: login } : {}),
      ...(url.password
        ? { proxyPassword: decodeURIComponent(url.password) }
        : {}),
    },
  };
}

// Trả undefined nếu `widgetSolved()` báo widget trong trang đã tự có token trước 2Captcha.
async function solveFriendlyCaptchaV2(
  apiKey: string,
  websiteURL: string,
  websiteKey: string,
  signal?: AbortSignal,
  widgetSolved?: () => Promise<boolean>,
  deadlineAt = Date.now() + TWOCAPTCHA_SOLVE_TIMEOUT_MS,
): Promise<string | undefined> {
  const proxy = twoCaptchaProxy();
  const { taskId } = await twoCaptchaCall('createTask', {
    clientKey: apiKey,
    task: {
      type: proxy ? 'FriendlyCaptchaTask' : 'FriendlyCaptchaTaskProxyless',
      websiteURL,
      websiteKey,
      version: 'v2',
      ...proxy?.task,
    },
  });
  if (!taskId) throw new Error('2CAPTCHA_NO_TASK_ID');
  signal?.throwIfAborted();
  if (proxy) frcLogger.log(`2Captcha task ${taskId} dùng proxy ${proxy.label}`);
  const startedAt = Date.now();
  const deadline = Math.min(
    deadlineAt,
    startedAt + TWOCAPTCHA_SOLVE_TIMEOUT_MS,
  );
  frcLogger.log(
    `2Captcha nhận task ${taskId}, chờ kết quả tối đa ${Math.round((deadline - startedAt) / 1000)}s...`,
  );
  let lastProgressLog = startedAt;
  while (Date.now() < deadline) {
    await sleep(TWOCAPTCHA_POLL_MS, signal);
    if (await widgetSolved?.().catch(() => false)) {
      frcLogger.log(
        `Widget tự giải xong sau ${Math.round((Date.now() - startedAt) / 1000)}s, bỏ chờ 2Captcha task ${taskId}`,
      );
      return undefined;
    }
    const result = await twoCaptchaCall('getTaskResult', {
      clientKey: apiKey,
      taskId,
    });
    if (result.status === 'ready') {
      const token = result.solution?.token;
      if (typeof token !== 'string' || !token)
        throw new Error('2CAPTCHA_EMPTY_TOKEN');
      return token;
    }
    if (Date.now() - lastProgressLog >= 60_000) {
      lastProgressLog = Date.now();
      frcLogger.log(
        `2Captcha task ${taskId} vẫn ${result.status ?? 'đang xử lý'} sau ${Math.round((Date.now() - startedAt) / 1000)}s`,
      );
    }
  }
  throw new Error(`2CAPTCHA_TIMEOUT: task ${taskId}`);
}

// 2Captcha v2 của csgoempire hay trả UNSOLVABLE sau ~165s (khoảng 1/8 task thành công),
// nên tạo task mới tới khi có token, hết lượt hoặc hết tổng thời gian.
const TWOCAPTCHA_MIN_ATTEMPT_MS = 60_000;

function positiveIntEnv(value: string | undefined, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function twoCaptchaRetryConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    maxAttempts: positiveIntEnv(env.TWOCAPTCHA_FRC_MAX_ATTEMPTS, 6),
    budgetMs: positiveIntEnv(env.TWOCAPTCHA_FRC_BUDGET_MS, 15 * 60_000),
  };
}

function retryableTwoCaptchaError(error: unknown) {
  return (
    error instanceof Error &&
    error.message.startsWith('2CAPTCHA_ERROR_CAPTCHA_UNSOLVABLE')
  );
}

async function solveFriendlyCaptchaV2WithRetry(
  apiKey: string,
  websiteURL: string,
  websiteKey: string,
  signal?: AbortSignal,
  widgetSolved?: () => Promise<boolean>,
): Promise<string | undefined> {
  const { maxAttempts, budgetMs } = twoCaptchaRetryConfig();
  const budgetEnd = Date.now() + budgetMs;
  for (let attempt = 1; ; attempt++) {
    try {
      return await solveFriendlyCaptchaV2(
        apiKey,
        websiteURL,
        websiteKey,
        signal,
        widgetSolved,
        budgetEnd,
      );
    } catch (error) {
      const remaining = budgetEnd - Date.now();
      if (
        signal?.aborted ||
        !retryableTwoCaptchaError(error) ||
        attempt >= maxAttempts ||
        remaining < TWOCAPTCHA_MIN_ATTEMPT_MS
      )
        throw error;
      if (await widgetSolved?.().catch(() => false)) return undefined;
      frcLogger.warn(
        `2Captcha lần ${attempt}/${maxAttempts} không giải được, tạo task mới (còn ${Math.round(remaining / 1000)}s)`,
      );
    }
  }
}

/**
 * Bật giải FriendlyCaptcha bằng 2Captcha (mặc định TẮT): TWOCAPTCHA_FRC_ENABLED=true.
 * Ngày 2026-12-08 2Captcha trả ERROR_CAPTCHA_UNSOLVABLE cho mọi task v2 của csgoempire
 * (sitekey FCMNIML61BALKG6F) khi widget bị chặn.
 */
export function twoCaptchaFrcEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.TWOCAPTCHA_FRC_ENABLED === 'true';
}

/**
 * Chặn widget FriendlyCaptcha (*.frcapi.com) trong Chrome (mặc định KHÔNG chặn):
 * TRADING_EMPIRE_BLOCK_FRCAPI=true. 2Captcha khuyên chặn để token của họ dùng được;
 * không chặn thì widget tự giải song song với 2Captcha, bên nào xong trước dùng bên đó.
 */
export function frcapiBlocked(env: NodeJS.ProcessEnv = process.env) {
  return env.TRADING_EMPIRE_BLOCK_FRCAPI === 'true';
}

const frcInputSelector = 'input[name="frc_captcha_response"]';
// Token 2Captcha đã lấy cho từng trang: điền lại nếu widget ghi đè, không trả tiền giải lần hai.
const frcTokens = new WeakMap<Page, string>();

interface FrcState {
  frames: Locator;
  frameCount: number;
  values: (string | null)[];
}

// Tham số của iframe widget: sitekey cố định theo site; sess_id/comm_id/agent_id/ts đổi mỗi lần tải.
const frcWidgetParams = [
  'sitekey',
  'origin',
  'sess_id',
  'sess_c',
  'comm_id',
  'agent_id',
  'sdk_v',
  'v',
  'lang',
  'theme',
  'ts',
] as const;

function describeWidgetSrc(src: string) {
  try {
    const url = new URL(src);
    const params = frcWidgetParams
      .map((key) => [key, url.searchParams.get(key)] as const)
      .filter(([, value]) => value !== null)
      .map(([key, value]) => `${key}=${value}`);
    return `${url.host}${url.pathname} ${params.join(' ')}`;
  } catch {
    return `src không hợp lệ: ${src.slice(0, 200)}`;
  }
}

// Giá trị lỗi của widget có dạng ".ERROR.UNREACHABLE~<base64 JSON>": giải mã phần JSON để đọc được.
function decodeFrcStateDetail(value: string | null) {
  const encoded = value?.startsWith('.') ? value.split('~')[1] : undefined;
  if (!encoded) return undefined;
  try {
    return Buffer.from(encoded, 'base64').toString('utf8').slice(0, 500);
  } catch {
    return undefined;
  }
}

const frcWidgetLogged = new WeakMap<Page, string>();

// Mỗi lần trang tải một widget mới (sess_id mới): log toàn bộ tham số iframe + script FriendlyCaptcha.
async function logFriendlyCaptchaWidget(page: Page, frames: Locator) {
  try {
    const srcs = await frames.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('src') ?? ''),
    );
    const key = srcs.join('\n');
    if (frcWidgetLogged.get(page) === key) return;
    frcWidgetLogged.set(page, key);
    const scripts = await page
      .locator('script[src]')
      .evaluateAll((elements) =>
        elements
          .map((element) => (element as HTMLScriptElement).src)
          .filter((src) => /friendly|frcapi|frc-|captcha/i.test(src)),
      )
      .catch(() => [] as string[]);
    // Một dòng để `grep FriendlyCaptcha` không cắt mất phần sau.
    frcLogger.log(
      [
        `Widget mới trên ${page.url()}: ${srcs.length} iframe`,
        ...srcs.map((src, i) => `iframe[${i}] ${describeWidgetSrc(src)}`),
        `script: ${scripts.length ? scripts.join(' , ') : '(không thấy script riêng, có thể nằm trong bundle của trang)'}`,
      ].join(' | '),
    );
  } catch {
    // chỉ để chẩn đoán
  }
}

// Đọc trạng thái widget và log khi nó đổi. Chỉ để chẩn đoán: lỗi ở đây không làm hỏng đăng nhập.
async function inspectFriendlyCaptcha(
  page: Page,
): Promise<FrcState | undefined> {
  try {
    const frames = page.locator('iframe[src*="frcapi.com"]');
    const frameCount = await frames.count();
    const inputs = page.locator(frcInputSelector);
    const inputCount = await inputs.count();
    if (!frameCount && !inputCount) return undefined;
    if (frameCount) await logFriendlyCaptchaWidget(page, frames);
    const values: (string | null)[] = [];
    for (let i = 0; i < Math.min(inputCount, 5); i++)
      values.push(
        await inputs
          .nth(i)
          .inputValue({ timeout: 500 })
          .catch(() => null),
      );
    const state = `${frameCount} iframe, frc_captcha_response=[${values.map(describeFrcValue).join(', ')}]`;
    if (frcHiddenState.get(page) !== state) {
      frcHiddenState.set(page, state);
      const box = await frames
        .first()
        .boundingBox()
        .catch(() => null);
      const details = values
        .map(decodeFrcStateDetail)
        .filter((detail): detail is string => !!detail);
      frcLogger.warn(
        `Trạng thái captcha: ${state} ` +
          `(boundingBox=${box ? `${Math.round(box.width)}x${Math.round(box.height)}` : 'null'}, url=${page.url()})` +
          (details.length
            ? ` | chi tiết lỗi widget: ${details.join(' ; ')}`
            : ''),
      );
    }
    return { frames, frameCount, values };
  } catch {
    return undefined;
  }
}

/**
 * Chạy TRONG trình duyệt (truyền cho evaluateAll, không dùng biến ngoài).
 * Trang csgoempire (FriendlyCaptchaWidget trong bundle) KHÔNG đọc ô frc_captcha_response:
 * nó nghe `frc:widget.complete` trên phần tử widget và lấy `e.detail.response` làm token cho
 * getToken() lúc bấm Log In (HAR 2026-12-08: chỉ điền ô thì bấm Log In không gửi request nào).
 * SDK phát sự kiện đó lên chính phần tử widget, ô ẩn nằm bên trong nên phát từ ô và cho nổi lên.
 */
export function applyFriendlyCaptchaToken(
  elements: Element[],
  token: string,
): number {
  for (const element of elements) {
    (element as HTMLInputElement).value = token;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.dispatchEvent(
      new CustomEvent('frc:widget.complete', {
        bubbles: true,
        detail: { response: token, state: 'completed' },
      }),
    );
  }
  return elements.length;
}

// Ghi token vào ô ẩn và báo cho trang như thể widget vừa giải xong.
async function fillFriendlyCaptchaToken(page: Page, token: string) {
  return page
    .locator(frcInputSelector)
    .evaluateAll(applyFriendlyCaptchaToken, token);
}

// Sitekey quan sát được trên form đăng nhập csgoempire (samples/frc.html); dùng khi iframe
// không có (widget bị chặn trước khi tạo iframe). Đổi được bằng TRADING_EMPIRE_FRC_SITEKEY.
const EMPIRE_FRC_SITEKEY = 'FCMNIML61BALKG6F';

async function hiddenChallenge(state: FrcState) {
  if (state.frameCount) {
    try {
      const { origin, sitekey } = await extractFriendlyCaptchaChallenge(
        state.frames.first(),
      );
      return { origin, sitekey };
    } catch (error) {
      frcLogger.warn(
        `Không đọc được sitekey từ iframe captcha (${error instanceof Error ? error.message : String(error)}), dùng sitekey mặc định`,
      );
    }
  }
  return {
    origin: 'https://csgoempire.com',
    sitekey: process.env.TRADING_EMPIRE_FRC_SITEKEY || EMPIRE_FRC_SITEKEY,
  };
}

/**
 * FriendlyCaptcha v2 của csgoempire (thường chạy ẩn trong form đăng nhập).
 * Theo hướng dẫn 2Captcha, token chỉ dùng được khi widget KHÔNG chạy trên trang, nên
 * empire-session chặn mọi request tới *.frcapi.com; widget vì thế không tự giải được.
 * - Captcha hiển thị: giải ngay (như trước).
 * - Captcha ẩn: chỉ giải khi `solveHidden` (ngay trước khi bấm Log In), để không tốn tiền
 *   và thời gian ở các vòng chờ khác.
 * - Đã có token cho trang này: chỉ điền lại nếu widget ghi đè.
 */
export async function handleFriendlyCaptchaChallenge(
  page: Page,
  {
    solveHidden = false,
    signal,
  }: { solveHidden?: boolean; signal?: AbortSignal } = {},
) {
  const visible = await assertNoVerification(page);
  const state = await inspectFriendlyCaptcha(page);
  if (!visible && !state) return;
  // 2Captcha tắt: chỉ log trạng thái widget (ở trên), không gọi dịch vụ, để widget tự xử lý.
  if (!twoCaptchaFrcEnabled()) return;

  // Giá trị không bắt đầu bằng "." là token (của widget hoặc của mình): không làm gì thêm.
  const values = state?.values ?? [];
  if (values.some((v) => v && !v.startsWith('.'))) return;

  const cached = frcTokens.get(page);
  if (cached) {
    const filled = await fillFriendlyCaptchaToken(page, cached);
    frcLogger.warn(`Widget ghi đè token, đã điền lại vào ${filled} ô`);
    return;
  }

  // Chỉ giải khi widget đang ở trạng thái chưa xong (".UNACTIVATED", ".SOLVING", ".ERROR"...).
  if (!visible && !(solveHidden && values.some((v) => v?.startsWith('.'))))
    return;

  const challenge = visible ?? (await hiddenChallenge(state!));

  frcLogger.log(
    `Giải FriendlyCaptcha v2 ${visible ? 'hiển thị' : 'ẩn'} (origin=${challenge.origin}, sitekey=${challenge.sitekey}, ô hiện tại=[${values.map(describeFrcValue).join(', ')}]). Đang gửi 2Captcha...`,
  );

  const apiKey = process.env.TWOCAPTCHA_API_KEY;
  if (!apiKey) {
    frcLogger.error('Thiếu TWOCAPTCHA_API_KEY trong môi trường');
    throw new Error('TWOCAPTCHA_API_KEY is not set in environment variables');
  }

  const startedAt = Date.now();
  const blocked = frcapiBlocked();
  // Widget không bị chặn thì vẫn tự giải trong lúc chờ 2Captcha: xong trước thì dùng token của nó.
  const widgetSolved = blocked
    ? undefined
    : async () => {
        const now = await page
          .locator(frcInputSelector)
          .evaluateAll((elements) =>
            elements.map((element) => (element as HTMLInputElement).value),
          );
        return now.some((v) => v && !v.startsWith('.'));
      };
  let token: string | undefined;
  try {
    token = await solveFriendlyCaptchaV2WithRetry(
      apiKey,
      challenge.origin,
      challenge.sitekey,
      signal,
      widgetSolved,
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (signal?.aborted || blocked) {
      frcLogger.error(
        `2Captcha giải thất bại sau ${Date.now() - startedAt}ms: ${reason}`,
      );
      throw error;
    }
    // Widget vẫn chạy: lỗi 2Captcha không làm hỏng đăng nhập, để widget tiếp tục tự giải.
    frcLogger.error(
      `2Captcha giải thất bại sau ${Date.now() - startedAt}ms: ${reason}. Tiếp tục chờ widget tự giải`,
    );
    return;
  }
  if (!token) return;
  frcTokens.set(page, token);
  const filled = await fillFriendlyCaptchaToken(page, token);
  frcLogger.log(
    `2Captcha giải xong sau ${Date.now() - startedAt}ms (token ${token.length} ký tự), đã điền vào ${filled} ô frc_captcha_response`,
  );
}

export async function autoLogin(
  page: Page,
  credentials: EmpireCredentials,
  options: {
    sessionReceived: () => boolean;
    signal: AbortSignal;
    stage: (stage: EmpireLoginStage) => void;
    confirmationTimeoutMs?: number;
    onDiagnostic?: (diagnostic: EmpireLoginDiagnostic) => void;
  },
) {
  const deadline = Date.now() + 25_000;
  let opened = false;
  let selectedEmail = false;
  while (!options.sessionReceived()) {
    options.signal.throwIfAborted();
    if (page.isClosed()) throw new Error('CSGOEMPIRE_BROWSER_CLOSED');
    if (new URL(page.url()).origin !== 'https://csgoempire.com')
      throw new Error('CSGOEMPIRE_LOGIN_ORIGIN_INVALID');
    await handleFriendlyCaptchaChallenge(page, { signal: options.signal });
    const password = page
      .locator(process.env.TRADING_EMPIRE_PASSWORD_SELECTOR || visiblePassword)
      .first();
    if (await password.isVisible()) {
      const username = process.env.TRADING_EMPIRE_USERNAME_SELECTOR
        ? page.locator(process.env.TRADING_EMPIRE_USERNAME_SELECTOR).first()
        : page
            .getByRole('textbox', {
              name: /username|email|tài khoản|tên đăng nhập/i,
            })
            .or(page.locator(visibleUsername))
            .first();
      if (!(await username.isVisible()))
        throw new Error('CSGOEMPIRE_LOGIN_FORM_UNSUPPORTED');
      options.stage('signing_in');
      const network = observeLoginNetwork(
        page,
        options.onDiagnostic ?? (() => undefined),
      );
      try {
        await username.fill('');
        await username.pressSequentially(credentials.username, { delay: 70 });
        await password.fill('');
        await password.pressSequentially(credentials.password, { delay: 70 });
        // Đọc lại ô đã gõ (chỉ so khớp, không ghi nội dung ra đâu): chữ gõ nhầm sang ô khác / không
        // ăn vào ô thì form thiếu dữ liệu và nút Log In sẽ bị khóa — báo đúng ô nào.
        for (const [field, locator, expected, label] of [
          ['email', username, credentials.username.trim(), 'Ô email'],
          ['password', password, credentials.password, 'Ô mật khẩu'],
        ] as const) {
          let actual: string | null;
          try {
            actual = await locator.inputValue({ timeout: 2_000 });
          } catch {
            actual = null; // không đọc được (không phải ô nhập chuẩn): không kết luận
          }
          if (actual === null) continue;
          if ((field === 'email' ? actual.trim() : actual) !== expected) {
            options.onDiagnostic?.({
              step: 'login',
              cause: `${label} không nhận đúng nội dung đã gõ (đang có ${actual.length} ký tự, cần ${expected.length}). Có thể chữ đã gõ vào ô khác trên trang.`,
            });
            throw new Error(`CSGOEMPIRE_LOGIN_TYPING_FAILED: ${field}`);
          }
        }
        // Đã gõ xong: giải captcha (kể cả loại ẩn) trước khi bấm Log In.
        await handleFriendlyCaptchaChallenge(page, {
          solveHidden: true,
          signal: options.signal,
        });
        network.assertHealthy();
        options.signal.throwIfAborted();
        if (new URL(page.url()).origin !== 'https://csgoempire.com')
          throw new Error('CSGOEMPIRE_LOGIN_ORIGIN_INVALID');
        const custom = process.env.TRADING_EMPIRE_SUBMIT_SELECTOR;
        // Verified on the live email/password modal. Its generated input IDs
        // change between visits, but this submit button has a stable ID.
        const emailSubmit = page.locator('#auth-login-submit:visible');
        const form = page.locator('form').filter({ has: password });
        const submit = custom
          ? page.locator(custom).first()
          : (await emailSubmit.count()) === 1
            ? emailSubmit
            : (await form.count()) === 1
              ? form.getByRole('button', { name: loginName }).first()
              : page
                  .getByRole('dialog')
                  .getByRole('button', { name: loginName })
                  .first();
        // Nút bị khóa (trang chờ xác minh kiểu Turnstile/CAPTCHA, hoặc form chưa hợp lệ): báo rõ
        // thay vì để click chờ hết giờ với lỗi chung chung.
        const enabledBy = Date.now() + 10_000;
        for (;;) {
          let enabled: boolean;
          try {
            enabled = await submit.isEnabled({ timeout: 1_000 });
          } catch {
            break; // không đọc được trạng thái: để click tự báo lỗi
          }
          if (enabled) break;
          await handleFriendlyCaptchaChallenge(page, {
            signal: options.signal,
          });
          if (Date.now() >= enabledBy)
            throw new Error('CSGOEMPIRE_LOGIN_SUBMIT_DISABLED');
          await page.waitForTimeout(250);
        }
        // Điền lại token nếu widget vừa ghi đè (rẻ: không gọi 2Captcha lần hai).
        await handleFriendlyCaptchaChallenge(page, { signal: options.signal });
        await submit.click({ timeout: 10_000 });
        // Give the submitted form its own budget. Navigation and typing must not
        // consume the time allowed for the site's authentication response.
        const confirmedBy =
          Date.now() + (options.confirmationTimeoutMs ?? 90_000);
        while (!options.sessionReceived()) {
          options.signal.throwIfAborted();
          if (page.isClosed()) throw new Error('CSGOEMPIRE_BROWSER_CLOSED');
          if (new URL(page.url()).origin !== 'https://csgoempire.com')
            throw new Error('CSGOEMPIRE_LOGIN_ORIGIN_INVALID');
          await handleFriendlyCaptchaChallenge(page, {
            signal: options.signal,
          });
          network.assertHealthy();
          if (
            !(await password.isVisible()) &&
            !(await page
              .getByRole('button', { name: loginName })
              .first()
              .isVisible())
          ) {
            options.stage('obtaining_session');
            await page.goto('https://csgoempire.com/match-betting', {
              waitUntil: 'domcontentloaded',
              timeout: 30_000,
            });
            return;
          }
          if (Date.now() >= confirmedBy)
            throw new Error('CSGOEMPIRE_LOGIN_NOT_CONFIRMED');
          await page.waitForTimeout(250);
        }
        options.stage('obtaining_session');
        return;
      } finally {
        network.close();
      }
    }
    if (!opened) {
      const open = process.env.TRADING_EMPIRE_OPEN_SELECTOR
        ? page.locator(process.env.TRADING_EMPIRE_OPEN_SELECTOR).first()
        : page.getByRole('button', { name: loginName }).first();
      if (await open.isVisible()) {
        await open.click({ timeout: 10_000 });
        opened = true;
      }
    } else if (!selectedEmail) {
      const email = page
        .getByRole('button', {
          name: /^(?:(?:continue|log\s*in|sign\s*in) with )?email$/i,
        })
        .first();
      if (await email.isVisible()) {
        await email.click({ timeout: 10_000 });
        selectedEmail = true;
      }
    }
    if (Date.now() >= deadline)
      throw new Error('CSGOEMPIRE_LOGIN_FORM_UNSUPPORTED');
    await page.waitForTimeout(250);
  }
}
