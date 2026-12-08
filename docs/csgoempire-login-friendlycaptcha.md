# csgoempire: đăng nhập tự động bị FriendlyCaptcha chặn (2026-12-08)

Ghi lại sự cố, những gì đã thử, nguyên nhân gốc rễ và cách sửa đã chạy được, để người sau không phải dò lại từ đầu.

Code liên quan:
- `src/shared/infrastructure/trading/empire-auto-login.ts`: giải captcha, điền token, đăng nhập
- `src/shared/infrastructure/trading/empire-session.ts`: mở Chrome, chặn frcapi (tuỳ chọn), ghi HAR
- `src/shared/infrastructure/trading/har-recorder.ts`: ghi HAR

Tài liệu API 2Captcha: `docs/friendly-captcha.md`.

## 1. Triệu chứng

Trên VPS, Chrome headless tự đăng nhập csgoempire. Bot gõ tài khoản và mật khẩu, bấm Log In, nhưng không bao giờ vào được. Lỗi luôn là `CSGOEMPIRE_LOGIN_NOT_CONFIRMED` ở bước `login`.

Form đăng nhập có một widget **FriendlyCaptcha v2** chạy ẩn:
- Script và iframe đều tải từ `global.frcapi.com/api/v2/captcha/...`.
- Token nằm ở ô `frc_captcha_response`.
- Giá trị của ô cho biết trạng thái của widget:
  - `.UNACTIVATED`, `.UNCONNECTED`, `.SOLVING`: chưa xong.
  - `.ERROR.UNREACHABLE~<base64 JSON>`: không kết nối được frcapi.
  - Một chuỗi dài vài nghìn ký tự: token thật.

## 2. Nguyên nhân gốc rễ

Có ba vấn đề chồng lên nhau. Phải sửa cả ba mới đăng nhập được.

### 2.1 Widget trên VPS không bao giờ tự giải xong

Response của frcapi trong HAR cho thấy:
- `activate`: `cost` 17000000000, mode `noninteractive`.
- `quote`: `cost` khoảng 8.45e9.

Với mức PoW này, widget chạy mãi ở `.SOLVING` mà không ra token. Giả thuyết là frcapi chấm độ khó dựa trên IP datacenter của VPS Hostinger và dấu vết của Chrome tự động hoá. Giả thuyết này chưa được kiểm chứng.

### 2.2 Site không đọc giá trị của ô input

Đây là lý do quan trọng nhất và khó thấy nhất.

Ban đầu ta điền token từ 2Captcha vào `input[name=frc_captcha_response]`, theo đúng hướng dẫn của 2Captcha. Nhưng bundle của csgoempire (`index-*.js`, component `FriendlyCaptchaWidget`) làm như sau:
- Tạo widget bằng `createWidget({ sitekey: 'FCMNIML61BALKG6F', startMode: 'focus', formFieldName: 'frc_captcha_response' })`.
- Nghe event **`frc:widget.complete`** trên phần tử widget và lấy token từ `e.detail.response`.
- `getToken()` khi submit đọc token từ store đó, **không đọc ô input**.

Hệ quả: dù ô đã có token 6357 ký tự (log `frc_captcha_response=[token 6357 ký tự]` lúc 10:13), site vẫn coi như chưa có captcha và đăng nhập không được xác nhận.

### 2.3 2Captcha giải FriendlyCaptcha v2 rất thất thường

Với `FriendlyCaptchaTaskProxyless` + `version: 'v2'`:
- Phần lớn task trả `ERROR_CAPTCHA_UNSOLVABLE` sau khoảng 165–260 giây.
- Ngày 2026-12-08 trước khi có retry, khoảng **1 trên 8 task** thành công.
- Giá mỗi task khoảng $0.00145.

Thử một task rồi bỏ cuộc thì gần như luôn thất bại.

**Lý do thật (support 2Captcha trả lời ticket ngày 2026-12-08):** task v2 thiếu `moduleScript` và `nomoduleScript`. Theo họ, có hai trường này thì phần lớn task giải được; không có thì phần lớn trả UNSOLVABLE. Task UNSOLVABLE không bị tính tiền. Với csgoempire (SDK 0.1.32), hai link đó là:

- `moduleScript`: `https://cdn.jsdelivr.net/npm/@friendlycaptcha/sdk@0.1.32/site.min.js`
- `nomoduleScript`: `https://cdn.jsdelivr.net/npm/@friendlycaptcha/sdk@0.1.32/site.compat.min.js`

Nhánh `frc-module-script` gửi hai trường này kèm task proxyless (bỏ proxy), có thể ghi đè bằng `TWOCAPTCHA_FRC_MODULE_SCRIPT` / `TWOCAPTCHA_FRC_NOMODULE_SCRIPT`. Nếu site nâng SDK (xem `sdk_v` trong log `Widget mới …`), hãy đổi số phiên bản trong link cho khớp.

## 3. Những hướng đã thử và kết quả

| Đã thử | Kết quả | Ghi chú |
|---|---|---|
| Log trạng thái widget bằng `console.log` trong `page.evaluate` | Không thấy log | Code đó chạy trong trình duyệt, không phải Node. Đã chuyển sang `Logger` của Nest, mỗi log một dòng để `journalctl \| grep` không bị cắt |
| `page.evaluate` không `await` | Node crash vì unhandled rejection | Phải `await` mọi promise. ESLint `@typescript-eslint/no-floating-promises` bắt được lỗi này |
| Chặn mọi request tới `*.frcapi.com` theo cảnh báo của 2Captcha ("widget phải không được tải") | Widget chuyển sang `.ERROR.UNREACHABLE` mà 2Captcha vẫn UNSOLVABLE | Giờ là tuỳ chọn `TRADING_EMPIRE_BLOCK_FRCAPI=true`, **mặc định tắt** |
| Nghi sitekey đổi theo từng lần tải trang | Sai | Sitekey `FCMNIML61BALKG6F` được viết cứng trong bundle. Chỉ `sess_id`, `comm_id`, `agent_id`, `ts` thay đổi |
| Tăng thời gian chờ 2Captcha lên 8 phút | Không đủ | Task UNSOLVABLE trước khi hết thời gian |
| Chạy widget và 2Captcha song song, bên nào có token trước thì dùng | Widget không bao giờ thắng (xem 2.1) | Vẫn giữ: nếu IP tốt hơn thì widget có thể tự giải |
| Ghi HAR mỗi lần mở trang | **Tìm ra nguyên nhân 2.1 và 2.2** | `TRADING_EMPIRE_HAR=true` |
| Gửi ticket hỏi 2Captcha | Chưa có kết quả hữu ích | |

## 4. Cách sửa đã thành công

Theo thứ tự commit:

1. **`c5cccd0`: phát event `frc:widget.complete`** (`applyFriendlyCaptchaToken`). Khi có token, ngoài việc đặt `value` cho ô và phát `input`/`change`, code phát thêm:
   ```ts
   new CustomEvent('frc:widget.complete', {
     bubbles: true,
     detail: { response: token, state: 'completed' },
   })
   ```
   Event này được phát trên ô `frc_captcha_response` và nổi bọt lên phần tử widget, nơi site đang nghe. Đây là thay đổi quyết định.

2. **`2be1315`: tạo task mới khi gặp UNSOLVABLE.** Lặp tới khi có token, hoặc widget tự giải xong, hoặc hết giới hạn:
   - `TWOCAPTCHA_FRC_MAX_ATTEMPTS`: mặc định 6 task.
   - `TWOCAPTCHA_FRC_BUDGET_MS`: mặc định 900000 (15 phút).
   - Lỗi khác như hết tiền hay sai key thì dừng ngay.

3. **`dac1abb`: proxy cho worker 2Captcha** (tuỳ chọn, xem mục 6).

**Lần đầu đăng nhập thành công: 2026-12-08 lúc 11:00 (giờ VPS), chạy code `2be1315`, chưa dùng proxy.**

```
10:52:08 Giải FriendlyCaptcha v2 ẩn (sitekey=FCMNIML61BALKG6F, ô hiện tại=[.SOLVING])
10:52:08 2Captcha nhận task 84640668632
10:57:27 2Captcha lần 1/6 không giải được, tạo task mới
10:57:28 2Captcha nhận task 84640700848
11:00:31 2Captcha giải xong sau 502725ms (token 6385 ký tự)
```

HAR `empire-1-2026-12-08T10-51-54-476Z.har` ghi nhận `POST /api/v2/auth/login` trả **200**. Sau khi redeploy, lúc 11:10 phiên được dùng lại từ profile Chrome mà không cần giải captcha lần nữa.

## 5. Biến môi trường (`/opt/arb-ops/.env`)

| Biến | Giá trị trên VPS | Ý nghĩa |
|---|---|---|
| `TWOCAPTCHA_API_KEY` | (bí mật) | Key 2Captcha |
| `TWOCAPTCHA_FRC_ENABLED` | `true` | Bật giải FriendlyCaptcha bằng 2Captcha. Mặc định tắt |
| `TWOCAPTCHA_FRC_MAX_ATTEMPTS` | (mặc định 6) | Số task tối đa khi gặp UNSOLVABLE |
| `TWOCAPTCHA_FRC_BUDGET_MS` | (mặc định 900000) | Tổng thời gian cho mọi task. Mỗi task tối đa 8 phút |
| `TWOCAPTCHA_FRC_PROXY` | `http://login:pass@ap.proxy.2captcha.com:2334` | Proxy cho worker 2Captcha. Bỏ trống thì dùng `FriendlyCaptchaTaskProxyless` |
| `TRADING_EMPIRE_BLOCK_FRCAPI` | (không đặt) | `true` thì chặn frcapi trong Chrome. **Không nên bật**, chỉ để thử nghiệm |
| `TRADING_EMPIRE_HAR` | `true` | Ghi HAR mỗi lần mở trang vào `/opt/arb-ops/.trading/har` (giữ 20 file gần nhất) |

HAR có chứa JWT phiên đăng nhập, dù cookie và header auth đã bị che. File được lưu với quyền 600. **Không gửi HAR ra ngoài.**

## 6. Proxy (dac1abb)

- Proxy residential của 2Captcha, region Malaysia, sticky session 20 phút.
- Khi đặt `TWOCAPTCHA_FRC_PROXY`, task chuyển sang `FriendlyCaptchaTask` kèm proxy. Phần `-session-<id>` trong login được thay bằng một id ngẫu nhiên cho mỗi task, nên mỗi lần thử lại dùng IP khác.
- Log chỉ ghi host, port và session, không ghi login hay mật khẩu.
- **Bẫy đã gặp:** login nhà cung cấp tạo sẵn có `-asn-AS132688`. Với ASN đó, proxy trả `200 Connection established` nhưng đóng tunnel ngay (curl exit 35). Bỏ phần `-asn-...` thì chạy bình thường. Lúc thử, IP ra là residential ở Kuching (AS9534).
- Băng thông: một task FriendlyCaptcha qua proxy chỉ tốn vài chục KB, vì worker chỉ tải phần frcapi. Proxy cho cả Chrome thì mỗi lần đăng nhập tải khoảng 5.6 MB nội dung (csgoempire 3.3 MB, Google Tag Manager 2.1 MB), trước khi tính cache.
- **Chưa đánh giá được:** tính tới lúc viết, chưa có lần giải captcha nào chạy qua proxy (lần thành công lúc 11:00 chưa dùng proxy). 0.03 MB thấy trên dashboard nhà cung cấp nhiều khả năng đến từ mấy lệnh curl thử proxy. Lần cần giải captcha tiếp theo, kiểm tra log `2Captcha task … dùng proxy …` và so tỉ lệ UNSOLVABLE với trước.

## 7. Cách điều tra khi lỗi lại

```bash
# log captcha và đăng nhập
journalctl -u arb-backend --since "-1h" -o short-iso --no-pager \
  | sed 's/\x1b\[[0-9;]*m//g' | grep -E 'FriendlyCaptcha|EmpireSession|HarRecorder'

# HAR mới nhất
ls -t /opt/arb-ops/.trading/har/*.har | head
```

Những thứ cần xem trong HAR:
- `global.frcapi.com/api/v2/captcha/activate` và `quote`: giá trị `cost`, để biết độ khó.
- `POST csgoempire.com/api/v2/auth/login`: status code.
- Log `Trạng thái captcha:` có thêm `chi tiết lỗi widget: {...}` khi ô ở dạng `.ERROR…~base64`.

Dấu hiệu theo từng trường hợp:
- **Ô có token mà vẫn `LOGIN_NOT_CONFIRMED`:** kiểm tra xem bundle mới của site còn nghe `frc:widget.complete` không (tìm `frc:widget.complete` và `FriendlyCaptchaWidget` trong `index-*.js`).
- **Liên tục UNSOLVABLE hết 6 lần:** thử tăng số lần, đổi region proxy, hoặc kiểm tra số dư 2Captcha.

## 8. Việc còn mở

- Sau khi đăng nhập, `CSGOEMPIRE_BALANCE_READ_FAILED: metadata … HTTP 429` lặp lại (11:10–11:12). Đây là rate limit của site, chưa điều tra.
- Proxy cho chính Chrome (để widget tự giải, bỏ được 2Captcha) chưa làm. Cần đo trước xem IP residential có hạ được `cost` không.
- Log `Widget ghi đè token, đã điền lại vào 0 ô` xuất hiện ngay sau khi đăng nhập xong, vì form đã biến mất. Log này vô hại nhưng gây nhiễu.

## Phụ lục: hạ tầng làm cùng đợt

- VPS Hostinger (Ubuntu, `/opt/arb-ops`, user `arbops`, unit `arb-backend` / `arb-task-runner`). API công khai qua Caddy tại `api.dehieu.tech`; `dehieu-api.duckdns.org` chỉ dùng cho SSH và noVNC.
- `pnpm` nằm ở `/home/arbops/.local/share/pnpm/bin`, không có trong PATH của `sudo -iu arbops`.
- Đã gỡ Squid khỏi VPS vì repo không còn dùng.
- Redeploy: `deploy\redeploy.ps1` (Windows), gọi `deploy/redeploy.sh` trên VPS. Script build, migrate, restart rồi chờ `/health`, và rollback nếu build lỗi. Xem `deploy/README.md` mục 10. Phải push trước khi chạy, vì script từ chối khi còn commit chưa push.
