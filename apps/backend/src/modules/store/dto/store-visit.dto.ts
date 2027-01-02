import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { StoreVisitSource } from "@apps/backend/infra/database/prisma/generated/client";
import { STORE_VISIT_RECORDABLE_KINDS } from "@apps/backend/modules/store/constants/store-visit.constants";

/**
 * 손님이 스토어·상품 화면에서 한 일 남기기 요청 DTO (기획 I-119 사장님 통계)
 */
export class RecordStoreVisitRequestDto {
  @ApiProperty({
    description:
      "손님 기기에서 한 번 만들어 두는 임의 값(UUID). 서버는 스토어마다 다르게 바꿔 저장하고 계정·이름과 잇지 않는다.",
    example: "3f1c2b9a-6d4e-4f8a-9b7c-1e2d3c4b5a69",
  })
  @IsUUID()
  visitorKey: string;

  @ApiProperty({
    enum: STORE_VISIT_RECORDABLE_KINDS,
    description:
      "한 일: STORE_VIEW 스토어를 봄, PRODUCT_VIEW 상품을 봄, REQUEST_START 예약·견적 시작, REQUEST_SENT 예약 신청·견적 요청을 보냄, INQUIRY_* 카카오톡·전화·인스타그램 열기",
    example: "PRODUCT_VIEW",
  })
  @IsIn(STORE_VISIT_RECORDABLE_KINDS)
  kind: (typeof STORE_VISIT_RECORDABLE_KINDS)[number];

  @ApiPropertyOptional({
    description: "상품 화면에서 한 일이면 그 상품 ID(이 스토어 상품이어야 함)",
    example: "cmwaqqby400021yrymi335nkb",
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  productId?: string;

  @ApiPropertyOptional({
    enum: StoreVisitSource,
    description: "어디서 왔는지. 스토어와 상품 사이를 오간 것이면 보내지 않는다",
    example: "HOME",
  })
  @IsOptional()
  @IsEnum(StoreVisitSource)
  source?: StoreVisitSource;

  @ApiPropertyOptional({
    description:
      "이 브라우저에서 사장님이 이 스토어를 관리하고 있으면 true. 이 기기가 한 일은 세지 않는다",
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  ownDevice?: boolean;
}
