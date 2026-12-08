#!/usr/bin/env bash
# Redeploy backend trên VPS: lấy code mới từ GitHub, cài gói, build, migrate, khởi động lại service.
#   Từ Windows:   powershell -ExecutionPolicy Bypass -File deploy\redeploy.ps1
#   Trên VPS:     sudo bash /opt/arb-ops/deploy/redeploy.sh [--force] [--skip-migrate]
# --force         build và khởi động lại kể cả khi VPS đã ở commit mới nhất
# --skip-migrate  bỏ qua pnpm db:migrate
# Build lỗi: tự quay về commit cũ, build lại và chạy lại service. Migrate lỗi: để service dừng (README mục 10).
set -euo pipefail

APP_DIR=/opt/arb-ops
APP_USER=arbops
BRANCH=master
HEALTH_URL=http://127.0.0.1:3000/health

FORCE=0
SKIP_MIGRATE=0
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    --skip-migrate) SKIP_MIGRATE=1 ;;
    *) echo "Tham so khong hop le: $arg" >&2; exit 2 ;;
  esac
done

[[ $EUID -eq 0 ]] || { echo "Can chay bang root (sudo)." >&2; exit 1; }

step() { printf '\n==> %s\n' "$*"; }

# Chạy lệnh bằng user ứng dụng trong thư mục repo, có pnpm trong PATH.
as_app() {
  sudo -u "$APP_USER" -H bash -c "set -euo pipefail
    export PNPM_HOME=/home/$APP_USER/.local/share/pnpm
    export PATH=\$PNPM_HOME/bin:\$PATH
    cd $APP_DIR
    $1"
}

# Chạy lệnh dài, chỉ in dòng cuối khi thành công và 40 dòng cuối khi lỗi.
run_quiet() {
  local log rc=0
  log=$(mktemp)
  as_app "$1" >"$log" 2>&1 || rc=$?
  if [[ $rc -eq 0 ]]; then
    sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$log" | grep -v '^\s*$' | tail -n 1
  else
    tail -n 40 "$log"
  fi
  rm -f "$log"
  return $rc
}

SERVICES=(arb-backend)
if systemctl is-enabled --quiet arb-task-runner 2>/dev/null; then
  SERVICES+=(arb-task-runner)
fi

start_services() {
  systemctl start "${SERVICES[@]}"
}

wait_healthy() {
  for _ in $(seq 1 45); do
    if curl -fsS -o /dev/null "$HEALTH_URL" 2>/dev/null; then
      curl -sS "$HEALTH_URL"; echo
      return 0
    fi
    sleep 2
  done
  return 1
}

step "Kiem tra code tren VPS"
if [[ -n "$(as_app 'git status --porcelain --untracked-files=no')" ]]; then
  echo "Repo tren VPS co thay doi chua commit, dung lai de khong ghi de:" >&2
  as_app 'git status --short --untracked-files=no' >&2
  exit 1
fi
OLD=$(as_app 'git rev-parse HEAD')
as_app "git fetch -q origin $BRANCH"
NEW=$(as_app "git rev-parse origin/$BRANCH")

if [[ "$OLD" == "$NEW" ]]; then
  echo "VPS da o ban moi nhat: $(as_app 'git log --oneline -1')"
  if [[ $FORCE -eq 0 ]]; then
    echo "Khong co gi de deploy. Dung --force neu van muon build va khoi dong lai."
    exit 0
  fi
else
  echo "Commit moi (${OLD:0:7} -> ${NEW:0:7}):"
  as_app "git log --oneline $OLD..$NEW"
  as_app "git merge --ff-only -q origin/$BRANCH"
fi

rollback() {
  echo "!! $1 that bai. Quay ve ${OLD:0:7} va chay lai ban cu." >&2
  as_app "git reset -q --hard $OLD"
  run_quiet 'pnpm install --frozen-lockfile' && run_quiet 'pnpm build' || {
    echo "!! Build lai ban cu cung that bai; service dang dung. Xem log o tren." >&2
    exit 1
  }
  start_services
  wait_healthy || echo "!! Ban cu chua healthy, xem: journalctl -u arb-backend -n 100" >&2
  exit 1
}

step "Cai goi (pnpm install)"
run_quiet 'pnpm install --frozen-lockfile' || rollback "pnpm install"

step "Dung service: ${SERVICES[*]}"
systemctl stop "${SERVICES[@]}"

step "Build (pnpm build)"
run_quiet 'pnpm build' || rollback "pnpm build"

if [[ $SKIP_MIGRATE -eq 0 ]]; then
  step "Migration (pnpm db:migrate)"
  if ! run_quiet 'pnpm db:migrate'; then
    echo "!! Migration that bai. Service DANG DUNG de tranh chay code moi tren schema cu." >&2
    echo "   Sua loi roi chay lai script, hoac: systemctl start ${SERVICES[*]}" >&2
    exit 1
  fi
fi

step "Cap nhat unit systemd neu co thay doi"
reload=0
for unit in "$APP_DIR"/deploy/systemd/*.service; do
  target=/etc/systemd/system/$(basename "$unit")
  # Chỉ cập nhật unit đã cài; unit mới vẫn cài tay theo README.
  if [[ -f "$target" ]] && ! cmp -s "$unit" "$target"; then
    install -m 644 "$unit" "$target"
    echo "Da cap nhat $(basename "$unit")"
    reload=1
  fi
done
if [[ $reload -eq 1 ]]; then
  systemctl daemon-reload
else
  echo "Khong co unit nao thay doi"
fi

step "Khoi dong: ${SERVICES[*]}"
start_services

step "Kiem tra $HEALTH_URL"
if ! wait_healthy; then
  echo "!! Backend chua healthy sau 90s. Log gan nhat:" >&2
  journalctl -u arb-backend -n 40 --no-pager -o cat >&2
  exit 1
fi
for s in "${SERVICES[@]}"; do
  printf '%-18s %s\n' "$s" "$(systemctl is-active "$s")"
done
echo
echo "Deploy xong: $(as_app 'git log --oneline -1')"
