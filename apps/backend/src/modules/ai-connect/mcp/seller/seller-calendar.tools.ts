import { BadRequestException, Injectable } from "@nestjs/common";
import { z } from "zod";
import { ManualOrderSource } from "@apps/backend/infra/database/prisma/generated/client";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  changedLines,
  dayText,
  lines,
  toDto,
  withoutMarks,
  YMD,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import { manualOrderLine, orderLine } from "@apps/backend/modules/ai-connect/mcp/order-text.util";
import {
  SellerShopService,
  STORE_ID,
} from "@apps/backend/modules/ai-connect/mcp/seller/seller-shop.service";
import { MANUAL_ORDER_LIMITS } from "@apps/backend/modules/manual-order/constants/manual-order.constants";
import {
  HH_MM,
  type ManualOrderDto,
  ManualOrderInputDto,
} from "@apps/backend/modules/manual-order/dto/manual-order.dto";
import { ManualOrderService } from "@apps/backend/modules/manual-order/services/manual-order.service";
import { OrderSortBy } from "@apps/backend/modules/order/constants/order.constants";
import { OrderService } from "@apps/backend/modules/order/order.service";

const SOURCES = {
  kakao: ManualOrderSource.KAKAO,
  instagram: ManualOrderSource.INSTAGRAM,
  phone: ManualOrderSource.PHONE,
  naver: ManualOrderSource.NAVER,
  other: ManualOrderSource.OTHER,
} as const;
const SOURCE = z.enum(["kakao", "instagram", "phone", "naver", "other"]);
const SOURCE_LABELS: Record<ManualOrderSource, string> = {
  KAKAO: "카톡",
  INSTAGRAM: "인스타",
  PHONE: "전화",
  NAVER: "네이버",
  OTHER: "기타",
};

const ENTRY_ID = z.string().describe("Entry id from get_calendar.");
const written = (max: number) => z.string().max(max).transform(withoutMarks);
const PICKUP_TIME = z.string().regex(HH_MM, "시간은 14:00처럼 적어 주세요.");

@Injectable()
export class SellerCalendarTools {
  constructor(
    private readonly manualOrders: ManualOrderService,
    private readonly orders: OrderService,
    private readonly shop: SellerShopService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "get_calendar",
        title: "픽업 달력",
        description: `All pickups in a period (up to ${MANUAL_ORDER_LIMITS.LIST_MAX_DAYS} days): Picake reservations and the orders the owner wrote down from KakaoTalk, Instagram, phone or Naver.`,
        input: {
          ...STORE_ID,
          from: YMD,
          to: YMD,
          search: z.string().max(50).optional().describe("Customer name, cake, lettering or memo."),
        },
        effect: AI_EFFECT.READ,
        run: async ({ store_id, from, to, search }, user) => {
          const store = await this.shop.pick(user, store_id);
          const written = await this.manualOrders.list(user.sub, store.id, from, to);
          const { data: reserved } = await this.orders.getOrdersForSeller(
            {
              storeId: store.id,
              page: 1,
              limit: 200,
              sortBy: OrderSortBy.PICKUP_ASC,
              pickupStartDate: from,
              pickupEndDate: to,
              keyword: search,
            },
            user,
          );
          const found = written.filter((entry) => !search || isMatch(entry, search));
          return lines(
            `${store.name} ${dayText(from)} ~ ${dayText(to)}`,
            `### 픽케이크 예약 ${reserved.length}건`,
            ...reserved.map(orderLine),
            `### 직접 적은 주문 ${found.length}건`,
            ...found.map(manualOrderLine),
          );
        },
      }),

      defineAiTool({
        name: "add_calendar_order",
        title: "달력에 주문 적기",
        description:
          "Write down an order the shop got outside Picake (KakaoTalk, Instagram, phone, Naver). Only the owner sees it; nothing is sent to the customer.",
        input: {
          ...STORE_ID,
          pickup_date: YMD,
          pickup_time: PICKUP_TIME.optional().describe("HH:mm. Leave out if not decided."),
          cake: written(MANUAL_ORDER_LIMITS.CAKE_NAME_MAX).describe(
            'Size, flavor and design in one line, e.g. "2호 초코 리스".',
          ),
          lettering: written(MANUAL_ORDER_LIMITS.LETTERING_MAX).optional(),
          price: z.number().int().min(0).max(MANUAL_ORDER_LIMITS.PRICE_MAX).optional(),
          paid: z.boolean().optional().describe("Whether the shop got the money."),
          customer_name: z.string().max(MANUAL_ORDER_LIMITS.CUSTOMER_NAME_MAX).optional(),
          source: SOURCE.describe("Where the order came from."),
          memo: written(MANUAL_ORDER_LIMITS.MEMO_MAX).optional(),
        },
        effect: AI_EFFECT.ADD,
        run: async (input, user) => {
          const store = await this.shop.pick(user, input.store_id);
          const dto = await toDto(ManualOrderInputDto, {
            pickupDate: input.pickup_date,
            pickupTime: input.pickup_time,
            cakeName: input.cake,
            lettering: input.lettering,
            price: input.price,
            paid: input.paid,
            customerName: input.customer_name,
            source: SOURCES[input.source],
            memo: input.memo,
          });
          const entry = await this.manualOrders.create(user.sub, store.id, dto);
          return {
            text: lines("달력에 적었어요.", this.describe(entry)),
            targetId: entry.id,
          };
        },
      }),

      defineAiTool({
        name: "update_calendar_order",
        title: "달력에 적은 주문 고치기",
        description:
          "Change an order the owner wrote down. Send only the fields to change; null empties a field.",
        input: {
          ...STORE_ID,
          entry_id: ENTRY_ID,
          pickup_date: YMD.optional(),
          pickup_time: PICKUP_TIME.nullable().optional(),
          cake: written(MANUAL_ORDER_LIMITS.CAKE_NAME_MAX).optional(),
          lettering: written(MANUAL_ORDER_LIMITS.LETTERING_MAX).nullable().optional(),
          price: z.number().int().min(0).max(MANUAL_ORDER_LIMITS.PRICE_MAX).nullable().optional(),
          paid: z.boolean().nullable().optional(),
          customer_name: z
            .string()
            .max(MANUAL_ORDER_LIMITS.CUSTOMER_NAME_MAX)
            .nullable()
            .optional(),
          source: SOURCE.optional(),
          memo: written(MANUAL_ORDER_LIMITS.MEMO_MAX).nullable().optional(),
        },
        effect: AI_EFFECT.CHANGE,
        run: async (input, user) => {
          const store = await this.shop.pick(user, input.store_id);
          const saved = await this.manualOrders.get(user.sub, store.id, input.entry_id);
          if ([input.cake, input.lettering, input.memo].some((text) => text?.includes("[번호]"))) {
            throw new BadRequestException(
              `가려진 번호([번호])가 있어 그대로 저장하면 번호가 지워져요. 그 글은 화면에서 고쳐 주세요: ${this.pageOf(saved)}`,
            );
          }
          const pick = <T>(sent: T | undefined, kept: T) => (sent === undefined ? kept : sent);
          const dto = await toDto(ManualOrderInputDto, {
            pickupDate: pick(input.pickup_date, saved.pickupDate),
            pickupTime: pick(input.pickup_time, saved.pickupTime),
            cakeName: pick(input.cake, saved.cakeName),
            lettering: pick(input.lettering, saved.lettering),
            price: pick(input.price, saved.price),
            paid: pick(input.paid, saved.paid),
            customerName: pick(input.customer_name, saved.customerName),
            source: input.source ? SOURCES[input.source] : saved.source,
            memo: pick(input.memo, saved.memo),
          });
          const now = await this.manualOrders.update(user.sub, store.id, saved.id, dto);
          return {
            text: lines(
              "고쳤어요.",
              changedLines(this.describe(saved), this.describe(now)),
              input.customer_name !== undefined && "손님 이름도 저장했어요.",
            ),
            targetId: saved.id,
          };
        },
      }),

      defineAiTool({
        name: "delete_calendar_order",
        title: "달력에 적은 주문 지우기",
        description: "Delete an order the owner wrote down, with its photos. Cannot be undone.",
        input: { ...STORE_ID, entry_id: ENTRY_ID },
        effect: AI_EFFECT.CHANGE,
        run: async ({ store_id, entry_id }, user) => {
          const store = await this.shop.pick(user, store_id);
          const entry = await this.manualOrders.get(user.sub, store.id, entry_id);
          await this.manualOrders.remove(user.sub, store.id, entry_id);
          return {
            text: lines("지웠어요. 되돌릴 수 없어요.", manualOrderLine(entry)),
            targetId: entry_id,
          };
        },
      }),
    ];
  }

  private pageOf({ storeId, id }: ManualOrderDto): string {
    return this.shop.url(`/stores/${storeId}/manual-orders/${id}`);
  }

  private describe(entry: ManualOrderDto): string {
    return lines(
      manualOrderLine(entry),
      `  - 받은 곳: ${SOURCE_LABELS[entry.source]}`,
      `  - 화면: ${this.pageOf(entry)}`,
    );
  }
}

const isMatch = ({ customerName, cakeName, lettering, memo }: ManualOrderDto, search: string) =>
  [customerName, cakeName, lettering, memo].some((text) =>
    text?.toLowerCase().includes(search.trim().toLowerCase()),
  );
