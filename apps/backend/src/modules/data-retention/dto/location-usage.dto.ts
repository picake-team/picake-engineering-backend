import { ApiProperty } from "@nestjs/swagger";
import { IsIn } from "class-validator";

/** 화면에서만 위치를 쓰는 두 가지. 가까운 순 목록은 서버가 스스로 적는다 */
export const CLIENT_LOCATION_PURPOSES = ["MAP", "AREA_NAME"] as const;

export class RecordLocationUsageRequestDto {
  @ApiProperty({ enum: CLIENT_LOCATION_PURPOSES, description: "위치를 쓴 곳(지도·동네 찾기)" })
  @IsIn(CLIENT_LOCATION_PURPOSES)
  purpose: (typeof CLIENT_LOCATION_PURPOSES)[number];
}
