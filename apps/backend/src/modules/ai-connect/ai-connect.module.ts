import { Module } from "@nestjs/common";
import { OpsAlertModule } from "@apps/backend/modules/ops-alert/ops-alert.module";
import { AiClientService } from "@apps/backend/modules/ai-connect/services/ai-client.service";
import { AiConnectionService } from "@apps/backend/modules/ai-connect/services/ai-connection.service";
import { AiOauthService } from "@apps/backend/modules/ai-connect/services/ai-oauth.service";

/** AI 연결(기획 I-110)의 로그인 쪽: 허락·출입증·끊기. 일하는 도구는 `AiMcpModule` */
@Module({
  imports: [OpsAlertModule],
  providers: [AiClientService, AiOauthService, AiConnectionService],
  exports: [AiClientService, AiOauthService, AiConnectionService],
})
export class AiConnectModule {}
