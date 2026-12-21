import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  SWAGGER_EXAMPLES,
  StoreBankName,
} from "@apps/backend/modules/store/constants/store.constants";
import { SWAGGER_EXAMPLES as BUSINESS_SWAGGER_EXAMPLES } from "@apps/backend/modules/business/constants/business.contants";
import { SWAGGER_EXAMPLES as USER_SWAGGER_EXAMPLES } from "@apps/backend/modules/auth/constants/auth.constants";
import { SWAGGER_EXAMPLES as UPLOAD_SWAGGER_EXAMPLES } from "@apps/backend/modules/upload/constants/upload.constants";
import { StoreAddressDto } from "@apps/backend/modules/store/dto/store-common.dto";
import { StoreBusinessCalendarDto } from "@apps/backend/modules/store/dto/store-business-calendar.dto";
import { RefundCancellationPolicyDto } from "@apps/backend/modules/store/dto/store-refund-cancellation-policy.dto";
import { SWAGGER_EXAMPLES as PRODUCT_SWAGGER_EXAMPLES } from "@apps/backend/modules/product/constants/product.constants";

/**
 * 손님 가게 상세의 판매자 정보 칸(전자상거래법 제20조 제2항, hq 법무 LG-01). `toStoreSellerInfo`가 만든다
 */
export class StoreSellerInfoDto {
  @ApiProperty({ description: "상호(국세청 확인한 사업자 상호)", example: "달빛케이크" })
  businessName: string;

  @ApiProperty({ description: "대표자", example: "홍길동" })
  representativeName: string;

  @ApiProperty({
    description: "주소(스토어에 적은 주소 — 도로명, 없으면 지번 + 상세)",
    example: "서울특별시 마포구 월드컵로 1 1층",
  })
  address: string;

  @ApiProperty({
    description: "전화(손님에게 보이기와 관계없이 스토어 연락처). 없으면 null",
    example: SWAGGER_EXAMPLES.PHONE_NUMBER,
    nullable: true,
    type: String,
  })
  phoneNumber: string | null;

  @ApiProperty({ description: "사업자등록번호(숫자 10자리)", example: "1234567890" })
  businessNo: string;
}

/**
 * 스토어에 연결한 네이버 플레이스 (판매자 상세 조회에서만 제공)
 */
export class StoreNaverPlaceDto {
  @ApiProperty({ description: "네이버 플레이스 ID", example: "1234567890" })
  placeId: string;

  @ApiProperty({
    description: "네이버 지도 매장 주소",
    example: "https://map.naver.com/p/entry/place/1234567890",
  })
  placeUrl: string;

  @ApiProperty({ description: "연결한 시각", example: "2026-11-04T09:00:00.000Z" })
  connectedAt: Date;
}

/**
 * 스토어 상품 대표이미지 (상품당 1장)
 */
export class StoreProductRepresentativeImageDto {
  @ApiProperty({
    description: "상품 ID",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.id,
  })
  productId: string;

  @ApiProperty({
    description: "상품 대표이미지 URL",
    example: UPLOAD_SWAGGER_EXAMPLES.FILE_URL,
  })
  imageUrl: string;
}

/**
 * 스토어 응답 DTO
 */
export class StoreResponseDto extends StoreAddressDto {
  @ApiProperty({
    description: "스토어 ID",
    example: SWAGGER_EXAMPLES.ID,
  })
  id: string;

  @ApiProperty({
    description: "사용자 ID",
    example: USER_SWAGGER_EXAMPLES.CONSUMER_DATA.id,
  })
  userId: string;

  @ApiPropertyOptional({
    description: "스토어 로고 이미지 URL",
    example: UPLOAD_SWAGGER_EXAMPLES.FILE_URL,
  })
  logoImageUrl?: string | null;

  @ApiProperty({
    description: "스토어 이름",
    example: SWAGGER_EXAMPLES.NAME,
  })
  name: string;

  @ApiPropertyOptional({
    description: "스토어 소개",
    example: SWAGGER_EXAMPLES.DESCRIPTION,
  })
  description?: string | null;

  @ApiPropertyOptional({
    description: "스토어 연락처 (전화/휴대폰)",
    example: SWAGGER_EXAMPLES.PHONE_NUMBER,
  })
  phoneNumber?: string | null;

  @ApiPropertyOptional({
    description: "카카오채널 ID",
    example: SWAGGER_EXAMPLES.KAKAO_CHANNEL_ID,
  })
  kakaoChannelId?: string | null;

  @ApiPropertyOptional({
    description: "인스타그램 ID",
    example: SWAGGER_EXAMPLES.INSTAGRAM_ID,
  })
  instagramId?: string | null;

  @ApiProperty({
    description:
      "손님에게 보이기: Picake 채팅 문의(기획 I-01). 손님 응답에서 false면 문의 창에 채팅을 넣지 않는다. " +
      "카톡·인스타·전화는 꺼 두면 손님 응답에서 값(kakaoChannelId·instagramId·phoneNumber)이 빠진다",
    example: true,
  })
  chatInquiryVisible: boolean;

  @ApiProperty({
    description: "손님에게 보이기: 카카오톡 채널(사장님 화면에서 스위치 값)",
    example: true,
  })
  kakaoChannelVisible: boolean;

  @ApiProperty({
    description: "손님에게 보이기: 인스타그램(사장님 화면에서 스위치 값)",
    example: true,
  })
  instagramVisible: boolean;

  @ApiProperty({ description: "손님에게 보이기: 전화(사장님 화면에서 스위치 값)", example: true })
  phoneVisible: boolean;

  @ApiPropertyOptional({
    description:
      "판매자 정보 칸(손님 가게 상세에만, 전자상거래법 제20조 제2항). 심사용 가게·예시 스토어는 null. " +
      "전화는 문의 창의 phoneNumber와 달리 '손님에게 보이기'(phoneVisible)와 관계없이 스토어 연락처를 보낸다",
    type: () => StoreSellerInfoDto,
    nullable: true,
  })
  sellerInfo?: StoreSellerInfoDto | null;

  @ApiProperty({
    description:
      "예시 스토어인지(가입한 사장님이 스토어를 만들기 전에 먼저 둘러보는 가게, 2026-12-17). 손님 목록·예약에서 빠진다",
    example: false,
  })
  isDemo: boolean;

  // 사업자 정보 원본은 사장님 본인 가게 조회에만 보낸다. 손님 화면은 쓰지 않고, 판매자 개인정보 처리방침
  // 제4조(구매자에게 제공하는 항목)에도 없다(개인정보 최소 제공, hq 법무 LG-01 2026-12-21)
  @ApiPropertyOptional({
    description: "사업자등록번호(사장님 본인 가게 조회에만)",
    example: BUSINESS_SWAGGER_EXAMPLES.B_NO,
  })
  businessNo?: string;

  @ApiPropertyOptional({
    description: "대표자명(사장님 본인 가게 조회에만)",
    example: BUSINESS_SWAGGER_EXAMPLES.P_NM,
  })
  representativeName?: string;

  @ApiPropertyOptional({
    description: "개업일자(사장님 본인 가게 조회에만)",
    example: BUSINESS_SWAGGER_EXAMPLES.START_DT,
  })
  openingDate?: string;

  @ApiPropertyOptional({
    description: "사업자명(사장님 본인 가게 조회에만)",
    example: BUSINESS_SWAGGER_EXAMPLES.B_NM,
  })
  businessName?: string;

  @ApiPropertyOptional({
    description: "업종(사장님 본인 가게 조회에만)",
    example: BUSINESS_SWAGGER_EXAMPLES.B_SECTOR,
  })
  businessSector?: string;

  @ApiPropertyOptional({
    description: "업태(사장님 본인 가게 조회에만)",
    example: BUSINESS_SWAGGER_EXAMPLES.B_TYPE,
  })
  businessType?: string;

  @ApiPropertyOptional({
    description: "통신판매사업자 인허가관리번호(사장님 본인 가게 조회에만, 받지 않았으면 null)",
    example: BUSINESS_SWAGGER_EXAMPLES.PRMMI_MNNO,
    nullable: true,
  })
  permissionManagementNumber?: string | null;

  @ApiPropertyOptional({
    description: "정산 계좌번호(사장님 본인 가게 조회에만, 손님용 가게 정보에는 없음)",
    example: SWAGGER_EXAMPLES.BANK_ACCOUNT_NUMBER,
  })
  bankAccountNumber?: string | null;

  @ApiPropertyOptional({
    description: "정산 계좌 은행 코드(사장님 본인 가게 조회에만)",
    enum: StoreBankName,
    example: SWAGGER_EXAMPLES.BANK_NAME,
  })
  bankName?: StoreBankName | null;

  @ApiPropertyOptional({
    description: "정산 계좌 예금주명(사장님 본인 가게 조회에만)",
    example: SWAGGER_EXAMPLES.ACCOUNT_HOLDER_NAME,
  })
  accountHolderName?: string | null;

  // 주소/위치는 StoreAddressDto 상속

  @ApiProperty({
    description: "좋아요 수",
    example: 25,
  })
  likeCount: number;

  @ApiPropertyOptional({
    description: "좋아요 여부 (로그인한 사용자의 경우에만 제공)",
    example: true,
  })
  isLiked?: boolean | null;

  @ApiPropertyOptional({
    description: "연결한 네이버 플레이스 (판매자 상세 조회에서만 제공, 연결 안 했으면 null)",
    type: StoreNaverPlaceDto,
    nullable: true,
  })
  naverPlace?: StoreNaverPlaceDto | null;

  @ApiProperty({
    description: "평균 별점 (해당 스토어의 모든 상품 후기들의 평균 별점)",
    example: 4.5,
  })
  averageRating: number;

  @ApiProperty({
    description: "전체 후기 개수 (해당 스토어의 모든 상품 후기 개수)",
    example: 42,
  })
  totalReviewCount: number;

  @ApiProperty({
    description: "해당 스토어의 모든 상품 대표이미지 (상품당 1장)",
    type: [StoreProductRepresentativeImageDto],
    example: [
      {
        productId: "prod_123456789",
        imageUrl: "https://s3.ap-northeast-1.amazonaws.com/picake-uploads/uploads/product1.png",
      },
      {
        productId: "prod_987654321",
        imageUrl: "https://s3.ap-northeast-1.amazonaws.com/picake-uploads/uploads/product2.png",
      },
    ],
  })
  productRepresentativeImages: StoreProductRepresentativeImageDto[];

  @ApiPropertyOptional({
    description: "해당 스토어 상품 중 최소 금액 (노출·판매중인 상품만, 없으면 null)",
    example: 25000,
    nullable: true,
  })
  minProductPrice?: number | null;

  @ApiProperty({
    description:
      "영업 캘린더(정기 휴무 요일, 표준 영업 시간, 날짜별 예외). Asia/Seoul 기준. 표준이 00:00~00:00이면 하루 전체 영업, 그 외에는 종료 시각은 픽업 구간 상한(미포함).",
    type: StoreBusinessCalendarDto,
  })
  businessCalendar: StoreBusinessCalendarDto;

  @ApiProperty({
    description:
      "환불·취소 규정. `rules` 배열에 단계별로 픽업 N일 전(N=0이면 당일)과 조건 문구를 둡니다.",
    type: RefundCancellationPolicyDto,
    example: SWAGGER_EXAMPLES.REFUND_CANCELLATION_POLICY,
  })
  refundCancellationPolicy: RefundCancellationPolicyDto;

  @ApiProperty({
    description: "생성일시",
    example: SWAGGER_EXAMPLES.CREATED_AT,
  })
  createdAt: Date;

  @ApiProperty({
    description: "수정일시",
    example: SWAGGER_EXAMPLES.CREATED_AT,
  })
  updatedAt: Date;
}
