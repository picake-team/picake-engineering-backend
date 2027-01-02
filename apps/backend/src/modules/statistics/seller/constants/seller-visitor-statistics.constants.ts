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

/**
 * 채팅 답장까지 걸린 시간을 재는 기준(시간). QUIET만큼 조용하다가 손님이 보낸 글을 새로 말을 건 것으로 보고,
 * 그 글부터 MAX 안에 온 첫 답장까지 잰다. 답장을 받고 보낸 "감사합니다"가, 며칠 뒤 사장님이 다른 일로 보낸 글까지
 * 기다린 것으로 세어지지 않게 한다
 */
export const SELLER_VISITOR_STATISTICS_CHAT_REPLY_HOURS = { QUIET: 12, MAX: 24 } as const;
