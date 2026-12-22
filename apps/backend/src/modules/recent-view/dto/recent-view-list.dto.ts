import { ApiProperty } from "@nestjs/swagger";
import { PaginationRequestDto } from "@apps/backend/common/dto/pagination-request.dto";
import { PaginationMetaResponseDto } from "@apps/backend/common/dto/pagination-response.dto";
import { ProductResponseDto } from "@apps/backend/modules/product/dto/product-detail.dto";

/**
 * 최근 본 상품 목록 조회 요청 DTO
 * 최근 본 목록은 viewedAt 기준 최신순으로 고정 정렬됩니다.
 */
export class GetRecentViewedProductsRequestDto extends PaginationRequestDto {}

/** 최근 본 상품 하나: 상품 응답 + 손님이 마지막으로 본 시각(화면이 날짜로 묶음) */
export class RecentViewedProductResponseDto extends ProductResponseDto {
  @ApiProperty({
    description:
      "손님이 이 상품을 마지막으로 본 시각(ISO). 화면은 이 날짜로 묶는다 — 상품의 updatedAt(사장님이 고친 시각)으로 묶어 오늘 본 상품이 지난 날짜 아래 나오던 것(12-23)",
    example: "2026-12-23T03:00:00.000Z",
  })
  viewedAt: Date;
}

/** 최근 본 상품 목록 응답 */
export class RecentViewedProductListResponseDto {
  @ApiProperty({
    description: "최근 본 상품 목록(본 시각 최신순)",
    type: [RecentViewedProductResponseDto],
  })
  data: RecentViewedProductResponseDto[];

  @ApiProperty({ description: "페이지네이션 메타 정보", type: PaginationMetaResponseDto })
  meta: PaginationMetaResponseDto;
}
