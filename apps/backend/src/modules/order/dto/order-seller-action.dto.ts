import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsEnum,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";
import {
  ORDER_ERROR_MESSAGES,
  ORDER_EXTRA_PRICE_LIMITS,
  OrderStatus,
  SWAGGER_EXAMPLES,
} from "@apps/backend/modules/order/constants/order.constants";

/**
 * 판매자 주문 상태 변경 요청 DTO
 * (`order-user-action.dto.ts`의 사용자 액션과 대응)
 */
export class UpdateOrderStatusRequestDto {
  @ApiProperty({
    description:
      "변경할 주문 상태. 입금대기(예약신청에서만)·예약확정(입금대기·입금완료)·픽업완료·취소완료·취소환불대기·취소환불완료·노쇼 등 전환 규칙은 API 설명 및 `isSellerTransitionAllowed`를 따릅니다.",
    enum: OrderStatus,
    example: OrderStatus.PAYMENT_PENDING,
  })
  @IsNotEmpty()
  @IsEnum(OrderStatus)
  orderStatus: OrderStatus;

  @ApiPropertyOptional({
    description:
      "취소완료(CANCEL_COMPLETED)로 변경할 때 필수. 판매자 예약 취소 사유(예약신청·입금대기에서만 해당 전환 가능).",
    maxLength: 2000,
  })
  @ValidateIf((o: UpdateOrderStatusRequestDto) => o.orderStatus === OrderStatus.CANCEL_COMPLETED)
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  sellerCancelReason?: string;

  @ApiPropertyOptional({
    description: "노쇼(NO_SHOW)로 변경할 때 필수. 픽업대기에서만 해당 전환 가능.",
    maxLength: 2000,
  })
  @ValidateIf((o: UpdateOrderStatusRequestDto) => o.orderStatus === OrderStatus.NO_SHOW)
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  sellerNoShowReason?: string;

  @ApiPropertyOptional({
    description:
      "취소환불대기(CANCEL_REFUND_PENDING)로 변경할 때 필수. 판매자가 직접 전환할 때의 사유(사용자 취소·환불 요청 사유 `refundRequestReason`과 별도).",
    maxLength: 2000,
  })
  @ValidateIf(
    (o: UpdateOrderStatusRequestDto) => o.orderStatus === OrderStatus.CANCEL_REFUND_PENDING,
  )
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  sellerCancelRefundPendingReason?: string;

  @ApiPropertyOptional({
    description:
      "입금대기(PAYMENT_PENDING, 예약 확인)로 바꿀 때만. 예약 금액에 더할 금액(원)이고 총 금액(totalPrice)에 더해집니다. 없거나 0이면 더하지 않습니다. 견적으로 만든 예약에는 더할 수 없습니다.",
    minimum: 0,
    maximum: ORDER_EXTRA_PRICE_LIMITS.MAX_PRICE,
    example: 8000,
  })
  @IsOptional()
  @IsInt({ message: ORDER_ERROR_MESSAGES.EXTRA_PRICE_INVALID })
  @Min(0, { message: ORDER_ERROR_MESSAGES.EXTRA_PRICE_INVALID })
  @Max(ORDER_EXTRA_PRICE_LIMITS.MAX_PRICE, { message: ORDER_ERROR_MESSAGES.EXTRA_PRICE_INVALID })
  extraPrice?: number;

  @ApiPropertyOptional({
    description: "추가 금액(extraPrice)의 내용. 금액을 더하면 필수이고 손님에게 그대로 보입니다.",
    maxLength: ORDER_EXTRA_PRICE_LIMITS.MAX_REASON_LENGTH,
    example: "꽃 추가",
  })
  @IsOptional()
  // 알림·인쇄·엑셀에 한 줄로 들어가는 글이라 줄바꿈을 없앤다
  @Transform(({ value }) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : value))
  @IsString()
  @MaxLength(ORDER_EXTRA_PRICE_LIMITS.MAX_REASON_LENGTH, {
    message: ORDER_ERROR_MESSAGES.EXTRA_PRICE_REASON_TOO_LONG,
  })
  extraPriceReason?: string;

  @ApiPropertyOptional({
    description:
      "입금대기(예약 확인)로 바꿀 때, 사장님이 화면에서 본 예약의 `updatedAt`. 그 뒤 손님이 옵션·픽업 시간을 바꿨으면 바꾸지 않고 400으로 알립니다. 보내지 않으면 견주지 않습니다.",
    example: SWAGGER_EXAMPLES.ORDER_DATA.updatedAt,
  })
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;
}

/**
 * 주문 상태 관련 PATCH 공통 응답 (`{ id }`).
 * 사용자 주문 액션(입금완료·취소 등)과 판매자 상태 변경 모두에서 사용합니다.
 */
export class UpdateOrderStatusResponseDto {
  @ApiProperty({
    description: "주문 ID",
    example: SWAGGER_EXAMPLES.ORDER_DATA.id,
  })
  id: string;
}
