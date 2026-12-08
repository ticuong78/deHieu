import { Logger } from '@nestjs/common';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Page, Request } from 'playwright';

/**
 * Ghi HAR (HTTP Archive 1.2) của một lần mở csgoempire để phân tích (mở bằng Chrome DevTools >
 * Network > Import HAR, hoặc https://toolbox.googleapps.com/apps/har_analyzer/).
 *
 * Chrome được mở bằng Selenium rồi Playwright nối qua CDP, nên không dùng được `recordHar`
 * của Playwright (chỉ có khi Playwright tự tạo context): file được dựng từ sự kiện mạng của trang
 * (gồm cả iframe khác origin như frcapi.com).
 *
 * Bật: TRADING_EMPIRE_HAR=true. Thư mục: TRADING_EMPIRE_HAR_DIR (mặc định .trading/har), giữ
 * TRADING_EMPIRE_HAR_KEEP file mới nhất (mặc định 20). Mặc định che Cookie/Set-Cookie/
 * Authorization và tài khoản/mật khẩu đã gõ; TRADING_EMPIRE_HAR_SECRETS=true để giữ nguyên.
 * File vẫn có thể chứa JWT/phiên trong nội dung phản hồi: không gửi file ra ngoài.
 */
export function harEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.TRADING_EMPIRE_HAR === 'true';
}

const logger = new Logger('HarRecorder');
// Bundle chính của csgoempire ~2,1 MB: để đủ chỗ cho JS của trang.
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const SENSITIVE_HEADERS = new Set([
  'cookie',
  'set-cookie',
  'authorization',
  'proxy-authorization',
]);
const TEXT_MIME = /json|text|javascript|xml|html|x-www-form-urlencoded/i;

interface HarHeader {
  name: string;
  value: string;
}

interface HarEntry {
  startedDateTime: string;
  time: number;
  request: Record<string, unknown>;
  response: Record<string, unknown>;
  cache: Record<string, never>;
  timings: Record<string, number>;
  _resourceType: string;
  _frameUrl?: string;
  _failureText?: string;
}

export interface HarRecording {
  /** Ghi file, trả về đường dẫn. Gọi một lần, trước khi đóng trang/context. */
  save(label: string): Promise<string | undefined>;
}

export function startHarRecording(
  page: Page,
  options: {
    /** Chuỗi bí mật (tài khoản, mật khẩu) cần che trong nội dung request/response. */
    secrets?: (string | undefined)[];
    env?: NodeJS.ProcessEnv;
  } = {},
): HarRecording {
  const env = options.env ?? process.env;
  const keepSecrets = env.TRADING_EMPIRE_HAR_SECRETS === 'true';
  const secrets = keepSecrets
    ? []
    : (options.secrets ?? [])
        .filter((s): s is string => !!s && s.length >= 3)
        .flatMap((s) => [
          s,
          JSON.stringify(s).slice(1, -1),
          encodeURIComponent(s),
        ]);
  const redact = (text: string) =>
    secrets.reduce((out, secret) => out.split(secret).join('[REDACTED]'), text);
  const headers = (all: Record<string, string>): HarHeader[] =>
    Object.entries(all).map(([name, value]) => ({
      name,
      value:
        !keepSecrets && SENSITIVE_HEADERS.has(name.toLowerCase())
          ? '[REDACTED]'
          : value,
    }));

  const started = Date.now();
  const entries: HarEntry[] = [];
  const pending = new Set<Promise<void>>();

  const record = async (request: Request, failureText?: string) => {
    const timing = request.timing();
    const url = new URL(request.url());
    const response = failureText ? null : await request.response();
    const postData = request.postData();
    let frameUrl: string | undefined;
    try {
      frameUrl = request.frame().url();
    } catch {
      frameUrl = undefined; // request của worker không có frame
    }
    let content: Record<string, unknown> = { size: 0, mimeType: '' };
    let responseHeaders: HarHeader[] = [];
    if (response) {
      const all = await response.allHeaders().catch(() => ({}));
      responseHeaders = headers(all);
      const mimeType =
        (all as Record<string, string>)['content-type'] ?? 'x-unknown';
      content = { size: -1, mimeType };
      const body = await response.body().catch(() => null);
      if (body) {
        content.size = body.length;
        if (body.length > MAX_BODY_BYTES)
          content.comment = 'bỏ nội dung: quá 8 MB';
        else if (TEXT_MIME.test(mimeType))
          content.text = redact(body.toString('utf8'));
        else {
          content.text = body.toString('base64');
          content.encoding = 'base64';
        }
      }
    }
    const startTime = timing.startTime > 0 ? timing.startTime : Date.now();
    const span = (from: number, to: number) =>
      from >= 0 && to >= 0 && to >= from ? to - from : -1;
    entries.push({
      startedDateTime: new Date(startTime).toISOString(),
      time: timing.responseEnd >= 0 ? timing.responseEnd : -1,
      request: {
        method: request.method(),
        url: request.url(),
        httpVersion: 'HTTP/1.1',
        headers: headers(
          await request.allHeaders().catch(() => request.headers()),
        ),
        queryString: [...url.searchParams].map(([name, value]) => ({
          name,
          value,
        })),
        cookies: [],
        headersSize: -1,
        bodySize: postData?.length ?? 0,
        ...(postData
          ? {
              postData: {
                mimeType: request.headers()['content-type'] ?? '',
                text: redact(postData),
              },
            }
          : {}),
      },
      response: {
        status: response?.status() ?? 0,
        statusText: response?.statusText() ?? failureText ?? '',
        httpVersion: 'HTTP/1.1',
        headers: responseHeaders,
        cookies: [],
        content,
        redirectURL: '',
        headersSize: -1,
        bodySize: -1,
      },
      cache: {},
      timings: {
        blocked: -1,
        dns: span(timing.domainLookupStart, timing.domainLookupEnd),
        connect: span(timing.connectStart, timing.connectEnd),
        ssl: span(timing.secureConnectionStart, timing.connectEnd),
        send: 0,
        wait: span(timing.requestStart, timing.responseStart),
        receive: span(timing.responseStart, timing.responseEnd),
      },
      _resourceType: request.resourceType(),
      ...(frameUrl ? { _frameUrl: frameUrl } : {}),
      ...(failureText ? { _failureText: failureText } : {}),
    });
  };

  const track = (request: Request, failureText?: string) => {
    const job = record(request, failureText).catch(() => undefined);
    pending.add(job);
    void job.finally(() => pending.delete(job));
  };
  const onFinished = (request: Request) => track(request);
  const onFailed = (request: Request) =>
    track(request, request.failure()?.errorText ?? 'failed');
  page.on('requestfinished', onFinished);
  page.on('requestfailed', onFailed);

  let saved = false;
  return {
    async save(label) {
      if (saved) return undefined;
      saved = true;
      page.off('requestfinished', onFinished);
      page.off('requestfailed', onFailed);
      try {
        return await write(label);
      } catch (error) {
        // Chỉ để phân tích: lỗi ghi file không được làm hỏng đăng nhập.
        logger.warn(
          `Không lưu được HAR: ${error instanceof Error ? error.message : String(error)}`,
        );
        return undefined;
      }
    },
  };

  async function write(label: string) {
    await Promise.allSettled([...pending]);
    const dir = resolve(env.TRADING_EMPIRE_HAR_DIR ?? '.trading/har');
    await mkdir(dir, { recursive: true });
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_');
    const path = resolve(
      dir,
      `${safeLabel}-${new Date(started).toISOString().replace(/[:.]/g, '-')}.har`,
    );
    entries.sort((a, b) => a.startedDateTime.localeCompare(b.startedDateTime));
    const har = {
      log: {
        version: '1.2',
        creator: { name: 'arb-ops har-recorder', version: '1' },
        pages: [],
        entries,
      },
    };
    await writeFile(path, JSON.stringify(har), { mode: 0o600 });
    await pruneOldHars(dir, Number(env.TRADING_EMPIRE_HAR_KEEP ?? 20));
    logger.log(
      `Đã lưu HAR ${path} (${entries.length} request, ${Math.round((Date.now() - started) / 1000)}s)`,
    );
    return path;
  }
}

async function pruneOldHars(dir: string, keep: number) {
  if (!Number.isInteger(keep) || keep < 1) return;
  const files = await Promise.all(
    (await readdir(dir))
      .filter((name) => name.endsWith('.har'))
      .map(async (name) => ({
        path: resolve(dir, name),
        mtime: (await stat(resolve(dir, name))).mtimeMs,
      })),
  );
  files.sort((a, b) => b.mtime - a.mtime);
  await Promise.all(files.slice(keep).map((file) => rm(file.path)));
}
