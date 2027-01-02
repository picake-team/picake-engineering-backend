import { Injectable } from "@nestjs/common";
import { z } from "zod";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  changedLines,
  dayText,
  lines,
  refundPolicyText,
  toDto,
  WEEKDAYS,
  YMD,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import {
  SellerShopService,
  STORE_ID,
} from "@apps/backend/modules/ai-connect/mcp/seller/seller-shop.service";
import { getSeoulTodayYmd } from "@apps/backend/modules/seller-home/utils/seller-home-date.util";
import { isStoreBusinessFullDayWindow } from "@apps/backend/modules/store/constants/store-business-calendar.constants";
import { StoreBusinessCalendarDto } from "@apps/backend/modules/store/dto/store-business-calendar.dto";
import type { StoreResponseDto } from "@apps/backend/modules/store/dto/store-detail.dto";
import { UpdateStoreProductGuideRequestDto } from "@apps/backend/modules/store/dto/store-product-guide.dto";
import { UpdateStoreInfoDto } from "@apps/backend/modules/store/dto/store-update.dto";
import { StoreService } from "@apps/backend/modules/store/store.service";

const WEEKDAY = z.enum(WEEKDAYS);
const HALF_HOUR = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|30)$/, "10:00, 10:30처럼 30분 단위로 적어 주세요.");

@Injectable()
export class SellerStoreTools {
  constructor(
    private readonly stores: StoreService,
    private readonly shop: SellerShopService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "get_shop",
        title: "가게 정보",
        description:
          "Everything about the shop: intro, contacts and whether customers see them, address, opening hours, days off, refund policy, notice shown on every product.",
        input: STORE_ID,
        effect: AI_EFFECT.READ,
        run: async ({ store_id }, user) => this.describe(await this.load(user, store_id)),
      }),

      defineAiTool({
        name: "update_shop",
        title: "가게 정보 고치기",
        description:
          "Change the shop's page. Send only the fields to change. The bank account, address, business details and logo can only be changed by the owner on the edit page (link in get_shop).",
        input: {
          ...STORE_ID,
          name: z
            .string()
            .optional()
            .describe("2-30 characters: Korean, English, numbers, spaces."),
          intro: z.string().max(2000).optional().describe("Shop introduction. Plain text."),
          phone: z.string().optional(),
          kakao_channel: z
            .string()
            .regex(/^(_[A-Za-z0-9]+)?$/, "카카오톡 채널 ID는 _xeaCon처럼 적어 주세요.")
            .optional()
            .describe("Channel id from pf.kakao.com/_xeaCon, e.g. _xeaCon. Empty removes it."),
          instagram: z
            .string()
            .regex(/^[A-Za-z0-9._]{0,30}$/, "인스타그램 아이디만 적어 주세요.")
            .optional()
            .describe("Instagram id without @. Empty removes it."),
          show_chat: z.boolean().optional().describe("Whether customers can ask by Picake chat."),
          show_phone: z.boolean().optional(),
          show_kakao_channel: z.boolean().optional(),
          show_instagram: z.boolean().optional(),
          refund_rules: z
            .array(
              z.strictObject({
                days_before_pickup: z
                  .number()
                  .int()
                  .min(0)
                  .max(999)
                  .describe("0 is the pickup day."),
                refund: z.string().min(1).max(500),
              }),
            )
            .min(1)
            .max(30)
            .optional()
            .describe("The whole refund policy as a table. Use either this or refund_text."),
          refund_text: z
            .string()
            .min(1)
            .max(1000)
            .optional()
            .describe(
              "The whole refund policy as free text. Give real reasons such as ingredients bought or work started; refusing refunds only because a cake is custom-made is not allowed in Korea.",
            ),
          product_notice: z
            .string()
            .max(1000)
            .optional()
            .describe("Shown under every product, e.g. storage or order notes. Empty removes it."),
        },
        effect: AI_EFFECT.CHANGE,
        run: async (input, user) => {
          const before = await this.load(user, input.store_id);
          const { refund_rules: rules, refund_text: text } = input;
          const info = await toDto(UpdateStoreInfoDto, {
            name: input.name,
            description: input.intro,
            phoneNumber: input.phone,
            kakaoChannelId: input.kakao_channel,
            instagramId: input.instagram,
            chatInquiryVisible: input.show_chat,
            phoneVisible: input.show_phone,
            kakaoChannelVisible: input.show_kakao_channel,
            instagramVisible: input.show_instagram,
            refundCancellationPolicy:
              rules || text
                ? {
                    rules: (rules ?? []).map((rule) => ({
                      daysBeforePickup: rule.days_before_pickup,
                      refundDescription: rule.refund,
                    })),
                    text,
                  }
                : undefined,
          });
          const guide =
            input.product_notice === undefined
              ? null
              : await toDto(UpdateStoreProductGuideRequestDto, {
                  productGuide: input.product_notice,
                });
          await this.stores.updateInfoForSeller(before.id, info, user);
          if (guide) await this.stores.updateProductGuideForSeller(before.id, guide, user);
          return this.changed(before, user);
        },
      }),

      defineAiTool({
        name: "update_business_hours",
        title: "영업시간·쉬는 날 고치기",
        description:
          "Change opening hours and days off. Customers can only pick pickup times inside them. Send only what changes. Fails with the list of orders if a booked pickup would fall outside the new hours.",
        input: {
          ...STORE_ID,
          open: HALF_HOUR.optional().describe("Usual opening time. 00:00 to 00:00 is all day."),
          close: HALF_HOUR.optional().describe("Usual closing time."),
          closed_weekdays: z
            .array(WEEKDAY)
            .optional()
            .describe("All weekdays the shop is always closed (replaces the list)."),
          weekday_hours: z
            .array(z.strictObject({ weekday: WEEKDAY, open: HALF_HOUR, close: HALF_HOUR }))
            .optional()
            .describe("All weekdays with hours other than the usual ones (replaces the list)."),
          dates: z
            .array(
              z.strictObject({
                date: YMD,
                day: z
                  .enum(["closed", "open", "usual"])
                  .describe("usual removes what was set for that date."),
                open: HALF_HOUR.optional().describe("Needed when day is open."),
                close: HALF_HOUR.optional().describe("Needed when day is open."),
              }),
            )
            .max(100)
            .optional()
            .describe("Single dates to change. Other dates stay as they are."),
        },
        effect: AI_EFFECT.CHANGE,
        run: async (input, user) => {
          const before = await this.load(user, input.store_id);
          const saved = before.businessCalendar;
          const overrides = new Map(saved.dayOverrides.map((day) => [day.date, day]));
          for (const { date, day, open, close } of input.dates ?? []) {
            overrides.delete(date);
            if (day !== "usual") {
              overrides.set(date, {
                date,
                isOpen: day === "open",
                openTime: day === "open" ? open : undefined,
                closeTime: day === "open" ? close : undefined,
              });
            }
          }
          const dto = await toDto(StoreBusinessCalendarDto, {
            standardOpenTime: input.open ?? saved.standardOpenTime,
            standardCloseTime: input.close ?? saved.standardCloseTime,
            weeklyClosedWeekdays:
              input.closed_weekdays?.map((day) => WEEKDAYS.indexOf(day)) ??
              saved.weeklyClosedWeekdays,
            weekdayHours:
              input.weekday_hours?.map(({ weekday, open, close }) => ({
                weekday: WEEKDAYS.indexOf(weekday),
                openTime: open,
                closeTime: close,
              })) ?? saved.weekdayHours,
            dayOverrides: [...overrides.values()],
          });
          await this.stores.updateBusinessCalendarForSeller(before.id, dto, user);
          return this.changed(before, user);
        },
      }),
    ];
  }

  private async load(user: JwtVerifiedPayload, storeId?: string): Promise<StoreResponseDto> {
    const { id } = await this.shop.pick(user, storeId);
    return (await this.stores.getStoreByIdForSeller(id, user)) as StoreResponseDto;
  }

  private async changed(before: StoreResponseDto, user: JwtVerifiedPayload): Promise<string> {
    const now = await this.load(user, before.id);
    return lines("고쳤어요.", changedLines(this.describe(before), this.describe(now)));
  }

  private describe(store: StoreResponseDto): string {
    const { businessCalendar: calendar } = store;
    const today = getSeoulTodayYmd();
    return lines(
      `## ${store.name} (${store.id})`,
      store.isDemo &&
        `- 둘러보기용 예시 가게라 손님에게 보이지 않아요. 진짜 가게 만들기: ${this.shop.url("/store/create")}`,
      `- 소개: ${store.description || "없음"}`,
      `- 채팅 문의: ${store.chatInquiryVisible ? "받음" : "받지 않음"}`,
      `- 전화: ${contactText(store.phoneNumber, store.phoneVisible)}`,
      `- 카카오톡 채널: ${contactText(store.kakaoChannelId, store.kakaoChannelVisible)}`,
      `- 인스타그램: ${contactText(store.instagramId, store.instagramVisible)}`,
      `- 주소: ${store.roadAddress || store.address} ${store.detailAddress ?? ""}`.trimEnd(),
      `- 영업시간: ${hoursText(calendar.standardOpenTime, calendar.standardCloseTime)}`,
      ...(calendar.weekdayHours ?? []).map(
        (day) => `- ${WEEKDAYS[day.weekday]}요일만: ${hoursText(day.openTime, day.closeTime)}`,
      ),
      `- 쉬는 요일: ${calendar.weeklyClosedWeekdays.map((day) => WEEKDAYS[day]).join(", ") || "없음"}`,
      ...calendar.dayOverrides
        .filter((day) => day.date >= today)
        .map(
          (day) =>
            `- ${dayText(day.date)}만: ${day.isOpen ? hoursText(day.openTime!, day.closeTime!) : "쉼"}`,
        ),
      "- 환불 규정",
      refundPolicyText(store.refundCancellationPolicy),
      `- 모든 상품에 보이는 안내: ${store.productGuide || "없음"}`,
      `- 정산 계좌: ${store.bankAccountNumber ? "등록함" : "없음(가게 고치는 화면에서 넣어야 예약을 받을 수 있어요)"}`,
      `- 가게 고치는 화면: ${this.shop.url(`/stores/${store.id}/edit`)}`,
      !store.isDemo && `- 손님 화면: ${this.shop.customerUrl(`/store/${store.id}`)}`,
    );
  }
}

const contactText = (value: string | null | undefined, visible: boolean) =>
  value ? `${value} (${visible ? "손님에게 보임" : "손님에게 안 보임"})` : "없음";

const hoursText = (open: string, close: string) =>
  isStoreBusinessFullDayWindow(open, close) ? "하루 종일" : `${open}~${close}`;
