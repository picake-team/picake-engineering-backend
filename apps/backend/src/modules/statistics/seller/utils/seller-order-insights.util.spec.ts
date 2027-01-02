import { describe, expect, it } from "vitest";

import {
  buildPickStats,
  countLeadDays,
  listProductPicks,
} from "@apps/backend/modules/statistics/seller/utils/seller-order-insights.util";

const size = (displayName: string, extra: Record<string, unknown> = {}) => ({
  id: `size-${displayName}`,
  visible: "ENABLE",
  displayName,
  price: 0,
  ...extra,
});

const option = (name: string, labels: string[], extra: Record<string, unknown> = {}) => ({
  id: `opt-${name}`,
  type: "SINGLE_SELECT",
  name,
  required: false,
  visible: "ENABLE",
  choices: labels.map((label) => ({
    id: `choice-${name}-${label}`,
    label,
    price: 0,
    visible: "ENABLE",
  })),
  ...extra,
});

const order = (sizeDisplayName: string | null, picks: [name: string, label: string][] = []) => ({
  orderItems: [
    {
      sizeDisplayName,
      selectedOptions: picks.map(([name, label]) => ({
        optionId: `opt-${name}`,
        type: "SINGLE_SELECT",
        name,
        choices: [{ id: "c", label, price: 0 }],
        price: 0,
      })),
    },
  ],
});

describe("listProductPicks", () => {
  it("보이게 둔 크기와 고르는 옵션값만 상품에 적은 순서로 모은다(같은 것은 한 번)", () => {
    const catalog = listProductPicks([
      {
        cakeSizeOptions: [size("미니"), size("1호"), size("3호", { visible: "DISABLE" })],
        customOptions: [
          option("맛", ["초코", "바닐라"]),
          option("문구", [], { type: "TEXT" }),
          option("숨긴 옵션", ["금박"], { visible: "DISABLE" }),
        ],
      },
      {
        cakeSizeOptions: [size("1호"), size("2호", { topDisplayName: "미니" })],
        customOptions: [option("맛", ["초코"])],
      },
    ]);
    expect(catalog).toEqual({
      sizes: ["미니", "1호", "2단 (아래 2호 + 위 미니)"],
      options: [
        { name: "맛", label: "초코" },
        { name: "맛", label: "바닐라" },
      ],
    });
  });

  it("깨진 값은 버린다", () => {
    expect(listProductPicks([{ cakeSizeOptions: null, customOptions: "x" }])).toEqual({
      sizes: [],
      options: [],
    });
  });
});

describe("buildPickStats", () => {
  const catalog = {
    sizes: ["미니", "1호", "2호"],
    options: [
      { name: "맛", label: "초코" },
      { name: "맛", label: "바닐라" },
    ],
  };

  it("많은 순으로, 아직 아무도 고르지 않은 것은 0으로 넣는다", () => {
    const stats = buildPickStats(
      [order("1호", [["맛", "바닐라"]]), order("1호"), order("2호", [["맛", "바닐라"]])],
      catalog,
    );
    expect(stats.sizes).toEqual([
      { label: "1호", orders: 2 },
      { label: "2호", orders: 1 },
      { label: "미니", orders: 0 },
    ]);
    expect(stats.options).toEqual([
      { label: "바닐라", orders: 2 },
      { label: "초코", orders: 0 },
    ]);
  });

  it("지금은 없는 크기·옵션도 주문에 남아 있으면 센다", () => {
    const stats = buildPickStats([order("도시락", [["초", "숫자초"]])], catalog);
    expect(stats.sizes[0]).toEqual({ label: "도시락", orders: 1 });
    expect(stats.options[0]).toEqual({ label: "숫자초", orders: 1 });
  });

  it("한 주문에서 같은 것을 두 개 골라도 한 건이고, 글·사진 옵션은 세지 않는다", () => {
    const twice = {
      orderItems: [
        ...order("1호", [["맛", "초코"]]).orderItems,
        {
          sizeDisplayName: "1호",
          selectedOptions: [
            { type: "SINGLE_SELECT", name: "맛", choices: [{ label: "초코" }] },
            { type: "TEXT", name: "문구", text: "생일 축하해" },
            null,
          ],
        },
      ],
    };
    const stats = buildPickStats([twice], catalog);
    expect(stats.sizes[0]).toEqual({ label: "1호", orders: 1 });
    expect(stats.options).toEqual([
      { label: "초코", orders: 1 },
      { label: "바닐라", orders: 0 },
    ]);
  });

  it("다른 옵션의 값 이름이 같으면 어느 옵션인지 붙이고 따로 센다", () => {
    const stats = buildPickStats(
      [
        order(null, [["초", "없음"]]),
        order(null, [["초", "없음"]]),
        order(null, [["토퍼", "없음"]]),
      ],
      { sizes: [], options: [] },
    );
    expect(stats.sizes).toEqual([]);
    expect(stats.options).toEqual([
      { label: "없음 (초)", orders: 2 },
      { label: "없음 (토퍼)", orders: 1 },
    ]);
  });

  it("다섯 줄까지만 보인다", () => {
    const stats = buildPickStats([], {
      sizes: ["1", "2", "3", "4", "5", "6"],
      options: [],
    });
    expect(stats.sizes).toHaveLength(5);
  });
});

describe("countLeadDays", () => {
  const at = (kst: string) => new Date(`${kst}+09:00`);

  it("한국 날짜 차이로 당일·1~6일·7일 이상에 나눈다", () => {
    expect(
      countLeadDays([
        // 같은 날 밤늦게 예약해 그날 픽업
        { createdAt: at("2027-01-05T00:10"), pickupDate: at("2027-01-05T18:00") },
        // 몇 시간 뒤지만 날짜가 바뀌면 하루 전
        { createdAt: at("2027-01-05T23:50"), pickupDate: at("2027-01-06T10:00") },
        { createdAt: at("2027-01-01T12:00"), pickupDate: at("2027-01-07T12:00") },
        { createdAt: at("2027-01-01T12:00"), pickupDate: at("2027-01-08T12:00") },
        { createdAt: at("2027-01-01T12:00"), pickupDate: at("2027-03-01T12:00") },
        { createdAt: at("2027-01-01T12:00"), pickupDate: null },
      ]),
    ).toEqual([1, 1, 0, 0, 0, 0, 1, 2]);
  });
});
