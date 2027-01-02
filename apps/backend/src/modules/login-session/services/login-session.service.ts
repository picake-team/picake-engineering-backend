import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { ACT_AS_ENDED_BY } from "@apps/backend/modules/act-as/constants/act-as.constants";
import {
  endAiConnections,
  ownerOf,
} from "@apps/backend/modules/ai-connect/utils/ai-connection.util";
import {
  AUDIENCE,
  AUTH_ERROR_MESSAGES,
  type AudienceConst,
} from "@apps/backend/modules/auth/constants/auth.constants";
import { hashLoginToken } from "@apps/backend/modules/login-session/utils/login-token.util";
import { NotificationGateway } from "@apps/backend/modules/notification/gateways/notification.gateway";

/** 로그인 끊기. 막는 쪽은 `JwtStrategy`(모든 요청)와 `NotificationGateway`(실시간 연결)다 */
@Injectable()
export class LoginSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: NotificationGateway,
  ) {}

  /** 로그아웃: 지금 쓴 출입증 하나만 만료 때까지 막는다. 같은 계정의 다른 기기는 그대로 */
  async logout(request: {
    headers: { authorization?: string };
    user: { exp?: number };
  }): Promise<void> {
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    if (!token || !request.user.exp) return;
    await this.prisma.revokedToken.createMany({
      data: [{ tokenHash: hashLoginToken(token), expiresAt: new Date(request.user.exp * 1000) }],
      skipDuplicates: true,
    });
  }

  /**
   * 한 계정의 모든 기기 로그인을 끊는다(휴대폰을 잃어버림, 비밀번호가 샘). 계정은 그대로라 다시 로그인하면 된다.
   * 잃어버린 기기에 알림이 가지 않게 앱 알림 연결도 지운다(다시 로그인하면 새로 등록됨).
   * 연결해 둔 AI도 끊는다 — 그 기기의 AI 앱으로 이 계정을 쓸 수 있다(다시 연결하면 됨).
   */
  async endAll(audience: AudienceConst, id: string): Promise<void> {
    const now = new Date();
    const data = { tokensValidAfter: now };
    const count = await this.prisma.$transaction(async (tx) => {
      if (audience === AUDIENCE.ADMIN) {
        await tx.adminActAsSession.updateMany({
          where: { adminId: id, endedAt: null },
          data: { endedAt: now, endedBy: ACT_AS_ENDED_BY.admin(id) },
        });
        return (await tx.admin.updateMany({ where: { id }, data })).count;
      }
      const where = { id, withdrawnAt: null };
      await endAiConnections(tx, ownerOf(audience, id));
      if (audience === AUDIENCE.SELLER) {
        await tx.sellerFcmToken.deleteMany({ where: { sellerId: id } });
        return (await tx.seller.updateMany({ where, data })).count;
      }
      await tx.consumerFcmToken.deleteMany({ where: { consumerId: id } });
      return (await tx.consumer.updateMany({ where, data })).count;
    });
    if (count === 0) throw new NotFoundException(AUTH_ERROR_MESSAGES.LOGIN_END_ACCOUNT_NOT_FOUND);
    this.gateway.disconnectUser(id);
  }
}
