import { BadRequestException, Injectable } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import {
  isSampleStoreBusinessNo,
  SAMPLE_STORE_BUSINESS_NOS,
} from "@apps/backend/modules/store/constants/store.constants";
import { StoreOwnershipUtil } from "@apps/backend/modules/store/utils/store-ownership.util";
import {
  SELLER_ORDER_STATISTICS_WEEKDAY_INDEX_ORDER,
  SELLER_ORDER_STATISTICS_WEEKDAY_LABELS,
} from "@apps/backend/modules/statistics/seller/constants/seller-order-statistics.constants";
import {
  SELLER_VISITOR_STATISTICS_DAILY_CHART_MAX_DAYS,
  SELLER_VISITOR_STATISTICS_SOURCES,
  SELLER_VISITOR_STATISTICS_TOP_PRODUCTS_LIMIT,
} from "@apps/backend/modules/statistics/seller/constants/seller-visitor-statistics.constants";
import { SellerOrderStatisticsOverviewRequestDto } from "@apps/backend/modules/statistics/seller/dto/seller-order-statistics-overview.dto";
import {
  SellerVisitorChartDto,
  SellerVisitorOverviewResponseDto,
  SellerVisitorProductDto,
  SellerVisitorSummaryResponseDto,
} from "@apps/backend/modules/statistics/seller/dto/seller-visitor-statistics.dto";
import {
  countNewLikes,
  countProductLikes,
  countProductViews,
  countStoreVisits,
  countVisitorsByClock,
  countVisitorsByDate,
  countVisitorsBySource,
  summarizeChatInquiries,
  type StoreStatisticsScope,
} from "@apps/backend/modules/statistics/seller/utils/seller-visitor-statistics-queries.util";
import {
  countYmdDays,
  getSeoulYmd,
  kstYmdRangeToUtcBounds,
  mondayOfYmd,
  shiftYmd,
} from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";

/**
 * 스토어 방문 통계(기획 I-119, 통계 "손님" 탭·홈 "이번 주 통계").
 * 방문·조회는 손님 웹이 남긴 기록(StoreVisitService), 좋아요·예약 신청·채팅은 원래 있던 표에서 센다.
 * 기간 경계와 요일·시간은 모두 한국 시각이다.
 */
@Injectable()
export class SellerVisitorStatisticsService {
  constructor(private readonly prisma: PrismaService) {}

  /** 홈 한 줄(가볍게 숫자 셋만) */
  async getSummary(
    query: SellerOrderStatisticsOverviewRequestDto,
    user: JwtVerifiedPayload,
  ): Promise<SellerVisitorSummaryResponseDto> {
    await this.verify(query, user);
    const scope = toScope(query.storeId, query.startDate, query.endDate);
    const [visits, newLikes] = await Promise.all([
      countStoreVisits(this.prisma, scope),
      countNewLikes(this.prisma, scope),
    ]);
    return { visitors: visits.visitors, productViews: visits.productViews, newLikes };
  }

  async getOverview(
    query: SellerOrderStatisticsOverviewRequestDto,
    user: JwtVerifiedPayload,
    now: Date = new Date(),
  ): Promise<SellerVisitorOverviewResponseDto> {
    const { storeId, startDate, endDate } = query;
    const { isSample } = await this.verify(query, user);

    const days = countYmdDays(startDate, endDate);
    const scope = toScope(storeId, startDate, endDate);
    const previousStart = shiftYmd(startDate, -days);
    const previousScope = toScope(storeId, previousStart, shiftYmd(startDate, -1));

    const countedFrom = await this.getCountedFrom(storeId, isSample, now);
    const chartUnit =
      days <= SELLER_VISITOR_STATISTICS_DAILY_CHART_MAX_DAYS ? ("DAY" as const) : ("WEEK" as const);

    const [
      visits,
      newLikes,
      reservations,
      previousVisits,
      previousNewLikes,
      previousReservations,
      byDate,
      byWeekday,
      byHour,
      bySource,
      viewsByProduct,
      likesByProduct,
      products,
      chat,
    ] = await Promise.all([
      countStoreVisits(this.prisma, scope),
      countNewLikes(this.prisma, scope),
      this.countReservations(scope),
      countStoreVisits(this.prisma, previousScope),
      countNewLikes(this.prisma, previousScope),
      this.countReservations(previousScope),
      countVisitorsByDate(this.prisma, scope, chartUnit),
      countVisitorsByClock(this.prisma, scope, "WEEKDAY"),
      countVisitorsByClock(this.prisma, scope, "HOUR"),
      countVisitorsBySource(this.prisma, scope),
      countProductViews(this.prisma, scope),
      countProductLikes(this.prisma, scope),
      this.prisma.product.findMany({
        where: { storeId },
        select: { id: true, name: true },
        orderBy: { createdAt: "desc" },
      }),
      summarizeChatInquiries(this.prisma, scope),
    ]);

    // 앞 기간이 통째로 세기 시작한 뒤일 때만 견준다. 일부만 센 기간과 견주면 갑자기 는 것처럼 보인다
    const previousCounted = previousStart > countedFrom;
    const productStats: SellerVisitorProductDto[] = products.map((product) => ({
      productId: product.id,
      productName: product.name,
      views: viewsByProduct.get(product.id) ?? 0,
      newLikes: likesByProduct.get(product.id) ?? 0,
    }));

    return {
      countedFrom,
      totals: {
        visitors: visits.visitors,
        productViews: visits.productViews,
        newLikes,
        reservations,
      },
      previous: {
        visitors: previousCounted ? previousVisits.visitors : null,
        productViews: previousCounted ? previousVisits.productViews : null,
        newLikes: previousNewLikes,
        reservations: previousReservations,
      },
      chart: buildChart(chartUnit, startDate, endDate, countedFrom, byDate),
      weekdayVisitors: SELLER_ORDER_STATISTICS_WEEKDAY_INDEX_ORDER.map((weekday) => ({
        weekday,
        label: `${SELLER_ORDER_STATISTICS_WEEKDAY_LABELS[weekday]}요일`,
        total: byWeekday.get(weekday) ?? 0,
      })),
      hourlyVisitors: Array.from({ length: 24 }, (_, hour) => ({
        hour,
        count: byHour.get(hour) ?? 0,
      })),
      funnel: {
        visitors: visits.visitors,
        productViewers: visits.productViewers,
        starters: visits.starters,
        senders: visits.senders,
      },
      topProductsByViews: topBy(productStats, "views"),
      topProductsByLikes: topBy(productStats, "newLikes"),
      // 그 밖은 알아볼 수 있는 곳이 아니라 늘 맨 끝에 둔다
      sources: SELLER_VISITOR_STATISTICS_SOURCES.map((source) => ({
        source,
        visitors: bySource.get(source) ?? 0,
      })).sort(
        (a, b) =>
          Number(a.source === "OTHER") - Number(b.source === "OTHER") || b.visitors - a.visitors,
      ),
      inquiries: {
        ...chat,
        kakao: visits.kakao,
        phone: visits.phone,
        instagram: visits.instagram,
      },
    };
  }

  private async verify(
    { storeId, startDate, endDate }: SellerOrderStatisticsOverviewRequestDto,
    user: JwtVerifiedPayload,
  ): Promise<{ isSample: boolean }> {
    if (startDate > endDate) {
      throw new BadRequestException("startDate는 endDate보다 이전이어야 합니다.");
    }
    const store = await StoreOwnershipUtil.verifyStoreOwnership(this.prisma, storeId, user.sub, {
      businessNo: true,
    });
    return { isSample: isSampleStoreBusinessNo(store.businessNo) };
  }

  private countReservations({ storeId, start, end }: StoreStatisticsScope): Promise<number> {
    return this.prisma.order.count({ where: { storeId, createdAt: { gte: start, lte: end } } });
  }

  /**
   * 방문을 세기 시작한 날(한국 날짜). 모든 스토어를 같은 날부터 세므로 남아 있는 가장 오래된 기록의 날이다
   * (180일이 지나 지워지면 그만큼 뒤로 간다). 예시 스토어의 예시 방문은 실제로 센 것이 아니라 따로 본다
   */
  private async getCountedFrom(storeId: string, isSample: boolean, now: Date): Promise<string> {
    const first = await this.prisma.storeVisit.findFirst({
      where: isSample
        ? { storeId }
        : { store: { businessNo: { notIn: SAMPLE_STORE_BUSINESS_NOS } } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    return getSeoulYmd(first?.createdAt ?? now);
  }
}

function toScope(storeId: string, startDate: string, endDate: string): StoreStatisticsScope {
  return { storeId, ...kstYmdRangeToUtcBounds(startDate, endDate) };
}

function topBy(
  products: SellerVisitorProductDto[],
  key: "views" | "newLikes",
): SellerVisitorProductDto[] {
  return [...products]
    .sort((a, b) => b[key] - a[key])
    .slice(0, SELLER_VISITOR_STATISTICS_TOP_PRODUCTS_LIMIT);
}

/** 손님이 없던 날·주도 0으로 채운다. 주 단위는 세기 시작한 주부터(몇 해 앞을 골라도 빈 막대를 늘어놓지 않게) */
function buildChart(
  unit: "DAY" | "WEEK",
  startDate: string,
  endDate: string,
  countedFrom: string,
  visitorsByDate: Map<string, number>,
): SellerVisitorChartDto {
  const points: SellerVisitorChartDto["points"] = [];
  if (unit === "DAY") {
    for (let date = startDate; date <= endDate; date = shiftYmd(date, 1)) {
      points.push({ date, visitors: visitorsByDate.get(date) ?? 0 });
    }
    return { unit, points };
  }
  const from = startDate > countedFrom ? startDate : countedFrom;
  for (let monday = mondayOfYmd(from); monday <= endDate; monday = shiftYmd(monday, 7)) {
    points.push({
      // 첫 주가 기간 중간에서 시작하면 기간의 첫날을 보인다
      date: monday < startDate ? startDate : monday,
      visitors: visitorsByDate.get(monday) ?? 0,
    });
  }
  return { unit, points };
}
