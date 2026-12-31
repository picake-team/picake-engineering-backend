import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsValidBusinessNo,
  IsValidRepresentativeName,
  IsValidStartDate,
  IsValidBusinessName,
  IsValidPermissionManagementNumber,
} from "@apps/backend/modules/business/decorators/validators.decorator";
import { SWAGGER_EXAMPLES } from "@apps/backend/modules/business/constants/business.contants";
import { Transform } from "class-transformer";
import { IsOptional, IsString, MaxLength } from "class-validator";

/**
 * 사업자등록번호 진위확인 요청 DTO
 */
export class BusinessValidationRequestDto {
  @ApiProperty({
    description: "사업자등록번호 (10자리 숫자, 하이픈 제거)",
    example: SWAGGER_EXAMPLES.B_NO,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidBusinessNo()
  b_no: string; // 사업자등록번호

  @ApiProperty({
    description: "대표자명 (외국인 사업자의 경우에는 영문명 입력)",
    example: SWAGGER_EXAMPLES.P_NM,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidRepresentativeName()
  p_nm: string; // 대표자성명1

  @ApiProperty({
    description: "개업일자 (YYYYMMDD 형식, 하이픈 제거)",
    example: SWAGGER_EXAMPLES.START_DT,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidStartDate()
  start_dt: string; // 개업일자

  @ApiProperty({
    description: `상호 (1) 상호가 주식회사인 경우, 아래의 단어에 대해서는 상호의 맨 앞 또는 맨 뒤에 붙어도 동일하게 검색 가능 - (주) - 주식회사 - （주）--> 'ㄴ' 으로 한자키 입력을 통한 특수문자 괄호 2) 앞뒤 공백(empty space) 무시하고 검색))`,
    example: SWAGGER_EXAMPLES.B_NM,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidBusinessName()
  b_nm: string; // 상호명

  // 업태·종목은 2026-12-31부터 받지 않는다(국세청 확인에도 손님 고지에도 쓰지 않던 칸 — 첫 화면 6칸 → 4칸).
  // 모르는 칸이 오면 400이라, 예전 화면이 보내도 막지 않게 자리만 두고 저장하지 않는다
  @ApiPropertyOptional({ description: "(쓰지 않음) 업태 — 예전 화면 호환용", deprecated: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  b_sector?: string;

  @ApiPropertyOptional({ description: "(쓰지 않음) 종목 — 예전 화면 호환용", deprecated: true })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  b_type?: string;
}

/**
 * 통신판매사업자 등록상세 조회 요청 DTO
 */
export class OnlineTradingCompanyDetailRequestDto {
  @ApiProperty({
    description: "사업자등록번호 (10자리 숫자, 하이픈 제거)",
    example: SWAGGER_EXAMPLES.BRNO,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidBusinessNo()
  brno: string; // 사업자등록번호

  @ApiProperty({
    description: "인허가관리번호 (통신판매사업자 신고번호, 예: 2021-서울강동-0422)",
    example: SWAGGER_EXAMPLES.PRMMI_MNNO,
  })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsValidPermissionManagementNumber()
  prmmiMnno: string; // 인허가관리번호(통신판매사업자 신고번호)
}
