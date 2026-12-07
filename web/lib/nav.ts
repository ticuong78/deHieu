import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  BarChart3,
  Bot,
  Compass,
  Crosshair,
  Coins,
  GitMerge,
  History,
  LayoutDashboard,
  MousePointerClick,
  Palette,
  Radio,
  ScrollText,
  Settings2,
  ShieldHalf,
  Tags,
  Waypoints,
  Wallet,
  Zap,
} from 'lucide-react';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Nhãn ngắn cho tab dưới (mobile). */
  short?: string;
}

/** Sidebar: nhãn nhóm nhỏ, mờ; không hộp quanh mục. */
export const NAV_GROUPS: { label: string | null; items: NavItem[] }[] = [
  {
    label: null,
    items: [
      { icon: LayoutDashboard, label: 'Tổng quan', href: '/' },
      { icon: Waypoints, label: 'Luồng dữ liệu', href: '/ingest' },
    ],
  },
  {
    label: 'Trận đấu',
    items: [
      { icon: Activity, label: 'Trận đấu', href: '/tran-dau' },
      { icon: GitMerge, label: 'Ghép trượt', href: '/ghep-truot' },
      { icon: Zap, label: 'Kèo', href: '/keo' },
    ],
  },
  {
    label: 'Vận hành',
    items: [
      { icon: Radio, label: 'Publisher & Node', href: '/publisher', short: 'Publisher' },
      { icon: Bot, label: 'Consumer', href: '/consumer' },
      { icon: Coins, label: 'Auto trade', href: '/giao-dich' },
      { icon: MousePointerClick, label: 'On click', href: '/on-click' },
      { icon: Wallet, label: 'Vốn theo ngày', href: '/von', short: 'Vốn' },
    ],
  },
  {
    label: 'Phân tích',
    items: [
      { icon: BarChart3, label: 'Hiệu suất', href: '/hieu-suat' },
      { icon: ShieldHalf, label: 'Vốn & rủi ro', href: '/von-rui-ro', short: 'Rủi ro' },
      { icon: Crosshair, label: 'Chất lượng khớp lệnh', href: '/khop-lenh', short: 'Khớp lệnh' },
      { icon: Compass, label: 'Chiến lược vốn', href: '/chien-luoc-von', short: 'Chiến lược' },
    ],
  },
  {
    label: 'Giám sát',
    items: [
      { icon: AlertTriangle, label: 'Sự cố', href: '/su-co' },
      { icon: ScrollText, label: 'Audit', href: '/audit' },
      { icon: History, label: 'Lịch sử odds', href: '/lich-su-odds' },
    ],
  },
  {
    label: 'Cấu hình',
    items: [
      { icon: Settings2, label: 'Cài đặt arbitrage', href: '/cai-dat' },
      { icon: Tags, label: 'Bí danh đội', href: '/bi-danh' },
      { icon: BookOpen, label: 'Tài liệu hệ thống', href: '/tai-lieu' },
    ],
  },
];

/** Không nằm trong sidebar nhưng có route (menu tài khoản, ⌘K, "Thêm"). */
export const EXTRA_ITEMS: NavItem[] = [
  { icon: Bell, label: 'Thông báo', href: '/thong-bao' },
  { icon: Palette, label: 'Hệ thống thiết kế', href: '/thiet-ke' },
];

export const NAV_ITEMS: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), ...EXTRA_ITEMS];

/** Tab dưới trên mobile (tối đa 5; mục 5 = "Thêm"). */
export const MOBILE_TABS = ['/', '/su-co', '/keo', '/tran-dau'];

export const findNav = (pathname: string): NavItem | undefined =>
  NAV_ITEMS.find((i) => (i.href === '/' ? pathname === '/' : pathname === i.href || pathname.startsWith(`${i.href}/`)));
