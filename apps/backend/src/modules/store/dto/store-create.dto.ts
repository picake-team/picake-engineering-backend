import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import { IsBoolean, IsEnum, IsOptional, IsString, Matches, ValidateNested } from "class-validator";
import { NAVER_PLACE_ID_REGEX } from "@apps/backend/modules/naver-place/utils/naver-place-url.util";
import {
  BusinessValidationRequestDto,
  OnlineTradingCompanyDetailRequestDto,
} from "@apps/backend/modules/business/dto/business-request.dto";
import {
  IsValidStoreName,
  IsValidStoreDescription,
  IsValidLogoImageUrl,
  IsValidBankAccountNumber,
  IsValidAccountHolderName,
  IsValidStorePhoneNumber,
} from "@apps/backend/modules/store/decorators/validators.decorator";
import {
  SWAGGER_EXAMPLES,
  StoreBankName,
} from "@apps/backend/modules/store/constants/store.constants";
import { SWAGGER_EXAMPLES as UPLOAD_SWAGGER_EXAMPLES } from "@apps/backend/modules/upload/constants/upload.constants";
import { StoreAddressDto } from "@apps/backend/modules/store/dto/store-common.dto";
import { RefundCancellationPolicyDto } from "@apps/backend/modules/store/dto/store-refund-cancellation-policy.dto";

/**
 * 스토어 생성 요청 DTO (3단계)
 * 1단계, 2단계의 요청 파라미터와 스토어 정보를 포함합니다.
 */
export class CreateStoreRequestDto extends StoreAddressDto {
  // 1단계: 사업자등록번호 진위확인 요청
  @ApiProperty({
    description: "1단계 사업자등록번호 진위확인 요청 정보",
    type: BusinessValidationRequestDto,
  })
  @ValidateNested() // 내부 중첩된 객체 검증
  @Type(() => BusinessValidationRequestDto)
  businessValidation: BusinessValidationRequestDto;

  // 2단계(선택): 통신판매사업자 등록상세 조회 요청
  // 동네 가게가 근처 손님에게 음식료를 파는 거래는 전자상거래법 제3조 ④로 통신판매업 신고(제12조)가
  // 적용되지 않아(2026-11 법 검토) 받지 않는다. 보내면 지금처럼 공정위 조회로 확인하고 신고번호를 저장한다
  @ApiPropertyOptional({
    description: "2단계 통신판매사업자 등록상세 조회 요청 정보 (선택)",
    type: OnlineTradingCompanyDetailRequestDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => OnlineTradingCompanyDetailRequestDto)
  onlineTradingCompanyDetail?: OnlineTradingCompanyDetailRequestDto;

  // 3단계: 스토어 정보
  @ApiProperty({
    description: "스토어 로고 이미지 URL",
    example: UPLOAD_SWAGGER_EXAMPLES.FILE_URL,
    required: false,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidLogoImageUrl()
  logoImageUrl?: string;

  @ApiProperty({
    description: "스토어 이름",
    example: SWAGGER_EXAMPLES.NAME,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) // 검사처럼 저장도 앞뒤 공백 없이
  @IsValidStoreName()
  name: string;

  @ApiProperty({
    description: "스토어 소개",
    example: SWAGGER_EXAMPLES.DESCRIPTION,
    required: false,
  })
  @IsValidStoreDescription()
  description?: string;

  @ApiProperty({
    description: "스토어 연락처 (전화/휴대폰)",
    example: SWAGGER_EXAMPLES.PHONE_NUMBER,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidStorePhoneNumber()
  phoneNumber: string;

  @ApiProperty({
    description: "카카오채널 ID",
    example: SWAGGER_EXAMPLES.KAKAO_CHANNEL_ID,
    required: false,
  })
  @IsOptional()
  @IsString()
  kakaoChannelId?: string;

  @ApiProperty({
    description: "인스타그램 ID",
    example: SWAGGER_EXAMPLES.INSTAGRAM_ID,
    required: false,
  })
  @IsOptional()
  @IsString()
  instagramId?: string;

  @ApiPropertyOptional({
    description:
      "손님에게 보이기: Picake 채팅 문의(기획 I-01 2026-11-19). 끄면 가게·상품 화면 문의 창에서 채팅이 빠진다. 예약한 손님의 주문 화면 채팅은 그대로",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  chatInquiryVisible?: boolean;

  @ApiPropertyOptional({
    description: "손님에게 보이기: 카카오톡 채널. 끄면 ID가 있어도 손님에게 보내지 않는다",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  kakaoChannelVisible?: boolean;

  @ApiPropertyOptional({
    description: "손님에게 보이기: 인스타그램. 끄면 ID가 있어도 손님에게 보내지 않는다",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  instagramVisible?: boolean;

  @ApiPropertyOptional({
    description: "손님에게 보이기: 전화(스토어 연락처). 끄면 손님에게 번호를 보내지 않는다",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  phoneVisible?: boolean;

  @ApiProperty({
    description:
      "연결할 네이버 플레이스 ID (네이버 미리보기에서 받은 값). 판매자가 자기 매장이 맞다고 확인한 경우에만 보냅니다.",
    example: "1234567890",
    required: false,
  })
  @IsOptional()
  @IsString()
  @Matches(NAVER_PLACE_ID_REGEX, { message: "네이버 플레이스 ID 형식이 아닙니다." })
  naverPlaceId?: string;

  @ApiProperty({
    description: "정산 계좌번호 (숫자, 하이픈, 공백)",
    example: SWAGGER_EXAMPLES.BANK_ACCOUNT_NUMBER,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidBankAccountNumber()
  bankAccountNumber: string;

  @ApiProperty({
    description: "정산 계좌 은행 코드",
    enum: StoreBankName,
    example: SWAGGER_EXAMPLES.BANK_NAME,
  })
  @IsEnum(StoreBankName)
  bankName: StoreBankName;

  @ApiProperty({
    description: "예금주명",
    example: SWAGGER_EXAMPLES.ACCOUNT_HOLDER_NAME,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidAccountHolderName()
  accountHolderName: string;

  @ApiProperty({
    description:
      "환불·취소 규정(필수). `rules` 배열(최소 1개, 각 항목에 픽업 N일 전(0=당일) + 조건)이나 직접 적은 글 `text` 중 하나.",
    type: RefundCancellationPolicyDto,
    example: SWAGGER_EXAMPLES.REFUND_CANCELLATION_POLICY,
  })
  @ValidateNested()
  @Type(() => RefundCancellationPolicyDto)
  refundCancellationPolicy: RefundCancellationPolicyDto;

  // 주소/위치는 StoreAddressDto 상속
}

/**
 * 스토어 생성 응답 DTO
 */
export class CreateStoreResponseDto {
  @ApiProperty({
    description: "스토어 ID",
    example: SWAGGER_EXAMPLES.ID,
  })
  id: string;
}
