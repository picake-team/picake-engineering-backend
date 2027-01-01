import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsString, MaxLength } from "class-validator";
import { STORE_PRODUCT_GUIDE_MAX_LENGTH } from "@apps/backend/modules/store/constants/store.constants";

const PRODUCT_GUIDE_EXAMPLE =
  "받으신 날 드시는 것이 가장 맛있어요.\n오래 두실 때는 냉동 보관해 주세요.";

/** 모든 상품에 같은 안내 저장 (판매자) */
export class UpdateStoreProductGuideRequestDto {
  @ApiProperty({
    description:
      "모든 상품 상세 아래에 똑같이 보이는 안내. 줄바꿈을 그대로 보여 주고, 비우면(빈 글자) 손님 화면에서 사라진다",
    example: PRODUCT_GUIDE_EXAMPLE,
    maxLength: STORE_PRODUCT_GUIDE_MAX_LENGTH,
  })
  // 줄바꿈 한 번이 두 글자(\r\n)로 오는 환경에서도 화면과 글자 수가 같게
  @Transform(({ value }) =>
    typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : value,
  )
  @IsString()
  @MaxLength(STORE_PRODUCT_GUIDE_MAX_LENGTH, {
    message: `안내는 ${STORE_PRODUCT_GUIDE_MAX_LENGTH.toLocaleString()}자 이하로 입력해주세요.`,
  })
  productGuide: string;
}

export class UpdateStoreProductGuideResponseDto {
  @ApiProperty({
    description: "저장된 안내(비웠으면 null)",
    example: PRODUCT_GUIDE_EXAMPLE,
    nullable: true,
    type: String,
  })
  productGuide: string | null;
}
