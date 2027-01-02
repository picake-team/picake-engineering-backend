import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import type { OrderStatusTransitionPayload } from "@apps/backend/modules/order/types/order-lifecycle.types";
import {
  buildSellerOrderNotificationCopy,
  buildSellerOrderSummaryBody,
  buildSellerRefundAccountNotificationCopy,
  type OrderNotificationCopy,
  shouldSendSellerOrderPush,
  withSellerStorePrefix,
} from "@apps/backend/modules/notification/utils/seller-order-notification-copy.util";
import {
  buildPaymentFinalReminderNotificationCopy,
  buildPaymentReminderNotificationCopy,
  buildPickupReminderNotificationCopy,
  buildUserOrderNotificationCopy,
} from "@apps/backend/modules/notification/utils/user-order-notification-copy.util";
import {
  buildPaymentPendingExtraAlimtalkPayload,
  buildPaymentReminderAlimtalkPayload,
  buildPickupReminderAlimtalkPayload,
  buildUserOrderAlimtalkPayload,
  type UserOrderAlimtalkOrderInfo,
  type UserOrderAlimtalkPayload,
} from "@apps/backend/modules/notification/utils/user-order-alimtalk.util";
import { NotificationService } from "@apps/backend/modules/notification/services/notification.service";
import { NotificationGateway } from "@apps/backend/modules/notification/gateways/notification.gateway";
import { ConsumerOrderFcmPushService } from "@apps/backend/modules/fcm/services/consumer-order-fcm-push.service";
import { SellerFcmPushService } from "@apps/backend/modules/fcm/services/seller-fcm-push.service";
import { ConsumerOrderAlimtalkService } from "@apps/backend/modules/solapi/services/consumer-order-alimtalk.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { isSampleStoreBusinessNo } from "@apps/backend/modules/store/constants/store.constants";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { decryptBankAccountNumber } from "@apps/backend/common/utils/bank-account-encryption.util";

const USER_ORDER_NOTIFICATION_SELECT = {
  consumerId: true,
  productId: true,
  storeId: true,
  orderNumber: true,
  storeName: true,
  productName: true,
  totalPrice: true,
  extraPrice: true,
  extraPriceReason: true,
  pickupDate: true,
  pickupRoadAddress: true,
  pickupAddress: true,
  pickupDetailAddress: true,
  pickupLatitude: true,
  pickupLongitude: true,
  paymentPendingDeadlineAt: true,
  sellerCancelReason: true,
  sellerCancelRefundPendingReason: true,
  reservationContactName: true,
  reservationPhone: true,
  consumer: { select: { phone: true, name: true } },
  store: {
    select: { bankName: true, bankAccountNumber: true, accountHolderName: true },
  },
} as const;

/**
 * 주문 라이프사이클 훅에서 호출되어, 판매자·구매자 주문 알림을 처리합니다.
 *
 * 구매자 알림 발송 흐름:
 *   1. DB 저장 (UserNotification)
 *   2. Socket.IO 실시간 발송 → 앱 내 WebView가 포그라운드인 경우 즉시 수신
 *   3. FCM 푸시 발송       → 앱이 백그라운드이거나 종료된 경우 휴대폰이 시스템 알림으로 표시
 *   4. 카카오 알림톡 발송   → 앱 미설치·미접속 사용자에게도 도달 (등록된 템플릿이 있는 상태만)
 */
@Injectable()
export class NotificationOrderDispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly notificationService: NotificationService,
    private readonly notificationGateway: NotificationGateway,
    private readonly consumerOrderFcmPushService: ConsumerOrderFcmPushService,
    private readonly consumerOrderAlimtalkService: ConsumerOrderAlimtalkService,
    private readonly sellerFcmPushService: SellerFcmPushService,
  ) {}

  async handleOrderStatusTransition(payload: OrderStatusTransitionPayload): Promise<void> {
    await this.dispatchSellerOrderNotification(payload);
    await this.dispatchUserOrderNotification(payload);
  }

  /**
   * 픽업 24시간 전 구매자 안내(인앱·FCM·알림톡).
   * 호출 측에서 `pickupReminderSentAt`을 먼저 확정한 뒤 호출합니다.
   */
  async handlePickupReminder(orderId: string): Promise<void> {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: USER_ORDER_NOTIFICATION_SELECT,
      });
      if (!order) return;

      const copy = buildPickupReminderNotificationCopy();
      const alimtalk = buildPickupReminderAlimtalkPayload(this.toAlimtalkOrderInfo(order, orderId));

      const item = await this.notificationService.createUserWebOrderNotification({
        recipientUserId: order.consumerId,
        title: copy.title,
        body: copy.body,
        storeId: order.storeId,
        orderId,
      });

      this.notificationGateway.emitUserOrderNotification(order.consumerId, item);

      const prefs = await this.notificationService.getOrCreatePreferenceUserWeb(order.consumerId);
      if (prefs.pushNotificationsEnabled) {
        await this.consumerOrderFcmPushService.sendOrderPush({
          consumerId: order.consumerId,
          title: copy.title,
          body: copy.body,
          orderId,
        });
      }

      if (alimtalk) {
        const recipientPhone = order.reservationPhone ?? order.consumer.phone;
        if (recipientPhone) {
          await this.consumerOrderAlimtalkService.sendOrderAlimtalk({
            to: recipientPhone,
            templateId: alimtalk.templateId,
            variables: alimtalk.variables,
            orderId,
          });
        }
      }
    } catch (e) {
      LoggerUtil.log(
        `[NotificationOrderDispatch/pickup-reminder] 실패 order=${orderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "error", {
        module: "notification-order-dispatch",
        channel: "user-pickup-reminder",
        orderId,
      });
    }
  }

  /**
   * 입금 마감 3시간 전 재입금 안내(인앱·FCM·알림톡).
   * 호출 측에서 `paymentReminderSentAt`을 먼저 확정한 뒤 호출합니다.
   */
  async handlePaymentReminder(orderId: string): Promise<void> {
    await this.dispatchPaymentReminder(orderId, buildPaymentReminderNotificationCopy());
  }

  /**
   * 입금 마감 30분 전 2차(최종) 안내. 호출 측에서 `paymentFinalReminderSentAt`을 먼저 확정합니다.
   *
   * 알림톡은 1차와 **같은 템플릿을 재사용**합니다. 카카오 템플릿은 사전 승인이 필요해, 문구가
   * 크게 다르지 않은 2차 안내를 위해 별도 템플릿을 추가하지 않았습니다.
   * (인앱·푸시 문구만 2차 전용으로 분기)
   */
  async handlePaymentFinalReminder(orderId: string): Promise<void> {
    await this.dispatchPaymentReminder(orderId, buildPaymentFinalReminderNotificationCopy());
  }

  private async dispatchPaymentReminder(
    orderId: string,
    copy: { title: string; body: string },
  ): Promise<void> {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: USER_ORDER_NOTIFICATION_SELECT,
      });
      if (!order) return;

      const alimtalk = buildPaymentReminderAlimtalkPayload(
        this.toAlimtalkOrderInfo(order, orderId),
      );

      const item = await this.notificationService.createUserWebOrderNotification({
        recipientUserId: order.consumerId,
        title: copy.title,
        body: copy.body,
        storeId: order.storeId,
        orderId,
      });

      this.notificationGateway.emitUserOrderNotification(order.consumerId, item);

      const prefs = await this.notificationService.getOrCreatePreferenceUserWeb(order.consumerId);
      if (prefs.pushNotificationsEnabled) {
        await this.consumerOrderFcmPushService.sendOrderPush({
          consumerId: order.consumerId,
          title: copy.title,
          body: copy.body,
          orderId,
        });
      }

      if (alimtalk) {
        const recipientPhone = order.reservationPhone ?? order.consumer.phone;
        if (recipientPhone) {
          await this.consumerOrderAlimtalkService.sendOrderAlimtalk({
            to: recipientPhone,
            templateId: alimtalk.templateId,
            variables: alimtalk.variables,
            orderId,
          });
        }
      }
    } catch (e) {
      LoggerUtil.log(
        `[NotificationOrderDispatch/payment-reminder] 실패 order=${orderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "error", {
        module: "notification-order-dispatch",
        channel: "user-payment-reminder",
        orderId,
      });
    }
  }

  /**
   * 스토어 소유 판매자에게 SELLER_WEB 주문 알림 (설정 반영).
   * 판매자가 직접 바꾼 상태가 아니면 판매자 앱 휴대폰 푸시도 보냅니다(기획 I-48, 같은 알림 설정을 따름).
   */
  private async dispatchSellerOrderNotification(
    payload: OrderStatusTransitionPayload,
  ): Promise<void> {
    try {
      const copy = buildSellerOrderNotificationCopy(payload);
      if (!copy) return;
      await this.notifySellerAboutOrder(payload.orderId, copy, shouldSendSellerOrderPush(payload));
    } catch (e) {
      LoggerUtil.log(
        `[NotificationOrderDispatch/seller] 실패 order=${payload.orderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "error", {
        module: "notification-order-dispatch",
        channel: "seller",
        orderId: payload.orderId,
        source: payload.source,
      });
    }
  }

  /**
   * 손님이 환불 계좌를 넣거나 고쳤을 때 사장님에게 알립니다(사장님이 바꾼 환불 대기·관리자가 되돌린 주문).
   * 상태가 바뀌지 않아 상태 알림과 따로 보내고, 같은 주문 알림 설정을 따릅니다. 사장님이 모르는 변화라 휴대폰 푸시도 보냅니다.
   */
  async handleRefundAccountSubmitted(orderId: string, changed: boolean): Promise<void> {
    try {
      await this.notifySellerAboutOrder(
        orderId,
        buildSellerRefundAccountNotificationCopy(changed),
        true,
      );
    } catch (e) {
      LoggerUtil.log(
        `[NotificationOrderDispatch/seller-refund-account] 실패 order=${orderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "error", {
        module: "notification-order-dispatch",
        channel: "seller",
        orderId,
        source: "REFUND_ACCOUNT_SUBMITTED",
      });
    }
  }

  /**
   * 판매자 페이지 안 알림(SELLER_WEB)을 만들고, `sendPush`면 판매자 앱 휴대폰 푸시도 보냅니다.
   * 내용은 상품·픽업 일시(휴대폰 알림과 같은 문구), 상품 이름이 없으면 `copy.body`.
   */
  private async notifySellerAboutOrder(
    orderId: string,
    copy: OrderNotificationCopy,
    sendPush: boolean,
  ): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        storeId: true,
        productName: true,
        totalQuantity: true,
        pickupDate: true,
        store: { select: { sellerId: true, name: true, businessNo: true } },
      },
    });
    if (!order?.store?.sellerId) return;
    const body = buildSellerOrderSummaryBody(order) ?? copy.body;

    const sellerUserId = order.store.sellerId;
    const prefs = await this.notificationService.getOrCreatePreferenceSellerWeb(
      sellerUserId,
      order.storeId,
    );
    if (!prefs.orderNotificationsEnabled) {
      // 화면은 주문 번호로 "이 탭에서 방금 바꾼 주문"을 걸러 두 번 불러오지 않는다
      this.notificationGateway.emitSellerOrdersChanged(sellerUserId, {
        storeId: order.storeId,
        orderId,
      });
      return;
    }

    const item = await this.notificationService.createSellerWebOrderNotification({
      recipientUserId: sellerUserId,
      title: copy.title,
      body,
      storeId: order.storeId,
      orderId,
    });

    this.notificationGateway.emitSellerNotification(sellerUserId, item);

    // 예시 데이터 가게(심사용·예시 스토어)의 예시 주문은 앱 안 알림만 두고 사장님 휴대폰으로는 보내지 않는다
    // (예시 스토어는 실제 사장님 계정이라 입금 마감 자동 취소 같은 알림이 휴대폰으로 가면 진짜 주문으로 안다)
    if (sendPush && !isSampleStoreBusinessNo(order.store.businessNo)) {
      const sellerStoreCount = await this.prisma.store.count({
        where: { sellerId: sellerUserId },
      });
      await this.sellerFcmPushService.sendOrderPush({
        sellerId: sellerUserId,
        storeId: order.storeId,
        orderId,
        title: withSellerStorePrefix(copy.title, order.store.name, sellerStoreCount),
        body,
      });
    }
  }

  /**
   * 구매자에게 USER_WEB 주문 알림을 발송합니다.
   *
   * - Socket.IO: 앱 내 WebView가 포그라운드일 때 즉시 수신
   * - FCM 푸시: 앱이 백그라운드·종료 상태일 때 휴대폰이 시스템 알림으로 표시
   * - 카카오 알림톡: 앱 미설치·미접속 사용자에게도 도달 (등록된 템플릿이 있는 상태만)
   */
  private async dispatchUserOrderNotification(
    payload: OrderStatusTransitionPayload,
  ): Promise<void> {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: payload.orderId },
        select: USER_ORDER_NOTIFICATION_SELECT,
      });
      if (!order) return;

      const copy = buildUserOrderNotificationCopy(payload, order);
      if (copy) {
        const item = await this.notificationService.createUserWebOrderNotification({
          recipientUserId: order.consumerId,
          title: copy.title,
          body: copy.body,
          storeId: order.storeId,
          orderId: payload.orderId,
        });

        this.notificationGateway.emitUserOrderNotification(order.consumerId, item);

        const prefs = await this.notificationService.getOrCreatePreferenceUserWeb(order.consumerId);
        if (prefs.pushNotificationsEnabled) {
          await this.consumerOrderFcmPushService.sendOrderPush({
            consumerId: order.consumerId,
            title: copy.title,
            body: copy.body,
            orderId: payload.orderId,
          });
        }
      }

      // 앱 알림을 먼저 보낸다 — 새 템플릿이 승인됐는지 솔라피에 묻는 동안 앱 알림까지 늦어지지 않게
      const alimtalk = await this.pickUserOrderAlimtalk(
        payload,
        this.toAlimtalkOrderInfo(order, payload.orderId),
      );
      if (alimtalk) {
        const recipientPhone = order.reservationPhone ?? order.consumer.phone;
        if (recipientPhone) {
          await this.consumerOrderAlimtalkService.sendOrderAlimtalk({
            to: recipientPhone,
            templateId: alimtalk.templateId,
            variables: alimtalk.variables,
            orderId: payload.orderId,
          });
        }
      }
    } catch (e) {
      LoggerUtil.log(
        `[NotificationOrderDispatch/user] 실패 order=${payload.orderId}: ${e instanceof Error ? e.message : String(e)}`,
      );
      SentryUtil.captureException(e, "error", {
        module: "notification-order-dispatch",
        channel: "user",
        orderId: payload.orderId,
        source: payload.source,
      });
    }
  }

  /** 추가 금액을 더한 예약이면 추가 금액 줄이 있는 입금 안내로. 카카오 승인 전이면 지금 입금 안내(결제금액은 더한 금액) */
  private async pickUserOrderAlimtalk(
    payload: OrderStatusTransitionPayload,
    info: UserOrderAlimtalkOrderInfo,
  ): Promise<UserOrderAlimtalkPayload | null> {
    const withExtra = buildPaymentPendingExtraAlimtalkPayload(payload, info);
    if (
      withExtra &&
      (await this.consumerOrderAlimtalkService.isTemplateApproved(withExtra.templateId))
    ) {
      return withExtra;
    }
    return buildUserOrderAlimtalkPayload(payload, info);
  }

  private toAlimtalkOrderInfo(
    order: {
      /** 견적으로 만든 예약은 상품이 없다(null) */
      productId?: string | null;
      orderNumber: string;
      storeName: string | null;
      productName: string | null;
      totalPrice: number;
      extraPrice: number;
      extraPriceReason: string | null;
      pickupDate: Date | null;
      pickupRoadAddress: string | null;
      pickupAddress: string | null;
      pickupDetailAddress: string | null;
      pickupLatitude: number | null;
      pickupLongitude: number | null;
      paymentPendingDeadlineAt: Date | null;
      sellerCancelReason: string | null;
      sellerCancelRefundPendingReason: string | null;
      reservationContactName: string | null;
      consumer: { name: string | null };
      store: {
        bankName: string | null;
        bankAccountNumber: string | null;
        accountHolderName: string | null;
      } | null;
    },
    orderId: string,
  ): UserOrderAlimtalkOrderInfo {
    return {
      productId: order.productId,
      publicUserDomain: this.configService.get<string>("PUBLIC_USER_DOMAIN") ?? "",
      orderId,
      orderNumber: order.orderNumber,
      storeName: order.storeName,
      consumerName: order.consumer.name,
      reservationContactName: order.reservationContactName,
      productName: order.productName,
      totalPrice: order.totalPrice,
      extraPrice: order.extraPrice,
      extraPriceReason: order.extraPriceReason,
      pickupDate: order.pickupDate,
      pickupRoadAddress: order.pickupRoadAddress,
      pickupAddress: order.pickupAddress,
      pickupDetailAddress: order.pickupDetailAddress,
      pickupLatitude: order.pickupLatitude,
      pickupLongitude: order.pickupLongitude,
      paymentPendingDeadlineAt: order.paymentPendingDeadlineAt,
      storeBankName: order.store?.bankName ?? null,
      storeBankAccountNumber: decryptBankAccountNumber(order.store?.bankAccountNumber),
      storeAccountHolderName: order.store?.accountHolderName ?? null,
      sellerCancelReason: order.sellerCancelReason,
      sellerCancelRefundPendingReason: order.sellerCancelRefundPendingReason,
    };
  }
}
