import { Module } from "@nestjs/common";
import { AiMcpController } from "@apps/backend/apis/ai/controllers/ai-mcp.controller";
import { AiOauthController } from "@apps/backend/apis/ai/controllers/ai-oauth.controller";
import { AiConnectModule } from "@apps/backend/modules/ai-connect/ai-connect.module";
import { AiMcpModule } from "@apps/backend/modules/ai-connect/ai-mcp.module";

/** 손님·사장님이 쓰는 AI 앱이 부르는 API(기획 I-110) — 경로 `ai/consumer`·`ai/seller`. 허락·끊기는 화면이 불러 각 앱 API에 있다 */
@Module({
  imports: [AiConnectModule, AiMcpModule],
  controllers: [AiOauthController, AiMcpController],
})
export class AiApiModule {}
