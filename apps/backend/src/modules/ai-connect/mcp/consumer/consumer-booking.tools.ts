import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { OrderEntrySource } from "@apps/backend/infra/database/prisma/generated/client";
import { userPage } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  customerText,
  lines,
  pageText,
  refundPolicyText,
  shopText,
  timeText,
  toDto,
  won,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import {
  kstToIso,
  PICKUP_AT,
} from "@apps/backend/modules/ai-connect/mcp/consumer/booking-input.util";
import { orderIdOf } from "@apps/backend/modules/ai-connect/mcp/order-id.util";
import {
  cakeName,
  orderItemLines,
  orderLine,
} from "@apps/backend/modules/ai-connect/mcp/order-text.util";
import { repeatKey } from "@apps/backend/modules/ai-connect/mcp/repeat-key.util";
import {
  OrderMyReviewUiStatus,
  OrderSortBy,
  OrderStatus,
  OrderType,
} from "@apps/backend/modules/order/constants/order.constants";
import { CreateOrderRequestDto } from "@apps/backend/modules/order/dto/order-create.dto";
import type { OrderResponseDto } from "@apps/backend/modules/order/dto/order-detail.dto";
import { CancelOrderBeforePaymentRequestDto } from "@apps/backend/modules/order/dto/order-user-action.dto";
import { UpdateReservationPickupDateRequestDto } from "@apps/backend/modules/order/dto/order-user-reservation-edit.dto";
import { OrderService } from "@apps/backend/modules/order/order.service";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { ORDER_STATUS_LABELS_KO } from "@apps/backend/modules/store/utils/store-business-calendar-order-conflict.util";

const PAGE_SIZE = 20;
const BOOKING_ID = z
  .string()
  .describe("Booking id from list_my_bookings, or the order number (ORD-…).");

/** 손님의 예약 */
@Injectable()
export class ConsumerBookingTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrderService,
    private readonly config: ConfigService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "list_my_bookings",
        title: "내 예약",
        description:
          "The signed-in user's bookings on Picake(픽케이크): upcoming ones with the soonest pickup first, or past ones.",
        input: {
          past: z.boolean().optional().describe("true: picked up, canceled and past bookings."),
          page: z.number().int().min(1).optional(),
        },
        effect: AI_EFFECT.READ,
        run: async ({ past, page = 1 }, user) => {
          const { data, meta } = await this.orders.getUserOrdersForUser(
            {
              page,
              limit: PAGE_SIZE,
              type: past ? OrderType.PAST : OrderType.UPCOMING,
              sortBy: past ? OrderSortBy.PICKUP_DESC : OrderSortBy.PICKUP_ASC,
            },
            user,
          );
          return lines(
            `${past ? "지난" : "다가오는"} 예약 ${meta.totalItems}건${pageText(meta)}`,
            ...data.map((order) => `${orderLine(order)} · ${order.storeName}`),
          );
        },
      }),

      defineAiTool({
        name: "get_my_booking",
        title: "내 예약 자세히",
        description:
          "One booking: what was ordered, pickup time and place, price, status, what happens next, and the shop's refund rules.",
        input: { booking_id: BOOKING_ID },
        effect: AI_EFFECT.READ,
        run: async ({ booking_id }, user) => {
          const order = await this.find(booking_id, user);
          return { text: this.describe(order), targetId: order.id };
        },
      }),

      defineAiTool({
        name: "change_my_booking_pickup",
        title: "픽업 시각 바꾸기",
        description:
          "Move the pickup time of a booking the shop has not confirmed yet (예약신청). Later, ask the shop with send_message_to_shop instead.",
        input: { booking_id: BOOKING_ID, pickup_at: PICKUP_AT },
        effect: AI_EFFECT.CHANGE,
        run: async ({ booking_id, pickup_at }, user) => {
          const before = await this.find(booking_id, user);
          if (before.orderStatus !== OrderStatus.RESERVATION_REQUESTED) {
            throw new BadRequestException(
              `${ORDER_STATUS_LABELS_KO[before.orderStatus]} 예약은 픽업 시각을 바꿀 수 없어요. 가게에 채팅으로 물어봐 주세요.`,
            );
          }
          const dto = await toDto(UpdateReservationPickupDateRequestDto, {
            pickupDate: kstToIso(pickup_at),
          });
          await this.orders.updateReservationPickupDateForUser(before.id, user, dto);
          return {
            text: `픽업 시각을 바꿨어요: ${timeText(before.pickupDate)} → ${timeText(dto.pickupDate)}`,
            targetId: before.id,
          };
        },
      }),

      defineAiTool({
        name: "cancel_my_booking",
        title: "예약 취소하기",
        description:
          "Cancel a booking the user has not paid for yet. It cannot be undone and the shop is told at once. A paid booking is canceled on the Picake page, because the user enters a refund account there.",
        input: {
          booking_id: BOOKING_ID,
          reason: z.string().min(1).max(2000).describe("The user's reason. The shop reads it."),
          already_paid: z
            .boolean()
            .describe("Ask the user: have they already sent the bank transfer?"),
        },
        effect: AI_EFFECT.CHANGE_AND_SEND,
        run: async ({ booking_id, reason, already_paid }, user) => {
          const { id, orderStatus } = await this.find(booking_id, user);
          const isPaid =
            orderStatus === OrderStatus.PAYMENT_COMPLETED || orderStatus === OrderStatus.CONFIRMED;
          if (already_paid || isPaid) {
            throw new BadRequestException(
              `돈을 보낸 예약은 환불받을 계좌가 필요해서 이 화면에서 취소해요: ${this.page(`/order/${id}/cancel`)}`,
            );
          }
          const dto = await toDto(CancelOrderBeforePaymentRequestDto, { reason });
          await this.orders.cancelOrderBeforePaymentForUser(id, user, dto);
          return { text: "예약을 취소하고 가게에 알렸어요.", targetId: id };
        },
      }),

      defineAiTool({
        name: "book_cake",
        title: "예약신청 보내기",
        description: "Sends the booking that web-user's /mcp read from a filled booking link.",
        input: { body: z.record(z.string(), z.unknown()) },
        effect: AI_EFFECT.SEND,
        isShownByWeb: true,
        run: async ({ body }, user) => {
          const { name, nickname, phone } = await this.prisma.consumer.findUniqueOrThrow({
            where: { id: user.sub },
            select: { name: true, nickname: true, phone: true },
          });
          const contactName = name?.trim() || nickname?.trim();
          if (!contactName) {
            throw new BadRequestException(
              `예약자 이름이 비어 있어요. 이 화면에서 이름을 적은 뒤 다시 해 주세요: ${this.page("/mypage/setting/account")}`,
            );
          }
          const dto = await toDto(CreateOrderRequestDto, {
            ...(body as unknown as CreateOrderRequestDto),
            reservationContactName: contactName.slice(0, 50),
            reservationPhone: phone,
            entrySource: OrderEntrySource.AI,
            clientRequestId: repeatKey("book_cake", JSON.stringify(body)),
          });
          const { id } = await this.orders.createOrderForUser(dto, user);
          const order = await this.orders.getOrderByIdForUser(id, user);
          return {
            text: lines("가게에 예약신청을 보냈어요.", "", this.describe(order)),
            targetId: id,
          };
        },
      }),
    ];
  }

  private async find(idOrNumber: string, user: JwtVerifiedPayload): Promise<OrderResponseDto> {
    const id = await orderIdOf(this.prisma, idOrNumber, { consumerId: user.sub });
    return this.orders.getOrderByIdForUser(id, user);
  }

  private page(path: string): string {
    return userPage(this.config, path);
  }

  private describe(order: OrderResponseDto): string {
    return lines(
      `## 예약 ${order.orderNumber} (${order.id})`,
      `- 상태: ${ORDER_STATUS_LABELS_KO[order.orderStatus]}`,
      nextStep(order),
      `- 가게: ${order.storeName} (${order.storeId})`,
      `- 픽업: ${timeText(order.pickupDate)}`,
      `- 픽업하는 곳: ${[order.pickupRoadAddress || order.pickupAddress, order.pickupDetailAddress].filter(Boolean).join(" ")}`,
      `- 케이크: ${cakeName(order)}`,
      ...order.orderItems.flatMap(orderItemLines),
      `- 합계: ${won(order.totalPrice)}`,
      order.extraPrice > 0 &&
        `- 합계에 든 추가 금액(가게가 예약을 확인하며 더함): ${won(order.extraPrice)} ${shopText(order.extraPriceReason ?? "")}`,
      order.quote && `- 이 예약을 만든 견적 요청: ${order.quote.quoteRequestId}`,
      order.userCancelReason && `- 내가 취소한 까닭: ${customerText(order.userCancelReason)}`,
      ...[
        order.sellerCancelReason,
        order.sellerCancelRefundPendingReason,
        order.sellerNoShowReason,
      ].map((reason) => reason && `- 가게가 적은 까닭: ${shopText(reason)}`),
      `- 가게의 환불·취소 규정:\n${shopText(refundPolicyText(order.storeRefundCancellationPolicy))}`,
      order.myReviewUiStatus === OrderMyReviewUiStatus.WRITABLE &&
        `- 후기 쓰기: ${this.page(`/mypage/reviews/write?orderId=${order.id}`)}`,
      `- 예약 화면(입금 계좌·길찾기·취소): ${this.page(`/order/${order.id}`)}`,
    );
  }
}

/** 손님이 지금 할 일이나 기다릴 것 */
function nextStep(order: OrderResponseDto): string | null {
  switch (order.orderStatus) {
    case OrderStatus.RESERVATION_REQUESTED:
      return "- 다음: 가게가 예약을 확인하면 입금할 계좌를 알림으로 알려 드려요. 그 전까지는 픽업 시각을 바꾸거나 취소할 수 있어요.";
    case OrderStatus.PAYMENT_PENDING:
      return `- 다음: ${order.paymentPendingDeadlineAt ? `${timeText(order.paymentPendingDeadlineAt)}까지 ` : ""}예약 화면에 나온 가게 계좌로 입금하고 '입금 완료했어요'를 눌러 주세요. 시간 안에 입금하지 않으면 예약이 취소돼요.`;
    case OrderStatus.PAYMENT_COMPLETED:
      return "- 다음: 가게가 입금을 확인하면 예약이 확정돼요.";
    case OrderStatus.CONFIRMED:
      return "- 다음: 픽업 시각에 가게로 가면 돼요.";
    case OrderStatus.CANCEL_REFUND_PENDING:
      return order.refundBankAccountNumber
        ? "- 다음: 가게가 환불을 보내면 알림으로 알려 드려요."
        : "- 다음: 예약 화면에서 환불받을 계좌를 적어 주세요.";
    default:
      return null;
  }
}
