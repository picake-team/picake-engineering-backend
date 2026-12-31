import { Body, Controller, HttpCode, HttpStatus, Post, Request } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { SwaggerAuthResponses } from "@apps/backend/common/decorators/swagger-auth-responses.decorator";
import { SwaggerResponse } from "@apps/backend/common/decorators/swagger-response.decorator";
import { RecordLocationUsageRequestDto } from "@apps/backend/modules/data-retention/dto/location-usage.dto";
import { LocationUsageService } from "@apps/backend/modules/data-retention/services/location-usage.service";

@ApiTags("위치 이용 기록")
@Controller(`${AUDIENCE.CONSUMER}/location-usage`)
@Auth({ isPublic: false, audiences: ["consumer"] })
export class ConsumerLocationUsageController {
  constructor(private readonly locationUsage: LocationUsageService) {}

  /** 지도·동네 찾기는 위치가 우리 서버로 오지 않아(카카오로 바로 감) 손님 웹이 쓴 때를 알려 준다. 좌표는 받지 않는다 */
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 위치 이용 기록",
    description:
      "지도·동네 찾기에 내 위치를 쓴 때를 남깁니다(위치정보법 제16조 ② 확인자료, 6개월 보관). 좌표는 받지 않습니다.",
  })
  @SwaggerResponse(200, { dataExample: { ok: true } })
  @SwaggerAuthResponses()
  async record(
    @Body() body: RecordLocationUsageRequestDto,
    @Request() req: { user: JwtVerifiedPayload },
  ): Promise<{ ok: true }> {
    await this.locationUsage.record(req.user.sub, body.purpose);
    return { ok: true };
  }
}
