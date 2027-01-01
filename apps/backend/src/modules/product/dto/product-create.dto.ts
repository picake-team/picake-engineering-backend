import { NAVER_PRODUCT_CREATE_KEY_REGEX } from "@apps/backend/modules/naver-place/constants/naver-booking.constants";
import { ProductCategoryTypesTransform } from "@apps/backend/modules/product/utils/product-category.util";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsNotEmpty,
  IsString,
  IsNumber,
  IsArray,
  ValidateNested,
  IsOptional,
  IsEnum,
  Min,
  Max,
  IsInt,
  IsBoolean,
  MaxLength,
  ArrayMinSize,
  ArrayMaxSize,
  Matches,
} from "class-validator";
import { DB_INT_MAX } from "@apps/backend/common/constants/db-limit.constants";
import { Transform, Type } from "class-transformer";
import {
  EnableStatus,
  ProductCategoryType,
  ProductType,
  ProductOrderMethod,
  CakeSizeDisplayName,
  CustomOptionType,
  CUSTOM_OPTION_LIMITS,
  CAKE_SIZE_MAX_PEOPLE,
} from "@apps/backend/modules/product/constants/product.constants";
import { SWAGGER_EXAMPLES as STORE_SWAGGER_EXAMPLES } from "@apps/backend/modules/store/constants/store.constants";
import { SWAGGER_EXAMPLES as PRODUCT_SWAGGER_EXAMPLES } from "@apps/backend/modules/product/constants/product.constants";

/**
 * 케이크 사이즈 옵션 DTO (생성용 - id 선택적)
 */
export class CreateCakeSizeOptionDto {
  @ApiPropertyOptional({
    description: "옵션 고유 ID (신규 생성 시 생략 가능, 백엔드에서 자동 생성)",
    example: "size_abcd1234",
  })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({
    description: "노출 여부",
    enum: EnableStatus,
    example: EnableStatus.ENABLE,
  })
  @IsNotEmpty()
  @IsEnum(EnableStatus)
  visible: EnableStatus;

  @ApiProperty({
    description: "표시명 (2단이면 아래 케이크 사이즈)",
    enum: CakeSizeDisplayName,
    example: CakeSizeDisplayName.MINI,
  })
  @IsNotEmpty()
  @IsEnum(CakeSizeDisplayName)
  displayName: CakeSizeDisplayName;

  @ApiPropertyOptional({
    description:
      "2단이면 위 케이크 사이즈 (아래와 같거나 작은 것, 도시락은 안 됨). 보내지 않으면 1단으로 저장",
    enum: CakeSizeDisplayName,
    example: null,
    nullable: true,
  })
  @IsOptional()
  @IsEnum(CakeSizeDisplayName)
  topDisplayName?: CakeSizeDisplayName | null;

  @ApiProperty({
    description: "케이크 지름/길이 (cm 단위, 숫자만)",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.cakeSizeOptions[0].lengthCm,
  })
  @IsNotEmpty()
  @IsNumber()
  @Min(0)
  lengthCm: number;

  @ApiProperty({
    description: "해당 사이즈의 가격",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.cakeSizeOptions[0].price,
  })
  @IsNotEmpty()
  @IsNumber()
  @Min(0)
  @Max(DB_INT_MAX)
  price: number;

  @ApiProperty({
    description: "설명",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.cakeSizeOptions[0].description,
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: "몇 명이 먹는지 - 적은 쪽 (하나만 보내면 둘 다 그 수)",
    example: 2,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CAKE_SIZE_MAX_PEOPLE)
  minPeople?: number | null;

  @ApiPropertyOptional({
    description: "몇 명이 먹는지 - 많은 쪽",
    example: 4,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CAKE_SIZE_MAX_PEOPLE)
  maxPeople?: number | null;
}

/** 사이즈 하나의 추가금 (사이즈마다 추가금이 다른 옵션값) */
export class CustomOptionSizePriceDto {
  @ApiProperty({ description: "사이즈 옵션 ID (cakeSizeOptions[].id)", example: "size_abcd1234" })
  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  sizeId: string;

  @ApiProperty({ description: "그 사이즈일 때의 옵션가 (추가 금액, 0 이상)", example: 5000 })
  @IsInt()
  @Min(0)
  @Max(CUSTOM_OPTION_LIMITS.MAX_CHOICE_PRICE)
  price: number;
}

/**
 * 추가 옵션 선택지 DTO (선택형·다중선택형)
 */
export class CustomOptionChoiceDto {
  @ApiPropertyOptional({
    description: "선택지 ID (신규 생성 시 생략, 수정 시 기존 ID 그대로 전달)",
    example: "choice_ab12cd34ef56",
  })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ description: "옵션값 (선택지 이름)", example: "큰초" })
  @IsNotEmpty()
  @IsString()
  @MaxLength(CUSTOM_OPTION_LIMITS.MAX_CHOICE_LABEL_LENGTH)
  label: string;

  @ApiProperty({
    description: "옵션가 (추가 금액, 0 이상). sizePrices가 있으면 그중 가장 낮은 금액",
    example: 1000,
  })
  @IsInt()
  @Min(0)
  @Max(CUSTOM_OPTION_LIMITS.MAX_CHOICE_PRICE)
  price: number;

  @ApiPropertyOptional({
    description:
      "사이즈마다 추가금이 다르면 사이즈별 금액. 상품의 사이즈를 모두 담는다. 모두 같으면 price 하나로 저장",
    type: [CustomOptionSizePriceDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CUSTOM_OPTION_LIMITS.MAX_SIZE_PRICES)
  @ValidateNested({ each: true })
  @Type(() => CustomOptionSizePriceDto)
  sizePrices?: CustomOptionSizePriceDto[];

  @ApiProperty({ description: "노출 여부", enum: EnableStatus, example: EnableStatus.ENABLE })
  @IsEnum(EnableStatus)
  visible: EnableStatus;
}

/**
 * 추가 옵션 DTO
 * 형식별 필수 값(choices·maxLength·maxCount)과 조합 규칙은 서비스에서 검증합니다.
 */
export class CustomOptionDto {
  @ApiPropertyOptional({
    description: "옵션 ID (신규 생성 시 생략, 수정 시 기존 ID 그대로 전달)",
    example: "opt_ab12cd34ef56",
  })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({
    description:
      "옵션 형식 - SINGLE_SELECT(선택형), MULTI_SELECT(다중선택형), TEXT(직접입력형), IMAGE(사진첨부형)",
    enum: CustomOptionType,
    example: CustomOptionType.SINGLE_SELECT,
  })
  @IsEnum(CustomOptionType)
  type: CustomOptionType;

  @ApiProperty({ description: "옵션명", example: "초 추가" })
  @IsNotEmpty()
  @IsString()
  @MaxLength(CUSTOM_OPTION_LIMITS.MAX_NAME_LENGTH)
  name: string;

  @ApiProperty({ description: "필수 여부", example: false })
  @IsBoolean()
  required: boolean;

  @ApiProperty({ description: "노출 여부", enum: EnableStatus, example: EnableStatus.ENABLE })
  @IsEnum(EnableStatus)
  visible: EnableStatus;

  @ApiPropertyOptional({
    description: "선택지 목록 (선택형·다중선택형 필수)",
    type: [CustomOptionChoiceDto],
  })
  @IsOptional()
  @IsArray()
  // 네이버 가져오기·AI 초안처럼 화면 버튼을 거치지 않은 것도 사장님이 읽을 수 있게(영어면 "일시적인 오류"로만 보였다, 12-23)
  @ArrayMaxSize(CUSTOM_OPTION_LIMITS.MAX_CHOICES, {
    message: `옵션값은 ${CUSTOM_OPTION_LIMITS.MAX_CHOICES}개까지 넣을 수 있어요.`,
  })
  @ValidateNested({ each: true })
  @Type(() => CustomOptionChoiceDto)
  choices?: CustomOptionChoiceDto[];

  @ApiPropertyOptional({
    description: "최대 선택 개수 (다중선택형, 생략 시 제한 없음)",
    example: 2,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxSelect?: number;

  @ApiPropertyOptional({ description: "최대 글자 수 (직접입력형 필수)", example: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CUSTOM_OPTION_LIMITS.MAX_TEXT_LENGTH)
  maxLength?: number;

  @ApiPropertyOptional({
    description: "입력 안내 문구 (직접입력형)",
    example: "케이크에 들어갈 문구를 적어주세요.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(CUSTOM_OPTION_LIMITS.MAX_PLACEHOLDER_LENGTH)
  placeholder?: string;

  @ApiPropertyOptional({ description: "최대 사진 수 (사진첨부형 필수)", example: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CUSTOM_OPTION_LIMITS.MAX_IMAGE_COUNT)
  maxCount?: number;
}

/**
 * 상품 등록 요청 DTO
 */
export class CreateProductRequestDto {
  @ApiProperty({
    description: "스토어 ID",
    example: STORE_SWAGGER_EXAMPLES.ID,
  })
  @IsNotEmpty()
  @IsString()
  storeId: string;

  @ApiProperty({
    description: "상품명",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.name,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) // 앞뒤 공백 저장 안 함(미리보기 제목에 빈칸이 두 번 나오던 것)
  @IsNotEmpty()
  @IsString()
  name: string;

  @ApiProperty({
    description: "이미지 URL 목록 (첫 번째 요소가 대표 이미지, 필수)",
    isArray: true,
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.images,
  })
  @IsNotEmpty()
  @IsArray()
  @IsString({ each: true })
  images: string[];

  @ApiProperty({
    description: "정가",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.originalPrice,
  })
  @IsNotEmpty()
  @IsNumber()
  @Min(0)
  @Max(DB_INT_MAX)
  originalPrice: number;

  @ApiProperty({
    description: "판매가",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.salePrice,
  })
  @IsNotEmpty()
  @IsNumber()
  @Min(0)
  @Max(DB_INT_MAX)
  salePrice: number;

  @ApiProperty({
    description: "판매여부",
    enum: EnableStatus,
    example: EnableStatus.ENABLE,
  })
  @IsNotEmpty()
  @IsEnum(EnableStatus)
  salesStatus: EnableStatus;

  @ApiProperty({
    description: "노출여부",
    enum: EnableStatus,
    example: EnableStatus.ENABLE,
  })
  @IsNotEmpty()
  @IsEnum(EnableStatus)
  visibilityStatus: EnableStatus;

  @ApiProperty({
    description:
      "상품 유형 (스토어 상세 기본/커스텀 탭 분류). 추가 옵션 구성과 무관하게 판매자가 선택",
    enum: ProductType,
    example: ProductType.CUSTOM_CAKE,
  })
  @IsEnum(ProductType)
  productType: ProductType;

  @ApiPropertyOptional({
    description:
      "주문 받는 방법. 커스텀 케이크만 QUOTE(견적 받기)를 고를 수 있다. 생략하면 RESERVATION(예약 받기)",
    enum: ProductOrderMethod,
    example: ProductOrderMethod.RESERVATION,
  })
  @IsOptional()
  @IsEnum(ProductOrderMethod)
  orderMethod?: ProductOrderMethod;

  @ApiProperty({
    description: "케이크 옵션 - 사이즈 목록 (노출 중인 사이즈 1개 이상 필수)",
    type: [CreateCakeSizeOptionDto],
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.cakeSizeOptions,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateCakeSizeOptionDto)
  cakeSizeOptions: CreateCakeSizeOptionDto[];

  @ApiPropertyOptional({
    description: "추가 옵션 목록 (배열 순서가 구매자 화면 노출 순서). 생략 시 없음",
    type: [CustomOptionDto],
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.customOptions,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CUSTOM_OPTION_LIMITS.MAX_OPTIONS, {
    message: `추가 옵션은 최대 ${CUSTOM_OPTION_LIMITS.MAX_OPTIONS}개까지 등록할 수 있어요.`,
  })
  @ValidateNested({ each: true })
  @Type(() => CustomOptionDto)
  customOptions?: CustomOptionDto[];

  @ApiPropertyOptional({
    description: "상세 설명 (HTML)",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.detailDescription,
  })
  @IsOptional()
  @IsString()
  detailDescription?: string;

  @ApiPropertyOptional({
    description:
      "네이버에서 가져온 상품이면 네이버 예약 상품 ID(상품 안 옵션 하나를 가져왔으면 `상품ID-o옵션ID`, 스마트스토어 상품이면 `shop-상품번호`). 스토어에 네이버 매장이 연결돼 있어야 하고(스마트스토어 상품은 엑셀로도 가져와 연결 없이 됨), 같은 스토어의 다른 상품과 겹치면 안 됩니다.",
    example: "7954953",
  })
  @IsOptional()
  @IsString()
  @Matches(NAVER_PRODUCT_CREATE_KEY_REGEX)
  naverBizItemId?: string;

  @ApiPropertyOptional({
    description:
      "상품 카테고리(없거나 여러 개, 묶음마다 여러 개 가능). " +
      "상황: 생일·연인·기념일·부모님·감사·백일·돌·축하·결혼·프로포즈·시즌 / 디자인: 레터링·드로잉·사진·캐릭터·꽃·숫자·생화·리본·과일·하트·2단·심플 / " +
      "서비스: 당일픽업. 옛 값(LOVER 등)은 새 값으로 바꿔 저장하고, 없앤 VINTAGE·SCULPTED는 뺀다",
    enum: ProductCategoryType,
    isArray: true,
    example: [ProductCategoryType.BIRTHDAY, ProductCategoryType.SIMPLE],
  })
  @IsOptional()
  @ProductCategoryTypesTransform()
  @IsArray()
  @IsEnum(ProductCategoryType, { each: true })
  productCategoryTypes?: ProductCategoryType[];

  @ApiPropertyOptional({
    description: "검색 태그 (없거나 여러 개) - 검색어로 상품 조회 시 상품명과 함께 검색됨",
    type: [String],
    example: ["생일케이크", "초콜릿", "당일배송"],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  searchTags?: string[];

  @ApiPropertyOptional({
    description: "식품의 유형",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeFoodType,
  })
  @IsOptional()
  @IsString()
  productNoticeFoodType?: string;

  @ApiPropertyOptional({
    description: "제조사",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeProducer,
  })
  @IsOptional()
  @IsString()
  productNoticeProducer?: string;

  @ApiProperty({
    description: "원산지",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeOrigin,
  })
  // 고시 항목 중 원산지만 필수(2026-11 법 검토). 동네 가게의 음식료 판매는 전자상거래법 제3조 ④로
  // 상품정보제공고시(제13조)가 적용되지 않고, 원산지는 원산지표시법(통신판매 포함)에 따라 표시한다.
  // 나머지 항목은 선택이며 비우면 빈 문자열로 저장한다(손님 화면에서 빈 항목은 보이지 않음)
  @IsNotEmpty()
  @IsString()
  productNoticeOrigin: string;

  @ApiPropertyOptional({
    description: "소재지",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeAddress,
  })
  @IsOptional()
  @IsString()
  productNoticeAddress?: string;

  @ApiPropertyOptional({
    description: "제조연월일",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeManufactureDate,
  })
  @IsOptional()
  @IsString()
  productNoticeManufactureDate?: string;

  @ApiPropertyOptional({
    description: "소비기한 또는 품질유지기한",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeExpirationDate,
  })
  @IsOptional()
  @IsString()
  productNoticeExpirationDate?: string;

  @ApiPropertyOptional({
    description: "포장단위별 용량/수량",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticePackageCapacity,
  })
  @IsOptional()
  @IsString()
  productNoticePackageCapacity?: string;

  @ApiPropertyOptional({
    description: "포장 단위별 수량",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticePackageQuantity,
  })
  @IsOptional()
  @IsString()
  productNoticePackageQuantity?: string;

  @ApiPropertyOptional({
    description: "원재료명 및 함량",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeIngredients,
  })
  @IsOptional()
  @IsString()
  productNoticeIngredients?: string;

  @ApiPropertyOptional({
    description: "영양성분",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeCalories,
  })
  @IsOptional()
  @IsString()
  productNoticeCalories?: string;

  @ApiPropertyOptional({
    description: "소비자안전을 위한 주의사항",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeSafetyNotice,
  })
  @IsOptional()
  @IsString()
  productNoticeSafetyNotice?: string;

  @ApiPropertyOptional({
    description: "유전자변형식품에 해당하는 경우의 표시",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeGmoNotice,
  })
  @IsOptional()
  @IsString()
  productNoticeGmoNotice?: string;

  @ApiPropertyOptional({
    description: "수입식품의 경우",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeImportNotice,
  })
  @IsOptional()
  @IsString()
  productNoticeImportNotice?: string;

  @ApiPropertyOptional({
    description: "고객센터",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeCustomerService,
  })
  @IsOptional()
  @IsString()
  productNoticeCustomerService?: string;
}

/**
 * 상품 생성 응답 DTO
 */
export class CreateProductResponseDto {
  @ApiProperty({
    description: "상품 ID",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.id,
  })
  id: string;
}
