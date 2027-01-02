import { BadRequestException, Injectable } from "@nestjs/common";
import { z } from "zod";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  customerText,
  lines,
  pageText,
  refundPolicyText,
  timeText,
  toDto,
  won,
  YMD,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import {
  cakeName,
  manualOrderLine,
  orderItemLines,
  orderLine,
} from "@apps/backend/modules/ai-connect/mcp/order-text.util";
import {
  SellerShopService,
  STORE_ID,
} from "@apps/backend/modules/ai-connect/mcp/seller/seller-shop.service";
import { ChatService } from "@apps/backend/modules/chat/services/chat.service";
import { ManualOrderService } from "@apps/backend/modules/manual-order/services/manual-order.service";
import {
  ORDER_EXTRA_PRICE_LIMITS,
  OrderSortBy,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import type { OrderResponseDto } from "@apps/backend/modules/order/dto/order-detail.dto";
import { UpdateOrderStatusRequestDto } from "@apps/backend/modules/order/dto/order-seller-action.dto";
import { OrderService } from "@apps/backend/modules/order/order.service";
import {
  isSellerTransitionAllowed,
  SELLER_CANCEL_COMPLETED_ALLOWED_FROM_STATUSES,
} from "@apps/backend/modules/order/utils/order-status-transition.util";
import { getSeoulTodayYmd } from "@apps/backend/modules/seller-home/utils/seller-home-date.util";
import { SellerOrderStatisticsService } from "@apps/backend/modules/statistics/seller/services/seller-order-statistics.service";
import { ORDER_STATUS_LABELS_KO } from "@apps/backend/modules/store/utils/store-business-calendar-order-conflict.util";

const PAGE_SIZE = 20;
const ORDER_ID = z
  .string()
  .describe("Order id from list_orders or get_today, or the order number (ORD-…).");

const ACTIONS = [
  "accept",
  "confirm",
  "complete_pickup",
  "no_show",
  "cancel",
  "refund_done",
] as const;
type Action = (typeof ACTIONS)[number];

/** 사장님이 시키는 일 → 바꿀 상태. 취소는 돈을 받기 전이면 바로 끝나고, 받은 뒤면 환불을 기다린다 */
function targetStatus(action: Action, now: OrderStatus): OrderStatus {
  switch (action) {
    case "accept":
      return OrderStatus.PAYMENT_PENDING;
    case "confirm":
      return OrderStatus.CONFIRMED;
    case "complete_pickup":
      return OrderStatus.PICKUP_COMPLETED;
    case "no_show":
      return OrderStatus.NO_SHOW;
    case "refund_done":
      return OrderStatus.CANCEL_REFUND_COMPLETED;
    case "cancel":
      return SELLER_CANCEL_COMPLETED_ALLOWED_FROM_STATUSES.has(now)
        ? OrderStatus.CANCEL_COMPLETED
        : OrderStatus.CANCEL_REFUND_PENDING;
  }
}

@Injectable()
export class SellerOrderTools {
  constructor(
    private readonly orders: OrderService,
    private readonly manualOrders: ManualOrderService,
    private readonly chat: ChatService,
    private readonly statistics: SellerOrderStatisticsService,
    private readonly shop: SellerShopService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "get_today",
        title: "오늘 할 일",
        description:
          "What the owner has to do now: pickups today, new reservations to accept, payments to check, refunds to send, unanswered quote requests and chats. Start here for questions like '오늘 뭐 해야 해?'.",
        input: STORE_ID,
        effect: AI_EFFECT.READ,
        run: async ({ store_id }, user) => {
          const store = await this.shop.pick(user, store_id);
          const today = getSeoulTodayYmd();
          const waiting = (orderStatus: OrderStatus) => this.find(user, store.id, { orderStatus });
          const [pickups, written, requested, paid, overdue, refunds, unread] = await Promise.all([
            this.find(user, store.id, { pickupStartDate: today, pickupEndDate: today }),
            this.manualOrders.list(user.sub, store.id, today, today),
            waiting(OrderStatus.RESERVATION_REQUESTED),
            waiting(OrderStatus.PAYMENT_COMPLETED),
            waiting(OrderStatus.PICKUP_PENDING),
            waiting(OrderStatus.CANCEL_REFUND_PENDING),
            this.chat.unreadForStore(user.sub, store.id),
          ]);
          const block = (title: string, rows: string[]) =>
            `\n### ${title} ${rows.length}건${rows.length > 0 ? `\n${rows.join("\n")}` : ""}`;
          return lines(
            `${store.name} · 지금 ${timeText(new Date())}`,
            block("오늘 픽업", [
              ...pickups.filter((order) => !isCanceled(order)).map(orderLine),
              ...written.map(manualOrderLine),
            ]),
            block(
              "새 예약신청(get_order로 본 뒤 accept나 cancel로 답하기)",
              requested.map(orderLine),
            ),
            block("손님이 입금했다고 알림(통장 확인 뒤 confirm)", paid.map(orderLine)),
            block("픽업 시간이 지남(complete_pickup이나 no_show로 마치기)", overdue.map(orderLine)),
            block("환불을 보내야 함(보낸 뒤 refund_done)", refunds.map(orderLine)),
            `\n### 답할 견적 요청 ${unread.quoteRequests}건 (list_quote_requests)`,
            `### 답할 채팅 ${unread.replyNeededChats}개 (list_chats)`,
          );
        },
      }),

      defineAiTool({
        name: "list_orders",
        title: "예약 목록",
        description:
          "Find reservations made on Picake. Without filters, the newest first; with a pickup period, by pickup time. Orders the owner wrote down from other channels are in get_calendar.",
        input: {
          ...STORE_ID,
          status: z
            .enum(OrderStatus)
            .optional()
            .describe(
              Object.entries(ORDER_STATUS_LABELS_KO)
                .map((entry) => entry.join(" "))
                .join(", "),
            ),
          pickup_from: YMD.optional(),
          pickup_to: YMD.optional(),
          search: z
            .string()
            .max(50)
            .optional()
            .describe("Customer name, last digits of the phone, order number or product name."),
          page: z.number().int().min(1).optional(),
        },
        effect: AI_EFFECT.READ,
        run: async ({ store_id, status, pickup_from, pickup_to, search, page = 1 }, user) => {
          const store = await this.shop.pick(user, store_id);
          const { data, meta } = await this.orders.getOrdersForSeller(
            {
              storeId: store.id,
              page,
              limit: PAGE_SIZE,
              sortBy: pickup_from || pickup_to ? OrderSortBy.PICKUP_ASC : OrderSortBy.LATEST,
              orderStatus: status,
              pickupStartDate: pickup_from,
              pickupEndDate: pickup_to,
              keyword: search,
            },
            user,
          );
          return lines(`예약 ${meta.totalItems}건${pageText(meta)}`, ...data.map(orderLine));
        },
      }),

      defineAiTool({
        name: "get_order",
        title: "예약 자세히",
        description:
          "One reservation: what was ordered, what the customer wrote, pickup, price, and which update_order_status actions are possible now.",
        input: { order_id: ORDER_ID },
        effect: AI_EFFECT.READ,
        run: async ({ order_id }, user) => {
          const id = await this.shop.orderId(user, order_id);
          const order = await this.orders.getOrderByIdForSeller(id, user);
          return { text: this.describe(order), targetId: id };
        },
      }),

      defineAiTool({
        name: "update_order_status",
        title: "예약 처리하기",
        description:
          "Move a reservation to the next step. The customer is notified at once and most steps cannot be undone. accept: take a new reservation (the customer is then asked to transfer the money); money the owner and the customer agreed to add goes in extra_price. confirm: only after the owner says the money is in their bank account. complete_pickup, no_show: after the pickup time. cancel: needs a reason the customer will read; if the customer already paid, the owner must send the refund by bank transfer. refund_done: only after the owner says the refund was sent.",
        input: {
          order_id: ORDER_ID,
          action: z.enum(ACTIONS),
          reason: z
            .string()
            .max(2000)
            .optional()
            .describe("Required for cancel and no_show. The customer sees it."),
          last_changed_at: z
            .string()
            .optional()
            .describe(
              "Required for accept: 마지막으로 바뀐 때 from get_order, copied as it is. If the customer changed the reservation after that, it is not accepted and you look again.",
            ),
          extra_price: z
            .number()
            .int()
            .min(1)
            .max(ORDER_EXTRA_PRICE_LIMITS.MAX_PRICE)
            .optional()
            .describe(
              "Only with accept: won added to the price, e.g. for flowers agreed on in chat. Not possible for a reservation made from a quote.",
            ),
          extra_price_reason: z
            .string()
            .max(ORDER_EXTRA_PRICE_LIMITS.MAX_REASON_LENGTH)
            .optional()
            .describe("Required with extra_price. The customer sees it as written, e.g. 꽃 추가."),
        },
        effect: AI_EFFECT.CHANGE_AND_SEND,
        run: async (
          { order_id, action, reason, last_changed_at, extra_price, extra_price_reason },
          user,
        ) => {
          const id = await this.shop.orderId(user, order_id);
          const before = await this.orders.getOrderByIdForSeller(id, user);
          const next = targetStatus(action, before.orderStatus);
          if (!isSellerTransitionAllowed(before.orderStatus, next)) {
            throw new BadRequestException(
              `지금 상태(${ORDER_STATUS_LABELS_KO[before.orderStatus]})에서는 ${action} 할 수 없어요. 할 수 있는 일: ${possibleActions(before)}`,
            );
          }
          // 대화에서는 보고 나서 "응"까지 몇 시간이 지나기도 한다. 그사이 손님이 픽업 시각이나 옵션을 바꿀 수 있다
          if (action === "accept" && !last_changed_at) {
            throw new BadRequestException(
              "먼저 get_order로 예약을 보고, 거기 적힌 '마지막으로 바뀐 때'를 last_changed_at에 넣어 주세요.",
            );
          }
          const dto = await toDto(UpdateOrderStatusRequestDto, {
            orderStatus: next,
            expectedUpdatedAt: last_changed_at,
            extraPrice: extra_price,
            extraPriceReason: extra_price_reason,
            sellerCancelReason: next === OrderStatus.CANCEL_COMPLETED ? reason : undefined,
            sellerNoShowReason: next === OrderStatus.NO_SHOW ? reason : undefined,
            sellerCancelRefundPendingReason:
              next === OrderStatus.CANCEL_REFUND_PENDING ? reason : undefined,
          });
          await this.orders.updateOrderStatusForSeller(id, dto, user);
          const now = await this.orders.getOrderByIdForSeller(id, user);
          return {
            text: lines(
              `${ORDER_STATUS_LABELS_KO[before.orderStatus]} → ${ORDER_STATUS_LABELS_KO[now.orderStatus]}. 손님에게도 알렸어요.`,
              next === OrderStatus.CANCEL_REFUND_PENDING &&
                `손님에게 돌려줄 돈을 계좌로 보낸 뒤 refund_done으로 마쳐 주세요. 환불 계좌: ${this.orderUrl(now)}`,
              orderLine(now),
            ),
            targetId: id,
          };
        },
      }),

      defineAiTool({
        name: "get_sales",
        title: "매출",
        description:
          "Sales for a period. Picake reservations count once picked up, by the day they were ordered; orders the owner wrote down count by pickup day.",
        input: { ...STORE_ID, from: YMD, to: YMD },
        effect: AI_EFFECT.READ,
        run: async ({ store_id, from, to }, user) => {
          const store = await this.shop.pick(user, store_id);
          const sales = await this.statistics.getOverview(
            { storeId: store.id, startDate: from, endDate: to },
            user,
          );
          const { manual } = sales;
          return lines(
            `${store.name} ${from} ~ ${to}`,
            `- 모두: ${won(sales.totalSales + manual.totalSales)}, ${sales.totalOrders + manual.totalOrders}건`,
            `- 픽케이크 예약: ${won(sales.totalSales)}, ${sales.totalOrders}건`,
            `- 직접 적은 주문: ${won(manual.totalSales)}, ${manual.totalOrders}건`,
            sales.topProductsByRevenue.length > 0 && "- 많이 팔린 상품",
            ...sales.topProductsByRevenue.map(
              (product) =>
                `  - ${product.productName}: ${won(product.revenue)}, ${product.orderCount}건`,
            ),
            sales.totalOrders > 0 &&
              `- 요일별 매출(주문한 날): ${sales.weekdaySales.map((day) => `${day.label} ${won(day.total)}`).join(", ")}`,
          );
        },
      }),
    ];
  }

  private async find(
    user: JwtVerifiedPayload,
    storeId: string,
    where: { orderStatus?: OrderStatus; pickupStartDate?: string; pickupEndDate?: string },
  ) {
    const query = { storeId, page: 1, limit: 50, sortBy: OrderSortBy.PICKUP_ASC, ...where };
    return (await this.orders.getOrdersForSeller(query, user)).data;
  }

  private orderUrl({ storeId, id }: OrderResponseDto): string {
    return this.shop.url(`/stores/${storeId}/orders/${id}`);
  }

  private describe(order: OrderResponseDto): string {
    const said = (title: string, text: string | null) =>
      text && `- ${title}: ${customerText(text)}`;
    return lines(
      `## 예약 ${order.orderNumber} (${order.id})`,
      `- 상태: ${ORDER_STATUS_LABELS_KO[order.orderStatus]}`,
      `- 픽업: ${timeText(order.pickupDate)}`,
      `- 상품: ${cakeName(order)}`,
      ...order.orderItems.flatMap(orderItemLines),
      `- 합계: ${won(order.totalPrice)}`,
      order.extraPrice > 0 &&
        `- 합계에 든 추가 금액: ${won(order.extraPrice)} (${order.extraPriceReason})`,
      order.paymentPendingDeadlineAt && `- 입금 마감: ${timeText(order.paymentPendingDeadlineAt)}`,
      said("손님이 취소한 까닭", order.userCancelReason),
      said("손님이 환불을 바라는 까닭", order.refundRequestReason),
      order.sellerCancelReason && `- 가게가 취소한 까닭: ${order.sellerCancelReason}`,
      order.sellerCancelRefundPendingReason &&
        `- 가게가 취소한 까닭: ${order.sellerCancelRefundPendingReason}`,
      order.sellerNoShowReason && `- 노쇼 까닭: ${order.sellerNoShowReason}`,
      "- 예약할 때 보여 준 환불 규정",
      refundPolicyText(order.storeRefundCancellationPolicy),
      `- 지금 할 수 있는 일(update_order_status): ${possibleActions(order)}`,
      order.orderStatus === OrderStatus.RESERVATION_REQUESTED &&
        `- 마지막으로 바뀐 때(accept의 last_changed_at): ${order.updatedAt.toISOString()}`,
      `- 예약자 이름·연락처·사진 보는 화면: ${this.orderUrl(order)}`,
    );
  }
}

const isCanceled = ({ orderStatus }: OrderResponseDto) =>
  orderStatus === OrderStatus.CANCEL_COMPLETED ||
  orderStatus === OrderStatus.CANCEL_REFUND_PENDING ||
  orderStatus === OrderStatus.CANCEL_REFUND_COMPLETED;

const possibleActions = ({ orderStatus }: OrderResponseDto): string =>
  ACTIONS.filter((action) =>
    isSellerTransitionAllowed(orderStatus, targetStatus(action, orderStatus)),
  ).join(", ") || "없음";
