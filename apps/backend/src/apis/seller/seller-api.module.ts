import { QuoteRequestModule } from "@apps/backend/modules/quote-request/quote-request.module";
import { SellerQuoteController } from "@apps/backend/apis/seller/controllers/quote.controller";
import { ChatModule } from "@apps/backend/modules/chat/chat.module";
import { SellerChatController } from "@apps/backend/apis/seller/controllers/chat.controller";
import { Module } from "@nestjs/common";
import { AuthModule } from "@apps/backend/modules/auth/auth.module";
import { LoginSessionModule } from "@apps/backend/modules/login-session/login-session.module";
import { ProductModule } from "@apps/backend/modules/product/product.module";
import { SellerProductController } from "./controllers/product.controller";
import { BusinessModule } from "@apps/backend/modules/business/business.module";
import { SellerBusinessController } from "./controllers/business.controller";
import { StoreModule } from "@apps/backend/modules/store/store.module";
import { SellerStoreController } from "@apps/backend/apis/seller/controllers/store.controller";
import { FeedModule } from "@apps/backend/modules/feed/feed.module";
import { SellerFeedController } from "./controllers/feed.controller";
import { OrderModule } from "@apps/backend/modules/order/order.module";
import { StatisticsModule } from "@apps/backend/modules/statistics/statistics.module";
import { NotificationModule } from "@apps/backend/modules/notification/notification.module";
import { SellerOrderController } from "@apps/backend/apis/seller/controllers/order.controller";
import { SellerStatisticsController } from "@apps/backend/apis/seller/controllers/statistics.controller";
import { SellerNotificationController } from "@apps/backend/apis/seller/controllers/notification.controller";
import { SellerHomeController } from "@apps/backend/apis/seller/controllers/home.controller";
import { SellerAuthController } from "@apps/backend/apis/seller/controllers/auth.controller";
import { SellerMypageController } from "@apps/backend/apis/seller/controllers/mypage.controller";
import { SellerHomeModule } from "@apps/backend/modules/seller-home/seller-home.module";
import { UploadModule } from "@apps/backend/modules/upload/upload.module";
import { SellerUploadController } from "@apps/backend/apis/seller/controllers/upload.controller";
import { TermsModule } from "@apps/backend/modules/terms/terms.module";
import { SellerTermsController } from "@apps/backend/apis/seller/controllers/terms.controller";
import { NaverPlaceModule } from "@apps/backend/modules/naver-place/naver-place.module";
import { SellerNaverPlaceController } from "@apps/backend/apis/seller/controllers/naver-place.controller";
import { SellerProductNaverController } from "@apps/backend/apis/seller/controllers/product-naver.controller";
import { ProductNaverModule } from "@apps/backend/modules/product-naver/product-naver.module";
import { FcmModule } from "@apps/backend/modules/fcm/fcm.module";
import { SellerFcmTokenController } from "@apps/backend/apis/seller/controllers/fcm-token.controller";
import { ManualOrderModule } from "@apps/backend/modules/manual-order/manual-order.module";
import { SellerManualOrderController } from "@apps/backend/apis/seller/controllers/manual-order.controller";
import { SellerCalendarFeedController } from "@apps/backend/apis/seller/controllers/calendar-feed.controller";
import { ActAsModule } from "@apps/backend/modules/act-as/act-as.module";
import { AiConnectModule } from "@apps/backend/modules/ai-connect/ai-connect.module";
import { SellerAiConnectionController } from "@apps/backend/apis/seller/controllers/ai-connection.controller";
import { SellerActAsController } from "@apps/backend/apis/seller/controllers/act-as.controller";

/**
 * Seller API 모듈
 *
 * Seller 관련 API를 제공합니다.
 */
@Module({
  imports: [
    QuoteRequestModule,
    UploadModule,
    AuthModule,
    LoginSessionModule,
    BusinessModule,
    SellerHomeModule,
    StoreModule,
    ProductModule,
    FeedModule,
    OrderModule,
    StatisticsModule,
    NotificationModule,
    TermsModule,
    NaverPlaceModule,
    ProductNaverModule,
    FcmModule,
    ChatModule,
    ManualOrderModule,
    ActAsModule,
    AiConnectModule,
  ],
  controllers: [
    SellerQuoteController,
    SellerFcmTokenController,
    SellerUploadController,
    SellerAuthController,
    SellerBusinessController,
    SellerHomeController,
    SellerStoreController,
    SellerProductController,
    SellerOrderController,
    SellerFeedController,
    SellerStatisticsController,
    SellerNotificationController,
    SellerMypageController,
    SellerTermsController,
    SellerNaverPlaceController,
    SellerProductNaverController,
    SellerChatController,
    SellerManualOrderController,
    SellerCalendarFeedController,
    SellerActAsController,
    SellerAiConnectionController,
  ],
})
export class SellerApiModule {}
