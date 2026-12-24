/**
 * 数值格式化。
 *
 * 口径对齐后端规范：
 *   - 内存、显存、磁盘按 1024 进制（二进制字节）显示为 KB/MB/GB/TB，与系统物理硬件口径一致；
 *   - 计费与总流量特指按 1000 进制（十进制 GB，1 GB = 1,000,000,000 字节），与主流云厂商和 Komari 后端完全对齐；
 *   - 网速按 bps/Kbps/Mbps 显示（字节/秒 × 8 换算为比特/秒，1000 进制）。
 */

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"] as const;
const BIT_RATE_UNITS = ["bps", "Kbps", "Mbps", "Gbps", "Tbps"] as const;

/** 有效数字优先的短格式：>=100 取整，>=10 保留 1 位，否则 2 位 */
function short(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  if (abs >= 100) return value.toFixed(0);
  if (abs >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

/** 字节 → `2.41GB`（1024 进制，无空格，用于内存/显存/磁盘） */
export function formatBytes(bytes: number, gap = ""): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0${gap}B`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${short(value)}${gap}${BYTE_UNITS[unit]}`;
}

export type TrafficUnit = "GB" | "GiB";

/**
 * 十进制 GB 与二进制 GiB 换算基数。
 * 计费流量跟随节点配额单位：GB/TB 配额使用十进制 GB（1,000,000,000），
 * GiB/TiB 配额使用二进制 GiB（1,073,741,824）。
 */
export const TRAFFIC_GB_BYTES = 1_000_000_000;
export const TRAFFIC_GIB_BYTES = 1_073_741_824;
const TRAFFIC_MIB_BYTES = 1_048_576;
const TRAFFIC_DECIMAL_STEP_BYTES = 10_000_000;

export function trafficUnitFromLimitBytes(bytes?: number | null): TrafficUnit {
  if (bytes == null || !Number.isSafeInteger(bytes) || bytes <= 0) return "GB";
  if (bytes % TRAFFIC_GIB_BYTES === 0) return "GiB";
  if (bytes % TRAFFIC_GB_BYTES === 0) return "GB";
  if (
    bytes % TRAFFIC_MIB_BYTES === 0 &&
    bytes % TRAFFIC_DECIMAL_STEP_BYTES !== 0
  ) {
    return "GiB";
  }
  if (
    bytes % TRAFFIC_DECIMAL_STEP_BYTES !== 0 &&
    Math.round(Number((bytes / TRAFFIC_GIB_BYTES).toFixed(2)) * TRAFFIC_GIB_BYTES) ===
      bytes
  ) {
    return "GiB";
  }
  return "GB";
}

/**
 * 计费/网络总流量格式化（默认十进制 GB，传入 unit="GiB" 时按二进制 GiB）。
 * 保留最多两位小数并自动剔除末尾多余的 0（如 1000 GB, 63.9 GB, 2.41 GiB, 0 GB）。
 */
export function formatTraffic(bytes: number, unit: TrafficUnit = "GB"): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${unit}`;
  const divisor = unit === "GiB" ? TRAFFIC_GIB_BYTES : TRAFFIC_GB_BYTES;
  const val = Math.max(0, bytes) / divisor;
  if (val > 0 && val < 0.01) {
    return `<0.01 ${unit}`;
  }
  const fixed = val.toFixed(2);
  const clean = fixed.replace(/\.?0+$/, "");
  return `${clean || "0"} ${unit}`;
}

/** 兼容官方前端方法名 */
export const formatTrafficGB = (bytes: number): string =>
  formatTraffic(bytes, "GB");

/**
 * 字节/秒 → `952 bps` / `1.52 Kbps`。
 *
 * Komari 的 `net_in` / `net_out` 单位是字节/秒，网络速率习惯用比特计，因此 ×8。
 * 返回值与单位拆开，方便设计稿里那种「数字重、单位轻」的排版。
 */
export function formatSpeed(bytesPerSecond: number): {
  value: string;
  unit: string;
} {
  const bits = Math.max(0, bytesPerSecond) * 8;
  let value = bits;
  let unit = 0;
  while (value >= 1000 && unit < BIT_RATE_UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  return {
    value: unit === 0 ? value.toFixed(0) : short(value),
    unit: BIT_RATE_UNITS[unit],
  };
}

/**
 * 图表坐标轴专用的速率格式化。
 *
 * 与卡片上的 formatSpeed 有两点不同：
 *   - 保证相邻刻度不会显示成同一个值。轴上的刻度常落在同一数量级内
 *     （如 0.5/1.0/1.5 Mbps），卡片那套「≥10 只留一位小数」的短格式会把
 *     它们压成重复标签。
 *   - 不留空格、位数从紧。轴的横向空间很窄，标签一长就会被裁掉左半边。
 */
export function formatSpeedAxis(bytesPerSecond: number): string {
  const bits = Math.max(0, bytesPerSecond) * 8;
  if (bits < 1) return "0";

  let value = bits;
  let unit = 0;
  while (value >= 1000 && unit < BIT_RATE_UNITS.length - 1) {
    value /= 1000;
    unit++;
  }

  const digits = value >= 10 ? 0 : value >= 1 ? 1 : 2;
  return `${value.toFixed(digits)}${BIT_RATE_UNITS[unit]}`;
}

/** 百分比 → `17.43`（不含 % 号，两位小数，与设计稿一致） */
export function formatPercent(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return (0).toFixed(digits);
  return Math.min(100, Math.max(0, value)).toFixed(digits);
}

/** 已用/总量 → 百分比数值 */
export function toPercent(used: number, total: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, (used / total) * 100));
}

/**
 * 秒 → 分级的运行时长，天数不足时降级到小时/分钟，
 * 避免刚重启的节点显示 `0 days`。
 */
export function formatUptime(seconds: number): {
  value: number;
  unit: "day" | "hour" | "minute";
} {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return { value: 0, unit: "minute" };
  }
  const days = Math.floor(seconds / 86_400);
  if (days >= 1) return { value: days, unit: "day" };
  const hours = Math.floor(seconds / 3_600);
  if (hours >= 1) return { value: hours, unit: "hour" };
  return { value: Math.floor(seconds / 60), unit: "minute" };
}

/** 后端未设置到期时间时返回的零值时间 */
function isZeroTime(iso?: string): boolean {
  return !iso || iso.startsWith("0001-01-01");
}

/**
 * 「长期有效」的天数阈值。
 *
 * Komari 没有单独的永久标记，管理员表达长期的做法是把到期日填到很远的将来，
 * 于是界面上会出现「73019 天后到期」这种读不出信息的数字。官方前端以约 100 年
 * 为界另作一类，这里取同一个阈值，同一台机器在两边的判定才一致。
 */
const LONG_TERM_DAYS = 36_500;

/**
 * 到期剩余天数。null 表示长期有效——未设置到期日，或到期日远在百年之后；
 * 负数表示已过期。
 */
export function expiryDays(expiredAt: string): number | null {
  if (isZeroTime(expiredAt)) return null;
  const target = new Date(expiredAt).getTime();
  if (!Number.isFinite(target)) return null;
  const days = Math.ceil((target - Date.now()) / 86_400_000);
  return days > LONG_TERM_DAYS ? null : days;
}

/**
 * 流量重置倒计时（还剩多少d多少h）。
 * 返回例如 "5d 14h"；到期或过去返回 "0d 0h"；未设置返回 null。
 */
export function formatTrafficResetCountdown(
  nextResetIso?: string,
): string | null {
  if (!nextResetIso || isZeroTime(nextResetIso)) return null;
  const target = new Date(nextResetIso).getTime();
  if (!Number.isFinite(target)) return null;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return "0d 0h";
  const totalHours = Math.floor(diffMs / 3_600_000);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return `${days}d ${hours}h`;
}

/**
 * 从 Komari 的 `os` 字段提炼简称。
 * `Debian GNU/Linux 12 (bookworm)` → `Debian 12 (bookworm)`
 */
export function shortenOS(os: string): string {
  if (!os) return "";
  return os
    .replace(/\s*GNU\/Linux\s*/i, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 依据流量阈值类型计算已用计费流量。
 * 类型包括 sum（双向汇总）、max（进出取大，默认）、min（进出取小）、up（仅出站）、down（仅入站）。
 */
export function computeBillableTraffic(
  type: string | undefined,
  up: number,
  down: number,
): number {
  const norm = (type || "max").toLowerCase().trim();
  switch (norm) {
    case "up":
      return up;
    case "down":
      return down;
    case "sum":
      return up + down;
    case "min":
      return Math.min(up, down);
    case "max":
    default:
      return Math.max(up, down);
  }
}

export interface TrafficQuotaResult {
  hasLimit: boolean;
  limit: number;
  used: number;
  percent: number;
  limitText: string;
  usedText: string;
}

/**
 * 计算流量限额使用情况。
 * 若无有效限额（trafficLimit <= 0），返回 null。
 */
export function calculateTrafficUsage(
  trafficLimit: number | undefined,
  trafficLimitType: string | undefined,
  up: number,
  down: number,
  billableBytes?: number,
): TrafficQuotaResult | null {
  if (!trafficLimit || trafficLimit <= 0) return null;
  const used =
    billableBytes && billableBytes > 0
      ? billableBytes
      : computeBillableTraffic(trafficLimitType, up, down);
  const percent = toPercent(used, trafficLimit);
  const unit = trafficUnitFromLimitBytes(trafficLimit);
  return {
    hasLimit: true,
    limit: trafficLimit,
    used,
    percent,
    limitText: formatTraffic(trafficLimit, unit),
    usedText: formatTraffic(used, unit),
  };
}

