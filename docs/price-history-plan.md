# Kế hoạch: lưu lịch sử giá Polymarket cho ML (CHƯA LÀM)

Trạng thái: hoãn lại, quay lại sau. Ghi ngày 2026-12-07.

## Vì sao

- Market Polymarket đóng là mất dữ liệu diễn biến giá; ML không có gì để học.
- Trận **hủy / hoãn**: csgoempire hoàn tiền, Polymarket trả **0,5$/share** (`trade_settlements.winner = 'void'`,
  `polyPrice = 0.5`). Mua chân Polymarket ở giá `p` thì mất `1 − 0,5/p` của chân đó
  (p=0,6 → −17%, p=0,7 → −29%, p=0,8 → −38%); mua dưới 0,5 thì lời. Đó là lý do ngưỡng On click
  (`oneClickMinPrice`, mặc định 0,5) có tác dụng.
- Muốn: ghi lại thông số mỗi market (kể cả kèo KHÔNG vào) để sau này ML quyết định có nên theo market đó không.

## Hiện có

- `trade_attempts.detail`: ảnh sổ lệnh lúc vào lệnh (bestAsk, levels, bookAt) — chỉ kèo đã vào, một thời điểm.
- `trade_settlements`: kết quả (won / lost / void) — chỉ kèo đã vào.
- `arbitrage_signals`: tín hiệu, nhưng bị xóa theo `SIGNAL_HISTORY_RETENTION_DAYS`.
- Không có chuỗi giá theo thời gian.

## Thiết kế (rẻ — không phình Postgres / Supabase)

Ghi mỗi phút vào Postgres ≈ 1 triệu dòng / 150–250 MB mỗi tháng → KHÔNG làm vậy.

1. **Postgres: một dòng mỗi market** (`market_observations`, không retention):
   token id, condition/market id, đội, giải, giờ đấu dự kiến, giá + odds csgoempire + spread + độ sâu lúc có tín
   hiệu đầu tiên, có vào lệnh không (attempt id), lúc market đóng, kết quả (won / lost / void / postponed),
   cờ "nghi hủy" (giá hai bên cùng kéo về 0,5 sau giờ đấu). ~200 dòng/ngày.
2. **Chuỗi giá: lấy từ API lịch sử giá công khai của Polymarket (CLOB `prices-history` theo token) khi market
   đóng**, lưu thành file JSON gzip (vài KB/market) — ổ đĩa VPS, Supabase Storage hoặc Cloudflare R2 — không
   lưu thành dòng DB. Có thể lấy bù cho market cũ.
   - TRƯỚC KHI CODE: kiểm tra API còn trả dữ liệu cho market đã đóng không, độ chi tiết (fidelity) bao nhiêu.
   - API chỉ có giá, không có độ sâu sổ lệnh theo thời gian; độ sâu chỉ có ở ảnh lúc tín hiệu (mục 1).
3. **Gắn nhãn + xuất**: khi market đóng ghi kết quả; nút xuất CSV / Parquet để train ngoài app.
4. **Sau khi có vài tuần dữ liệu — chặn rủi ro hủy trận (chưa cần ML)**: tỉ lệ hủy thực tế theo giải →
   trừ `P(hủy) × chân Polymarket × (1 − 0,5/p)` khỏi lãi kỳ vọng trước khi vào lệnh.

## Đặc trưng gợi ý cho ML

Giá lúc tín hiệu, độ dốc giá X phút trước, spread, độ sâu, thời gian tới giờ đấu, giải / hạng giải, chênh odds
csgoempire, khối lượng. Nhãn: kết quả cuối, hủy / hoãn.
