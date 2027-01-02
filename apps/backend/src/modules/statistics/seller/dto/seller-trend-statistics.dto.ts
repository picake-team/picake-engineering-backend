import { ApiProperty, PickType } from "@nestjs/swagger";
import { SearchTrendItemResponseDto } from "@apps/backend/modules/search-trend/dto/search-trend.dto";

export class SellerUpcomingTrendDto {
  @ApiProperty({ example: "설날 떡케이크", description: "화면에 보이는 말" })
  label: string;

  @ApiProperty({ example: "2027-02-01", description: "가장 많이 찾을 주의 월요일(YYYY-MM-DD)" })
  peakWeekStart: string;
}

export class SellerRisingTrendDto extends PickType(SearchTrendItemResponseDto, [
  "rank",
  "label",
  "change",
] as const) {}

export class SellerRisingTrendsDto {
  @ApiProperty({
    example: "2027-01-01",
    nullable: true,
    type: String,
    description: "어느 날까지의 네이버 검색으로 매겼는지(한국 날짜). 아직 받지 못했으면 null",
  })
  basedOn: string | null;

  @ApiProperty({ type: [SellerRisingTrendDto], description: "최대 10개, 순위 순" })
  items: SellerRisingTrendDto[];
}

export class SellerTrendsResponseDto {
  @ApiProperty({
    type: [SellerUpcomingTrendDto],
    description:
      "곧 많이 찾을 케이크. 작년 네이버 검색 기준, 최대 5개, 먼저 오는 순. 받지 못했으면 빈 목록",
  })
  upcoming: SellerUpcomingTrendDto[];

  @ApiProperty({
    type: SellerRisingTrendsDto,
    description: "지금 뜨는 케이크. 손님 화면의 요즘 뜨는 검색어와 같은 순위",
  })
  rising: SellerRisingTrendsDto;
}
