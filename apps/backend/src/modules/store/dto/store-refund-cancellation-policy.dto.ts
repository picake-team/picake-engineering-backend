import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  STORE_REFUND_POLICY_TEXT_MAX_LENGTH,
  SWAGGER_EXAMPLES,
} from "@apps/backend/modules/store/constants/store.constants";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";

/** 환불·취소 규칙 한 줄 (픽업 N일 전, N=0이면 당일) */
export class RefundRuleItemDto {
  @ApiProperty({
    description: "픽업 N일 전 (0=픽업 당일, 1=픽업 전날 …, 최대 999)",
    example: SWAGGER_EXAMPLES.REFUND_CANCELLATION_POLICY.rules[0].daysBeforePickup,
  })
  @IsInt()
  @Min(0)
  @Max(999)
  daysBeforePickup!: number;

  @ApiProperty({
    description: "해당 시점의 환불·취소 조건",
    example: SWAGGER_EXAMPLES.REFUND_CANCELLATION_POLICY.rules[0].refundDescription,
  })
  @IsString()
  @Length(1, 500)
  refundDescription!: string;
}

/**
 * 스토어 환불·취소 규정 (JSON 컬럼과 동일). 둘 중 하나로 정한다.
 * - `rules`: 픽업 며칠 전마다 정한 단계들. 위에서부터 순서대로 보인다.
 * - `text`: 사장님이 직접 적은 글(2027-01-02). 있으면 이 글이 규정이고 `rules`는 빈 배열이다.
 */
export class RefundCancellationPolicyDto {
  @ApiProperty({
    type: [RefundRuleItemDto],
    description:
      "규칙 배열 (최소 1개, 최대 30개). 예: 7일 전 50%, 3일 전 30%. `text`로 적은 규정이면 빈 배열",
    maxItems: 30,
    example: SWAGGER_EXAMPLES.REFUND_CANCELLATION_POLICY.rules,
  })
  // 글로 적었으면 줄은 보지 않는다(저장할 때 비운다)
  @ValidateIf((policy: RefundCancellationPolicyDto) => !policy.text)
  @IsArray()
  @ArrayMinSize(1, { message: "환불·취소 규칙을 최소 1개 이상 입력해야 합니다." })
  @ArrayMaxSize(30, { message: "환불·취소 규칙은 최대 30개까지 입력할 수 있습니다." })
  @ValidateNested({ each: true })
  @Type(() => RefundRuleItemDto)
  rules!: RefundRuleItemDto[];

  @ApiPropertyOptional({
    description: "직접 적은 규정. 줄바꿈을 그대로 보여 준다. 있으면 `rules` 대신 이 글이 규정",
    example: "픽업 7일 전까지 취소하면 전액 환불\n3일 전부터는 재료를 준비해 환불이 어려워요",
    maxLength: STORE_REFUND_POLICY_TEXT_MAX_LENGTH,
  })
  // 줄바꿈 한 번이 두 글자(\r\n)로 오는 환경에서도 화면과 글자 수가 같게
  @Transform(({ value }) =>
    typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(STORE_REFUND_POLICY_TEXT_MAX_LENGTH, {
    message: `환불·취소 규정은 ${STORE_REFUND_POLICY_TEXT_MAX_LENGTH.toLocaleString()}자 이하로 입력해 주세요.`,
  })
  text?: string;
}
