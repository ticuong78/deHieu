// PAC cho Microsoft Edge: chỉ polymarket.com (và tên miền con) đi qua Squid TLS trên VPS.
// Mọi trang khác kết nối trực tiếp. Sửa xong: khởi động lại Edge (server đọc lại file mỗi lần Edge xin).
function FindProxyForURL(url, host) {
  host = host.toLowerCase();
  if (host === "polymarket.com" || dnsDomainIs(host, ".polymarket.com")) {
    return "HTTPS api.dehieu.tech:3129";
  }
  return "DIRECT";
}
