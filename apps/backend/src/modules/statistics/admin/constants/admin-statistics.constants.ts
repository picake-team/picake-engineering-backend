import { OrderStatus } from "@apps/backend/infra/database/prisma/generated/client";
import { EMPTIED_STORE_BUSINESS_NO } from "@apps/backend/modules/data-retention/constants/data-retention.constants";
import { SAMPLE_STORE_BUSINESS_NOS } from "@apps/backend/modules/store/constants/store.constants";

/**
 * 관리자 통계 상수
 *
 * GMV(확정 매출)는 판매자 주문 통계(`order-statistics.constants.ts`)와 동일하게
 * 픽업 완료(PICKUP_COMPLETED) 주문만 집계합니다.
 */
export const ADMIN_STATISTICS_GMV_ORDER_STATUSES: OrderStatus[] = [OrderStatus.PICKUP_COMPLETED];

/**
 * 스토어 수에서 빼는 가게(사업자등록번호 칸으로 구분): 앱 심사용 가게·예시 스토어, 사장님이 탈퇴해 거래 기록만 남은 가게.
 * 주문 수에서는 심사용·예시만 뺀다 — 탈퇴한 가게의 주문은 실제로 있었던 거래다.
 */
export const ADMIN_STATISTICS_EXCLUDED_STORE_BUSINESS_NOS: string[] = [
  ...SAMPLE_STORE_BUSINESS_NOS,
  EMPTIED_STORE_BUSINESS_NO,
];

/** 일별 추이 조회 최대 구간(일). 과도한 구간 조회로 인한 부하 방지 */
export const ADMIN_STATISTICS_DAILY_TRENDS_MAX_DAYS = 92;

/** 가입 현황의 "최근 N일" 집계 구간 (오늘 포함) */
export const ADMIN_STATISTICS_RECENT_DAYS_SHORT = 7;
export const ADMIN_STATISTICS_RECENT_DAYS_LONG = 30;

/** 일별 추이에서 선택 가능한 지표 */
export const ADMIN_STATISTICS_DAILY_TREND_METRICS = [
  "signups",
  "orders",
  "stores",
  "entryRequests",
] as const;

export type AdminStatisticsDailyTrendMetric = (typeof ADMIN_STATISTICS_DAILY_TREND_METRICS)[number];

export const ADMIN_STATISTICS_DAILY_TREND_METRICS_ALL: AdminStatisticsDailyTrendMetric[] = [
  "signups",
  "orders",
  "stores",
  "entryRequests",
];

export const ADMIN_STATISTICS_ERROR_MESSAGES = {
  INVALID_DATE_RANGE: "startDate는 endDate보다 이전이어야 합니다.",
  DATE_RANGE_TOO_LONG: `조회 구간은 최대 ${ADMIN_STATISTICS_DAILY_TRENDS_MAX_DAYS}일까지 가능합니다.`,
  INVALID_DAILY_TREND_METRICS: `metrics는 ${ADMIN_STATISTICS_DAILY_TREND_METRICS.join(", ")} 중 하나 이상이어야 합니다.`,
} as const;
