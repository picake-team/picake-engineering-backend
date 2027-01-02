import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  ORDER_ERROR_MESSAGES,
  OrderStatus,
} from "@apps/backend/modules/order/constants/order.constants";
import type { OrderAutomationService } from "@apps/backend/modules/order/services/order-automation.service";
import type { OrderLifecycleHookService } from "@apps/backend/modules/order/services/order-lifecycle-hook.service";
import { OrderSellerActionService } from "@apps/backend/modules/order/services/order-seller-action.service";
import { OrderUserReservationEditService } from "@apps/backend/modules/order/services/order-user-reservation-edit.service";
import { EnableStatus } from "@apps/backend/modules/product/constants/product.constants";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

const SIZES = [
  { id: "s1", visible: EnableStatus.ENABLE, displayName: "1호", lengthCm: 15, price: 0 },
  { id: "s2", visible: EnableStatus.ENABLE, displayName: "2호", lengthCm: 18, price: 20000 },
];
const DAY = 86400_000;

/**
 * 사장님이 예약을 확인하며 금액을 더하는 일(기획 F-26)을 실제 DB로 확인합니다.
 * 손님이 낼 금액이 틀리면 안 되므로, 총 금액 = 항목 금액의 합 + 추가 금액이 늘 맞는지 본다.
 */
describe("OrderSellerActionService — 예약 확인과 추가 금액 (integration)", () => {
  const hook = { afterOrderStatusTransition: vi.fn() };
  const automation = { syncOrderLifecycleById: vi.fn() } as unknown as OrderAutomationService;
  let prisma: PrismaService;
  let service: OrderSellerActionService;
  let edit: OrderUserReservationEditService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma = getTestPrisma();
    service = new OrderSellerActionService(
      prisma,
      automation,
      hook as unknown as OrderLifecycleHookService,
    );
    edit = new OrderUserReservationEditService(prisma, automation);
  });

  async function setup(overrides: Parameters<typeof createTestOrder>[2] = {}) {
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id, {
      salePrice: 50000,
      cakeSizeOptions: SIZES,
      optionsVersion: 1,
    });
    const consumer = await createTestConsumer(prisma);
    const order = await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      {
        totalPrice: 50000,
        pickupDate: new Date(Date.now() + 5 * DAY),
        orderItems: {
          create: [
            {
              sizeId: "s1",
              sizeDisplayName: "1호",
              sizeLengthCm: 15,
              sizePrice: 0,
              selectedOptions: [],
              optionsPrice: 0,
              quantity: 1,
              itemPrice: 50000,
            },
          ],
        },
        ...overrides,
      },
    );
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
    const toSize2 = () =>
      edit.updateOrderItem(order.id, item.id, consumer.id, {
        sizeId: "s2",
        quantity: 1,
        options: [],
        totalPrice: 70000,
        productOptionsVersion: 1,
      });
    const confirm = (extra: object = {}) =>
      service.updateOrderStatusForSeller(
        order.id,
        { orderStatus: OrderStatus.PAYMENT_PENDING, ...extra },
        seller.id,
      );
    const read = () =>
      prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { orderItems: true } });
    return { seller, order, toSize2, confirm, read };
  }
  const itemSum = (o: { orderItems: { itemPrice: number; quantity: number }[] }) =>
    o.orderItems.reduce((sum, i) => sum + i.itemPrice * i.quantity, 0);

  it("금액과 내용을 적으면 총 금액에 더하고 입금을 기다린다", async () => {
    const { confirm, read } = await setup();
    await confirm({ extraPrice: 8000, extraPriceReason: "꽃 추가" });
    const saved = await read();
    expect(saved).toMatchObject({
      orderStatus: OrderStatus.PAYMENT_PENDING,
      totalPrice: 58000,
      extraPrice: 8000,
      extraPriceReason: "꽃 추가",
    });
    expect(saved.paymentPendingDeadlineAt).not.toBeNull();
    expect(hook.afterOrderStatusTransition).toHaveBeenCalledTimes(1);
  });

  it("아무것도 적지 않으면 지금과 같다(옛 앱도 그대로)", async () => {
    for (const body of [{}, { extraPrice: 0 }, { extraPrice: 0, extraPriceReason: " " }]) {
      const { confirm, read } = await setup();
      await confirm(body);
      expect(await read()).toMatchObject({
        orderStatus: OrderStatus.PAYMENT_PENDING,
        totalPrice: 50000,
        extraPrice: 0,
        extraPriceReason: null,
      });
    }
  });

  it("두 번 눌러도 한 번만 더한다", async () => {
    const { confirm, read } = await setup();
    const extra = { extraPrice: 8000, extraPriceReason: "꽃 추가" };
    const results = await Promise.allSettled([confirm(extra), confirm(extra), confirm(extra)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await read()).totalPrice).toBe(58000);
    await expect(confirm(extra)).rejects.toThrow(ORDER_ERROR_MESSAGES.SAME_STATUS);
    expect((await read()).totalPrice).toBe(58000);
    expect(hook.afterOrderStatusTransition).toHaveBeenCalledTimes(1);
  });

  it("금액만 있거나 내용만 있으면 막고 아무것도 바꾸지 않는다", async () => {
    const { confirm, read } = await setup();
    for (const body of [
      { extraPrice: 8000 },
      { extraPrice: 8000, extraPriceReason: "  " },
      { extraPriceReason: "꽃 추가" },
    ]) {
      await expect(confirm(body)).rejects.toThrow(ORDER_ERROR_MESSAGES.EXTRA_PRICE_REASON_REQUIRED);
    }
    expect(await read()).toMatchObject({
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      totalPrice: 50000,
    });
  });

  it("예약 확인이 아닌 처리에는 금액을 더할 수 없다", async () => {
    const { order, seller, read } = await setup({ orderStatus: OrderStatus.PAYMENT_COMPLETED });
    await expect(
      service.updateOrderStatusForSeller(
        order.id,
        { orderStatus: OrderStatus.CONFIRMED, extraPrice: 8000, extraPriceReason: "꽃 추가" },
        seller.id,
      ),
    ).rejects.toThrow(ORDER_ERROR_MESSAGES.EXTRA_PRICE_ONLY_ON_CONFIRM);
    expect(await read()).toMatchObject({
      orderStatus: OrderStatus.PAYMENT_COMPLETED,
      totalPrice: 50000,
    });
  });

  it("사장님이 본 뒤 손님이 사이즈를 바꿨으면 막고, 다시 보고 누르면 바뀐 금액에 더한다", async () => {
    const { confirm, toSize2, read } = await setup();
    const extra = { extraPrice: 8000, extraPriceReason: "꽃 추가" };
    const seen = (await read()).updatedAt.toISOString(); // 화면이 받은 모양(JSON) 그대로
    await toSize2();
    await expect(confirm({ ...extra, expectedUpdatedAt: seen })).rejects.toThrow(
      ORDER_ERROR_MESSAGES.RESERVATION_CHANGED,
    );
    expect(await read()).toMatchObject({
      orderStatus: OrderStatus.RESERVATION_REQUESTED,
      totalPrice: 70000,
      extraPrice: 0,
    });
    const again = (await read()).updatedAt.toISOString();
    await confirm({ ...extra, expectedUpdatedAt: again });
    const saved = await read();
    expect(saved.totalPrice).toBe(78000);
    expect(saved.totalPrice).toBe(itemSum(saved) + saved.extraPrice);
  });

  it("손님이 바꾸는 것과 사장님이 확인하는 것이 겹쳐도 총 금액은 늘 항목 합 + 추가 금액이다", async () => {
    for (let i = 0; i < 12; i += 1) {
      const { confirm, toSize2, read } = await setup();
      const [changed, confirmed] = await Promise.allSettled([
        toSize2(),
        confirm({ extraPrice: 8000, extraPriceReason: "꽃 추가" }),
      ]);
      const saved = await read();
      expect(saved.totalPrice, `${i}번째`).toBe(itemSum(saved) + saved.extraPrice);
      // 손님이 먼저 바꿨으면 사장님 쪽이 막혔거나 바뀐 금액에 더해졌고, 사장님이 먼저면 손님 쪽이 막힌다
      if (confirmed.status === "fulfilled") {
        expect(saved.orderStatus).toBe(OrderStatus.PAYMENT_PENDING);
        expect(saved.extraPrice).toBe(8000);
      } else {
        expect(saved.orderStatus).toBe(OrderStatus.RESERVATION_REQUESTED);
        expect(saved.extraPrice).toBe(0);
        expect(confirmed.reason.message).toBe(ORDER_ERROR_MESSAGES.RESERVATION_CHANGED);
      }
      expect(itemSum(saved)).toBe(changed.status === "fulfilled" ? 70000 : 50000);
    }
  });

  it("확인한 뒤에는 손님이 옵션을 바꿀 수 없어 더한 금액이 지워지지 않는다", async () => {
    const { confirm, toSize2, read } = await setup();
    await confirm({ extraPrice: 8000, extraPriceReason: "꽃 추가" });
    await expect(toSize2()).rejects.toThrow(ORDER_ERROR_MESSAGES.INVALID_USER_ORDER_ACTION);
    expect((await read()).totalPrice).toBe(58000);
  });
});
