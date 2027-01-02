import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  NotificationAppSurface,
  NotificationCategory,
  Prisma,
} from "@apps/backend/infra/database/prisma/generated/client";

/** 사용자 웹 알림 노출 보존 기간(개월). 이 기간을 초과해 생성된 알림은 목록/미읽음 수에서 제외한다. */
const USER_NOTIFICATION_RETENTION_MONTHS = 3;

/** 판매자 알림 종류(QUOTE는 손님 알림에만) */
export type SellerNotificationCategory = Exclude<NotificationCategory, "QUOTE">;

/** 판매자 웹 알림 목록·소켓 응답에 쓰는 DTO */
export interface SellerNotificationItemDto {
  id: string;
  createdAt: string;
  appSurface: "SELLER_WEB";
  title: string;
  body: string;
  read: boolean;
  storeId: string;
  /** ORDER 알림만. 나머지는 null */
  orderId: string | null;
  /** ORDER: 주문 알림 / STORE: 스토어 안내(누르면 스토어 정보, 2026-11-18) / STATISTICS: 주간 통계(누르면 통계, 기획 I-119) */
  category: SellerNotificationCategory;
}

/** 사용자 웹 알림 목록·소켓 응답에 쓰는 DTO */
export interface UserNotificationItemDto {
  id: string;
  createdAt: string;
  appSurface: "USER_WEB";
  title: string;
  body: string;
  read: boolean;
  /** ORDER: 주문 알림(storeId·orderId) / QUOTE: 견적 알림(quoteRequestId, 기획 I-46 ②) */
  category: "ORDER" | "QUOTE";
  storeId: string | null;
  orderId: string | null;
  quoteRequestId: string | null;
}

/** 판매자 웹 알림 설정 API 응답 (스토어 단위) */
export interface NotificationPreferenceDto {
  appSurface: "SELLER_WEB";
  orderNotificationsEnabled: boolean;
  orderNotificationSoundEnabled: boolean;
  /** 판매자 앱 아침 요약 휴대폰 알림 */
  morningSummaryEnabled: boolean;
  /** 채팅 알림(판매자 앱 알림·알림톡, 기획 I-11) */
  chatNotificationsEnabled: boolean;
  /** 밤 9시~아침 8시에는 채팅 알림을 보내지 않음 */
  chatQuietNight: boolean;
  /** 주간 통계 알림(월요일 10시, 기획 I-119) */
  weeklySummaryEnabled: boolean;
}

/** 구매자 웹 알림 설정 API 응답 (계정 단위) */
export interface UserNotificationPreferenceDto {
  pushNotificationsEnabled: boolean;
  /** 채팅 알림(앱 알림·알림톡, 기획 I-11) */
  chatPushEnabled: boolean;
}

/**
 * 알림 영속성 계층.
 * - SELLER_WEB: 스토어별 목록·읽음·미읽음 수·설정·주문 알림 저장
 * - USER_WEB: 구매자 계정 단위 주문 알림 목록·읽음·미읽음 수·설정·저장
 */
@Injectable()
export class NotificationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 사용자 웹 알림 노출 하한 시각. 이 시각 이전(보존 기간 초과)에 생성된 알림은 노출하지 않는다.
   */
  private getUserNotificationVisibilityCutoff(): Date {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - USER_NOTIFICATION_RETENTION_MONTHS);
    return cutoff;
  }

  /**
   * DB 행을 판매자 알림 응답 DTO로 변환합니다.
   * 주문 알림은 storeId·orderId가, 스토어 안내(STORE)·주간 통계(STATISTICS)는 storeId가 있어야 합니다.
   */
  private toItemDto(row: {
    id: string;
    createdAt: Date;
    title: string;
    body: string;
    readAt: Date | null;
    category: NotificationCategory;
    storeId: string | null;
    orderId: string | null;
  }): SellerNotificationItemDto {
    const isOrder = row.category === NotificationCategory.ORDER;
    if (!row.storeId || row.category === NotificationCategory.QUOTE || (isOrder && !row.orderId)) {
      throw new Error("판매자 알림에는 storeId(주문 알림은 orderId도)가 필요합니다.");
    }
    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      appSurface: "SELLER_WEB",
      title: row.title,
      body: row.body,
      read: row.readAt != null,
      storeId: row.storeId,
      orderId: isOrder ? row.orderId : null,
      category: row.category,
    };
  }

  /** 판매자 알림 목록·읽음·안 읽은 수에 들어가는 알림(주문 알림 + 스토어 안내 + 주간 통계) */
  private sellerVisibleWhere(): Prisma.UserNotificationWhereInput {
    return {
      OR: [
        { category: NotificationCategory.ORDER, orderId: { not: null } },
        { category: { in: [NotificationCategory.STORE, NotificationCategory.STATISTICS] } },
      ],
    };
  }

  /**
   * DB 행을 사용자 웹 알림 응답 DTO로 변환합니다.
   * ORDER 알림은 storeId·orderId, QUOTE 알림은 quoteRequestId가 있다.
   */
  private toUserItemDto(row: {
    id: string;
    createdAt: Date;
    title: string;
    body: string;
    readAt: Date | null;
    category: NotificationCategory;
    storeId: string | null;
    orderId: string | null;
    quoteRequestId: string | null;
  }): UserNotificationItemDto {
    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      appSurface: "USER_WEB",
      title: row.title,
      body: row.body,
      read: row.readAt != null,
      category: row.category === NotificationCategory.QUOTE ? "QUOTE" : "ORDER",
      storeId: row.storeId,
      orderId: row.orderId,
      quoteRequestId: row.quoteRequestId,
    };
  }

  /** 손님 알림 목록에 보이는 알림(주문·견적) */
  private consumerVisibleWhere(): Prisma.UserNotificationWhereInput {
    return {
      OR: [
        { category: NotificationCategory.ORDER, orderId: { not: null } },
        { category: NotificationCategory.QUOTE, quoteRequestId: { not: null } },
      ],
    };
  }

  /** 손님 견적 알림(앱 안 알림, 기획 I-46 ②) */
  async createUserWebQuoteNotification(params: {
    recipientUserId: string;
    title: string;
    body: string;
    quoteRequestId: string;
  }): Promise<UserNotificationItemDto> {
    const row = await this.prisma.userNotification.create({
      data: {
        consumerId: params.recipientUserId,
        appSurface: NotificationAppSurface.USER_WEB,
        category: NotificationCategory.QUOTE,
        title: params.title,
        body: params.body,
        quoteRequestId: params.quoteRequestId,
      },
    });
    return this.toUserItemDto(row);
  }

  /**
   * 스토어 소유자 검증. 소유자가 아니면 403을 반환합니다.
   */
  private async assertStoreOwnedByUser(storeId: string, userId: string): Promise<void> {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, sellerId: userId },
      select: { id: true },
    });
    if (!store) {
      throw new ForbiddenException("해당 스토어에 대한 권한이 없습니다.");
    }
  }

  /**
   * 특정 스토어의 SELLER_WEB 알림 목록을 페이지네이션으로 조회합니다.
   * 현재는 ORDER 카테고리만 반환하며, `unreadOnly`가 true이면 미읽음만 필터링합니다.
   */
  async listSellerWebForStore(params: {
    userId: string;
    storeId: string;
    unreadOnly: boolean;
    page: number;
    limit: number;
  }): Promise<{ items: SellerNotificationItemDto[]; meta: PrismaPaginationMeta }> {
    await this.assertStoreOwnedByUser(params.storeId, params.userId);
    const skip = (params.page - 1) * params.limit;
    const where: Prisma.UserNotificationWhereInput = {
      sellerId: params.userId,
      appSurface: NotificationAppSurface.SELLER_WEB,
      storeId: params.storeId,
      ...this.sellerVisibleWhere(),
      ...(params.unreadOnly ? { readAt: null } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.userNotification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: params.limit,
      }),
      this.prisma.userNotification.count({ where }),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / params.limit));
    return {
      items: rows.map((r) => this.toItemDto(r)),
      meta: {
        currentPage: params.page,
        limit: params.limit,
        totalItems: total,
        totalPages,
        hasNext: params.page < totalPages,
        hasPrev: params.page > 1,
      },
    };
  }

  /**
   * 단일 알림을 읽음 처리합니다. 해당 알림이 요청한 사용자 소유인지 확인합니다.
   */
  async markReadSellerWeb(params: { userId: string; notificationId: string }): Promise<void> {
    const row = await this.prisma.userNotification.findFirst({
      where: {
        id: params.notificationId,
        sellerId: params.userId,
        appSurface: NotificationAppSurface.SELLER_WEB,
        ...this.sellerVisibleWhere(),
      },
    });
    if (!row) {
      throw new NotFoundException("알림을 찾을 수 없습니다.");
    }
    await this.prisma.userNotification.update({
      where: { id: row.id },
      data: { readAt: new Date() },
    });
  }

  /**
   * 해당 스토어의 SELLER_WEB ORDER 알림 중 미읽음을 모두 읽음 처리합니다.
   */
  async markAllReadSellerWebForStore(params: { userId: string; storeId: string }): Promise<void> {
    await this.assertStoreOwnedByUser(params.storeId, params.userId);
    await this.prisma.userNotification.updateMany({
      where: {
        sellerId: params.userId,
        appSurface: NotificationAppSurface.SELLER_WEB,
        storeId: params.storeId,
        ...this.sellerVisibleWhere(),
        readAt: null,
      },
      data: { readAt: new Date() },
    });
  }

  /**
   * 스토어 단위 판매자 알림 설정을 조회합니다. 없으면 기본값으로 생성(upsert)합니다.
   */
  async getOrCreatePreferenceSellerWeb(
    userId: string,
    storeId: string,
  ): Promise<NotificationPreferenceDto> {
    await this.assertStoreOwnedByUser(storeId, userId);
    const row = await this.prisma.userNotificationPreference.upsert({
      where: {
        sellerId_appSurface_storeId: {
          sellerId: userId,
          appSurface: NotificationAppSurface.SELLER_WEB,
          storeId,
        },
      },
      create: {
        sellerId: userId,
        storeId,
        appSurface: NotificationAppSurface.SELLER_WEB,
        orderNotificationsEnabled: true,
        orderNotificationSoundEnabled: true,
        morningSummaryEnabled: true,
      },
      update: {},
    });
    return this.toPreferenceDto(row);
  }

  /** 사장님 앱에서 알림을 받는 기기 수(계정 기준). 웹만 쓰는 사장님께 앱 받기를 안내할지 정한다 */
  async countSellerAppDevices(userId: string): Promise<number> {
    return this.prisma.sellerFcmToken.count({ where: { sellerId: userId } });
  }

  /**
   * 스토어 단위 알림 설정을 갱신합니다. 먼저 `getOrCreate`로 행을 보장한 뒤 **전달된 칸만** 씁니다.
   * 읽은 값으로 모든 칸을 다시 쓰던 때는 두 기기(휴대폰·PC)에서 거의 같이 바꾸면 한쪽이 다른 쪽 설정을
   * 읽기 전 값으로 되돌렸다(12-23). Prisma는 undefined 칸을 건드리지 않는다
   */
  async updatePreferenceSellerWeb(
    userId: string,
    storeId: string,
    patch: {
      orderNotificationsEnabled?: boolean;
      orderNotificationSoundEnabled?: boolean;
      morningSummaryEnabled?: boolean;
      chatNotificationsEnabled?: boolean;
      chatQuietNight?: boolean;
      weeklySummaryEnabled?: boolean;
    },
  ): Promise<NotificationPreferenceDto> {
    await this.getOrCreatePreferenceSellerWeb(userId, storeId);
    const row = await this.prisma.userNotificationPreference.update({
      where: {
        sellerId_appSurface_storeId: {
          sellerId: userId,
          appSurface: NotificationAppSurface.SELLER_WEB,
          storeId,
        },
      },
      data: {
        orderNotificationsEnabled: patch.orderNotificationsEnabled,
        orderNotificationSoundEnabled: patch.orderNotificationSoundEnabled,
        morningSummaryEnabled: patch.morningSummaryEnabled,
        chatNotificationsEnabled: patch.chatNotificationsEnabled,
        chatQuietNight: patch.chatQuietNight,
        weeklySummaryEnabled: patch.weeklySummaryEnabled,
      },
    });
    return this.toPreferenceDto(row);
  }

  /**
   * 주문 이벤트 알림을 저장합니다.
   * (문구 결정은 dispatch/copy util에서 끝내고 여기서는 저장만 담당)
   */
  async createSellerWebOrderNotification(params: {
    recipientUserId: string;
    title: string;
    body: string;
    storeId: string;
    orderId: string;
  }): Promise<SellerNotificationItemDto> {
    const row = await this.prisma.userNotification.create({
      data: {
        sellerId: params.recipientUserId,
        appSurface: NotificationAppSurface.SELLER_WEB,
        category: NotificationCategory.ORDER,
        title: params.title,
        body: params.body,
        storeId: params.storeId,
        orderId: params.orderId,
      },
    });
    return this.toItemDto(row);
  }

  /** 스토어 안내(정산 계좌가 바뀜 등)나 주간 통계 한 건을 저장합니다. 주문 알림 설정과 관계없이 남깁니다 */
  async createSellerWebStoreNotification(
    params: {
      recipientUserId: string;
      title: string;
      body: string;
      storeId: string;
      category?: Exclude<SellerNotificationCategory, "ORDER">;
    },
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<SellerNotificationItemDto> {
    const row = await db.userNotification.create({
      data: {
        sellerId: params.recipientUserId,
        appSurface: NotificationAppSurface.SELLER_WEB,
        category: params.category ?? NotificationCategory.STORE,
        title: params.title,
        body: params.body,
        storeId: params.storeId,
      },
    });
    return this.toItemDto(row);
  }

  /**
   * 구매자(USER_WEB) 주문 알림 한 건을 저장합니다.
   * 제목·본문은 `NotificationOrderDispatchService`·copy util에서 정해집니다.
   */
  async createUserWebOrderNotification(params: {
    recipientUserId: string;
    title: string;
    body: string;
    storeId: string;
    orderId: string;
  }): Promise<UserNotificationItemDto> {
    const row = await this.prisma.userNotification.create({
      data: {
        consumerId: params.recipientUserId,
        appSurface: NotificationAppSurface.USER_WEB,
        category: NotificationCategory.ORDER,
        title: params.title,
        body: params.body,
        storeId: params.storeId,
        orderId: params.orderId,
      },
    });
    return this.toUserItemDto(row);
  }

  /**
   * 로그인한 구매자의 USER_WEB 주문 알림을 페이지네이션으로 조회합니다.
   * `unreadOnly`가 true이면 미읽음(`readAt` 없음)만 반환합니다.
   */
  async listUserWebOrderNotifications(params: {
    userId: string;
    unreadOnly: boolean;
    page: number;
    limit: number;
  }): Promise<{ items: UserNotificationItemDto[]; meta: PrismaPaginationMeta }> {
    const skip = (params.page - 1) * params.limit;
    const where: Prisma.UserNotificationWhereInput = {
      consumerId: params.userId,
      appSurface: NotificationAppSurface.USER_WEB,
      ...this.consumerVisibleWhere(),
      createdAt: { gte: this.getUserNotificationVisibilityCutoff() },
      ...(params.unreadOnly ? { readAt: null } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.userNotification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: params.limit,
      }),
      this.prisma.userNotification.count({ where }),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / params.limit));
    return {
      items: rows.map((r) => this.toUserItemDto(r)),
      meta: {
        currentPage: params.page,
        limit: params.limit,
        totalItems: total,
        totalPages,
        hasNext: params.page < totalPages,
        hasPrev: params.page > 1,
      },
    };
  }

  /**
   * USER_WEB 주문 알림 단건 읽음 처리. 본인 소유 행만 갱신합니다.
   */
  async markReadUserWeb(params: { userId: string; notificationId: string }): Promise<void> {
    const row = await this.prisma.userNotification.findFirst({
      where: {
        id: params.notificationId,
        consumerId: params.userId,
        appSurface: NotificationAppSurface.USER_WEB,
        ...this.consumerVisibleWhere(),
      },
    });
    if (!row) {
      throw new NotFoundException("알림을 찾을 수 없습니다.");
    }
    await this.prisma.userNotification.update({
      where: { id: row.id },
      data: { readAt: new Date() },
    });
  }

  /**
   * 해당 사용자의 USER_WEB ORDER 미읽음 알림을 모두 읽음 처리합니다.
   */
  async markAllReadUserWebOrderNotifications(userId: string): Promise<void> {
    await this.prisma.userNotification.updateMany({
      where: {
        consumerId: userId,
        appSurface: NotificationAppSurface.USER_WEB,
        ...this.consumerVisibleWhere(),
        readAt: null,
      },
      data: { readAt: new Date() },
    });
  }

  /**
   * USER_WEB 주문 알림 중 미읽음 개수 (헤더 배지 등).
   */
  async countUnreadUserWebOrderNotifications(userId: string): Promise<number> {
    return this.prisma.userNotification.count({
      where: {
        consumerId: userId,
        appSurface: NotificationAppSurface.USER_WEB,
        ...this.consumerVisibleWhere(),
        createdAt: { gte: this.getUserNotificationVisibilityCutoff() },
        readAt: null,
      },
    });
  }

  /**
   * 구매자 계정 단위 USER_WEB 알림 설정을 조회합니다. 없으면 기본값으로 생성(upsert)합니다.
   */
  async getOrCreatePreferenceUserWeb(userId: string): Promise<UserNotificationPreferenceDto> {
    const row = await this.prisma.consumerNotificationPreference.upsert({
      where: {
        consumerId_appSurface: {
          consumerId: userId,
          appSurface: NotificationAppSurface.USER_WEB,
        },
      },
      create: {
        consumerId: userId,
        appSurface: NotificationAppSurface.USER_WEB,
        orderPushEnabled: true,
      },
      update: {},
    });
    return this.toUserPreferenceDto(row);
  }

  /**
   * 구매자 계정 단위 USER_WEB 알림 설정을 갱신합니다.
   */
  async updatePreferenceUserWeb(
    userId: string,
    patch: {
      pushNotificationsEnabled?: boolean;
      chatPushEnabled?: boolean;
    },
  ): Promise<UserNotificationPreferenceDto> {
    const existing = await this.getOrCreatePreferenceUserWeb(userId);
    const next = {
      pushNotificationsEnabled: patch.pushNotificationsEnabled ?? existing.pushNotificationsEnabled,
      chatPushEnabled: patch.chatPushEnabled ?? existing.chatPushEnabled,
    };
    const row = await this.prisma.consumerNotificationPreference.update({
      where: {
        consumerId_appSurface: {
          consumerId: userId,
          appSurface: NotificationAppSurface.USER_WEB,
        },
      },
      data: {
        orderPushEnabled: next.pushNotificationsEnabled,
        chatPushEnabled: next.chatPushEnabled,
      },
    });
    return this.toUserPreferenceDto(row);
  }

  /**
   * 해당 스토어의 미읽음 SELLER_WEB ORDER 알림 개수를 반환합니다.
   */
  async countUnreadSellerWebForStore(userId: string, storeId: string): Promise<number> {
    await this.assertStoreOwnedByUser(storeId, userId);
    return this.prisma.userNotification.count({
      where: {
        sellerId: userId,
        appSurface: NotificationAppSurface.SELLER_WEB,
        storeId,
        ...this.sellerVisibleWhere(),
        readAt: null,
      },
    });
  }

  /**
   * Prisma 설정 행을 API 응답 DTO 형태로 맞춥니다.
   */
  private toPreferenceDto(row: {
    orderNotificationsEnabled: boolean;
    orderNotificationSoundEnabled: boolean;
    morningSummaryEnabled: boolean;
    chatNotificationsEnabled: boolean;
    chatQuietNight: boolean;
    weeklySummaryEnabled: boolean;
  }): NotificationPreferenceDto {
    return {
      appSurface: "SELLER_WEB",
      orderNotificationsEnabled: row.orderNotificationsEnabled,
      orderNotificationSoundEnabled: row.orderNotificationSoundEnabled,
      morningSummaryEnabled: row.morningSummaryEnabled,
      chatNotificationsEnabled: row.chatNotificationsEnabled,
      chatQuietNight: row.chatQuietNight,
      weeklySummaryEnabled: row.weeklySummaryEnabled,
    };
  }

  /**
   * Prisma 구매자 설정 행을 API 응답 DTO 형태로 맞춥니다.
   */
  private toUserPreferenceDto(row: {
    orderPushEnabled: boolean;
    chatPushEnabled: boolean;
  }): UserNotificationPreferenceDto {
    return {
      pushNotificationsEnabled: row.orderPushEnabled,
      chatPushEnabled: row.chatPushEnabled,
    };
  }
}

/** Prisma 목록 API와 동일한 형태의 페이지 메타 */
export interface PrismaPaginationMeta {
  currentPage: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}
