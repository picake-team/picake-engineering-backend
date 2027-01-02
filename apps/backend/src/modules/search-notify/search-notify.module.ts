import { Module } from "@nestjs/common";
import { SearchNotifyService } from "@apps/backend/modules/search-notify/search-notify.service";

/** 새 가게·상품 주소를 네이버에 알리기(기획 I-116) */
@Module({ providers: [SearchNotifyService] })
export class SearchNotifyModule {}
