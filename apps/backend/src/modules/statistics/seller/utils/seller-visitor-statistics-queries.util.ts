import {
  Prisma,
  type StoreVisitSource,
} from "@apps/backend/infra/database/prisma/generated/client";
import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { getSeoulYmd } from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";
import { SELLER_VISITOR_STATISTICS_CHAT_REPLY_HOURS } from "@apps/backend/modules/statistics/seller/constants/seller-visitor-statistics.constants";
import type { SellerVisitorInquiriesDto } from "@apps/backend/modules/statistics/seller/dto/seller-visitor-statistics.dto";

/** 한 스토어의 한 기간(UTC 경계) */
export type StoreStatisticsScope = { storeId: string; start: Date; end: Date };

const SEOUL_TZ = "Asia/Seoul";

/*
 * created_at은 시간대 없는 timestamp에 UTC를 담는다. 기간 비교·한국 시각 바꾸기는
 * seller-order-statistics-time-buckets.util과 같은 방법이다.
 */
const inPeriod = (column: Prisma.Sql, { start, end }: StoreStatisticsScope) => Prisma.sql`
  ${column} >= (${start}::timestamptz AT TIME ZONE 'UTC')
  AND ${column} <= (${end}::timestamptz AT TIME ZONE 'UTC')
`;

const visitsWhere = (scope: StoreStatisticsScope) => Prisma.sql`
  v.store_id = ${scope.storeId} AND ${inPeriod(Prisma.sql`v.created_at`, scope)}
`;

/**
 * 방문으로 세는 일. 문의 누르기는 주문 상세에서도 할 수 있어 방문으로 치지 않는다.
 * 예약·견적은 화면을 30분 칸 앞에서 열었을 수 있어 넣는다(보낸 손님이 방문한 손님보다 많아지지 않게)
 */
const IS_VISIT = Prisma.sql`v.kind IN ('STORE_VIEW', 'PRODUCT_VIEW', 'REQUEST_START', 'REQUEST_SENT')`;

const KST_CREATED_AT = Prisma.sql`((v.created_at AT TIME ZONE 'UTC') AT TIME ZONE ${SEOUL_TZ})`;

export type StoreVisitCounts = {
  visitors: number;
  productViews: number;
  productViewers: number;
  starters: number;
  senders: number;
  kakao: number;
  phone: number;
  instagram: number;
};

/** 사람 수와 조회 수(한 번 훑어 모두) */
export async function countStoreVisits(
  prisma: PrismaService,
  scope: StoreStatisticsScope,
): Promise<StoreVisitCounts> {
  const [row] = await prisma.$queryRaw<StoreVisitCounts[]>(Prisma.sql`
    SELECT
      (COUNT(DISTINCT v.visitor_key) FILTER (WHERE ${IS_VISIT}))::int AS "visitors",
      (COUNT(*) FILTER (WHERE v.kind = 'PRODUCT_VIEW'))::int AS "productViews",
      (COUNT(DISTINCT v.visitor_key) FILTER (WHERE v.kind = 'PRODUCT_VIEW'))::int AS "productViewers",
      (COUNT(DISTINCT v.visitor_key) FILTER (WHERE v.kind IN ('REQUEST_START', 'REQUEST_SENT')))::int AS "starters",
      (COUNT(DISTINCT v.visitor_key) FILTER (WHERE v.kind = 'REQUEST_SENT'))::int AS "senders",
      (COUNT(DISTINCT v.visitor_key) FILTER (WHERE v.kind = 'INQUIRY_KAKAO'))::int AS "kakao",
      (COUNT(DISTINCT v.visitor_key) FILTER (WHERE v.kind = 'INQUIRY_PHONE'))::int AS "phone",
      (COUNT(DISTINCT v.visitor_key) FILTER (WHERE v.kind = 'INQUIRY_INSTAGRAM'))::int AS "instagram"
    FROM store_visits v
    WHERE ${visitsWhere(scope)}
  `);
  return row;
}

/**
 * 방문을 세기 시작한 날(한국 날짜), 기록이 없으면 null. 모든 스토어를 같은 날부터 세므로 남아 있는 가장 오래된 기록의
 * 날이다(190일이 지나 지워지면 그만큼 뒤로 간다). 그날은 중간부터 세었으므로 통째로 센 날은 그다음 날부터다
 */
export async function findVisitCountedFrom(
  prisma: PrismaService,
  where: Prisma.StoreVisitWhereInput,
): Promise<string | null> {
  const first = await prisma.storeVisit.findFirst({
    where,
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  return first ? getSeoulYmd(first.createdAt) : null;
}

/** 그 기간에 들어온 예약 신청 수(나중에 취소된 것도) */
export function countReservations(
  prisma: PrismaService,
  { storeId, start, end }: StoreStatisticsScope,
): Promise<number> {
  return prisma.order.count({ where: { storeId, createdAt: { gte: start, lte: end } } });
}

/** 새 좋아요(스토어 + 상품). 눌렀다 뺀 것은 줄이 없어 세지 않는다 */
export async function countNewLikes(
  prisma: PrismaService,
  { storeId, start, end }: StoreStatisticsScope,
): Promise<number> {
  const createdAt = { gte: start, lte: end };
  const [store, product] = await Promise.all([
    prisma.storeLike.count({ where: { storeId, createdAt } }),
    prisma.productLike.count({ where: { product: { storeId }, createdAt } }),
  ]);
  return store + product;
}

/** 날마다(또는 주마다) 방문한 손님 수. 손님이 없던 날은 줄이 없다 */
export async function countVisitorsByDate(
  prisma: PrismaService,
  scope: StoreStatisticsScope,
  unit: "DAY" | "WEEK",
): Promise<Map<string, number>> {
  const bucket = unit === "WEEK" ? Prisma.sql`'week'` : Prisma.sql`'day'`;
  const rows = await prisma.$queryRaw<{ date: string; visitors: number }[]>(Prisma.sql`
    SELECT
      to_char(date_trunc(${bucket}, ${KST_CREATED_AT}), 'YYYY-MM-DD') AS "date",
      COUNT(DISTINCT v.visitor_key)::int AS "visitors"
    FROM store_visits v
    WHERE ${visitsWhere(scope)} AND ${IS_VISIT}
    GROUP BY 1
  `);
  return new Map(rows.map((row) => [row.date, row.visitors]));
}

/** 한국 시각 요일(0=일)·시(0~23)마다 방문한 손님 수 */
export async function countVisitorsByClock(
  prisma: PrismaService,
  scope: StoreStatisticsScope,
  unit: "WEEKDAY" | "HOUR",
): Promise<Map<number, number>> {
  const part =
    unit === "WEEKDAY"
      ? Prisma.sql`EXTRACT(DOW FROM ${KST_CREATED_AT})`
      : Prisma.sql`EXTRACT(HOUR FROM ${KST_CREATED_AT})`;
  const rows = await prisma.$queryRaw<{ at: number; visitors: number }[]>(Prisma.sql`
    SELECT ${part}::int AS "at", COUNT(DISTINCT v.visitor_key)::int AS "visitors"
    FROM store_visits v
    WHERE ${visitsWhere(scope)} AND ${IS_VISIT}
    GROUP BY 1
  `);
  return new Map(rows.map((row) => [row.at, row.visitors]));
}

/** 상품마다 조회 수 */
export async function countProductViews(
  prisma: PrismaService,
  { storeId, start, end }: StoreStatisticsScope,
  productIds?: string[],
): Promise<Map<string, number>> {
  const groups = await prisma.storeVisit.groupBy({
    by: ["productId"],
    where: {
      storeId,
      kind: "PRODUCT_VIEW",
      createdAt: { gte: start, lte: end },
      ...(productIds ? { productId: { in: productIds } } : {}),
    },
    _count: { _all: true },
  });
  return new Map(groups.map((group) => [group.productId, group._count._all]));
}

/** 상품마다 새 좋아요 수 */
export async function countProductLikes(
  prisma: PrismaService,
  { storeId, start, end }: StoreStatisticsScope,
): Promise<Map<string, number>> {
  const groups = await prisma.productLike.groupBy({
    by: ["productId"],
    where: { product: { storeId }, createdAt: { gte: start, lte: end } },
    _count: { _all: true },
  });
  return new Map(groups.map((group) => [group.productId, group._count._all]));
}

/**
 * 어디서 왔는지. 손님마다 한 곳으로 정한다 — 기간 안에 보낸 링크로 온 적이 있으면 보낸 링크(링크 보내기 창의 "링크로 온 손님"과
 * 같은 뜻), 아니면 처음 온 곳. 어디서 왔는지 모르면 그 밖
 */
export async function countVisitorsBySource(
  prisma: PrismaService,
  scope: StoreStatisticsScope,
): Promise<Map<StoreVisitSource, number>> {
  const rows = await prisma.$queryRaw<{ source: StoreVisitSource; visitors: number }[]>(Prisma.sql`
    SELECT COALESCE(first_visit.source, 'OTHER') AS "source", COUNT(*)::int AS "visitors"
    FROM (
      SELECT DISTINCT ON (v.visitor_key) v.visitor_key, v.source
      FROM store_visits v
      WHERE ${visitsWhere(scope)} AND ${IS_VISIT}
      ORDER BY v.visitor_key, (v.source IS NOT DISTINCT FROM 'LINK') DESC, (v.source IS NULL), v.created_at
    ) first_visit
    GROUP BY 1
  `);
  return new Map(rows.map((row) => [row.source, row.visitors]));
}

/** Picake 채팅: 글·사진을 보낸 손님 수와, 답하기까지 걸린 시간(분)의 가운데 값 */
export async function summarizeChatInquiries(
  prisma: PrismaService,
  scope: StoreStatisticsScope,
): Promise<Pick<SellerVisitorInquiriesDto, "chat" | "chatReplyMinutes">> {
  // 손님이 새로 말을 건 글에서 그 다음 스토어가 보낸 것까지(기준은 상수).
  // 손님이 보낸 카드(상품·주문·견적 요청)는 물어본 것이 아니라 빼고, 스토어가 보낸 견적 카드는 답으로 본다
  const { QUIET, MAX } = SELLER_VISITOR_STATISTICS_CHAT_REPLY_HOURS;
  const [row] = await prisma.$queryRaw<{ chat: number; minutes: number | null }[]>(Prisma.sql`
    WITH talk AS (
      SELECT t.consumer_id, m.thread_id, m.sender, m.created_at,
        LAG(m.created_at) OVER (PARTITION BY m.thread_id ORDER BY m.created_at, m.id) AS before_at,
        MIN(m.created_at) FILTER (WHERE m.sender = 'SHOP') OVER (
          PARTITION BY m.thread_id ORDER BY m.created_at, m.id ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING
        ) AS replied_at
      FROM chat_messages m
      JOIN chat_threads t ON t.id = m.thread_id
      JOIN shops s ON s.id = t.shop_id
      WHERE s.store_id = ${scope.storeId}
        AND (m.sender = 'SHOP' OR (m.sender = 'CONSUMER' AND m.kind IN ('TEXT', 'IMAGE')))
    )
    SELECT
      COUNT(DISTINCT talk.consumer_id)::int AS "chat",
      (percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (talk.replied_at - talk.created_at)) / 60)
        FILTER (WHERE
          (talk.before_at IS NULL OR talk.created_at - talk.before_at > make_interval(hours => ${QUIET}::int))
          AND talk.replied_at - talk.created_at <= make_interval(hours => ${MAX}::int)
        ))::float8 AS "minutes"
    FROM talk
    WHERE talk.sender = 'CONSUMER' AND ${inPeriod(Prisma.sql`talk.created_at`, scope)}
  `);
  return {
    chat: row.chat,
    chatReplyMinutes: row.minutes === null ? null : Math.max(1, Math.round(row.minutes)),
  };
}
