import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
  Request,
  UseGuards,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Auth } from "@apps/backend/modules/auth/decorators/auth.decorator";
import { SwaggerAuthResponses } from "@apps/backend/common/decorators/swagger-auth-responses.decorator";
import { AuthenticatedUser } from "@apps/backend/modules/auth/types/auth.types";
import { AUDIENCE, AUTH_ERROR_MESSAGES } from "@apps/backend/modules/auth/constants/auth.constants";
import { ChatAdminService } from "@apps/backend/modules/chat/services/chat-admin.service";
import {
  AdminChatReportListQueryDto,
  AdminChatReportResolveDto,
} from "@apps/backend/modules/chat/dto/chat.dto";
import { HumanAdminGuard } from "@apps/backend/modules/auth/guards/human-admin.guard";

/**
 * 관리자 채팅(기획 I-11): 신고 처리(24시간 안, 애플 1.2)와 매일 브리핑 숫자.
 * 신고 상세를 열면 열람 기록(chat_access_logs)이 남는다.
 */
@ApiTags("관리자 - 채팅")
@Controller(`${AUDIENCE.ADMIN}/chat`)
@Auth({ isPublic: false, audiences: [AUDIENCE.ADMIN] })
export class AdminChatController {
  constructor(private readonly chatAdmin: ChatAdminService) {}

  /** 원문 열기·처리는 사람 관리자만 — API 키(운영 자동화)는 요약 숫자·목록만 쓴다(11-16 검토) */
  private assertHumanAdmin(user: AuthenticatedUser) {
    if (user.isApiKey) throw new ForbiddenException(AUTH_ERROR_MESSAGES.CHAT_REPORT_HUMAN_ONLY);
  }

  @Get("summary")
  @ApiOperation({
    summary:
      "매일 브리핑용 숫자: 처리할 신고, 스토어가 답하지 않은 방(24시간 넘은 것), 최근 24시간 글·새 방 수",
  })
  @SwaggerAuthResponses()
  async summary() {
    return this.chatAdmin.summary();
  }

  @Get("reports")
  @UseGuards(HumanAdminGuard)
  @ApiOperation({ summary: "채팅 신고 목록(최근 100개)" })
  @SwaggerAuthResponses()
  async reports(@Query() query: AdminChatReportListQueryDto) {
    return this.chatAdmin.listReports(query);
  }

  @Get("reports/:id")
  @ApiOperation({ summary: "채팅 신고 상세(최근 대화 50개, 원문). 열람 기록이 남습니다" })
  @SwaggerAuthResponses()
  async report(@Param("id") id: string, @Request() req: { user: AuthenticatedUser }) {
    this.assertHumanAdmin(req.user);
    return this.chatAdmin.getReport(req.user.sub, id);
  }

  @Patch("reports/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "채팅 신고 처리(메시지 가리기 / 그대로 두기)" })
  @SwaggerAuthResponses()
  async resolve(
    @Param("id") id: string,
    @Body() dto: AdminChatReportResolveDto,
    @Request() req: { user: AuthenticatedUser },
  ) {
    this.assertHumanAdmin(req.user);
    return this.chatAdmin.resolveReport(req.user.sub, id, dto);
  }
}
