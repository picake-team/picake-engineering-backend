import { Module } from "@nestjs/common";
import { OpsAlertModule } from "@apps/backend/modules/ops-alert/ops-alert.module";
import { StoreService } from "@apps/backend/modules/store/store.service";
import { StoreCreateService } from "@apps/backend/modules/store/services/store-create.service";
import { StoreListService } from "@apps/backend/modules/store/services/store-list.service";
import { StoreUpdateService } from "@apps/backend/modules/store/services/store-update.service";
import { StoreBusinessCalendarService } from "@apps/backend/modules/store/services/store-business-calendar.service";
import { BusinessModule } from "@apps/backend/modules/business/business.module";
import { DatabaseModule } from "@apps/backend/infra/database/database.module";
import { LikeModule } from "@apps/backend/modules/like/like.module";
import { NaverPlaceModule } from "@apps/backend/modules/naver-place/naver-place.module";
import { StoreNaverPlaceService } from "@apps/backend/modules/store/services/store-naver-place.service";
import { StoreLinkStatsService } from "@apps/backend/modules/store/services/store-link-stats.service";
import { StoreVisitService } from "@apps/backend/modules/store/services/store-visit.service";
import { StoreDemoService } from "@apps/backend/modules/store/services/store-demo.service";
import { UploadModule } from "@apps/backend/modules/upload/upload.module";

/**
 * 스토어 관련 모듈
 */
import { NotificationModule } from "@apps/backend/modules/notification/notification.module";

@Module({
  imports: [
    BusinessModule,
    DatabaseModule,
    LikeModule,
    NaverPlaceModule,
    OpsAlertModule,
    NotificationModule,
    UploadModule,
  ],
  providers: [
    StoreService,
    StoreCreateService,
    StoreListService,
    StoreUpdateService,
    StoreBusinessCalendarService,
    StoreNaverPlaceService,
    StoreLinkStatsService,
    StoreVisitService,
    StoreDemoService,
  ],
  exports: [
    StoreService,
    StoreCreateService,
    StoreUpdateService,
    StoreListService,
    StoreBusinessCalendarService,
    StoreNaverPlaceService,
    StoreLinkStatsService,
    StoreVisitService,
    StoreDemoService,
  ],
})
export class StoreModule {}
