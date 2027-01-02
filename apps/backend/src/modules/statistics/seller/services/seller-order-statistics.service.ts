import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { ORDER_ERROR_MESSAGES } from "@apps/backend/modules/order/constants/order.constants";
import {
  SELLER_ORDER_STATISTICS_INCLUDED_STATUSES,
  SELLER_ORDER_STATISTICS_PRODUCT_NAME_FALLBACK,
  SELLER_ORDER_STATISTICS_TOP_PRODUCTS_LIMIT,
} from "@apps/backend/modules/statistics/seller/constants/seller-order-statistics.constants";
import {
  SellerOrderStatisticsOverviewRequestDto,
  SellerOrderStatisticsOverviewResponseDto,
  SellerOrderStatisticsProductStatDto,
} from "@apps/backend/modules/statistics/seller/dto/seller-order-statistics-overview.dto";
import { loadSellerOrderStatisticsTimeBuckets } from "@apps/backend/modules/statistics/seller/utils/seller-order-statistics-time-buckets.util";
import { kstYmdRangeToUtcBounds } from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";
import { buildManualOrderStatistics } from "@apps/backend/modules/statistics/seller/utils/seller-manual-order-statistics.util";
import { koreaCalendarYmd } from "@apps/backend/modules/order/utils/order-list-query.util";
import { utcToKstHm } from "@apps/backend/modules/manual-order/utils/manual-order-date.util";

/**
 * 스토어 단위 주문 통계.
 * 픽업 완료 주문만 대상으로 기간·상품 랭킹·요일·시간대를 집계합니다.
 * 기간 경계는 `statistics-datetime.util`, 요일·시간 버킷은 DB 집계(`seller-order-statistics-time-buckets.util`)에서 처리합니다.
 */
@Injectable()
export class SellerOrderStatisticsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 판매자용 주문 통계 개요 (GET /statistics/orders/overview).
   * 스토어 소유권을 확인한 뒤, 기간 내 `created_at` + 상태 필터로 주문을 모읍니다.
   */
  async getOverview(
    query: SellerOrderStatisticsOverviewRequestDto,
    user: JwtVerifiedPayload,
  ): Promise<SellerOrderStatisticsOverviewResponseDto> {
    const { storeId, startDate, endDate } = query;

    if (startDate > endDate) {
      throw new BadRequestException("startDate는 endDate보다 이전이어야 합니다.");
    }

    const { start, end } = kstYmdRangeToUtcBounds(startDate, endDate);

    const store = await this.prisma.store.findFirst({
      where: { id: storeId, sellerId: user.sub },
      select: { id: true },
    });
    if (!store) {
      throw new ForbiddenException(ORDER_ERROR_MESSAGES.STORE_NOT_OWNED);
    }

    const where: Prisma.OrderWhereInput = {
      storeId,
      createdAt: { gte: start, lte: end },
      orderStatus: { in: SELLER_ORDER_STATISTICS_INCLUDED_STATUSES },
    };

    // 직접 적은 주문(기획 I-42): 픽업 날이 기간 안이고 픽업 시각이 지난 주문(오늘은 시각이 지난 것만 — "픽업 완료"와 맞게,
    // 시각을 적지 않은 오늘 주문은 내일부터)
    const now = new Date();
    const today = koreaCalendarYmd(now);
    const nowHm = utcToKstHm(now);
    const manualEnd = endDate < today ? endDate : today;

    const [aggregate, productGroups, timeBuckets, manualRows] = await Promise.all([
      this.prisma.order.aggregate({
        where,
        _sum: { totalPrice: true },
        _count: { _all: true },
      }),
      this.prisma.order.groupBy({
        by: ["productId"],
        where,
        _sum: { totalPrice: true },
        _count: { _all: true },
        _max: { productName: true },
      }),
      loadSellerOrderStatisticsTimeBuckets(this.prisma, {
        storeId,
        start,
        end,
        orderStatuses: SELLER_ORDER_STATISTICS_INCLUDED_STATUSES,
      }),
      startDate <= manualEnd
        ? this.prisma.manualOrder.findMany({
            where: { storeId, pickupDate: { gte: startDate, lte: manualEnd } },
            select: { pickupDate: true, pickupTime: true, price: true, source: true },
          })
        : Promise.resolve([]),
    ]);

    const totalSales = aggregate._sum.totalPrice ?? 0;
    const totalOrders = aggregate._count._all;

    // 견적으로 만든 예약(상품 없음)은 합계에는 들어가고 상품별 순위에서는 뺀다
    const soldProducts: SellerOrderStatisticsProductStatDto[] = productGroups
      .filter((g): g is typeof g & { productId: string } => g.productId !== null)
      .map((g) => ({
        productId: g.productId,
        productName: g._max.productName ?? SELLER_ORDER_STATISTICS_PRODUCT_NAME_FALLBACK,
        revenue: g._sum.totalPrice ?? 0,
        orderCount: g._count._all,
      }));
    // 팔린 상품이 없으면 내 상품을 0으로 보인다(기획 I-119: 아직 숫자가 없어도 무엇을 보게 될지 알게)
    const productsMapped =
      soldProducts.length > 0 ? soldProducts : await this.listUnsoldProducts(storeId);

    const topProductsByRevenue = [...productsMapped]
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, SELLER_ORDER_STATISTICS_TOP_PRODUCTS_LIMIT);

    const topProductsByOrders = [...productsMapped]
      .sort((a, b) => b.orderCount - a.orderCount)
      .slice(0, SELLER_ORDER_STATISTICS_TOP_PRODUCTS_LIMIT);

    const {
      weekdaySales,
      weekdayOrders,
      hourlyOrders,
      weekdayPickupSales,
      weekdayPickupOrders,
      hourlyPickupOrders,
    } = timeBuckets;

    return {
      includedOrderStatuses: SELLER_ORDER_STATISTICS_INCLUDED_STATUSES.map(String),
      totalSales,
      totalOrders,
      topProductsByRevenue,
      topProductsByOrders,
      weekdaySales,
      weekdayOrders,
      hourlyOrders,
      weekdayPickupSales,
      weekdayPickupOrders,
      hourlyPickupOrders,
      manual: buildManualOrderStatistics(
        manualRows.filter(
          (r) => r.pickupDate < today || (r.pickupTime !== null && r.pickupTime <= nowHm),
        ),
      ),
    };
  }

  private async listUnsoldProducts(
    storeId: string,
  ): Promise<SellerOrderStatisticsProductStatDto[]> {
    const products = await this.prisma.product.findMany({
      where: { storeId },
      select: { id: true, name: true },
      orderBy: { createdAt: "desc" },
      take: SELLER_ORDER_STATISTICS_TOP_PRODUCTS_LIMIT,
    });
    return products.map((product) => ({
      productId: product.id,
      productName: product.name,
      revenue: 0,
      orderCount: 0,
    }));
  }
}
