import { ApiProperty } from "@nestjs/swagger";
import { StoreVisitSource } from "@apps/backend/infra/database/prisma/generated/client";
import {
  SellerOrderStatisticsHourlyDto,
  SellerOrderStatisticsWeekdayDto,
} from "@apps/backend/modules/statistics/seller/dto/seller-order-statistics-overview.dto";

/** 기간 합계 */
export class SellerVisitorTotalsDto {
  @ApiProperty({ description: "방문한 손님 수(같은 기기는 한 번)", example: 42 })
  visitors: number;

  @ApiProperty({
    description: "상품 조회 수(같은 기기가 30분 안에 다시 본 것은 한 번)",
    example: 97,
  })
  productViews: number;

  @ApiProperty({ description: "새로 눌러 지금도 남아 있는 좋아요 수(스토어 + 상품)", example: 8 })
  newLikes: number;

  @ApiProperty({ description: "예약 신청 수(취소된 예약 포함)", example: 5 })
  reservations: number;
}

/** 바로 앞 같은 길이 기간의 합계 */
export class SellerVisitorPreviousTotalsDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    description: "그 기간에 아직 세지 않았으면 null(0으로 보이면 손님이 없었던 줄 안다)",
  })
  visitors: number | null;

  @ApiProperty({ type: Number, nullable: true, description: "그 기간에 아직 세지 않았으면 null" })
  productViews: number | null;

  @ApiProperty()
  newLikes: number;

  @ApiProperty()
  reservations: number;
}

export class SellerVisitorChartPointDto {
  @ApiProperty({ description: "그날, 또는 그 주의 첫날(YYYY-MM-DD)", example: "2027-01-04" })
  date: string;

  @ApiProperty({ description: "방문한 손님 수" })
  visitors: number;
}

export class SellerVisitorChartDto {
  @ApiProperty({ enum: ["DAY", "WEEK"], description: "막대 하나가 하루인지 한 주(월~일)인지" })
  unit: "DAY" | "WEEK";

  @ApiProperty({ type: [SellerVisitorChartPointDto] })
  points: SellerVisitorChartPointDto[];
}

/** 예약까지. 사람 수이고 방문한 손님이 가장 많다 */
export class SellerVisitorFunnelDto {
  @ApiProperty({ description: "방문한 손님" })
  visitors: number;

  @ApiProperty({ description: "상품을 본 손님" })
  productViewers: number;

  @ApiProperty({ description: "예약·견적을 시작한 손님" })
  starters: number;

  @ApiProperty({ description: "예약 신청·견적 요청을 보낸 손님" })
  senders: number;
}

export class SellerVisitorProductDto {
  @ApiProperty()
  productId: string;

  @ApiProperty()
  productName: string;

  @ApiProperty({ description: "조회 수" })
  views: number;

  @ApiProperty({ description: "새 좋아요 수" })
  newLikes: number;
}

export class SellerVisitorSourceDto {
  @ApiProperty({ enum: StoreVisitSource })
  source: StoreVisitSource;

  @ApiProperty({
    description:
      "손님 수. 손님마다 한 곳(보낸 링크로 온 적이 있으면 보낸 링크, 아니면 처음 온 곳)이라 더하면 방문한 손님 수와 같다",
  })
  visitors: number;
}

/** 문의한 손님(사람 수) */
export class SellerVisitorInquiriesDto {
  @ApiProperty({ description: "Picake 채팅에 글을 쓴 손님" })
  chat: number;

  @ApiProperty({ description: "카카오톡 채널을 연 손님" })
  kakao: number;

  @ApiProperty({ description: "전화를 누른 손님" })
  phone: number;

  @ApiProperty({ description: "인스타그램을 연 손님" })
  instagram: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: "채팅에서 손님 글에 답하기까지 걸린 시간의 가운데 값(분). 답한 적이 없으면 null",
  })
  chatReplyMinutes: number | null;
}

/** GET /statistics/visitors/overview 응답 본문 (기획 I-119, 통계 "손님" 탭) */
export class SellerVisitorOverviewResponseDto {
  @ApiProperty({
    description: "방문을 세기 시작한 날(YYYY-MM-DD). 이보다 앞은 숫자가 없다",
    example: "2027-01-05",
  })
  countedFrom: string;

  @ApiProperty({ type: SellerVisitorTotalsDto })
  totals: SellerVisitorTotalsDto;

  @ApiProperty({ type: SellerVisitorPreviousTotalsDto })
  previous: SellerVisitorPreviousTotalsDto;

  @ApiProperty({ type: SellerVisitorChartDto })
  chart: SellerVisitorChartDto;

  @ApiProperty({
    type: [SellerOrderStatisticsWeekdayDto],
    description: "요일별 방문한 손님(월~일)",
  })
  weekdayVisitors: SellerOrderStatisticsWeekdayDto[];

  @ApiProperty({
    type: [SellerOrderStatisticsHourlyDto],
    description: "시간대별 방문한 손님(0~23시)",
  })
  hourlyVisitors: SellerOrderStatisticsHourlyDto[];

  @ApiProperty({ type: SellerVisitorFunnelDto })
  funnel: SellerVisitorFunnelDto;

  @ApiProperty({
    type: [SellerVisitorProductDto],
    description: "조회가 많은 순 10개. 조회가 없는 상품도 0으로 넣는다",
  })
  topProductsByViews: SellerVisitorProductDto[];

  @ApiProperty({ type: [SellerVisitorProductDto], description: "새 좋아요가 많은 순 10개" })
  topProductsByLikes: SellerVisitorProductDto[];

  @ApiProperty({
    type: [SellerVisitorSourceDto],
    description: "손님이 많은 순(그 밖은 맨 끝), 모든 곳(0 포함)",
  })
  sources: SellerVisitorSourceDto[];

  @ApiProperty({ type: SellerVisitorInquiriesDto })
  inquiries: SellerVisitorInquiriesDto;
}

/** GET /statistics/visitors/summary 응답 본문 (홈 "이번 주 통계") */
export class SellerVisitorSummaryResponseDto {
  @ApiProperty({ description: "방문한 손님 수" })
  visitors: number;

  @ApiProperty({ description: "상품 조회 수" })
  productViews: number;

  @ApiProperty({ description: "새 좋아요 수" })
  newLikes: number;
}
