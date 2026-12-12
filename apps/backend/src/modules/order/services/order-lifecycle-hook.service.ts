import { Injectable } from "@nestjs/common";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import type { OrderStatusTransitionPayload } from "@apps/backend/modules/order/types/order-lifecycle.types";
import { NotificationOrderDispatchService } from "@apps/backend/modules/notification/services/notification-order-dispatch.service";
import { OrderOpsAlertService } from "@apps/backend/modules/order/services/order-ops-alert.service";

/**
 * 주문 상태 전환 후 후처리 확장 지점.
 * 푸시/알림톡, @nestjs/event-emitter, 메시지 큐, Outbox 테이블 등은 여기서 연결합니다.
 * HTTP 응답을 막지 않도록 비동기로만 이어집니다.
 */
@Injectable()
export class OrderLifecycleHookService {
  constructor(
    private readonly notificationOrderDispatchService: NotificationOrderDispatchService,
    private readonly orderOpsAlertService: OrderOpsAlertService,
  ) {}

  afterOrderStatusTransition(payload: OrderStatusTransitionPayload): void {
    void this.dispatchAsync(payload);
    void this.notificationOrderDispatchService.handleOrderStatusTransition(payload);
    // 운영자 디스코드 알림(예약 신청·자동 취소) — 던지지 않고 기다리지 않는다
    this.orderOpsAlertService.handleTransition(payload);
  }

  /** 손님이 환불 계좌를 넣거나 고친 뒤(상태는 그대로). 사장님에게 알린다 */
  afterRefundAccountSubmitted(orderId: string, changed: boolean): void {
    void this.notificationOrderDispatchService.handleRefundAccountSubmitted(orderId, changed);
  }

  /**
   * 취소된 주문에 손님이 "입금 완료"를 눌러 입금자명을 처음 남긴 뒤(상태는 그대로).
   * 입금 마감으로 자동 취소된 주문이면 실제로 입금했을 수 있어 운영자에게 알린다 — 던지지 않고 기다리지 않는다
   */
  afterLatePaymentClaim(orderId: string): void {
    this.orderOpsAlertService.handleLatePaymentClaim(orderId);
  }

  private async dispatchAsync(payload: OrderStatusTransitionPayload): Promise<void> {
    LoggerUtil.log(
      `[OrderLifecycle] ${payload.source} order=${payload.orderId} ${payload.fromStatus} → ${payload.toStatus}`,
    );
  }
}
