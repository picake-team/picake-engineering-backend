import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { ConfigModule } from "@nestjs/config";
import { DatabaseModule } from "@apps/backend/infra/database/database.module";
import { NotificationService } from "@apps/backend/modules/notification/services/notification.service";
import { NotificationOrderDispatchService } from "@apps/backend/modules/notification/services/notification-order-dispatch.service";
import { NotificationGateway } from "@apps/backend/modules/notification/gateways/notification.gateway";
import { SellerStoreNoticeService } from "@apps/backend/modules/notification/services/seller-store-notice.service";
import { SellerWeeklySummaryService } from "@apps/backend/modules/notification/services/seller-weekly-summary.service";
import { FcmModule } from "@apps/backend/modules/fcm/fcm.module";
import { SolapiModule } from "@apps/backend/modules/solapi/solapi.module";

/**
 * 주문 알림 모듈
 * - NotificationService: 알림 저장·목록·설정·읽음 처리
 * - NotificationOrderDispatchService: 주문 상태 전환 → Socket.IO + FCM + 카카오 알림톡 발송
 * - NotificationGateway: Socket.IO `/notifications` (판매자·구매자)
 * - SellerStoreNoticeService: 정산 계좌가 바뀌면 그 사장님에게
 * - SellerWeeklySummaryService: 주간 통계(월요일 10시, 지난주에 온 손님이 있는 스토어마다 한 번)
 */

@Module({
  imports: [DatabaseModule, JwtModule, ConfigModule, FcmModule, SolapiModule],
  providers: [
    NotificationService,
    NotificationGateway,
    NotificationOrderDispatchService,
    SellerStoreNoticeService,
    SellerWeeklySummaryService,
  ],
  exports: [
    NotificationService,
    NotificationOrderDispatchService,
    NotificationGateway,
    SellerStoreNoticeService,
  ],
})
export class NotificationModule {}
