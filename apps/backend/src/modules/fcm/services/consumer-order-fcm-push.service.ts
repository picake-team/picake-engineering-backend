import { Injectable } from "@nestjs/common";
import { ConsumerFcmPushService } from "@apps/backend/modules/fcm/services/consumer-fcm-push.service";
import {
  FCM_ANDROID_CHANNEL_ID,
  FCM_PUSH_TYPE,
  SendConsumerOrderPushParams,
} from "@apps/backend/modules/fcm/types/fcm-push.types";

/**
 * 주문 상태 알림용 구매자 FCM 푸시 발송 서비스.
 * 공용 ConsumerFcmPushService를 이용해 주문 카테고리 페이로드를 구성합니다.
 */
@Injectable()
export class ConsumerOrderFcmPushService {
  constructor(private readonly consumerFcmPushService: ConsumerFcmPushService) {}

  /**
   * 구매자의 등록된 FCM 토큰에 주문 푸시를 발송합니다.
   * data에 orderId·type이 실리고, 앱은 알림을 누르면 `data.path`가 없을 때 `/order/{orderId}`를 엽니다
   * (앱 레포 `docs/bridge-contract.md`).
   */
  async sendOrderPush(params: SendConsumerOrderPushParams): Promise<void> {
    await this.consumerFcmPushService.sendToConsumer({
      consumerId: params.consumerId,
      title: params.title,
      body: params.body,
      data: {
        type: FCM_PUSH_TYPE.ORDER_NOTIFICATION,
        orderId: params.orderId,
      },
      androidChannelId: FCM_ANDROID_CHANNEL_ID.ORDER_NOTIFICATION,
    });
  }
}
