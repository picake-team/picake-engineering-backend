import { Injectable } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { OrderStatus, Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { StoreOwnershipUtil } from "@apps/backend/modules/store/utils/store-ownership.util";
import { SELLER_ORDER_STATISTICS_INCLUDED_STATUSES } from "@apps/backend/modules/statistics/seller/constants/seller-order-statistics.constants";
import { SellerOrderStatisticsOverviewRequestDto } from "@apps/backend/modules/statistics/seller/dto/seller-order-statistics-overview.dto";
import {
  SellerOrderCancelStatDto,
  SellerOrderInsightsResponseDto,
  SellerOrderQuoteStatDto,
  SellerOrderReturningStatDto,
} from "@apps/backend/modules/statistics/seller/dto/seller-order-insights.dto";
import {
  buildPickStats,
  countLeadDays,
  listProductPicks,
} from "@apps/backend/modules/statistics/seller/utils/seller-order-insights.util";
import {
  assertStatisticsPeriod,
  kstYmdRangeToUtcBounds,
} from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";

const CANCELED_STATUSES: OrderStatus[] = [
  OrderStatus.CANCEL_COMPLETED,
  OrderStatus.CANCEL_REFUND_PENDING,
  OrderStatus.CANCEL_REFUND_COMPLETED,
];

/**
 * 주문 통계에 더한 묶음(기획 I-119): 많이 고른 크기·맛, 며칠 전에 예약하는지, 다시 온 손님, 견적, 취소한 이유.
 * 모두 주문받은 날 기준이다. 앞 셋은 주문 통계와 같이 픽업 완료한 주문만, 취소는 취소된 주문, 견적은 받은 요청을 센다.
 * 홈도 쓰는 `orders/overview`가 무거워지지 않게 통계 화면에서만 따로 부른다.
 */
@Injectable()
export class SellerOrderInsightsService {
  constructor(private readonly prisma: PrismaService) {}

  async getInsights(
    query: SellerOrderStatisticsOverviewRequestDto,
    user: JwtVerifiedPayload,
  ): Promise<SellerOrderInsightsResponseDto> {
    const { storeId, startDate, endDate } = query;
    assertStatisticsPeriod(startDate, endDate);
    await StoreOwnershipUtil.verifyStoreOwnership(this.prisma, storeId, user.sub);

    const { start, end } = kstYmdRangeToUtcBounds(startDate, endDate);
    const createdAt = { gte: start, lte: end };

    const [orders, products, quotes, cancels] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          storeId,
          createdAt,
          orderStatus: { in: SELLER_ORDER_STATISTICS_INCLUDED_STATUSES },
        },
        select: {
          consumerId: true,
          createdAt: true,
          pickupDate: true,
          orderItems: { select: { sizeDisplayName: true, selectedOptions: true } },
        },
      }),
      this.prisma.product.findMany({
        where: { storeId },
        select: { cakeSizeOptions: true, customOptions: true },
        orderBy: { createdAt: "desc" },
      }),
      this.countQuotes(storeId, createdAt),
      this.countCancels(storeId, createdAt),
    ]);

    const catalog = listProductPicks(products);
    return {
      ...buildPickStats(orders, catalog),
      leadDays: countLeadDays(orders),
      returning: await this.countReturning(storeId, end, [
        ...new Set(orders.map((order) => order.consumerId)),
      ]),
      quotes,
      cancels,
    };
  }

  private async countReturning(
    storeId: string,
    until: Date,
    consumerIds: string[],
  ): Promise<SellerOrderReturningStatDto> {
    if (consumerIds.length === 0) return { customers: 0, returningCustomers: 0 };
    const returning = await this.prisma.order.groupBy({
      by: ["consumerId"],
      where: {
        storeId,
        consumerId: { in: consumerIds },
        createdAt: { lte: until },
        orderStatus: { in: SELLER_ORDER_STATISTICS_INCLUDED_STATUSES },
      },
      having: { consumerId: { _count: { gte: 2 } } },
    });
    return { customers: consumerIds.length, returningCustomers: returning.length };
  }

  /** 사장님이 받은 요청만: 채팅방에 요청서가 들어왔거나 견적을 보낸 것(서로 차단한 손님의 요청은 사장님께 보이지 않는다) */
  private async countQuotes(
    storeId: string,
    createdAt: Prisma.DateTimeFilter,
  ): Promise<SellerOrderQuoteStatDto> {
    const targets = await this.prisma.quoteRequestStore.findMany({
      where: { storeId, createdAt },
      select: {
        quoteRequestId: true,
        quote: { select: { _count: { select: { orders: true } } } },
      },
    });
    const cards = await this.prisma.chatMessage.findMany({
      where: {
        kind: "QUOTE_REQUEST",
        refQuoteRequestId: { in: targets.map((target) => target.quoteRequestId) },
        thread: { shop: { storeId } },
      },
      select: { refQuoteRequestId: true },
    });
    const arrived = new Set(cards.map((card) => card.refQuoteRequestId));
    const quotes = targets.flatMap(({ quote }) => quote ?? []);
    return {
      received:
        quotes.length +
        targets.filter(({ quote, quoteRequestId }) => !quote && arrived.has(quoteRequestId)).length,
      sent: quotes.length,
      reserved: quotes.filter((quote) => quote._count.orders > 0).length,
    };
  }

  private async countCancels(
    storeId: string,
    createdAt: Prisma.DateTimeFilter,
  ): Promise<SellerOrderCancelStatDto> {
    const canceled = await this.prisma.order.findMany({
      where: { storeId, createdAt, orderStatus: { in: CANCELED_STATUSES } },
      select: {
        paymentPendingExpiredAt: true,
        reservationExpiredAt: true,
        sellerCancelReason: true,
        sellerCancelRefundPendingReason: true,
      },
    });
    const counts: SellerOrderCancelStatDto = { customer: 0, unpaid: 0, seller: 0, unconfirmed: 0 };
    for (const order of canceled) {
      // 자동 취소된 뒤 손님이 환불을 알린 주문은 까닭 칸도 차 있어, 자동 취소 시각을 먼저 본다
      if (order.paymentPendingExpiredAt) counts.unpaid += 1;
      else if (order.reservationExpiredAt) counts.unconfirmed += 1;
      else if (order.sellerCancelReason || order.sellerCancelRefundPendingReason)
        counts.seller += 1;
      else counts.customer += 1;
    }
    return counts;
  }
}
