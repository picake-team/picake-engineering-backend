import { ApiProperty } from "@nestjs/swagger";
import {
  SEARCH_TREND_CHANGE,
  type SearchTrendChange,
} from "@apps/backend/modules/search-trend/constants/search-trend.constants";

export class SearchTrendItemResponseDto {
  @ApiProperty({ example: 1, description: "순위(1부터)" })
  rank: number;

  @ApiProperty({ example: "크리스마스 케이크", description: "화면에 보이는 검색어" })
  label: string;

  @ApiProperty({ example: "크리스마스 케이크", description: "누르면 검색창에 넣는 말" })
  query: string;

  @ApiProperty({
    enum: Object.values(SEARCH_TREND_CHANGE),
    example: SEARCH_TREND_CHANGE.UP,
    description: "전날 순위 대비: up·down·same, 전날 10위 안에 없었으면 new",
  })
  change: SearchTrendChange;
}

export class SearchTrendResponseDto {
  @ApiProperty({
    example: "2026-12-12",
    nullable: true,
    type: String,
    description:
      "어느 날까지의 네이버 검색량으로 매겼는지(한국 날짜, 보통 어제). 키가 없거나 아직 받지 못했으면 null",
  })
  basedOn: string | null;

  @ApiProperty({ type: [SearchTrendItemResponseDto], description: "최대 10개, 순위 순" })
  items: SearchTrendItemResponseDto[];
}
