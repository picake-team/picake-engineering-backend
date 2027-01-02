import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Request,
} from "@nestjs/common";
import { ApiExtraModels, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SwaggerAuthResponses } from "@apps/backend/common/decorators/swagger-auth-responses.decorator";
import { SwaggerResponse } from "@apps/backend/common/decorators/swagger-response.decorator";
import {
  AiConnectionListDto,
  AiConnectPreviewDto,
  AiConnectRedirectDto,
  AiConnectRequestDto,
} from "@apps/backend/modules/ai-connect/dto/ai-connect.dto";
import { AiConnectionService } from "@apps/backend/modules/ai-connect/services/ai-connection.service";
import { AiOauthService } from "@apps/backend/modules/ai-connect/services/ai-oauth.service";
import { AUDIENCE } from "@apps/backend/modules/auth/constants/auth.constants";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";

/** AI 연결(기획 I-110): 연결 화면(`/ai/connect`)의 허락과 설정의 목록·끊기. 사장님 것은 `SellerAiConnectionController` */
@ApiTags("AI 연결")
@ApiExtraModels(AiConnectionListDto, AiConnectPreviewDto, AiConnectRedirectDto)
@Controller(`${AUDIENCE.CONSUMER}/ai-connections`)
@Auth({ isPublic: false, audiences: ["consumer"] })
export class ConsumerAiConnectionController {
  constructor(
    private readonly connections: AiConnectionService,
    private readonly oauth: AiOauthService,
  ) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "(로그인 필요) 연결된 AI와 AI에 붙여 넣을 주소" })
  @SwaggerResponse(200, { dataDto: AiConnectionListDto })
  @SwaggerAuthResponses()
  list(@Request() req: { user: JwtVerifiedPayload }) {
    return this.connections.list(AUDIENCE.CONSUMER, req.user.sub);
  }

  @Delete(":app")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "(로그인 필요) 이 AI의 연결 끊기(바로 막힘)" })
  @SwaggerResponse(200, { dataDto: AiConnectionListDto })
  @SwaggerAuthResponses()
  async disconnect(@Param("app") app: string, @Request() req: { user: JwtVerifiedPayload }) {
    await this.connections.disconnect(AUDIENCE.CONSUMER, req.user.sub, app);
    return this.connections.list(AUDIENCE.CONSUMER, req.user.sub);
  }

  @Post("preview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 허락하기 전에: 어느 AI인지",
    description: "AI 앱이 연결 화면 주소에 적어 보낸 값을 그대로 보냅니다. 모르는 AI면 400.",
  })
  @SwaggerResponse(200, { dataDto: AiConnectPreviewDto })
  @SwaggerAuthResponses()
  preview(@Body() request: AiConnectRequestDto) {
    return this.oauth.preview(AUDIENCE.CONSUMER, request);
  }

  @Post("approve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "(로그인 필요) 연결 허락하기",
    description:
      "한 번만 쓰는 코드가 든, AI 앱으로 돌아갈 주소를 줍니다. 화면은 그 주소로 바로 갑니다.",
  })
  @SwaggerResponse(200, { dataDto: AiConnectRedirectDto })
  @SwaggerAuthResponses()
  approve(@Body() request: AiConnectRequestDto, @Request() req: { user: JwtVerifiedPayload }) {
    return this.oauth.approve(AUDIENCE.CONSUMER, req.user.sub, request);
  }
}
