import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsOptional,
  IsString,
  IsEnum,
  IsNumber,
  Min,
  Max,
  IsArray,
  IsNotEmpty,
  ValidateIf,
} from "class-validator";
import { DB_INT_MAX } from "@apps/backend/common/constants/db-limit.constants";
import {
  OptionalStringToNumber,
  OptionalStringToArray,
} from "@apps/backend/common/decorators/transform.decorator";
import { ProductCategoryTypesTransform } from "@apps/backend/modules/product/utils/product-category.util";
import { IsValidRegionsParam } from "@apps/backend/modules/store/decorators/validators.decorator";
import {
  SortBy,
  EnableStatus,
  ProductType,
  ProductOrderMethod,
  ProductCategoryType,
  CakeSizeDisplayName,
} from "@apps/backend/modules/product/constants/product.constants";
import { SWAGGER_EXAMPLES as STORE_SWAGGER_EXAMPLES } from "@apps/backend/modules/store/constants/store.constants";
import { SWAGGER_EXAMPLES as PRODUCT_SWAGGER_EXAMPLES } from "@apps/backend/modules/product/constants/product.constants";
import { PaginationMetaResponseDto } from "@apps/backend/common/dto/pagination-response.dto";
import { PaginationRequestDto } from "@apps/backend/common/dto/pagination-request.dto";
import { ProductResponseDto } from "@apps/backend/modules/product/dto/product-detail.dto";

/**
 * 사용자용 상품 목록 조회 요청 DTO (무한 스크롤)
 */
export class GetProductsRequestDto extends PaginationRequestDto {
  @ApiProperty({
    description: "정렬",
    enum: SortBy,
    example: SortBy.POPULAR,
  })
  @IsNotEmpty()
  @IsEnum(SortBy)
  sortBy: SortBy;

  @ApiPropertyOptional({
    description: "(전체 검색일 경우 생략) 검색 키워드",
    example: PRODUCT_SWAGGER_EXAMPLES.PRODUCT_DATA.name,
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: "(필터) 최소 가격", example: 10000 })
  @OptionalStringToNumber()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(DB_INT_MAX)
  minPrice?: number;

  @ApiPropertyOptional({ description: "(필터) 최대 가격", example: 100000 })
  @OptionalStringToNumber()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(DB_INT_MAX)
  maxPrice?: number;

  @ApiPropertyOptional({
    description: "(필터) 스토어 ID - 특정 스토어의 상품만 조회",
    example: STORE_SWAGGER_EXAMPLES.ID,
  })
  @IsOptional()
  @IsString()
  storeId?: string;

  @ApiPropertyOptional({
    description: "(필터) 상품 타입 - BASIC_CAKE 또는 CUSTOM_CAKE",
    enum: ProductType,
    example: ProductType.CUSTOM_CAKE,
  })
  @IsOptional()
  @IsEnum(ProductType)
  productType?: ProductType;

  @ApiPropertyOptional({
    description:
      "(필터) 주문 받는 방법 — 홈 '바로 예약할 수 있는 케이크'는 RESERVATION만(견적 받기 상품은 바로 예약이 안 됨)",
    enum: ProductOrderMethod,
    example: ProductOrderMethod.RESERVATION,
  })
  @IsOptional()
  @IsEnum(ProductOrderMethod)
  orderMethod?: ProductOrderMethod;

  @ApiPropertyOptional({
    description:
      "(필터) 상품 카테고리 - 1개 또는 여러 개. 묶음(상황·디자인·서비스) 안은 하나라도 맞으면, 묶음끼리는 모두 맞아야 조회한다(생일 + 캐릭터 = 생일에 맞는 캐릭터 케이크). " +
      "상황: 생일 BIRTHDAY·연인·기념일 COUPLE·부모님·감사 THANKS·백일·돌 BABY·축하 CONGRATS·결혼·프로포즈 WEDDING·시즌 SEASON / " +
      "디자인: 레터링 LETTERING·드로잉 DRAWING·사진 PHOTO·캐릭터 CHARACTER·꽃 FLOWER·숫자 NUMBER·생화 FRESH_FLOWER·리본 RIBBON·과일 FRUIT·하트 HEART·2단 TWO_TIER·심플 SIMPLE / " +
      "서비스: 당일픽업 SAME_DAY_PICKUP. 옛 값(LOVER·ANNIVERSARY→COUPLE, FAMILY→THANKS, FRIEND→BIRTHDAY)도 받고, 없앤 VINTAGE·SCULPTED는 뺀다",
    enum: ProductCategoryType,
    isArray: true,
    example: [ProductCategoryType.BIRTHDAY],
  })
  @IsOptional()
  @ProductCategoryTypesTransform()
  @IsArray()
  @IsEnum(ProductCategoryType, { each: true })
  productCategoryTypes?: ProductCategoryType[];

  @ApiPropertyOptional({
    description:
      "(필터) 케이크 사이즈 표시명. 스토어 목록 조회(GetStoresRequestDto)와 동일한 CakeSizeDisplayName enum. " +
      "cakeSizeOptions.displayName이 해당 값 중 하나인 상품만 조회.",
    enum: CakeSizeDisplayName,
    isArray: true,
    example: [CakeSizeDisplayName.DOSIRAK, CakeSizeDisplayName.SIZE_1],
  })
  @IsOptional()
  @OptionalStringToArray()
  @IsArray()
  @IsEnum(CakeSizeDisplayName, { each: true })
  sizes?: CakeSizeDisplayName[];

  @ApiPropertyOptional({
    description:
      "(필터) 지역. 해당 파라미터를 비워두면 전국 스토어를 조회합니다." +
      "GET /store/regions 응답의 depth1·depth2 searchKeywords를 조합해 전달합니다. " +
      "'depth1키워드:depth2키워드' 쌍을 쉼표로 구분." +
      "2depth가 복수 키워드(예: 강화·옹진)면 각 searchKeywords마다 한 쌍으로 보냅니다. " +
      "예시: '전지역', '전지역:전지역', '서울:전지역', '서울:전지역,경기:수원시', '경기:수원시,인천:강화군,인천:옹진군'",
    example: "서울:전지역,경기:수원시",
  })
  @IsValidRegionsParam()
  regions?: string;

  @ApiPropertyOptional({
    description: "거리순 정렬(sortBy=distance)일 때 필수. 기준점 WGS84 위도(클라이언트 위치 등).",
    example: STORE_SWAGGER_EXAMPLES.LATITUDE,
  })
  @ValidateIf((o) => o.sortBy === SortBy.DISTANCE)
  @OptionalStringToNumber()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional({
    description: "거리순 정렬(sortBy=distance)일 때 필수. 기준점 WGS84 경도(클라이언트 위치 등).",
    example: STORE_SWAGGER_EXAMPLES.LONGITUDE,
  })
  @ValidateIf((o) => o.sortBy === SortBy.DISTANCE)
  @OptionalStringToNumber()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;
}

/**
 * 판매자용 상품 목록 조회 요청 DTO (무한 스크롤)
 */
export class GetSellerProductsRequestDto extends GetProductsRequestDto {
  @ApiPropertyOptional({
    description: "(필터) 판매 상태",
    enum: EnableStatus,
    example: EnableStatus.ENABLE,
  })
  @IsOptional()
  @IsEnum(EnableStatus)
  salesStatus?: EnableStatus;

  @ApiPropertyOptional({
    description: "(필터) 노출 상태",
    enum: EnableStatus,
    example: EnableStatus.ENABLE,
  })
  @IsOptional()
  @IsEnum(EnableStatus)
  visibilityStatus?: EnableStatus;
}

/**
 * 상품 목록 조회 응답 DTO
 */
export class ProductListResponseDto {
  @ApiProperty({
    description: "상품 목록",
    type: [ProductResponseDto],
  })
  data: ProductResponseDto[];

  @ApiProperty({
    description: "페이지네이션 메타 정보",
    type: PaginationMetaResponseDto,
  })
  meta: PaginationMetaResponseDto;
}
