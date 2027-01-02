import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { IsValidKoreanPhone } from "@apps/backend/common/decorators/validators.decorator";
import {
  QuoteDeclineReason,
  QuoteSimilarity,
  QuoteSource,
} from "@apps/backend/infra/database/prisma/generated/client";
import {
  QUOTE_CONTACT_TYPES,
  QUOTE_ERROR_MESSAGES,
  QUOTE_LIMITS,
  type QuoteContactType,
} from "@apps/backend/modules/quote-request/constants/quote.constants";
import { QuotePhotoDetailResponseDto } from "@apps/backend/modules/quote-request/dto/quote-request.dto";

// ───────────────────────── 입력 ─────────────────────────

export class QuoteContactInputDto {
  @ApiProperty({ enum: QUOTE_CONTACT_TYPES })
  @IsIn(QUOTE_CONTACT_TYPES)
  type!: QuoteContactType;

  @ApiProperty({
    description:
      "카카오톡 채널(kakao.com)·네이버 톡톡(naver.com) 주소, 인스타그램 아이디, 전화번호",
  })
  @IsString()
  @MaxLength(QUOTE_LIMITS.CONTACT_VALUE_MAX_LENGTH)
  value!: string;
}

/** 견적 보내기·고치기(견적 링크·판매자 앱·운영자 대신 적기가 같은 칸) */
export class QuoteInputDto {
  @ApiProperty({ description: "1개 금액(원)", example: 58000 })
  @Type(() => Number)
  // 문구가 없으면 영어 기본 글이 가 화면에 "일시적인 오류"만 보였다(12-23 검토 — 0을 더 눌러 1,000만 원을 넘긴 경우)
  @IsInt({ message: QUOTE_ERROR_MESSAGES.PRICE_INVALID })
  @Min(QUOTE_LIMITS.UNIT_PRICE_MIN, { message: QUOTE_ERROR_MESSAGES.PRICE_INVALID })
  @Max(QUOTE_LIMITS.UNIT_PRICE_MAX, { message: QUOTE_ERROR_MESSAGES.PRICE_INVALID })
  unitPrice!: number;

  @ApiPropertyOptional({ description: "디자인을 보고 달라질 수 있어요" })
  @IsOptional()
  @IsBoolean()
  priceMayVary?: boolean;

  @ApiProperty({ enum: QuoteSimilarity })
  @IsEnum(QuoteSimilarity)
  similarity!: QuoteSimilarity;

  /** 손님이 연락할 곳(선택, 종류마다 하나). 손님에게는 이 가게를 고른 뒤에만 보인다(운영자 결정 11-13) */
  @ApiPropertyOptional({ type: () => [QuoteContactInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUOTE_CONTACT_TYPES.length)
  @ValidateNested({ each: true })
  @Type(() => QuoteContactInputDto)
  contacts?: QuoteContactInputDto[];

  @ApiPropertyOptional({ maxLength: QUOTE_LIMITS.MEMO_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(QUOTE_LIMITS.MEMO_MAX_LENGTH)
  memo?: string;

  @ApiPropertyOptional({ type: [String], description: "비슷하게 만든 케이크 사진(3장까지)" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUOTE_LIMITS.MAX_PHOTOS)
  @IsString({ each: true })
  photoUrls?: string[];
}

export class QuoteDeclineInputDto {
  @ApiProperty({ enum: QuoteDeclineReason })
  @IsEnum(QuoteDeclineReason)
  reason!: QuoteDeclineReason;
}

/** 견적으로 예약하기(기획 I-01) */
export class ReserveQuoteDto {
  @ApiPropertyOptional({
    description:
      "손님이 예약 창에서 본 견적. 다른 기기에서 다시 골라 지금 고른 견적과 다르면 400(옛 화면은 보내지 않음)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  quoteId?: string;

  @ApiProperty({
    description: "픽업 일시(ISO, 가게 영업 시간 안)",
    example: "2026-11-21T05:00:00.000Z",
  })
  @IsNotEmpty()
  @IsDateString()
  pickupDate!: string;

  @ApiPropertyOptional({ description: "예약자명(비우면 가입한 이름)" })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() || undefined : value))
  @IsString()
  @MaxLength(50)
  reservationContactName?: string;

  @ApiPropertyOptional({ description: "예약 연락처 휴대폰(비우면 가입한 번호)" })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === "string" ? value.replace(/[-\s]/g, "").trim() || undefined : value,
  )
  @IsString()
  @IsValidKoreanPhone()
  reservationPhone?: string;

  @ApiPropertyOptional({
    description: "손님이 예약 창에서 본 합계. 그사이 사장님이 견적을 고쳐 다르면 400(다시 확인)",
    example: 52000,
  })
  @IsOptional()
  @IsInt()
  expectedTotal?: number;
}

export class ReserveQuoteResponseDto {
  @ApiProperty({ description: "만든 예약(주문) ID" }) orderId!: string;
}

export class ChooseQuoteDto {
  @ApiProperty()
  @IsString()
  @MaxLength(50)
  quoteId!: string;

  @ApiPropertyOptional({
    description: "손님이 화면에서 본 합계. 그사이 가게가 견적을 고쳐 다르면 400(다시 확인)",
    example: 52000,
  })
  @IsOptional()
  @IsInt()
  expectedTotal?: number;
}

// ───────────────────────── 응답 ─────────────────────────

export class QuoteContactDto {
  @ApiProperty({ enum: QUOTE_CONTACT_TYPES }) type!: QuoteContactType;
  @ApiProperty() label!: string;
  @ApiProperty() value!: string;
  @ApiProperty({ description: "누르면 열 주소(전화는 tel:)" }) href!: string;
}

export class QuoteDto {
  @ApiProperty() id!: string;
  @ApiProperty() targetId!: string;
  @ApiProperty() storeName!: string;
  @ApiProperty({ nullable: true, type: String }) storeId!: string | null;
  @ApiProperty() isPicakeStore!: boolean;
  @ApiProperty({ nullable: true, type: String }) logoImageUrl!: string | null;
  @ApiProperty({ enum: QuoteSource }) source!: QuoteSource;
  @ApiProperty() unitPrice!: number;
  @ApiProperty() quantity!: number;
  @ApiProperty() total!: number;
  @ApiProperty() priceMayVary!: boolean;
  @ApiProperty({ enum: QuoteSimilarity }) similarity!: QuoteSimilarity;
  @ApiProperty() similarityLabel!: string;
  @ApiProperty() similarityDetail!: string;
  @ApiProperty({
    type: [QuoteContactDto],
    description:
      "손님이 연락할 곳. 가게 쪽·운영자에게는 늘, 손님에게는 이 가게를 고른 뒤에만(그 전엔 빈 목록)",
  })
  contacts!: QuoteContactDto[];
  @ApiProperty({ nullable: true, type: String }) memo!: string | null;
  @ApiProperty({ type: [String] }) photoUrls!: string[];
  @ApiProperty({ description: "처음 보낸 뒤 고침" }) edited!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

/** 손님 화면의 견적 한 장 */
export class ConsumerQuoteDto extends QuoteDto {
  @ApiProperty({ description: "손님이 아직 보지 않은 견적(처음 열기 전)" }) unseen!: boolean;
  @ApiProperty() chosen!: boolean;
  @ApiProperty() canChoose!: boolean;
  @ApiProperty({
    description: "지금 예약을 받지 않는 가게(정지·탈퇴한 사장님) — 왜 고를 수 없는지 카드에 적는다",
  })
  storeNotOrderable!: boolean;
  @ApiProperty({ nullable: true, type: String, description: "이 가게와의 채팅방" })
  threadId!: string | null;
}

/** 어려워요로 답한 가게. 이유는 손님에게 주지 않는다("이번 요청은 어렵대요"만, SC-19 ③) */
export class DeclinedTargetDto {
  @ApiProperty() targetId!: string;
  @ApiProperty() storeName!: string;
}

/** 요청 상세에 붙는 견적 묶음(SC-18) */
export class ConsumerQuoteSectionDto {
  @ApiProperty({ type: [ConsumerQuoteDto] }) quotes!: ConsumerQuoteDto[];
  @ApiProperty({ type: [DeclinedTargetDto] }) declined!: DeclinedTargetDto[];
  @ApiProperty({ description: "Picake가 실제로 물어본 가게 수(링크를 보냈거나 앱으로 보냄)" })
  askedCount!: number;
  @ApiProperty({ nullable: true, type: String }) chosenTargetId!: string | null;
  @ApiProperty({ nullable: true, type: Date }) chosenAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date, description: "다시 고를 수 있는 마지막 때" })
  rechooseUntil!: Date | null;
  @ApiProperty({ description: "고른 견적으로 예약할 수 있는지(입점 가게·예약 없음, 기획 I-01)" })
  canReserve!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "고른 견적으로 만든 살아 있는 예약 ID",
  })
  reservationOrderId!: string | null;
}

export class ChooseQuoteResponseDto {
  @ApiProperty() requestId!: string;
  @ApiProperty() targetId!: string;
  @ApiProperty({ nullable: true, type: String }) threadId!: string | null;
}

/** 견적 링크·판매자 앱에서 이 가게 쪽 상태 */
export const QUOTE_TARGET_STATES = [
  "OPEN",
  "SENT",
  "DECLINED",
  "CHOSEN_ME",
  "CHOSEN_OTHER",
  "CLOSED",
  "FULL",
] as const;
export type QuoteTargetState = (typeof QUOTE_TARGET_STATES)[number];

/** 가게 쪽에 보이는 손님 이름·휴대폰 */
export class QuoteShopCustomerDto {
  @ApiProperty({ description: "이름(없으면 닉네임)" }) name!: string;
  @ApiProperty({ example: "010-1234-5678" }) phone!: string;
}

/** 상품 화면에서 연 요청의 상품(사장님 요청서 맨 위 줄) */
export class QuoteShopProductDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: "상품 ID. 그사이 상품을 지웠으면 null(눌러서 열 곳이 없다)",
  })
  id!: string | null;
  @ApiProperty({ description: "보낼 때 손님이 본 상품 이름", example: "달력 레터링 케이크" })
  name!: string;
  @ApiProperty({ nullable: true, type: Number, description: "보낼 때 손님이 본 시작 값(판매가)" })
  price!: number | null;
  @ApiProperty({ nullable: true, type: String, description: "상품의 지금 대표 사진" })
  imageUrl!: string | null;
}

/** 요청서의 크기 한 줄 */
export class QuoteShopSizeDto {
  @ApiProperty({
    description: "'1호'·'2단 (아래 3호 + 위 1호)'·'더 큰 크기', 직접 적었으면 '다른 크기'",
    example: "1호",
  })
  label!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: "그 크기의 값(판매가 + 크기 추가금). 상품 시작 값과 같으면 null",
    example: 40000,
  })
  price!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "손님이 직접 적은 크기. 설명·요청 사항처럼 끝난 요청에서는 null",
    example: "3호, 15명쯤 먹어요",
  })
  text!: string | null;
}

export class QuoteRequestForShopDto {
  @ApiProperty() requestId!: string;
  @ApiProperty() targetId!: string;
  @ApiProperty() storeName!: string;
  @ApiProperty() pickup!: string;
  @ApiProperty({
    description: "한 줄 이름. 상품 화면에서 연 요청은 '상품 이름 · 크기'",
    example: "1호 케이크",
  })
  cake!: string;
  @ApiProperty({
    nullable: true,
    type: QuoteShopProductDto,
    description: "상품 화면에서 연 요청의 상품. 아니면 null",
  })
  product!: QuoteShopProductDto | null;
  @ApiProperty({ type: QuoteShopSizeDto })
  size!: QuoteShopSizeDto;
  @ApiProperty({ description: "'3만~5만원'·'5만원까지'·'15만원 이상'·'안 정했어요'" })
  budget!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "받을 동네(시·구까지, 12-15 전 요청은 시·도와 동). 이 가게에만 보낸 요청은 null",
    example: "서울 강서구 화곡동",
  })
  area!: string | null;
  @ApiProperty() deadline!: string;
  @ApiProperty() deadlineAt!: Date;
  @ApiProperty() quantity!: number;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ nullable: true, type: String }) requestNote!: string | null;
  @ApiProperty({ type: [String] }) photoUrls!: string[];
  @ApiProperty({
    type: [QuotePhotoDetailResponseDto],
    description:
      "참고 사진마다 디자인 모음에서 왔는지·무엇을 따를지(photoUrls와 같은 순서·같은 개수, 가려지면 [])",
  })
  photoDetails!: QuotePhotoDetailResponseDto[];
  @ApiProperty({
    description:
      "끝난 요청이라 손님이 쓴 설명·요청 사항·사진을 보내지 않았는지(처리방침 보유 기간, 고른 가게는 픽업 24시간 뒤까지 보임)",
  })
  contentHidden!: boolean;
  @ApiProperty({
    nullable: true,
    type: QuoteShopCustomerDto,
    description:
      "손님 이름·휴대폰(보낼 때 '받는 가게에 전달돼요' 안내를 보고 보낸 요청에만, 손님 글과 같은 기간). 없으면 null",
  })
  customer!: QuoteShopCustomerDto | null;
  @ApiProperty({ enum: QUOTE_TARGET_STATES }) state!: QuoteTargetState;
  @ApiProperty() canEdit!: boolean;
  @ApiProperty({ nullable: true, type: QuoteDto }) quote!: QuoteDto | null;
  @ApiProperty({ nullable: true, enum: QuoteDeclineReason })
  declineReason!: QuoteDeclineReason | null;
  @ApiProperty({
    type: [QuoteContactDto],
    description: "손님이 연락할 곳 미리 채움(보낸 견적이 있으면 그것)",
  })
  prefillContacts!: QuoteContactDto[];
  @ApiProperty({
    nullable: true,
    type: String,
    description: "손님이 이 견적으로 만든 살아 있는 예약(주문) ID(기획 I-01). 없으면 null",
  })
  orderId!: string | null;
}

/** 견적 링크(가입 없이, SC-19). 입점 전 가게 대화 상태를 함께 */
export class QuoteLinkViewDto extends QuoteRequestForShopDto {
  @ApiProperty({ description: "입점 안내를 보일지(입점 전 가게)" }) showEntryGuide!: boolean;
  @ApiProperty({ nullable: true, type: String }) threadId!: string | null;
  @ApiProperty({ description: "링크 안 대화를 쓸 수 있나" }) chatOpen!: boolean;
  @ApiProperty({ nullable: true, type: Date }) chatOpenUntil!: Date | null;
}

/** 관리자 상세의 가게 한 줄 상태(SC-46 ④) */
export class AdminQuoteTargetStatusDto {
  @ApiProperty() targetId!: string;
  @ApiProperty({ nullable: true, type: String }) linkUrl!: string | null;
  @ApiProperty({ nullable: true, type: Date }) linkCreatedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) linkOpenedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) sentToAppAt!: Date | null;
  @ApiProperty({ enum: QUOTE_TARGET_STATES }) state!: QuoteTargetState;
  @ApiProperty({ nullable: true, type: QuoteDto }) quote!: QuoteDto | null;
  @ApiProperty({ nullable: true, enum: QuoteDeclineReason })
  declineReason!: QuoteDeclineReason | null;
  @ApiProperty({ description: "대화 있음(내용은 보이지 않음)" }) hasChat!: boolean;
  @ApiProperty({ description: "손님 마지막 글에 가게가 아직 답하지 않음" })
  awaitingShopReply!: boolean;
}

export class AdminQuoteSectionDto {
  @ApiProperty({ type: [AdminQuoteTargetStatusDto] }) targets!: AdminQuoteTargetStatusDto[];
  @ApiProperty({ nullable: true, type: String }) chosenTargetId!: string | null;
  @ApiProperty({ nullable: true, type: Date }) chosenAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) chosenNotifiedAt!: Date | null;
  @ApiProperty() chosenIsUnentered!: boolean;
  @ApiProperty() chosenStalled!: boolean;
}
