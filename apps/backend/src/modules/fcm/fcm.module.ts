import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { DatabaseModule } from "@apps/backend/infra/database/database.module";
import { FcmService } from "@apps/backend/modules/fcm/fcm.service";
import { OpsAlertModule } from "@apps/backend/modules/ops-alert/ops-alert.module";
import { ConsumerFcmTokenService } from "@apps/backend/modules/fcm/services/consumer-fcm-token.service";
import { ConsumerFcmPushService } from "@apps/backend/modules/fcm/services/consumer-fcm-push.service";
import { ConsumerOrderFcmPushService } from "@apps/backend/modules/fcm/services/consumer-order-fcm-push.service";
import { SellerFcmTokenService } from "@apps/backend/modules/fcm/services/seller-fcm-token.service";
import { SellerFcmPushService } from "@apps/backend/modules/fcm/services/seller-fcm-push.service";
import { SellerMorningSummaryService } from "@apps/backend/modules/fcm/services/seller-morning-summary.service";

/**
 * Firebase Cloud Messaging 모듈
 * - FcmService: Firebase Admin SDK 초기화 및 앱(손님·판매자) FCM 푸시 발송
 * - ConsumerFcmPushService: 구매자 대상 공용 푸시 발송 + 무효 토큰 정리
 * - ConsumerOrderFcmPushService: 주문 알림 전용 페이로드 구성
 * - SellerFcmTokenService / SellerFcmPushService: 판매자 앱(기획 I-48) 토큰·푸시 (주문 알림, 테스트 알림)
 * - SellerMorningSummaryService: 판매자 앱 아침 요약(매일 8시, 그날 픽업이 있는 스토어마다 한 번)
 * - 환경변수 미설정 시 비활성화 상태로 동작 (오류 없이 skip)
 */
@Module({
  imports: [ConfigModule, DatabaseModule, OpsAlertModule],
  providers: [
    FcmService,
    ConsumerFcmTokenService,
    ConsumerFcmPushService,
    ConsumerOrderFcmPushService,
    SellerFcmTokenService,
    SellerFcmPushService,
    SellerMorningSummaryService,
  ],
  exports: [
    FcmService,
    ConsumerFcmTokenService,
    ConsumerFcmPushService,
    ConsumerOrderFcmPushService,
    SellerFcmTokenService,
    SellerFcmPushService,
  ],
})
export class FcmModule {}
