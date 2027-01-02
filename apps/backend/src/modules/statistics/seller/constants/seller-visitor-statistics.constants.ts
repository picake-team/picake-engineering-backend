import { StoreVisitSource } from "@apps/backend/infra/database/prisma/generated/client";

/** 많이 본 상품에 보이는 수 */
export const SELLER_VISITOR_STATISTICS_TOP_PRODUCTS_LIMIT = 10;

/** 기간이 이 날 수를 넘으면 날짜별 막대를 한 주씩 묶는다(90일을 하루씩 그리면 막대가 보이지 않는다) */
export const SELLER_VISITOR_STATISTICS_DAILY_CHART_MAX_DAYS = 31;

/** 어디서 왔는지 보이는 순서(수가 같을 때) */
export const SELLER_VISITOR_STATISTICS_SOURCES: StoreVisitSource[] = [
  StoreVisitSource.LINK,
  StoreVisitSource.HOME,
  StoreVisitSource.SEARCH,
  StoreVisitSource.MAP,
  StoreVisitSource.OUTSIDE_SEARCH,
  StoreVisitSource.SAVED,
  StoreVisitSource.OTHER,
];
