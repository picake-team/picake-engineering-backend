import { ApiProperty } from "@nestjs/swagger";

export class SellerOrderPickStatDto {
  @ApiProperty({ description: "크기 이름 또는 고른 옵션값", example: "1호" })
  label: string;

  @ApiProperty({ description: "그것을 고른 주문 수" })
  orders: number;
}

/** 다시 온 손님 */
export class SellerOrderReturningStatDto {
  @ApiProperty({ description: "기간 안에 주문한 손님 수" })
  customers: number;

  @ApiProperty({ description: "그중 이 스토어에서 픽업까지 마친 주문이 두 번 이상 있는 손님 수" })
  returningCustomers: number;
}

/** 견적. 기간 안에 받은 요청이 어디까지 갔는지라 뒤로 갈수록 같거나 적다 */
export class SellerOrderQuoteStatDto {
  @ApiProperty({ description: "받은 요청" })
  received: number;

  @ApiProperty({ description: "그중 견적을 보낸 것" })
  sent: number;

  @ApiProperty({ description: "그중 예약한 것(취소된 예약 포함)" })
  reserved: number;
}

/** 취소한 주문 수. 주문마다 한 까닭 */
export class SellerOrderCancelStatDto {
  @ApiProperty({ description: "손님이 취소·환불을 요청함" })
  customer: number;

  @ApiProperty({ description: "입금 마감이 지나 자동으로 취소됨" })
  unpaid: number;

  @ApiProperty({ description: "사장님이 취소함" })
  seller: number;

  @ApiProperty({ description: "픽업 날이 지나도록 예약을 확인하지 않아 자동으로 취소됨" })
  unconfirmed: number;
}

/** GET /statistics/orders/insights 응답 본문 (기획 I-119, 통계 "주문" 탭에 더한 것) */
export class SellerOrderInsightsResponseDto {
  @ApiProperty({
    type: [SellerOrderPickStatDto],
    description: "많이 고른 크기 5개. 모자라면 지금 상품의 크기를 0으로 채운다",
  })
  sizes: SellerOrderPickStatDto[];

  @ApiProperty({
    type: [SellerOrderPickStatDto],
    description: "많이 고른 맛·옵션 5개(글·사진으로 받는 옵션은 뺌)",
  })
  options: SellerOrderPickStatDto[];

  @ApiProperty({
    type: [Number],
    description: "픽업 며칠 전에 예약했는지 주문 수 8칸: 당일, 1일 … 6일, 7일 이상(한국 날짜)",
    example: [0, 1, 3, 10, 2, 2, 1, 2],
  })
  leadDays: number[];

  @ApiProperty({ type: SellerOrderReturningStatDto })
  returning: SellerOrderReturningStatDto;

  @ApiProperty({ type: SellerOrderQuoteStatDto })
  quotes: SellerOrderQuoteStatDto;

  @ApiProperty({ type: SellerOrderCancelStatDto })
  cancels: SellerOrderCancelStatDto;
}
