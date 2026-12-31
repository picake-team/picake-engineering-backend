import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { AUDIENCE, TOKEN_TYPES } from "@apps/backend/modules/auth/constants/auth.constants";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { createWebSocketCorsOptions } from "@apps/backend/common/utils/cors.util";
import { isServiceMaintenanceMode } from "@apps/backend/common/utils/maintenance.util";
import { API_RESPONSE_MESSAGES } from "@apps/backend/common/constants/app.constants";
import {
  hashLoginToken,
  isIssuedBeforeCutoff,
} from "@apps/backend/modules/login-session/utils/login-token.util";
import type {
  SellerNotificationItemDto,
  UserNotificationItemDto,
} from "@apps/backend/modules/notification/services/notification.service";

/** 채팅 신호(기획 I-11). 내용 없이 어느 방·스토어인지와 보낸 쪽 이름만 */
export interface ChatUpdatedSocketPayload {
  threadId: string;
  storeId: string | null;
  /** 받는 사람이 판매자일 때 토스트에 쓰는 손님 닉네임(글 내용은 아님) */
  senderName?: string;
  /** 받는 사람이 이 방 알림을 껐는지(화면 안 안내를 띄우지 않게) */
  muted?: boolean;
}

/** 출입증이 틀린 것으로 끝난 접속 — 화면은 TOKEN_EXPIRED면 로그인을 다시 확인하고, INVALID_TOKEN이면 다시 붙지 않는다 */
const TOKEN_ERROR_CODES: Record<string, "TOKEN_EXPIRED" | "INVALID_TOKEN" | undefined> = {
  TokenExpiredError: "TOKEN_EXPIRED",
  JsonWebTokenError: "INVALID_TOKEN",
  NotBeforeError: "INVALID_TOKEN",
};

/**
 * 실시간 알림 (namespace `/notifications`)
 * - SELLER: `seller_notification` (판매자 웹)
 * - USER: `user_order_notification` (사용자 웹 주문 알림)
 * - 둘 다: `chat_updated` (채팅 새 글 신호 — 채팅 전용 소켓은 따로 없음)
 * 계정의 모든 알림을 보내므로 판매자 웹이 지금 연 스토어 것만 고릅니다.
 */
@Injectable()
@WebSocketGateway({
  namespace: "/notifications",
  // HTTP(main.ts)와 동일하게 CORS_ORIGIN allowlist 정책을 사용합니다.
  cors: createWebSocketCorsOptions(),
  path: "/socket.io/", // Socket.IO 엔드포인트 경로 명시 (배포 환경에서 WebSocket 연결 문제 해결)
  transports: ["websocket", "polling"], // WebSocket 우선, 실패 시 polling으로 폴백
  allowEIO3: true, // Socket.IO v3 클라이언트와의 호환성
  pingTimeout: 60000, // 연결 타임아웃 (60초)
  pingInterval: 25000, // 핑 간격 (25초)
})
export class NotificationGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  // userId -> 해당 유저가 현재 연결 중인 socketId 집합
  private readonly connectedUsers = new Map<string, Set<string>>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  afterInit() {
    LoggerUtil.log(
      "[NotificationGateway] Socket.IO namespace /notifications 초기화 (seller + user)",
    );
  }

  async handleConnection(client: Socket) {
    if (isServiceMaintenanceMode(this.configService)) {
      client.emit("error", {
        message: API_RESPONSE_MESSAGES.SERVICE_UNAVAILABLE,
        code: "SERVICE_UNAVAILABLE",
      });
      client.disconnect(true);
      return;
    }

    try {
      // 1) 토큰 추출 (auth/query/header 순서)
      const token = this.extractTokenFromSocket(client);
      if (!token) {
        client.emit("error", { message: "No token provided", code: "NO_TOKEN" });
        client.disconnect(true);
        return;
      }

      // 2) JWT 검증 및 사용자 식별
      const payload = await this.jwtService.verifyAsync<JwtVerifiedPayload>(token, {
        secret: this.configService.get<string>("JWT_SECRET"),
      });
      const userId = payload.sub;
      const aud = payload.aud;
      // 로그인 출입증(access)만 — 리프레시·가입표 같은 다른 토큰으로는 실시간 알림을 받지 않는다
      if (payload.type !== TOKEN_TYPES.ACCESS || !userId) {
        client.emit("error", { message: "Invalid token", code: "INVALID_TOKEN" });
        client.disconnect(true);
        return;
      }

      let cutoff: Date | null = null;
      if (aud === AUDIENCE.CONSUMER) {
        const row = await this.prisma.consumer.findUnique({
          where: { id: userId },
          select: { id: true, isActive: true, tokensValidAfter: true },
        });
        if (!row || !row.isActive) {
          client.emit("error", { message: "User not found", code: "USER_NOT_FOUND" });
          client.disconnect(true);
          return;
        }
        cutoff = row.tokensValidAfter;
      } else if (aud === AUDIENCE.SELLER) {
        const row = await this.prisma.seller.findUnique({
          where: { id: userId },
          select: { id: true, isActive: true, tokensValidAfter: true },
        });
        if (!row || !row.isActive) {
          client.emit("error", { message: "User not found", code: "USER_NOT_FOUND" });
          client.disconnect(true);
          return;
        }
        cutoff = row.tokensValidAfter;
      } else {
        client.emit("error", { message: "Role not authorized", code: "ROLE_NOT_AUTHORIZED" });
        client.disconnect(true);
        return;
      }

      // 3) 로그아웃했거나 모든 기기 로그인을 끊은 뒤면 만료된 출입증과 같게 — 화면이 로그인을 다시 확인한다
      const revoked = await this.prisma.revokedToken.findUnique({
        where: { tokenHash: hashLoginToken(token) },
        select: { tokenHash: true },
      });
      if (revoked || isIssuedBeforeCutoff(payload.iat, cutoff)) {
        client.emit("error", { message: "Token revoked", code: "TOKEN_EXPIRED" });
        client.disconnect(true);
        return;
      }

      // 4) 연결된 소켓을 유저 단위로 등록
      client.data.userId = userId;

      if (!this.connectedUsers.has(userId)) {
        this.connectedUsers.set(userId, new Set());
      }
      this.connectedUsers.get(userId)!.add(client.id);

      LoggerUtil.log(`[NotificationGateway] 연결 userId=${userId} socketId=${client.id}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      LoggerUtil.log(`[NotificationGateway] 연결 실패 socketId=${client.id} reason=${message}`);
      const tokenErrorCode = e instanceof Error ? TOKEN_ERROR_CODES[e.name] : undefined;
      if (!tokenErrorCode) {
        // 만료·가짜 토큰은 서버 문제가 아니라서 Sentry에 보내지 않는다(켜 둔 탭이 30초마다 되풀이하거나 누구나 만들 수 있다).
        // DB 끊김 같은 진짜 오류는 모든 기기가 한꺼번에 다시 붙으므로 1분에 한 번만(12-23 검토)
        SentryUtil.captureExceptionThrottled("notification-gateway-connect", 60_000, e, "warning", {
          module: "notification-gateway",
          operation: "handle-connection",
        });
      }
      client.emit("error", {
        // 서버 안쪽 오류 글(DB 주소 등)은 내보내지 않는다
        message: tokenErrorCode ? message : "Connection check failed",
        code: tokenErrorCode ?? "AUTH_ERROR",
      });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    // 연결 해제된 소켓을 userId 매핑에서 정리
    const userId = client.data.userId as string | undefined;
    if (userId) {
      const set = this.connectedUsers.get(userId);
      if (set) {
        set.delete(client.id);
        if (set.size === 0) {
          this.connectedUsers.delete(userId);
        }
      }
    }
  }

  /** 이 계정으로 붙어 있는 화면을 모두 끊는다(모든 기기 로그인 끊기) */
  disconnectUser(userId: string): void {
    const sockets = this.connectedUsers.get(userId);
    if (sockets?.size) this.server.in([...sockets]).disconnectSockets(true);
  }

  emitSellerNotification(userId: string, item: SellerNotificationItemDto): void {
    const sockets = this.connectedUsers.get(userId);
    if (!sockets || sockets.size === 0) {
      return;
    }
    sockets.forEach((socketId) => {
      this.server.to(socketId).emit("seller_notification", item);
    });
  }

  /**
   * 주문이 새로 오거나 바뀌었다는 신호만(알림 글·소리 없음). 사장님이 "주문 알림 받기"를 꺼도 켜 둔 주문 목록·홈 숫자는
   * 바뀌어야 한다 — 전에는 끄면 이 신호까지 없어 새 예약이 새로고침 전까지 안 보였다(12-23 검토)
   */
  emitSellerOrdersChanged(userId: string, payload: { storeId: string; orderId: string }): void {
    this.connectedUsers.get(userId)?.forEach((socketId) => {
      this.server.to(socketId).emit("seller_orders_changed", payload);
    });
  }

  /**
   * 채팅 "새 글 있음" 신호(기획 I-11). 글 내용은 싣지 않고, 받으면 웹이 채팅 주소로 다시 가져온다.
   * 같은 계정의 여러 기기(PC·폰)에 모두 보낸다.
   */
  emitChatUpdated(userId: string, payload: ChatUpdatedSocketPayload): void {
    const sockets = this.connectedUsers.get(userId);
    if (!sockets || sockets.size === 0) {
      return;
    }
    sockets.forEach((socketId) => {
      this.server.to(socketId).emit("chat_updated", payload);
    });
  }

  emitUserOrderNotification(userId: string, item: UserNotificationItemDto): void {
    const sockets = this.connectedUsers.get(userId);
    if (!sockets || sockets.size === 0) {
      return;
    }
    sockets.forEach((socketId) => {
      this.server.to(socketId).emit("user_order_notification", item);
    });
  }

  /**
   * Socket에서 JWT 토큰 추출
   *
   * 우선순위:
   * 1. auth.token (Socket.IO v4 권장 방식)
   * 2. query.token (하위 호환성, 타입 안전성 처리)
   * 3. Authorization 헤더 (표준 HTTP 방식)
   */
  private extractTokenFromSocket(client: Socket): string | null {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === "string" && authToken.trim().length > 0) {
      return authToken;
    }
    const queryToken = client.handshake.query.token;
    if (typeof queryToken === "string" && queryToken.trim().length > 0) {
      return queryToken;
    }
    if (Array.isArray(queryToken) && queryToken.length > 0 && typeof queryToken[0] === "string") {
      return queryToken[0];
    }
    const authHeader = client.handshake.headers.authorization;
    if (authHeader && typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      return authHeader.substring(7);
    }
    return null;
  }
}
