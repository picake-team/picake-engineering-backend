import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  aiAddresses,
  type AiAudience,
} from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import type { AiConnectionListDto } from "@apps/backend/modules/ai-connect/dto/ai-connect.dto";
import { AiOauthService } from "@apps/backend/modules/ai-connect/services/ai-oauth.service";
import { aiAppName } from "@apps/backend/modules/ai-connect/utils/ai-app.util";
import { ownerOf } from "@apps/backend/modules/ai-connect/utils/ai-connection.util";

/** 설정의 "AI 연결": 연결된 AI 보기와 끊기 */
@Injectable()
export class AiConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly oauth: AiOauthService,
  ) {}

  /** 같은 AI를 여러 번 연결했어도(다시 연결·기기 둘) 한 줄로 */
  async list(audience: AiAudience, accountId: string): Promise<AiConnectionListDto> {
    const groups = await this.prisma.aiConnection.groupBy({
      by: ["app"],
      where: {
        ...ownerOf(audience, accountId),
        connectedAt: { not: null },
        revokedAt: null,
      },
      _min: { connectedAt: true },
      _max: { lastUsedAt: true },
      orderBy: { _min: { connectedAt: "asc" } },
    });
    return {
      address: aiAddresses(this.config, audience).mcp,
      connections: groups.map(({ app, _min, _max }) => ({
        app,
        appName: aiAppName(app),
        connectedAt: _min.connectedAt!,
        lastUsedAt: _max.lastUsedAt,
      })),
    };
  }

  /** 그 AI의 연결을 모두 끊는다 */
  async disconnect(audience: AiAudience, accountId: string, app: string): Promise<void> {
    await this.oauth.end({ ...ownerOf(audience, accountId), app });
  }
}
