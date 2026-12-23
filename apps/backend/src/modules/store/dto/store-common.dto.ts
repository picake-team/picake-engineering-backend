import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString, IsNumber, Min, Max } from "class-validator";
import { SWAGGER_EXAMPLES } from "@apps/backend/modules/store/constants/store.constants";
import { IsValidDetailAddress } from "@apps/backend/modules/store/decorators/validators.decorator";
import { Transform } from "class-transformer";

const ADDRESS_REQUIRED = { message: "주소 검색으로 스토어 주소를 정해 주세요." };
/**
 * 화면이 좌표를 못 찾으면 (0, 0)을 보냈고 그대로 저장돼, 가게가 지도에서 사라지고 거리가 1만 km로 보일 수 있었다(12-23 검토).
 * 우리나라(제주 마라도 33.1 ~ 강원 고성 38.6, 백령도 124.6 ~ 독도 131.9) 밖이면 받지 않는다. 글은 사장님 웹 `ADDRESS_NOT_ON_MAP`과 같다
 */
const NOT_ON_MAP = {
  message: "지도에서 스토어 위치를 찾지 못했어요. 주소를 다시 검색해 주세요.",
};

export class StoreAddressDto {
  @ApiProperty({
    description: "지번 주소 (예: 서울특별시 강남구 역삼동 456-789)",
    example: SWAGGER_EXAMPLES.ADDRESS,
  })
  @IsString()
  @IsNotEmpty(ADDRESS_REQUIRED)
  address: string;

  @ApiProperty({
    description: "도로명 주소 (예: 서울특별시 강남구 테헤란로 123)",
    example: SWAGGER_EXAMPLES.ROAD_ADDRESS,
  })
  @IsString()
  @IsNotEmpty(ADDRESS_REQUIRED)
  roadAddress: string;

  @ApiProperty({
    description: "상세주소 (예: 101호, 지하 1층)",
    example: SWAGGER_EXAMPLES.DETAIL_ADDRESS,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidDetailAddress()
  detailAddress: string;

  @ApiProperty({
    description: "우편번호",
    example: SWAGGER_EXAMPLES.ZONECODE,
  })
  @IsString()
  @IsNotEmpty(ADDRESS_REQUIRED)
  zonecode: string;

  @ApiProperty({
    description: "위도 (카카오지도 마커 표시 및 거리 계산용)",
    example: SWAGGER_EXAMPLES.LATITUDE,
  })
  @IsNumber({}, NOT_ON_MAP)
  @Min(32, NOT_ON_MAP)
  @Max(39, NOT_ON_MAP)
  latitude: number;

  @ApiProperty({
    description: "경도 (카카오지도 마커 표시 및 거리 계산용)",
    example: SWAGGER_EXAMPLES.LONGITUDE,
  })
  @IsNumber({}, NOT_ON_MAP)
  @Min(124, NOT_ON_MAP)
  @Max(132, NOT_ON_MAP)
  longitude: number;
}
