import { Injectable } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  ORDER_SELLER_SUSPENDED_CANCEL_REASON,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import { SellerOpenOrdersResponseDto } from "@apps/backend/modules/order/dto/order-admin-action.dto";
import { OrderLifecycleHookService } from "@apps/backend/modules/order/services/order-lifecycle-hook.service";
import { ORDER_STATUS_TRANSITION_SOURCE } from "@apps/backend/modules/order/types/order-lifecycle.types";
import { ORDER_PRE_PAYMENT_WINDOW_STATUSES } from "@apps/backend/modules/order/utils/order-status-transition.util";
import { NOT_SAMPLE_STORE_WHERE } from "@apps/backend/modules/store/constants/store.constants";

/** 입금 전(돈이 오가지 않음) */
const UNPAID_STATUSES = [...ORDER_PRE_PAYMENT_WINDOW_STATUSES];
/** 입금했다고 한 뒤부터 끝나기 전까지(환불을 기다리는 예약 포함) */
const PAID_OPEN_STATUSES = [
  OrderStatus.PAYMENT_COMPLETED,
  OrderStatus.CONFIRMED,
  OrderStatus.PICKUP_PENDING,
  OrderStatus.CANCEL_REFUND_PENDING,
];

/**
 * 운영자가 사장님을 정지할 때의 진행 중 예약.
 * 정지한 사장님은 로그인할 수 없어 예약이 그대로 묵히는데, 손님은 계좌를 보고 입금 재촉까지 받았다(12-22 검토).
 * - 입금 전 예약은 취소하고 손님에게 바로 알린다(다른 가게를 찾을 수 있게, 입금하지 않게)
 * - 입금한 예약은 그대로 두고 수만 알린다 — 만들어 줄지 환불할지는 운영자가 양쪽과 이야기해 정한다
 */
@Injectable()
export class OrderSellerSuspendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orderLifecycleHookService: OrderLifecycleHookService,
  ) {}

  /** 정지 확인 창에 보일 진행 중 예약 수 */
  async countOpenOrders(sellerId: string): Promise<SellerOpenOrdersResponseDto> {
    const store = { sellerId, ...NOT_SAMPLE_STORE_WHERE };
    const [unpaid, paid] = await Promise.all([
      this.prisma.order.count({ where: { store, orderStatus: { in: UNPAID_STATUSES } } }),
      this.prisma.order.count({ where: { store, orderStatus: { in: PAID_OPEN_STATUSES } } }),
    ]);
    return { unpaid, paid };
  }

  /** 입금 전 예약을 취소하고 손님에게 알린다. 취소한 수를 돌려준다 */
  async cancelUnpaidOrders(sellerId: string): Promise<number> {
    const orders = await this.prisma.order.findMany({
      where: {
        store: { sellerId, ...NOT_SAMPLE_STORE_WHERE },
        orderStatus: { in: UNPAID_STATUSES },
      },
      select: { id: true, orderStatus: true },
    });
    let canceled = 0;
    for (const order of orders) {
      // 읽은 상태 그대로일 때만 — 그사이 손님이 입금했다고 눌렀으면 취소하지 않는다
      const { count } = await this.prisma.order.updateMany({
        where: { id: order.id, orderStatus: order.orderStatus },
        data: {
          orderStatus: OrderStatus.CANCEL_COMPLETED,
          canceledAt: new Date(),
          sellerCancelReason: ORDER_SELLER_SUSPENDED_CANCEL_REASON,
        },
      });
      if (count === 0) continue;
      canceled += 1;
      this.orderLifecycleHookService.afterOrderStatusTransition({
        orderId: order.id,
        fromStatus: order.orderStatus as OrderStatus,
        toStatus: OrderStatus.CANCEL_COMPLETED,
        source: ORDER_STATUS_TRANSITION_SOURCE.SELLER_SUSPENDED,
      });
    }
    return canceled;
  }
}
