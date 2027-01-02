import { IsClientRequestId } from "@apps/backend/common/decorators/client-request-id.decorator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  Max,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { LIST_PAGE_MAX } from "@apps/backend/common/constants/db-limit.constants";
import {
  QuoteCakeSize,
  QuoteCream,
  QuoteRequestCloseReason,
  QuoteRequestEntry,
  QuoteRequestStatus,
} from "@apps/backend/infra/database/prisma/generated/client";
import { IsYmdDateString } from "@apps/backend/common/decorators/date-query.decorator";
import { PaginationMetaResponseDto } from "@apps/backend/common/dto/pagination-response.dto";
import {
  DESIGN_ID_MAX_LENGTH,
  DESIGN_ID_PATTERN,
} from "@apps/backend/common/constants/design-gallery.constants";
import { LIKE_ERROR_MESSAGES } from "@apps/backend/modules/like/constants/like.constants";
import {
  QUOTE_PHOTO_PARTS,
  QUOTE_REQUEST_DISTANCE_KM,
  QUOTE_REQUEST_LIMITS,
  QUOTE_REQUEST_LIST_TABS,
  type QuotePhotoPart,
  type QuoteRequestListTab,
} from "@apps/backend/modules/quote-request/constants/quote-request.constants";

/**
 * 참고 사진 한 장의 정보(기획 I-112): 케이크 디자인 모음에서 온 사진인지, 무엇을 따를지
 */
/** 사진 정보 칸이 틀렸을 때(웹이 만든 값만 오므로 드묾) */
const PHOTO_DETAIL_INVALID = "참고 사진 정보를 다시 확인해 주세요. 사진을 다시 넣어 주세요.";

export class QuotePhotoDetailDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "케이크 디자인 모음의 디자인 ID(소문자-하이픈). 손님이 올린 사진이면 null",
    example: "bento-heart-lettering",
  })
  @IsOptional()
  @IsString()
  @MaxLength(DESIGN_ID_MAX_LENGTH)
  @Matches(DESIGN_ID_PATTERN, { message: LIKE_ERROR_MESSAGES.DESIGN_NOT_FOUND })
  designId?: string | null;

  @ApiProperty({
    enum: QUOTE_PHOTO_PARTS,
    isArray: true,
    description:
      "이 사진에서 따를 것. ALL(전체)이 있으면 전체만 남기고, 나머지는 모양·색·장식·글자 순서로 저장",
    example: ["DECORATION"],
  })
  // 웹이 만든 값만 오지만, 틀리면 영어 기본 글 대신 손님이 알아볼 글로(11-14 상용 전 검토)
  @IsArray({ message: PHOTO_DETAIL_INVALID })
  @ArrayMinSize(1, { message: PHOTO_DETAIL_INVALID })
  @ArrayMaxSize(QUOTE_PHOTO_PARTS.length, { message: PHOTO_DETAIL_INVALID })
  @IsIn(QUOTE_PHOTO_PARTS, { each: true, message: PHOTO_DETAIL_INVALID })
  parts: QuotePhotoPart[];
}

/** 참고 사진 한 장의 정보(응답). photoUrls와 같은 순서·같은 개수 */
export class QuotePhotoDetailResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: "디자인 모음의 디자인 ID. 손님이 올린 사진이면 null",
    example: "bento-heart-lettering",
  })
  designId: string | null;

  @ApiProperty({ enum: QUOTE_PHOTO_PARTS, isArray: true, example: ["DECORATION"] })
  parts: QuotePhotoPart[];
}

/**
 * 물어볼 가게 하나: Picake 가게(storeId)나 지도에서 찾은 입점 전 가게(kakaoPlaceId + 이름 등) 중 하나
 */
export class QuoteRequestStoreInputDto {
  @ApiPropertyOptional({ description: "Picake 가게 ID" })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  storeId?: string;

  @ApiPropertyOptional({ description: "카카오 장소 ID(입점 전 가게)" })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  kakaoPlaceId?: string;

  @ApiPropertyOptional({ description: "가게 이름(카카오 장소일 때 필수)", example: "구름베이커리" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: "주소(카카오 장소)" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsLatitude()
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsLongitude()
  longitude?: number;

  @ApiPropertyOptional({ description: "전화번호(카카오 장소)" })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ApiPropertyOptional({ description: "카카오 장소 URL(http·https만)" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  // 관리자 화면이 링크로 보여 주므로 javascript: 같은 주소를 받지 않는다
  @Matches(/^(https?:\/\/.*)?$/i, { message: "장소 링크는 http 또는 https 주소여야 해요." })
  placeUrl?: string;
}

/**
 * 견적 요청서 보내기(기획 I-46 요청서 표)
 */
export class CreateQuoteRequestDto {
  @IsClientRequestId()
  clientRequestId?: string;

  @ApiProperty({ description: "픽업 날짜(한국 날짜)", example: "2026-12-24" })
  @IsYmdDateString()
  pickupDate: string;

  @ApiPropertyOptional({ description: "픽업 시간 '부터'(0~23시). 없으면 아무 때나", example: 14 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  pickupHourFrom?: number;

  @ApiPropertyOptional({ description: "픽업 시간 '까지'(1~24시)", example: 17 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(24)
  pickupHourTo?: number;

  @ApiPropertyOptional({
    description: "가게 화면에서 '이 가게에만 물어보기'를 골랐는지",
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  onlyDesignatedStores?: boolean;

  @ApiPropertyOptional({
    description:
      "보내기 화면의 '받는 가게에 이름·휴대폰 번호가 전달돼요' 안내를 보고 보냈는지. true여야 가게 쪽에 손님 이름·휴대폰이 보인다(바뀌기 전 화면은 보내지 않아 false)",
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  shareContact?: boolean;

  @ApiPropertyOptional({ description: "받을 동네 이름", example: "연남동" })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  areaName?: string;

  @ApiPropertyOptional({ description: "그 동네의 시·도", example: "서울" })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  areaSido?: string;

  @ApiPropertyOptional({
    description:
      "그 동네의 전체 이름(카카오 지역 이름). 같은 이름의 동이 여러 곳이라 운영자 화면·알림에 쓴다",
    example: "서울 양천구 신월동",
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  areaFullName?: string;

  @ApiPropertyOptional({ description: "동네 중심 위도(기기 좌표가 아니라 동네 좌표)" })
  @IsOptional()
  @IsLatitude()
  areaLatitude?: number;

  @ApiPropertyOptional({ description: "동네 중심 경도" })
  @IsOptional()
  @IsLongitude()
  areaLongitude?: number;

  @ApiPropertyOptional({ description: "거리(km)", enum: QUOTE_REQUEST_DISTANCE_KM, example: 3 })
  @IsOptional()
  @IsIn(QUOTE_REQUEST_DISTANCE_KM)
  distanceKm?: number;

  @ApiPropertyOptional({ description: "동네의 시·도 전체에 물어보기(distanceKm 대신)" })
  @IsOptional()
  @IsBoolean()
  wholeSido?: boolean;

  @ApiPropertyOptional({
    type: [QuoteRequestStoreInputDto],
    description: "꼭 물어볼 가게(5곳까지)",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUOTE_REQUEST_LIMITS.MAX_STORES)
  @ValidateNested({ each: true })
  @Type(() => QuoteRequestStoreInputDto)
  stores?: QuoteRequestStoreInputDto[];

  @ApiPropertyOptional({ description: "디자인 설명(레터링 포함, 500자까지)" })
  @IsOptional()
  @IsString()
  @MaxLength(QUOTE_REQUEST_LIMITS.DESCRIPTION_MAX_LENGTH)
  description?: string;

  @ApiPropertyOptional({
    type: [String],
    description: "참고 사진 URL(업로드 API로 받은 URL, 3장까지)",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUOTE_REQUEST_LIMITS.MAX_PHOTOS)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  photoUrls?: string[];

  @ApiPropertyOptional({
    type: [QuotePhotoDetailDto],
    description:
      "참고 사진마다 어디서 왔고 무엇을 따를지(photoUrls와 같은 순서·같은 개수, 기획 I-112). 없으면 사진마다 손님 사진·전체",
  })
  @IsOptional()
  @IsArray({ message: PHOTO_DETAIL_INVALID })
  @ArrayMaxSize(QUOTE_REQUEST_LIMITS.MAX_PHOTOS, { message: PHOTO_DETAIL_INVALID })
  @ValidateNested({ each: true })
  @Type(() => QuotePhotoDetailDto)
  photoDetails?: QuotePhotoDetailDto[] | null;

  @ApiPropertyOptional({
    enum: QuoteCakeSize,
    description:
      "정해 둔 여섯 칸의 크기. 크기는 size·productSizeId·sizeText 중 꼭 하나만 보낸다(2027-01-02 전 화면은 늘 이 칸)",
    example: QuoteCakeSize.NO1,
  })
  @IsOptional()
  @IsEnum(QuoteCakeSize)
  size?: QuoteCakeSize;

  @ApiPropertyOptional({
    description:
      "상품 화면에서 연 요청(productId)이면 그 상품에 사장님이 적은 크기의 ID(cakeSizeOptions[].id). 지금 보이는 크기만 받는다",
    example: "size_abcd1234",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  productSizeId?: string;

  @ApiPropertyOptional({
    description:
      "상품 화면에서 연 요청(productId)이면 크기·값을 볼 때의 상품 optionsVersion. 지금과 다르면 400으로 다시 확인하게 한다(생략하면 확인하지 않음)",
    example: 3,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  productOptionsVersion?: number;

  @ApiPropertyOptional({
    description: `"다른 크기"를 골라 손님이 직접 적은 크기(${QUOTE_REQUEST_LIMITS.SIZE_TEXT_MAX_LENGTH}자까지)`,
    example: "3호, 15명쯤 먹어요",
  })
  @IsOptional()
  @IsString()
  @MaxLength(QUOTE_REQUEST_LIMITS.SIZE_TEXT_MAX_LENGTH)
  sizeText?: string;

  @ApiProperty({ description: "개수(1~50)", example: 1 })
  @IsInt()
  @Min(QUOTE_REQUEST_LIMITS.MIN_QUANTITY)
  @Max(QUOTE_REQUEST_LIMITS.MAX_QUANTITY)
  quantity: number;

  @ApiPropertyOptional({ enum: QuoteCream, isArray: true, description: "고르지 않으면 상관없음" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsEnum(QuoteCream, { each: true })
  creams?: QuoteCream[];

  @ApiPropertyOptional({ description: "그 밖의 맛(직접 쓰기)", example: "초코 시트" })
  @IsOptional()
  @IsString()
  @MaxLength(QUOTE_REQUEST_LIMITS.FLAVOR_NOTE_MAX_LENGTH)
  flavorNote?: string;

  @ApiPropertyOptional({
    description:
      "예산 최소(1개 기준, 원, 1만원 단위). 최소만 보내면 'N만원 이상', 최대만 보내면 'N만원까지', 둘 다 없으면 안 정함",
    example: 30000,
  })
  @IsOptional()
  @IsInt()
  budgetMin?: number;

  @ApiPropertyOptional({
    description: "예산 최대(1개 기준, 원, 1만원 단위)",
    example: 50000,
  })
  @IsOptional()
  @IsInt()
  budgetMax?: number;

  @ApiPropertyOptional({ description: "요청 사항(200자까지)" })
  @IsOptional()
  @IsString()
  @MaxLength(QUOTE_REQUEST_LIMITS.REQUEST_NOTE_MAX_LENGTH)
  requestNote?: string;

  @ApiPropertyOptional({ enum: QuoteRequestEntry, description: "요청서를 연 곳" })
  @IsOptional()
  @IsEnum(QuoteRequestEntry)
  entry?: QuoteRequestEntry;

  @ApiPropertyOptional({
    description:
      "상품 화면 '이 디자인으로 견적 받기'에서 연 요청이면 그 상품 ID. '이 가게에만'(그 상품의 가게 하나)일 때만 받는다. " +
      "그 상품 사진은 업로드 주소가 아니어도 참고 사진에 넣을 수 있다(기획 I-01 2026-11-19)",
    example: "cmabc123product",
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  productId?: string;
}

export class CreateQuoteRequestResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: "가게에 보여 줄 픽업 시작 시각" })
  pickupStartAt: Date;

  @ApiProperty({ description: "견적 마감" })
  deadlineAt: Date;
}

/** 사람이 읽는 줄(손님 앱·관리자·알림이 같은 문구를 쓴다) */
export class QuoteRequestSummaryDto {
  @ApiProperty({ example: "12월 24일(목) 오후 2시~5시" })
  pickup: string;

  @ApiProperty({ example: "연남동 3km 안" })
  area: string;

  @ApiProperty({
    description:
      "상품 화면에서 연 요청은 '상품 이름 · 크기'. 직접 적은 크기는 손님 글이라 '다른 크기'로만 쓴다(글은 sizeText)",
    example: "1호 케이크 · 생크림",
  })
  cake: string;

  @ApiProperty({
    description: "'5만원까지'·'3만~5만원'·'15만원 이상', 안 골랐으면 '안 정했어요'",
    example: "3만~5만원",
  })
  budget: string;

  @ApiProperty({ example: "12월 23일(수) 밤 11시" })
  deadline: string;
}

export class QuoteRequestStoreResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ nullable: true, description: "Picake 가게면 가게 ID" })
  storeId: string | null;

  @ApiProperty({ nullable: true })
  kakaoPlaceId: string | null;

  @ApiProperty()
  name: string;

  @ApiProperty({ nullable: true })
  address: string | null;

  @ApiProperty({ description: "Picake에 입점한 가게인지" })
  isPicakeStore: boolean;
}

/** 손님 "내 견적 요청" 카드 */
export class QuoteRequestListItemDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: QuoteRequestStatus, description: "마감이 지난 OPEN은 CLOSED로 보인다" })
  status: QuoteRequestStatus;

  @ApiProperty({ enum: QuoteRequestCloseReason, nullable: true })
  closeReason: QuoteRequestCloseReason | null;

  @ApiProperty({ example: "2026-12-24" })
  pickupDate: string;

  @ApiProperty({ nullable: true })
  pickupHourFrom: number | null;

  @ApiProperty({ nullable: true })
  pickupHourTo: number | null;

  @ApiProperty()
  pickupStartAt: Date;

  @ApiProperty()
  deadlineAt: Date;

  @ApiProperty({
    enum: QuoteCakeSize,
    nullable: true,
    description: "정해 둔 여섯 칸의 크기. 사장님이 적은 크기나 직접 적은 크기로 보낸 요청은 null",
  })
  size: QuoteCakeSize | null;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ nullable: true, description: "첫 참고 사진" })
  thumbnailUrl: string | null;

  @ApiProperty({ description: "받은 견적 수(금액을 보낸 견적만)" })
  quoteCount: number;

  @ApiProperty({ description: "손님이 아직 보지 않은 견적 수" })
  unseenQuoteCount: number;

  @ApiProperty({ description: "가게를 골랐나(가게 연결)" })
  chosen: boolean;

  @ApiProperty({ type: QuoteRequestSummaryDto })
  summary: QuoteRequestSummaryDto;

  @ApiProperty()
  createdAt: Date;
}

/** 손님 요청 상세(요청서 보기 포함) */
export class QuoteRequestDetailDto extends QuoteRequestListItemDto {
  @ApiProperty({ nullable: true })
  description: string | null;

  @ApiProperty({ type: [String] })
  photoUrls: string[];

  @ApiProperty({
    type: [QuotePhotoDetailResponseDto],
    description: "참고 사진마다 어디서 왔고 무엇을 따를지(photoUrls와 같은 순서·같은 개수)",
  })
  photoDetails: QuotePhotoDetailResponseDto[];

  @ApiProperty({
    type: [String],
    description: "고른 디자인 모음 ID(겹치지 않게, 사진 순서대로)",
    example: ["bento-heart-lettering"],
  })
  designIds: string[];

  @ApiProperty({ enum: QuoteCream, isArray: true })
  creams: QuoteCream[];

  @ApiProperty({ nullable: true })
  flavorNote: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: "손님이 직접 적은 크기('다른 크기'). 없으면 null",
    example: "3호, 15명쯤 먹어요",
  })
  sizeText: string | null;

  @ApiProperty({ nullable: true, type: Number })
  budgetMin: number | null;

  @ApiProperty({ nullable: true, type: Number })
  budgetMax: number | null;

  @ApiProperty({ nullable: true })
  requestNote: string | null;

  @ApiProperty()
  onlyDesignatedStores: boolean;

  @ApiProperty({ nullable: true })
  areaName: string | null;

  @ApiProperty({ nullable: true })
  areaSido: string | null;

  @ApiProperty({ nullable: true })
  distanceKm: number | null;

  @ApiProperty({ type: [QuoteRequestStoreResponseDto], description: "손님이 넣은 가게" })
  stores: QuoteRequestStoreResponseDto[];

  @ApiProperty({ nullable: true })
  closedAt: Date | null;
}

export class QuoteRequestListQueryDto {
  @ApiPropertyOptional({
    enum: QUOTE_REQUEST_LIST_TABS,
    default: "ONGOING",
    description: "진행 중 / 지난 요청",
  })
  @IsOptional()
  @IsIn(QUOTE_REQUEST_LIST_TABS)
  tab?: QuoteRequestListTab = "ONGOING";

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LIST_PAGE_MAX)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}

export class QuoteRequestTabCountsDto {
  @ApiProperty({ description: "진행 중" })
  ongoing: number;

  @ApiProperty({ description: "지난 요청" })
  past: number;
}

export class QuoteRequestListResponseDto {
  @ApiProperty({ type: [QuoteRequestListItemDto] })
  data: QuoteRequestListItemDto[];

  @ApiProperty({ type: PaginationMetaResponseDto })
  meta: PaginationMetaResponseDto;

  @ApiProperty({ type: QuoteRequestTabCountsDto })
  counts: QuoteRequestTabCountsDto;
}
