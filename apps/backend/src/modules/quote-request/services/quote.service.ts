import { randomBytes } from "crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  Prisma,
  QuoteDeclineReason,
  QuoteRequestCloseReason,
  QuoteRequestStatus,
  QuoteRequestStoreAddedBy,
  QuoteSource,
} from "@apps/backend/infra/database/prisma/generated/client";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { isAllowedUploadUrl } from "@apps/backend/modules/upload/utils/upload-url.util";
import { ChatService } from "@apps/backend/modules/chat/services/chat.service";
import { CHAT_ERROR_MESSAGES } from "@apps/backend/modules/chat/constants/chat.constants";
import type {
  ChatMessagesDto,
  ChatMessagesQueryDto,
  ChatSendDto,
  ChatSendResultDto,
} from "@apps/backend/modules/chat/dto/chat.dto";
import {
  QUOTE_CONTACT_LABELS,
  QUOTE_ERROR_MESSAGES,
  QUOTE_LIMITS,
  QUOTE_RESERVATION_ACTIVE_STATUSES,
  QUOTE_SIMILARITY_LABELS,
} from "@apps/backend/modules/quote-request/constants/quote.constants";
import { QUOTE_REQUEST_ERROR_MESSAGES } from "@apps/backend/modules/quote-request/constants/quote-request.constants";
import type {
  AdminQuoteSectionDto,
  ChooseQuoteResponseDto,
  ConsumerQuoteSectionDto,
  QuoteContactDto,
  QuoteDto,
  QuoteInputDto,
  QuoteLinkViewDto,
  QuoteRequestForShopDto,
  QuoteShopProductDto,
} from "@apps/backend/modules/quote-request/dto/quote.dto";
import type { QuoteRequestStoreInputDto } from "@apps/backend/modules/quote-request/dto/quote-request.dto";
import {
  canChoose,
  isAccepting,
  isStalled,
  linkChatOpenUntil,
  normalizeContacts,
  quoteTotal,
  rechooseUntil,
  shopCanSeeRequestContent,
  shopVisibleCustomer,
  targetState,
  type QuoteContact,
} from "@apps/backend/modules/quote-request/utils/quote-policy.util";
import {
  formatAreaPlace,
  formatBudget,
  formatCake,
  formatKstDateTime,
  formatPickup,
  formatSize,
  hasBudget,
} from "@apps/backend/modules/quote-request/utils/quote-request-label.util";
import { readPhotoDetails } from "@apps/backend/modules/quote-request/utils/quote-photo-detail.util";
import {
  findBlockedShopIds,
  isAnyShopBlockedByConsumer,
} from "@apps/backend/modules/quote-request/utils/blocked-shop.util";
import { QuoteNotifyService } from "@apps/backend/modules/quote-request/services/quote-notify.service";
import { CUSTOMER_ORDERABLE_STORE_WHERE } from "@apps/backend/modules/store/constants/store.constants";
import { findCustomerOrderableStoreIds } from "@apps/backend/modules/product/utils/customer-sales-status.util";

const QUOTE_SELECT = {
  id: true,
  source: true,
  unitPrice: true,
  priceMayVary: true,
  similarity: true,
  contacts: true,
  memo: true,
  photoUrls: true,
  editedAt: true,
  consumerSeenAt: true,
  createdAt: true,
  updatedAt: true,
  // 이 견적으로 만든 살아 있는 예약(기획 I-01). 있으면 다시 고르기·견적 고치기를 막는다
  orders: {
    where: { orderStatus: { in: [...QUOTE_RESERVATION_ACTIVE_STATUSES] } },
    select: { id: true },
    orderBy: { createdAt: "desc" },
    take: 1,
  },
} satisfies Prisma.QuoteSelect;

/** 이 견적으로 만든 살아 있는 예약 ID(없으면 null) */
function reservedOrderId(t: { quote: { orders: { id: string }[] } | null }): string | null {
  return t.quote?.orders[0]?.id ?? null;
}

const TARGET_SELECT = {
  id: true,
  quoteRequestId: true,
  storeId: true,
  kakaoPlaceId: true,
  name: true,
  shopId: true,
  linkToken: true,
  linkCreatedAt: true,
  linkOpenedAt: true,
  sentToAppAt: true,
  declinedAt: true,
  declineReason: true,
  store: {
    select: {
      id: true,
      name: true,
      sellerId: true,
      logoImageUrl: true,
    },
  },
  quote: { select: QUOTE_SELECT },
} satisfies Prisma.QuoteRequestStoreSelect;

const REQUEST_SELECT = {
  id: true,
  consumerId: true,
  status: true,
  closeReason: true,
  closedAt: true,
  deadlineAt: true,
  chosenTargetId: true,
  chosenAt: true,
  chosenNotifiedAt: true,
  pickupDate: true,
  pickupHourFrom: true,
  pickupHourTo: true,
  pickupStartAt: true,
  onlyDesignatedStores: true,
  areaName: true,
  areaSido: true,
  areaFullName: true,
  description: true,
  photoUrls: true,
  photoDetails: true,
  productId: true,
  productName: true,
  productPrice: true,
  size: true,
  productSizeLabel: true,
  productSizePrice: true,
  sizeText: true,
  quantity: true,
  creams: true,
  flavorNote: true,
  budgetMin: true,
  budgetMax: true,
  requestNote: true,
  shareContact: true,
  consumer: { select: { name: true, nickname: true, phone: true, withdrawnAt: true } },
  createdAt: true,
  _count: { select: { quotes: true } },
} satisfies Prisma.QuoteRequestSelect;

type TargetRow = Prisma.QuoteRequestStoreGetPayload<{ select: typeof TARGET_SELECT }>;
type RequestRow = Prisma.QuoteRequestGetPayload<{ select: typeof REQUEST_SELECT }>;
type TargetWithRequest = TargetRow & { quoteRequest: RequestRow };

/**
 * 가게 견적(기획 I-46 ②, 운영자 결정 2026-11-12).
 * 견적이 들어오는 길: 견적 링크(입점 전 가게, 가입 없이) · 판매자 앱 채팅의 요청서 카드(입점 가게) · 운영자 대신 적기.
 * 셋 다 같은 칸(금액·비슷한 정도·사진·메모)이고, 손님 화면에는 같은 견적 카드로 보인다.
 * 주문 받는 곳은 묻지 않는다(운영자 2026-11-12) — 손님이 고르면 채팅(입점 전 가게는 견적 링크 대화)에서 주문을 정한다.
 * 손님이 고르면 그 가게와의 채팅으로 이어진다(입점 전 가게는 견적 링크 안에서 대화).
 */
@Injectable()
export class QuoteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly chat: ChatService,
    private readonly notify: QuoteNotifyService,
  ) {}

  // ───────────────────────── 읽기 도우미 ─────────────────────────

  private async loadTarget(where: Prisma.QuoteRequestStoreWhereInput): Promise<TargetWithRequest> {
    const target = await this.prisma.quoteRequestStore.findFirst({
      where,
      select: { ...TARGET_SELECT, quoteRequest: { select: REQUEST_SELECT } },
    });
    if (!target) throw new NotFoundException(QUOTE_ERROR_MESSAGES.TARGET_NOT_FOUND);
    return target;
  }

  private storeName(t: TargetRow): string {
    return t.store?.name ?? t.name;
  }

  /** 저장한 연락할 곳을 보여 줄 모양으로(누르면 열 주소 포함) */
  private contactsDto(raw: Prisma.JsonValue): QuoteContactDto[] {
    const list = Array.isArray(raw) ? (raw as unknown as QuoteContact[]) : [];
    return list
      .filter((c) => c && typeof c.value === "string" && QUOTE_CONTACT_LABELS[c.type])
      .map((c) => ({
        type: c.type,
        label: QUOTE_CONTACT_LABELS[c.type],
        value: c.value,
        href:
          c.type === "PHONE"
            ? `tel:${c.value.replace(/-/g, "")}`
            : c.type === "INSTAGRAM"
              ? `https://www.instagram.com/${c.value}`
              : c.value,
      }));
  }

  /**
   * @param showContacts 손님 화면은 이 가게를 고른 뒤에만 연락할 곳을 보인다(운영자 결정 11-13).
   *   가게 쪽(링크·판매자 앱)·운영자는 늘 본다
   */
  private toQuoteDto(t: TargetRow, quantity: number, showContacts = true): QuoteDto | null {
    const q = t.quote;
    if (!q) return null;
    const sim = QUOTE_SIMILARITY_LABELS[q.similarity];
    return {
      id: q.id,
      targetId: t.id,
      storeName: this.storeName(t),
      storeId: t.storeId,
      isPicakeStore: !!t.storeId,
      logoImageUrl: t.store?.logoImageUrl ?? null,
      source: q.source,
      unitPrice: q.unitPrice,
      quantity,
      total: quoteTotal(q.unitPrice, quantity),
      priceMayVary: q.priceMayVary,
      similarity: q.similarity,
      similarityLabel: sim.label,
      similarityDetail: sim.detail,
      contacts: showContacts ? this.contactsDto(q.contacts) : [],
      memo: q.memo,
      photoUrls: q.photoUrls,
      edited: !!q.editedAt,
      createdAt: q.createdAt,
      updatedAt: q.updatedAt,
    };
  }

  private stateOf(r: RequestRow, t: TargetRow, now: Date) {
    return targetState({
      request: r,
      targetId: t.id,
      declinedAt: t.declinedAt,
      hasQuote: !!t.quote,
      quoteCount: r._count.quotes,
      now,
    });
  }

  /**
   * 가게 쪽(견적 링크·판매자 앱)에서 보는 요청서. 지역은 동네까지 — 같은 동 이름이 여러 곳이라 시·구를 붙여 보낸다("서울 강서구 화곡동", 2026-12-15).
   * 12-15 전 요청은 전체 이름이 없어 "서울 화곡동".
   * 손님 이름·휴대폰은 보낼 때 안내를 보고 보낸 요청(shareContact)에만, 손님 글과 같은 기간 동안 넣는다(운영자 결정 11-13).
   */
  private async forShop(
    t: TargetWithRequest,
    now: Date,
    consumerBlocked = false,
  ): Promise<QuoteRequestForShopDto> {
    const r = t.quoteRequest;
    const product = await this.shopProduct(t);
    const state = this.stateOf(r, t, now);
    // 끝난 요청의 손님 글·사진은 보내지 않는다(처리방침 보유 기간, 화면만 가리지 않고 서버에서)
    const visible = shopCanSeeRequestContent(state, r.pickupStartAt, now);
    return {
      requestId: r.id,
      targetId: t.id,
      storeName: this.storeName(t),
      pickup: formatPickup(r),
      cake: formatCake(r),
      product,
      size: {
        label: formatSize(r),
        // 시작 값과 같으면 상품 줄에 이미 있는 값이라 비운다
        price: r.productSizePrice !== product?.price ? r.productSizePrice : null,
        text: visible ? r.sizeText : null,
      },
      budget: formatBudget(r),
      area: formatAreaPlace(r),
      deadline: formatKstDateTime(r.deadlineAt),
      deadlineAt: r.deadlineAt,
      quantity: r.quantity,
      description: visible ? r.description : null,
      requestNote: visible ? r.requestNote : null,
      photoUrls: visible ? r.photoUrls : [],
      // 사진과 같이 가린다(사진이 없으면 그 사진의 정보도 없다)
      photoDetails: visible ? readPhotoDetails(r.photoDetails, r.photoUrls.length) : [],
      contentHidden: !visible,
      // 손님이 이 가게를 차단했으면 이름·휴대폰은 보내지 않는다(차단 = 연락을 끊음, 12-22 검토)
      customer: visible && !consumerBlocked ? shopVisibleCustomer(r) : null,
      state,
      // 어려워요로 답한 가게도 마감 전엔 견적으로 바꿀 수 있지만, 그사이 견적이 다 모였으면 보낼 수 없다
      canEdit:
        state === "OPEN" ||
        state === "SENT" ||
        (state === "DECLINED" && r._count.quotes < QUOTE_LIMITS.MAX_QUOTES) ||
        // 입점 가게는 손님이 고른 뒤에도 예약하기 전까지 금액을 고칠 수 있다(운영자 결정 11-13, 기획 I-01)
        this.canEditAfterChosen(t),
      orderId: reservedOrderId(t),
      quote: this.toQuoteDto(t, r.quantity),
      declineReason: t.quote ? null : t.declineReason,
      prefillContacts: t.quote ? this.contactsDto(t.quote.contacts) : [],
    };
  }

  /**
   * 상품 화면에서 연 요청의 상품 줄. 이름·값은 보낼 때 손님이 본 그대로, 사진은 지금 상품 것을 쓴다.
   * 상품을 지웠으면 이름·값만 남고, 이름을 남기기 전(2027-01-02 전) 요청은 지금 상품에서 읽는다
   */
  private async shopProduct(t: TargetWithRequest): Promise<QuoteShopProductDto | null> {
    const { productId, productName, productPrice } = t.quoteRequest;
    if (!productId || !t.storeId) return null;
    const live = await this.prisma.product.findFirst({
      where: { id: productId, storeId: t.storeId },
      select: { id: true, name: true, salePrice: true, images: true },
    });
    const name = productName ?? live?.name;
    if (!name) return null;
    return {
      id: live?.id ?? null,
      name,
      price: productName ? productPrice : (live?.salePrice ?? null),
      imageUrl: live?.images[0] ?? null,
    };
  }

  /** 고른 입점 가게가 손님이 예약하기 전까지 견적을 고칠 수 있나 */
  private canEditAfterChosen(t: TargetWithRequest): boolean {
    const r = t.quoteRequest;
    return (
      !!t.storeId &&
      !!t.quote &&
      r.chosenTargetId === t.id &&
      r.status === QuoteRequestStatus.CONNECTED &&
      !reservedOrderId(t)
    );
  }

  /** 이 가게의 채팅 가게 명부 줄(없으면 만든다) */
  private async ensureShop(t: TargetRow): Promise<string> {
    if (t.shopId) return t.shopId;
    const shopId = t.storeId
      ? await this.chat.shopIdForStore(t.storeId)
      : await this.chat.shopIdForUnentered({ kakaoPlaceId: t.kakaoPlaceId, name: t.name });
    await this.prisma.quoteRequestStore.update({ where: { id: t.id }, data: { shopId } });
    t.shopId = shopId;
    return shopId;
  }

  private requestCardSubtitle(r: RequestRow): string {
    // 개수는 묻지 않아 늘 1개(11-14). 그 전 요청이 여러 개면 그대로
    const count = r.quantity > 1 ? ` ${r.quantity}개` : "";
    return [
      formatPickup(r),
      `${formatSize(r)}${count}`,
      hasBudget(r) ? `예산 ${formatBudget(r)}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  // ───────────────────────── 견적 보내기(세 길 공통) ─────────────────────────

  /** 보낸 내용이 지금 견적과 모두 같은지. contacts가 undefined면(칸이 없는 화면) 견주지 않는다 */
  private isSameQuote(
    q: NonNullable<TargetRow["quote"]>,
    dto: QuoteInputDto,
    photoUrls: string[],
    contacts: ReturnType<typeof normalizeContacts> | undefined,
  ): boolean {
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    return (
      q.unitPrice === dto.unitPrice &&
      q.priceMayVary === !!dto.priceMayVary &&
      q.similarity === dto.similarity &&
      q.memo === (dto.memo?.trim() || null) &&
      same(q.photoUrls, photoUrls) &&
      (contacts === undefined || same(q.contacts ?? [], contacts ?? []))
    );
  }

  private async submit(
    t: TargetWithRequest,
    dto: QuoteInputDto,
    source: QuoteSource,
    senderSellerId: string | null,
  ): Promise<QuoteDto> {
    const now = new Date();
    const r = t.quoteRequest;
    if (!isAccepting(r, now) && !this.canEditAfterChosen(t)) {
      throw new BadRequestException(
        r.chosenTargetId ? QUOTE_ERROR_MESSAGES.ALREADY_CHOSEN : QUOTE_ERROR_MESSAGES.NOT_ACCEPTING,
      );
    }
    // 손님이 이 가게를 차단했으면 가게는 견적을 보내거나 고칠 수 없다(P-81, 채팅처럼 "지금은 메시지를 보낼 수 없어요."만,
    // 12-22 검토). 운영자 입력은 막지 않는다
    if (
      source !== QuoteSource.ADMIN &&
      t.shopId &&
      (await this.chat.consumerBlockedShop(r.consumerId, t.shopId))
    ) {
      throw new BadRequestException(CHAT_ERROR_MESSAGES.CANNOT_SEND);
    }
    // 사진 칸이 없는 화면(운영자 대신 고치기)이 고치면 가게가 붙인 사진을 그대로 둔다(연락할 곳과 같게, 11-18 검토)
    const photoUrls = dto.photoUrls ?? t.quote?.photoUrls ?? [];
    if (
      photoUrls.length > QUOTE_LIMITS.MAX_PHOTOS ||
      photoUrls.some((u) => !isAllowedUploadUrl(u))
    ) {
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.PHOTO_INVALID);
    }
    // 연락할 곳 칸이 없는 화면(판매자 앱·운영자 대신 적기)이 고치면 가게가 적은 연락할 곳을 그대로 둔다
    const contacts = dto.contacts === undefined ? undefined : normalizeContacts(dto.contacts);
    if (contacts === null) throw new BadRequestException(QUOTE_ERROR_MESSAGES.CONTACT_INVALID);
    // 응답을 놓치고 같은 견적을 다시 보낸 것이면 그대로 둔다 — 손님에게 "고침"과 채팅 카드가 한 번 더 가지 않게(12-23 검토)
    if (t.quote && !t.declinedAt && this.isSameQuote(t.quote, dto, photoUrls, contacts)) {
      return this.toQuoteDto(t, r.quantity)!;
    }
    const data = {
      unitPrice: dto.unitPrice,
      priceMayVary: !!dto.priceMayVary,
      similarity: dto.similarity,
      ...(contacts ? { contacts: contacts as unknown as Prisma.InputJsonValue } : {}),
      memo: dto.memo?.trim() || null,
      photoUrls,
    };

    let edited = false;
    // 바로 앞에 고친(또는 보낸) 때. 연달아 고치면 손님 알림을 한 번만 보낸다
    const previousAt = t.quote ? (t.quote.editedAt ?? t.quote.createdAt) : null;
    if (t.quote) {
      const quoteId = t.quote.id;
      // 예약 만들기와 같은 견적 줄을 잠그고 살아 있는 예약이 없을 때만 고친다 — 읽은 뒤 고치면 그사이 들어온 예약의 금액과
      // 견적 금액이 달라졌다(기획 P-88 "예약한 뒤에는 고칠 수 없다", 11-18 검토)
      t.quote = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${quoteId} FOR UPDATE`;
        const reserved = await tx.order.count({
          where: { quoteId, orderStatus: { in: [...QUOTE_RESERVATION_ACTIVE_STATUSES] } },
        });
        if (reserved > 0) throw new BadRequestException(QUOTE_ERROR_MESSAGES.ALREADY_CHOSEN);
        return tx.quote.update({
          where: { id: quoteId },
          data: { ...data, editedAt: now, senderSellerId },
          select: QUOTE_SELECT,
        });
      });
      edited = true;
    } else {
      const count = await this.prisma.quote.count({ where: { quoteRequestId: r.id } });
      if (count >= QUOTE_LIMITS.MAX_QUOTES) throw new ConflictException(QUOTE_ERROR_MESSAGES.FULL);
      try {
        t.quote = await this.prisma.quote.create({
          data: { ...data, quoteRequestId: r.id, targetId: t.id, source, senderSellerId },
          select: QUOTE_SELECT,
        });
      } catch (e) {
        // 같은 가게가 두 번 눌러 동시에 들어오면 하나만 남는다
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          throw new ConflictException("이미 견적을 보냈어요. 화면을 새로 고쳐 주세요.");
        }
        throw e;
      }
      r._count.quotes = count + 1;
    }
    if (t.declinedAt) {
      await this.prisma.quoteRequestStore.update({
        where: { id: t.id },
        data: { declinedAt: null, declineReason: null },
      });
      t.declinedAt = null;
      t.declineReason = null;
    }

    const quote = this.toQuoteDto(t, r.quantity)!;
    try {
      const shopId = await this.ensureShop(t);
      await this.chat.postQuoteCard({
        consumerId: r.consumerId,
        shopId,
        requestId: r.id,
        quoteId: quote.id,
        version: (t.quote!.editedAt ?? t.quote!.createdAt).getTime(),
        edited,
        senderSellerId,
        snapshot: {
          title: `${quote.storeName} 견적`,
          subtitle: `${quote.total.toLocaleString("ko-KR")}원 · ${quote.similarityLabel}`,
          // 가게 사진이 없으면 손님 요청서 사진(어느 요청의 견적인지 알아보게, 고름 카드와 같게)
          imageUrl: quote.photoUrls[0] ?? r.photoUrls[0] ?? null,
        },
      });
    } catch (e) {
      // 견적은 저장됐다. 채팅 카드가 빠져도 손님은 견적 화면에서 본다
      LoggerUtil.log(
        `[Quote] 채팅 카드 실패 request=${r.id}: ${e instanceof Error ? e.message : e}`,
      );
      SentryUtil.captureException(e, "warning", { module: "quote", operation: "chat-card" });
    }
    const quietEdit =
      edited &&
      !!previousAt &&
      now.getTime() - previousAt.getTime() < QUOTE_LIMITS.EDIT_NOTIFY_GAP_MINUTES * 60 * 1000;
    if (!quietEdit) {
      void this.notify.quoteArrived({
        requestId: r.id,
        storeName: quote.storeName,
        total: quote.total,
        edited,
      });
    }
    if (!edited && source !== QuoteSource.ADMIN) {
      void this.notify.ops("QUOTE_ARRIVED", r.id, quote.storeName);
    }
    return quote;
  }

  private async decline(t: TargetWithRequest, reason: QuoteDeclineReason): Promise<void> {
    const now = new Date();
    if (!isAccepting(t.quoteRequest, now)) {
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.NOT_ACCEPTING);
    }
    if (t.quote) {
      throw new BadRequestException("견적을 이미 보냈어요. 금액을 고쳐서 보내 주세요.");
    }
    await this.prisma.quoteRequestStore.update({
      where: { id: t.id },
      data: { declinedAt: now, declineReason: reason },
    });
  }

  // ───────────────────────── 견적 링크(입점 전 가게, 가입 없이) ─────────────────────────

  private async targetByToken(token: string): Promise<TargetWithRequest> {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) {
      throw new NotFoundException(QUOTE_ERROR_MESSAGES.LINK_NOT_FOUND);
    }
    try {
      return await this.loadTarget({ linkToken: token });
    } catch {
      throw new NotFoundException(QUOTE_ERROR_MESSAGES.LINK_NOT_FOUND);
    }
  }

  async linkView(token: string): Promise<QuoteLinkViewDto> {
    const now = new Date();
    const t = await this.targetByToken(token);
    if (!t.linkOpenedAt) {
      await this.prisma.quoteRequestStore.update({
        where: { id: t.id },
        data: { linkOpenedAt: now },
      });
    }
    const r = t.quoteRequest;
    const chatOpenUntil = t.quote ? linkChatOpenUntil(r, t.id) : null;
    const threadId = t.shopId ? await this.chat.threadIdFor(r.consumerId, t.shopId) : null;
    const consumerBlocked = t.shopId
      ? await this.chat.consumerBlockedShop(r.consumerId, t.shopId)
      : false;
    return {
      ...(await this.forShop(t, now, consumerBlocked)),
      showEntryGuide: !t.storeId,
      threadId,
      chatOpen: !!threadId && !!chatOpenUntil && chatOpenUntil.getTime() > now.getTime(),
      chatOpenUntil,
    };
  }

  async linkSubmit(token: string, dto: QuoteInputDto): Promise<QuoteDto> {
    const t = await this.targetByToken(token);
    return this.submit(t, dto, QuoteSource.LINK, null);
  }

  async linkDecline(token: string, reason: QuoteDeclineReason): Promise<void> {
    const t = await this.targetByToken(token);
    await this.decline(t, reason);
  }

  /** 링크에서 사진을 올려도 되나(받는 중이거나 대화가 열려 있을 때만) */
  async assertLinkCanUpload(token: string): Promise<void> {
    const now = new Date();
    const t = await this.targetByToken(token);
    const r = t.quoteRequest;
    const chatOpen = t.quote && linkChatOpenUntil(r, t.id).getTime() > now.getTime();
    if (!isAccepting(r, now) && !chatOpen) {
      throw new ForbiddenException(QUOTE_ERROR_MESSAGES.NOT_ACCEPTING);
    }
  }

  async linkMessages(token: string, query: ChatMessagesQueryDto): Promise<ChatMessagesDto | null> {
    const t = await this.targetByToken(token);
    if (!t.shopId || t.storeId) return null;
    // 대화 기간이 끝나면 읽지도 못한다 — 링크를 가진 사람이 손님 글을 계속 볼 수 있었다(12-23 검토, 처리방침 제3조)
    if (linkChatOpenUntil(t.quoteRequest, t.id).getTime() <= Date.now()) return null;
    // 링크는 요청 하나에 대한 것이라, 같은 손님이 이 가게에 다시 요청해도 이번 요청이 온 뒤 대화만 보인다(운영자 11-12)
    return this.chat.messagesForLink(
      { consumerId: t.quoteRequest.consumerId, shopId: t.shopId },
      query,
      t.quoteRequest.createdAt,
    );
  }

  async linkSend(token: string, dto: ChatSendDto): Promise<ChatSendResultDto> {
    const t = await this.targetByToken(token);
    if (!t.shopId || t.storeId) throw new BadRequestException(QUOTE_ERROR_MESSAGES.NOT_UNENTERED);
    return this.chat.sendForLink({ consumerId: t.quoteRequest.consumerId, shopId: t.shopId }, dto);
  }

  // ───────────────────────── 판매자 앱(입점 가게) ─────────────────────────

  private async targetForSeller(
    sellerId: string,
    storeId: string,
    requestId: string,
  ): Promise<TargetWithRequest> {
    const t = await this.loadTarget({ quoteRequestId: requestId, storeId });
    if (t.store?.sellerId !== sellerId) {
      throw new ForbiddenException("이 스토어의 견적 요청이 아니에요.");
    }
    return t;
  }

  async sellerView(
    sellerId: string,
    storeId: string,
    requestId: string,
  ): Promise<QuoteRequestForShopDto> {
    const t = await this.targetForSeller(sellerId, storeId, requestId);
    const consumerBlocked = t.shopId
      ? await this.chat.consumerBlockedShop(t.quoteRequest.consumerId, t.shopId)
      : false;
    return this.forShop(t, new Date(), consumerBlocked);
  }

  async sellerSubmit(
    sellerId: string,
    storeId: string,
    requestId: string,
    dto: QuoteInputDto,
  ): Promise<QuoteDto> {
    const t = await this.targetForSeller(sellerId, storeId, requestId);
    return this.submit(t, dto, QuoteSource.SELLER, sellerId);
  }

  async sellerDecline(
    sellerId: string,
    storeId: string,
    requestId: string,
    reason: QuoteDeclineReason,
  ): Promise<void> {
    const t = await this.targetForSeller(sellerId, storeId, requestId);
    await this.decline(t, reason);
  }

  /**
   * 입점 가게 채팅방에 요청서 카드를 넣는다(손님이 지정했거나 운영자가 더함). 받는 중일 때만, 한 번만.
   */
  private async sendToApp(t: TargetWithRequest): Promise<void> {
    const r = t.quoteRequest;
    if (!t.storeId || t.sentToAppAt || !isAccepting(r, new Date())) return;
    const shopId = await this.ensureShop(t);
    await this.chat.postQuoteRequestCard({
      consumerId: r.consumerId,
      shopId,
      requestId: r.id,
      snapshot: {
        title: "손님 견적 요청",
        subtitle: this.requestCardSubtitle(r),
        imageUrl: r.photoUrls[0] ?? null,
      },
    });
    await this.prisma.quoteRequestStore.update({
      where: { id: t.id },
      data: { sentToAppAt: new Date() },
    });
  }

  private loadAppTargets(requestId: string) {
    return this.prisma.quoteRequestStore.findMany({
      where: { quoteRequestId: requestId, storeId: { not: null } },
      select: { ...TARGET_SELECT, quoteRequest: { select: REQUEST_SELECT } },
    });
  }

  /** 새 요청서에서 손님이 지정한 입점 가게들의 판매자 앱으로 보낸다. 실패해도 요청은 그대로 */
  async sendNewRequestToApps(requestId: string): Promise<void> {
    // 요청을 만든 뒤 기다리지 않고(void) 부르므로, 대상 읽기 실패도 여기서 잡아야 처리 안 된 오류가 되지 않는다
    let targets: Awaited<ReturnType<typeof this.loadAppTargets>>;
    try {
      targets = await this.loadAppTargets(requestId);
    } catch (e) {
      LoggerUtil.log(
        `[Quote] 판매자 앱 대상 읽기 실패 request=${requestId}: ${e instanceof Error ? e.message : e}`,
      );
      SentryUtil.captureException(e, "warning", { module: "quote", operation: "send-to-app" });
      return;
    }
    for (const t of targets) {
      try {
        await this.sendToApp(t);
      } catch (e) {
        LoggerUtil.log(
          `[Quote] 판매자 앱으로 보내기 실패 target=${t.id}: ${e instanceof Error ? e.message : e}`,
        );
        SentryUtil.captureException(e, "warning", { module: "quote", operation: "send-to-app" });
      }
    }
  }

  /**
   * 5분마다: 입점 가게에 아직 못 간 요청서 카드를 다시 보낸다(받는 중인 요청만). 요청을 만들 때 한 번만 보내서,
   * 그때 배포로 다시 켜지거나 채팅 저장이 실패하면 가게는 끝까지 몰랐다(11-18 검토). 막 만든 것(2분 안)은 처음 보내기에 맡긴다.
   * 카드는 요청마다 clientId가 같아 두 번 들어가지 않는다.
   */
  async resendUnsentToApps(now: Date = new Date()): Promise<number> {
    const targets = await this.prisma.quoteRequestStore.findMany({
      where: {
        storeId: { not: null },
        sentToAppAt: null,
        createdAt: { lte: new Date(now.getTime() - 2 * 60 * 1000) },
        quoteRequest: { status: QuoteRequestStatus.OPEN, deadlineAt: { gt: now } },
      },
      select: { ...TARGET_SELECT, quoteRequest: { select: REQUEST_SELECT } },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    let sent = 0;
    for (const t of targets) {
      try {
        await this.sendToApp(t);
        sent++;
      } catch (e) {
        LoggerUtil.log(
          `[Quote] 판매자 앱 다시 보내기 실패 target=${t.id}: ${e instanceof Error ? e.message : e}`,
        );
        SentryUtil.captureException(e, "warning", { module: "quote", operation: "resend-to-app" });
      }
    }
    return sent;
  }

  // ───────────────────────── 손님 ─────────────────────────

  private async chosenStalled(r: RequestRow, targets: TargetRow[], now: Date): Promise<boolean> {
    if (!r.chosenTargetId) return false;
    const chosen = targets.find((t) => t.id === r.chosenTargetId);
    if (!chosen?.shopId) return false;
    const thread = await this.prisma.chatThread.findUnique({
      where: { consumerId_shopId: { consumerId: r.consumerId, shopId: chosen.shopId } },
      select: { lastMessageSender: true, lastConsumerMessageAt: true },
    });
    return isStalled(thread, now);
  }

  /** 요청 상세에 붙는 견적들(SC-18). 열면 새 견적을 본 것으로 적는다 */
  async consumerSection(consumerId: string, requestId: string): Promise<ConsumerQuoteSectionDto> {
    const now = new Date();
    const r = await this.prisma.quoteRequest.findFirst({
      where: { id: requestId, consumerId },
      select: {
        ...REQUEST_SELECT,
        stores: { select: TARGET_SELECT, orderBy: { sortOrder: "asc" } },
      },
    });
    if (!r) throw new NotFoundException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_FOUND);
    const chosen = r.stores.find((t) => t.id === r.chosenTargetId) ?? null;
    const reservationOrderId = chosen ? reservedOrderId(chosen) : null;
    // 고른 견적으로 예약했으면 다시 고르기는 막는다(예약을 취소하면 다시 열림)
    const stalled = reservationOrderId ? false : await this.chosenStalled(r, r.stores, now);
    const withQuote = r.stores
      .filter((t) => t.quote)
      .sort((a, b) => a.quote!.createdAt.getTime() - b.quote!.createdAt.getTime());
    const quotedShopIds = withQuote.map((t) => t.shopId).filter((v): v is string => !!v);
    const [threadIds, blockedShopIds] = await Promise.all([
      this.chat.threadIdsFor(consumerId, quotedShopIds),
      findBlockedShopIds(this.prisma, consumerId, quotedShopIds),
    ]);
    // 정지·탈퇴한 사장님 가게는 예약을 받지 않으니(P-91) 그 견적은 고를 수도 예약할 수도 없게 먼저 보인다.
    // 전에는 고르고 예약 창을 다 채운 뒤에야 막혔고, 고르면 다른 가게 요청서 카드까지 정리됐다(12-23)
    const orderableStoreIds = await findCustomerOrderableStoreIds(
      this.prisma,
      r.stores.map((t) => t.storeId).filter((v): v is string => !!v),
    );
    const notOrderable = (t: { storeId: string | null }) =>
      !!t.storeId && !orderableStoreIds.has(t.storeId);
    const quotes = withQuote.map((t) => ({
      // 연락할 곳은 손님이 이 가게를 고른 뒤에만(그 전엔 여러 가게와 밖에서 먼저 연락하지 않게)
      ...this.toQuoteDto(t, r.quantity, r.chosenTargetId === t.id)!,
      unseen: !t.quote!.consumerSeenAt,
      chosen: r.chosenTargetId === t.id,
      canChoose:
        !reservationOrderId &&
        !notOrderable(t) &&
        !(t.shopId && blockedShopIds.has(t.shopId)) &&
        canChoose(r, t.id, now, stalled),
      storeNotOrderable: notOrderable(t),
      threadId: (t.shopId && threadIds.get(t.shopId)) ?? null,
    }));
    if (withQuote.some((t) => !t.quote!.consumerSeenAt)) {
      await this.prisma.quote.updateMany({
        where: { quoteRequestId: r.id, consumerSeenAt: null },
        data: { consumerSeenAt: now },
      });
    }
    return {
      quotes,
      declined: r.stores
        .filter((t) => !t.quote && t.declinedAt)
        .map((t) => ({ targetId: t.id, storeName: this.storeName(t) })),
      askedCount: r.stores.filter(
        (t) => t.linkCreatedAt || t.sentToAppAt || t.quote || t.declinedAt,
      ).length,
      chosenTargetId: r.chosenTargetId,
      chosenAt: r.chosenAt,
      rechooseUntil: reservationOrderId ? null : rechooseUntil(r),
      canReserve:
        !!chosen?.storeId &&
        !!chosen.quote &&
        !notOrderable(chosen) &&
        r.status === QuoteRequestStatus.CONNECTED &&
        !reservationOrderId,
      reservationOrderId,
    };
  }

  /** 손님이 아직 보지 않은 견적 수(요청별) */
  async unseenCounts(
    consumerId: string,
    requestIds: string[],
  ): Promise<Map<string, { total: number; unseen: number }>> {
    const map = new Map<string, { total: number; unseen: number }>();
    if (requestIds.length === 0) return map;
    const rows = await this.prisma.quote.findMany({
      where: { quoteRequestId: { in: requestIds }, quoteRequest: { consumerId } },
      select: { quoteRequestId: true, consumerSeenAt: true },
    });
    for (const q of rows) {
      const cur = map.get(q.quoteRequestId) ?? { total: 0, unseen: 0 };
      cur.total += 1;
      if (!q.consumerSeenAt) cur.unseen += 1;
      map.set(q.quoteRequestId, cur);
    }
    return map;
  }

  /** 손님 MY "내 견적"의 아직 보지 않은 견적 수 */
  async unseenTotal(consumerId: string): Promise<number> {
    return this.prisma.quote.count({
      where: { consumerSeenAt: null, quoteRequest: { consumerId } },
    });
  }

  /**
   * 이 가게로 고르기. 고르면 "가게 연결"이 되고 그 가게와의 채팅으로 이어진다.
   * 고른 뒤 24시간 안(또는 고른 가게가 24시간 답이 없을 때)에는 다른 견적으로 바꿀 수 있다.
   */
  async choose(
    consumerId: string,
    requestId: string,
    quoteId: string,
    /** 손님이 본 합계(예전 화면은 보내지 않음) */
    expectedTotal?: number,
  ): Promise<ChooseQuoteResponseDto> {
    const now = new Date();
    const r = await this.prisma.quoteRequest.findFirst({
      where: { id: requestId, consumerId },
      select: { ...REQUEST_SELECT, stores: { select: TARGET_SELECT } },
    });
    if (!r) throw new NotFoundException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_FOUND);
    const target = r.stores.find((t) => t.quote?.id === quoteId);
    if (!target) throw new NotFoundException(QUOTE_ERROR_MESSAGES.QUOTE_NOT_FOUND);
    const chosenNow = r.stores.find((t) => t.id === r.chosenTargetId);
    if (chosenNow && reservedOrderId(chosenNow)) {
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.RESERVED_CANNOT_RECHOOSE);
    }
    if (
      target.storeId &&
      !(await findCustomerOrderableStoreIds(this.prisma, [target.storeId])).has(target.storeId)
    ) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.STORE_NOT_ORDERABLE);
    }
    const stalled = await this.chosenStalled(r, r.stores, now);
    if (!canChoose(r, target.id, now, stalled)) {
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.CANNOT_CHOOSE);
    }
    if (
      target.shopId &&
      (await findBlockedShopIds(this.prisma, consumerId, [target.shopId])).size > 0
    ) {
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.CANNOT_CHOOSE);
    }
    // 화면을 띄워 둔 사이 가게가 금액을 고쳤으면 옛 금액을 보고 고르지 않게(예약하기와 같은 확인, 12-23 검토)
    const total = quoteTotal(target.quote!.unitPrice, r.quantity);
    if (expectedTotal !== undefined && expectedTotal !== total) {
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.CHOOSE_PRICE_CHANGED);
    }
    const { count } = await this.prisma.$transaction(async (tx) => {
      // 예약 만들기와 같은 요청 줄을 잠근다. 위에서 읽은 뒤 지금 고른 견적으로 예약이 들어왔으면 바꾸지 않는다(12-23 검토)
      await tx.$queryRaw`SELECT id FROM quote_requests WHERE id = ${r.id} FOR UPDATE`;
      if (r.chosenTargetId) {
        const reserved = await tx.order.count({
          where: {
            quote: { targetId: r.chosenTargetId },
            orderStatus: { in: [...QUOTE_RESERVATION_ACTIVE_STATUSES] },
          },
        });
        if (reserved > 0) {
          throw new BadRequestException(QUOTE_ERROR_MESSAGES.RESERVED_CANNOT_RECHOOSE);
        }
      }
      // 동시에 두 번 누르거나 그사이 마감되면 하나만 반영
      return tx.quoteRequest.updateMany({
        where: {
          id: r.id,
          consumerId,
          status: r.status,
          chosenTargetId: r.chosenTargetId,
          deadlineAt: { gt: now },
        },
        data: {
          status: QuoteRequestStatus.CONNECTED,
          chosenTargetId: target.id,
          chosenAt: now,
          chosenNotifiedAt: null,
          stallAlertedAt: null,
        },
      });
    });
    if (count === 0) throw new ConflictException(QUOTE_ERROR_MESSAGES.CANNOT_CHOOSE);

    const storeName = this.storeName(target);
    // 고르기는 위에서 이미 저장됐다. 채팅 카드가 실패해도 "고르지 못했어요"가 뜨지 않게 하고,
    // 운영 알림·요청서 카드 정리는 그대로 한다(11-18 검토: 실패하면 손님은 실패로 보고 알림도 빠졌다)
    let threadId: string | null = null;
    try {
      const shopId = await this.ensureShop(target);
      const otherShopIds = r.stores
        .filter((t) => t.id !== target.id && t.shopId)
        .map((t) => t.shopId as string);
      threadId = await this.chat.postChosenCards({
        consumerId,
        requestId: r.id,
        chosenShopId: shopId,
        otherShopIds,
        snapshot: {
          title: "이 견적을 골랐어요",
          subtitle: `${storeName} · ${total.toLocaleString("ko-KR")}원`,
          imageUrl: r.photoUrls[0] ?? null,
        },
      });
    } catch (e) {
      LoggerUtil.log(
        `[Quote] 고름 카드 실패 request=${r.id}: ${e instanceof Error ? e.message : e}`,
      );
      SentryUtil.captureException(e, "warning", { module: "quote", operation: "chosen-card" });
    }
    if (!target.storeId) void this.notify.ops("CHOSEN_UNENTERED", r.id, storeName);
    // 답하지 않은 다른 가게의 요청서 카드는 "답할 것"에서 뺀다
    try {
      await this.retireRequestCards(r.id);
    } catch (e) {
      SentryUtil.captureException(e, "warning", { module: "quote", operation: "retire-cards" });
    }
    return { requestId: r.id, targetId: target.id, threadId };
  }

  // ───────────────────────── 관리자 ─────────────────────────

  private linkUrl(token: string | null): string | null {
    if (!token) return null;
    const base = (this.configService.get<string>("PUBLIC_USER_DOMAIN") ?? "").replace(/\/+$/, "");
    return `${base}/q/${token}`;
  }

  async adminSection(requestId: string): Promise<AdminQuoteSectionDto> {
    const now = new Date();
    const r = await this.prisma.quoteRequest.findUnique({
      where: { id: requestId },
      select: {
        ...REQUEST_SELECT,
        stores: { select: TARGET_SELECT, orderBy: { sortOrder: "asc" } },
      },
    });
    if (!r) throw new NotFoundException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_FOUND);
    const shopIds = r.stores.map((t) => t.shopId).filter((v): v is string => !!v);
    const threads = shopIds.length
      ? await this.prisma.chatThread.findMany({
          where: { consumerId: r.consumerId, shopId: { in: shopIds } },
          select: { shopId: true, lastMessageSender: true, lastConsumerMessageAt: true },
        })
      : [];
    const byShop = new Map(threads.map((th) => [th.shopId, th]));
    const chosen = r.stores.find((t) => t.id === r.chosenTargetId) ?? null;
    return {
      targets: r.stores.map((t) => {
        const th = t.shopId ? byShop.get(t.shopId) : undefined;
        return {
          targetId: t.id,
          linkUrl: this.linkUrl(t.linkToken),
          linkCreatedAt: t.linkCreatedAt,
          linkOpenedAt: t.linkOpenedAt,
          sentToAppAt: t.sentToAppAt,
          state: this.stateOf(r, t, now),
          quote: this.toQuoteDto(t, r.quantity),
          declineReason: t.quote ? null : t.declineReason,
          hasChat: !!th,
          awaitingShopReply: th?.lastMessageSender === "CONSUMER",
        };
      }),
      chosenTargetId: r.chosenTargetId,
      chosenAt: r.chosenAt,
      chosenNotifiedAt: r.chosenNotifiedAt,
      chosenIsUnentered: !!chosen && !chosen.storeId,
      chosenStalled: await this.chosenStalled(r, r.stores, now),
    };
  }

  /** 운영자 "가게 추가"(지도 검색·Picake 가게·이름만). 입점 가게면 판매자 앱으로 바로 보낸다 */
  async adminAddTarget(
    requestId: string,
    dto: QuoteRequestStoreInputDto,
  ): Promise<AdminQuoteSectionDto> {
    const r = await this.prisma.quoteRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        consumerId: true,
        onlyDesignatedStores: true,
        status: true,
        chosenTargetId: true,
        chosenAt: true,
        closedAt: true,
        deadlineAt: true,
        stores: { select: { sortOrder: true } },
      },
    });
    if (!r) throw new NotFoundException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_FOUND);
    if (r.onlyDesignatedStores)
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.ONLY_STORE_REQUEST);
    // 끝난 요청(마감·닫힘·고름)에는 더하지 않는다 — 더하면 가게에 링크·견적 요청이 나가는데 답할 수 없었다(12-22 검토)
    if (!isAccepting(r, new Date())) {
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.NOT_ACCEPTING);
    }
    const name = dto.name?.trim();
    let data: Prisma.QuoteRequestStoreUncheckedCreateInput;
    const sortOrder = Math.max(-1, ...r.stores.map((s) => s.sortOrder)) + 1;
    if (dto.storeId) {
      // 정지·탈퇴한 사장님 가게와 예시 스토어는 넣지 않는다(답할 수 없음)
      const s = await this.prisma.store.findFirst({
        where: { id: dto.storeId, ...CUSTOMER_ORDERABLE_STORE_WHERE },
        select: {
          id: true,
          name: true,
          roadAddress: true,
          address: true,
          latitude: true,
          longitude: true,
          phoneNumber: true,
        },
      });
      if (!s) throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.STORE_NOT_FOUND);
      // 손님이 채팅에서 차단한 가게는 넣지 않는다(손님이 직접 넣을 때와 같게, 12-22 검토)
      if (await isAnyShopBlockedByConsumer(this.prisma, r.consumerId, { storeIds: [s.id] })) {
        throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.ADMIN_BLOCKED_STORE);
      }
      data = {
        quoteRequestId: r.id,
        addedBy: QuoteRequestStoreAddedBy.ADMIN,
        sortOrder,
        storeId: s.id,
        name: s.name,
        address: s.roadAddress ?? s.address,
        latitude: s.latitude,
        longitude: s.longitude,
        phone: s.phoneNumber,
      };
    } else {
      if (!name) throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.STORE_TARGET_INVALID);
      if (
        dto.kakaoPlaceId &&
        (await isAnyShopBlockedByConsumer(this.prisma, r.consumerId, {
          kakaoPlaceIds: [dto.kakaoPlaceId],
        }))
      ) {
        throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.ADMIN_BLOCKED_STORE);
      }
      data = {
        quoteRequestId: r.id,
        addedBy: QuoteRequestStoreAddedBy.ADMIN,
        sortOrder,
        kakaoPlaceId: dto.kakaoPlaceId ?? null,
        name,
        address: dto.address ?? null,
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        phone: dto.phone ?? null,
        placeUrl: dto.placeUrl ?? null,
      };
    }
    let createdId: string;
    try {
      createdId = (await this.prisma.quoteRequestStore.create({ data, select: { id: true } })).id;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new ConflictException(QUOTE_ERROR_MESSAGES.STORE_ALREADY_ADDED);
      }
      throw e;
    }
    if (dto.storeId) {
      const t = await this.loadTarget({ id: createdId });
      await this.sendToApp(t);
    }
    return this.adminSection(requestId);
  }

  /** 그 가게만의 견적 링크(없으면 만든다) */
  async adminCreateLink(requestId: string, targetId: string): Promise<{ linkUrl: string }> {
    const t = await this.loadTarget({ id: targetId, quoteRequestId: requestId });
    if (t.storeId) throw new BadRequestException(QUOTE_ERROR_MESSAGES.NOT_UNENTERED);
    let token = t.linkToken;
    if (!token) {
      // 끝난 요청에는 새 링크를 만들지 않는다(가게가 열어도 답할 수 없다). 이미 있는 링크는 그대로 보여 준다(12-22 검토)
      if (!isAccepting(t.quoteRequest, new Date())) {
        throw new BadRequestException(QUOTE_ERROR_MESSAGES.NOT_ACCEPTING);
      }
      // 손님이 차단한 가게에 링크를 보내면 사장님이 금액까지 적고 "지금은 메시지를 보낼 수 없어요."로 끝난다(12-23 검토)
      if (
        t.kakaoPlaceId &&
        (await isAnyShopBlockedByConsumer(this.prisma, t.quoteRequest.consumerId, {
          kakaoPlaceIds: [t.kakaoPlaceId],
        }))
      ) {
        throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.ADMIN_BLOCKED_STORE);
      }
      token = randomBytes(QUOTE_LIMITS.LINK_TOKEN_BYTES).toString("base64url");
      await this.prisma.quoteRequestStore.update({
        where: { id: t.id },
        data: { linkToken: token, linkCreatedAt: new Date() },
      });
      await this.ensureShop(t);
    }
    return { linkUrl: this.linkUrl(token)! };
  }

  async adminSubmit(requestId: string, targetId: string, dto: QuoteInputDto): Promise<QuoteDto> {
    const t = await this.loadTarget({ id: targetId, quoteRequestId: requestId });
    return this.submit(t, dto, QuoteSource.ADMIN, null);
  }

  async adminDecline(
    requestId: string,
    targetId: string,
    reason: QuoteDeclineReason,
  ): Promise<void> {
    const t = await this.loadTarget({ id: targetId, quoteRequestId: requestId });
    await this.decline(t, reason);
  }

  /** 입점 전 가게를 고른 요청: 운영자가 그 가게에 DM으로 알린 뒤 누른다 */
  async adminMarkChosenNotified(requestId: string): Promise<void> {
    const r = await this.prisma.quoteRequest.findUnique({
      where: { id: requestId },
      select: { chosenTargetId: true, stores: { select: { id: true, storeId: true } } },
    });
    if (!r) throw new NotFoundException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_FOUND);
    const chosen = r.stores.find((t) => t.id === r.chosenTargetId);
    if (!chosen || chosen.storeId) {
      throw new BadRequestException(QUOTE_ERROR_MESSAGES.NOT_CHOSEN_UNENTERED);
    }
    await this.prisma.quoteRequest.update({
      where: { id: requestId },
      data: { chosenNotifiedAt: new Date() },
    });
  }

  /** 운영자 "요청 마감하기"(장난·받을 수 없는 요청). 받는 중일 때만 */
  async adminClose(requestId: string): Promise<void> {
    const { count } = await this.prisma.quoteRequest.updateMany({
      where: { id: requestId, status: QuoteRequestStatus.OPEN, chosenTargetId: null },
      data: {
        status: QuoteRequestStatus.CLOSED,
        closeReason: QuoteRequestCloseReason.ADMIN,
        closedAt: new Date(),
      },
    });
    if (count === 0) throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_OPEN);
    await this.retireRequestCards(requestId);
  }

  /** 요청이 끝나면(마감·닫힘·고름) 답하지 않은 요청서 카드 방을 사장님 "답할 것"에서 뺀다. 실패해도 던지지 않는다 */
  async retireRequestCards(requestId: string): Promise<void> {
    try {
      await this.chat.retireQuoteRequestCards(requestId);
    } catch (e) {
      LoggerUtil.log(
        `[Quote] 요청서 카드 정리 실패 request=${requestId}: ${e instanceof Error ? e.message : e}`,
      );
      SentryUtil.captureException(e, "warning", { module: "quote", operation: "retire-cards" });
    }
  }
}
