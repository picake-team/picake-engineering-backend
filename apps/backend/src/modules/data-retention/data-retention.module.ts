import { Module } from "@nestjs/common";
import { DataRetentionService } from "@apps/backend/modules/data-retention/services/data-retention.service";
import { UploadModule } from "@apps/backend/modules/upload/upload.module";
import { LocationUsageService } from "@apps/backend/modules/data-retention/services/location-usage.service";

/** 보관 기간이 지난 기록 지우기와 위치 이용 기록(처리방침 제4조·위치정보 이용약관 제4조) */
@Module({
  imports: [UploadModule],
  providers: [DataRetentionService, LocationUsageService],
  exports: [LocationUsageService],
})
export class DataRetentionModule {}
