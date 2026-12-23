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
  ArrayMaxSize,
  Max,
} from "class-validator";
import { DB_INT_MAX } from "@apps/backend/common/constants/db-limit.constants";
import { Transform, Type } from "class-transformer";
import {
  EnableStatus,
  ProductCategoryType,
  ProductType,
  ProductOrderMethod,
  CUSTOM_OPTION_LIMITS,
} from "@apps/backend/modules/product/constants/product.constants";
import { ProductCategoryTypesTransform } from "@apps/backend/modules/product/utils/product-category.util";
import { SWAGGER_EXAMPLES as PRODUCT_SWAGGER_EXAMPLES } from "@apps/backend/modules/product/constants/product.constants";
import {
  CreateCakeSizeOptionDto,
  CustomOptionDto,
} from "@apps/backend/modules/product/dto/product-create.dto";

/**
 * 케이크 사이즈 옵션 DTO (수정용 - id 필수)
 */
export class UpdateCakeSizeOptionDto extends CreateCakeSizeOptionDto {
  @ApiProperty({
    description: "옵션 고유 ID (수정 시 필수, 기존 ID 그대로 전달)",
    example: "size_abcd1234",
  })
  @IsNotEmpty()
  @IsString()
  declare id: string;
}

/**
 * 상품 수정 요청 DTO
 */
export class UpdateProductRequestDto {
  @ApiPropertyOptional({
    description: "상품명",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.name,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) // 앞뒤 공백 저장 안 함(미리보기 제목에 빈칸이 두 번 나오던 것)
  @IsNotEmpty() // 보낼 때는 빈 이름(공백만 포함)으로 바꿀 수 없음
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    description: "이미지 URL 목록 (첫 번째 요소가 대표 이미지)",
    isArray: true,
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.images,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @ApiPropertyOptional({
    description: "정가",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.originalPrice,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(DB_INT_MAX)
  originalPrice?: number;

  @ApiPropertyOptional({
    description: "판매가",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.salePrice,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(DB_INT_MAX)
  salePrice?: number;

  @ApiPropertyOptional({
    description: "판매여부",
    enum: EnableStatus,
    example: EnableStatus.ENABLE,
  })
  @IsOptional()
  @IsEnum(EnableStatus)
  salesStatus?: EnableStatus;

  @ApiPropertyOptional({
    description: "노출여부",
    enum: EnableStatus,
    example: EnableStatus.ENABLE,
  })
  @IsOptional()
  @IsEnum(EnableStatus)
  visibilityStatus?: EnableStatus;

  @ApiPropertyOptional({
    description: "케이크 옵션 - 사이즈 목록",
    type: [UpdateCakeSizeOptionDto],
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.cakeSizeOptions,
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateCakeSizeOptionDto)
  cakeSizeOptions?: UpdateCakeSizeOptionDto[];

  @ApiPropertyOptional({
    description: "추가 옵션 목록 전체 (전달하면 통째로 교체, 빈 배열이면 전체 제거)",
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
    description: "상품 유형 (스토어 상세 기본/커스텀 탭 분류)",
    enum: ProductType,
    example: ProductType.CUSTOM_CAKE,
  })
  @IsOptional()
  @IsEnum(ProductType)
  productType?: ProductType;

  @ApiPropertyOptional({
    description:
      "주문 받는 방법. 커스텀 케이크만 QUOTE(견적 받기). 기본 케이크로 바꾸면 RESERVATION으로 돌아간다",
    enum: ProductOrderMethod,
    example: ProductOrderMethod.QUOTE,
  })
  @IsOptional()
  @IsEnum(ProductOrderMethod)
  orderMethod?: ProductOrderMethod;

  @ApiPropertyOptional({
    description: "상세 설명 (HTML)",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.detailDescription,
  })
  @IsOptional()
  @IsString()
  detailDescription?: string;

  @ApiPropertyOptional({
    description:
      "상품 카테고리(없거나 여러 개, 묶음마다 여러 개 가능). " +
      "상황: 생일·연인·기념일·부모님·감사·백일·돌·축하·결혼·프로포즈·시즌 / 디자인: 레터링·드로잉·사진·캐릭터·꽃·숫자·생화·리본·과일·하트·2단·심플 / " +
      "서비스: 당일픽업. 옛 값(LOVER 등)은 새 값으로 바꿔 저장하고, 없앤 VINTAGE·SCULPTED는 뺀다. 빈 배열이면 전체 제거",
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
    description:
      "검색 태그 (없거나 여러 개) - 검색어로 상품 조회 시 상품명과 함께 검색됨. 빈 배열이면 전체 제거",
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

  @ApiPropertyOptional({
    description: "원산지",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.productNoticeOrigin,
  })
  @IsOptional()
  // 원산지는 고시 항목 중 유일한 필수 항목이라, 보낼 때는 비울 수 없다(원산지표시법)
  @IsNotEmpty()
  @IsString()
  productNoticeOrigin?: string;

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
 * 상품 수정 응답 DTO
 */
export class UpdateProductResponseDto {
  @ApiProperty({
    description: "상품 ID",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.id,
  })
  id: string;
}
