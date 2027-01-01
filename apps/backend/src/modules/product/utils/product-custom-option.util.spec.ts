import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import {
  CustomOptionType,
  EnableStatus,
} from "@apps/backend/modules/product/constants/product.constants";
import { CustomOptionDto } from "@apps/backend/modules/product/dto/product-create.dto";

import {
  canonicalJson,
  choicePriceForSize,
  deriveLegacyOptionFields,
  normalizeCustomOptionsForSave,
  parseCustomOptions,
  toVisibleCustomOptions,
} from "./product-custom-option.util";

const selectOption = (overrides: Partial<CustomOptionDto> = {}): CustomOptionDto => ({
  type: CustomOptionType.SINGLE_SELECT,
  name: "초 추가",
  required: false,
  visible: EnableStatus.ENABLE,
  choices: [
    { label: "없음", price: 0, visible: EnableStatus.ENABLE },
    { label: "큰초", price: 1000, visible: EnableStatus.ENABLE },
  ],
  ...overrides,
});

describe("normalizeCustomOptionsForSave", () => {
  it("새 옵션·옵션값에 ID를 발급하고, 기존 ID는 유지한다", () => {
    const [created] = normalizeCustomOptionsForSave([selectOption()], []);
    expect(created.id).toMatch(/^opt_[0-9a-f]{12}$/);
    expect(created.choices?.every((choice) => /^choice_[0-9a-f]{12}$/.test(choice.id))).toBe(true);

    const [updated] = normalizeCustomOptionsForSave(
      [
        selectOption({
          id: created.id,
          name: "초",
          choices: [
            {
              id: created.choices![1].id,
              label: "큰초",
              price: 1500,
              visible: EnableStatus.ENABLE,
            },
            { id: "choice_unknown", label: "숫자초", price: 0, visible: EnableStatus.ENABLE },
          ],
        }),
      ],
      [created],
    );
    expect(updated.id).toBe(created.id);
    expect(updated.choices![0].id).toBe(created.choices![1].id);
    // 기존에 없던 ID는 새로 발급
    expect(updated.choices![1].id).not.toBe("choice_unknown");
  });

  it("형식과 무관한 필드는 저장하지 않는다", () => {
    const [text] = normalizeCustomOptionsForSave(
      [
        {
          type: CustomOptionType.TEXT,
          name: "레터링 문구",
          required: true,
          visible: EnableStatus.ENABLE,
          maxLength: 10,
          maxCount: 3,
          choices: [{ label: "x", price: 100, visible: EnableStatus.ENABLE }],
        },
      ],
      [],
    );
    expect(text).toEqual({
      id: text.id,
      type: CustomOptionType.TEXT,
      name: "레터링 문구",
      required: true,
      visible: EnableStatus.ENABLE,
      maxLength: 10,
    });
  });

  it.each([
    ["옵션명 중복", [selectOption(), selectOption()]],
    ["사이즈·맛과 같은 이름", [selectOption({ name: "사이즈" })]],
    ["옵션값 없음", [selectOption({ choices: [] })]],
    [
      "옵션값 이름 중복",
      [
        selectOption({
          choices: [
            { label: "큰초", price: 0, visible: EnableStatus.ENABLE },
            { label: "큰초", price: 0, visible: EnableStatus.ENABLE },
          ],
        }),
      ],
    ],
    [
      "필수인데 노출 옵션값 없음 (아무도 주문 못 함)",
      [
        selectOption({
          required: true,
          choices: [{ label: "큰초", price: 0, visible: EnableStatus.DISABLE }],
        }),
      ],
    ],
    [
      "최대 선택 개수가 옵션값보다 많음",
      [selectOption({ type: CustomOptionType.MULTI_SELECT, maxSelect: 3 })],
    ],
    [
      "직접입력형 최대 글자 수 없음",
      [{ type: CustomOptionType.TEXT, name: "문구", required: true, visible: EnableStatus.ENABLE }],
    ],
    [
      "사진첨부형 2개",
      [
        {
          type: CustomOptionType.IMAGE,
          name: "사진1",
          required: false,
          visible: EnableStatus.ENABLE,
          maxCount: 1,
        },
        {
          type: CustomOptionType.IMAGE,
          name: "사진2",
          required: false,
          visible: EnableStatus.ENABLE,
          maxCount: 1,
        },
      ],
    ],
  ] as [string, CustomOptionDto[]][])("%s이면 거절한다", (_label, input) => {
    expect(() => normalizeCustomOptionsForSave(input, [])).toThrow(BadRequestException);
  });

  it("숨김 처리한 필수 옵션은 노출 옵션값이 없어도 저장할 수 있다", () => {
    expect(() =>
      normalizeCustomOptionsForSave(
        [
          selectOption({
            required: true,
            visible: EnableStatus.DISABLE,
            choices: [{ label: "큰초", price: 0, visible: EnableStatus.DISABLE }],
          }),
        ],
        [],
      ),
    ).not.toThrow();
  });
});

describe("toVisibleCustomOptions", () => {
  it("숨김 옵션과 숨김 옵션값을 제거한다", () => {
    const options = normalizeCustomOptionsForSave(
      [
        selectOption({
          choices: [
            { label: "없음", price: 0, visible: EnableStatus.ENABLE },
            { label: "큰초", price: 1000, visible: EnableStatus.DISABLE },
          ],
        }),
        selectOption({ name: "포장", visible: EnableStatus.DISABLE }),
      ],
      [],
    );
    const visible = toVisibleCustomOptions(options);
    expect(visible).toHaveLength(1);
    expect(visible[0].choices?.map((choice) => choice.label)).toEqual(["없음"]);
  });
});

describe("deriveLegacyOptionFields", () => {
  it("노출 중인 직접입력형·사진첨부형으로 레거시 값을 계산한다", () => {
    const options = normalizeCustomOptionsForSave(
      [
        {
          type: CustomOptionType.TEXT,
          name: "레터링 문구",
          required: true,
          visible: EnableStatus.ENABLE,
          maxLength: 12,
        },
        {
          type: CustomOptionType.IMAGE,
          name: "참고사진",
          required: false,
          visible: EnableStatus.DISABLE,
          maxCount: 3,
        },
      ],
      [],
    );
    expect(deriveLegacyOptionFields(options)).toEqual({
      letteringVisible: EnableStatus.ENABLE,
      letteringMaxLength: 12,
      imageUploadEnabled: EnableStatus.DISABLE,
    });
  });
});

describe("canonicalJson", () => {
  it("키 순서가 달라도 같은 값이면 같은 문자열을 만든다", () => {
    expect(canonicalJson([{ b: 1, a: { d: 2, c: 3 } }])).toBe(
      canonicalJson([{ a: { c: 3, d: 2 }, b: 1 }]),
    );
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: 2 }));
  });
});

describe("사이즈마다 다른 추가금", () => {
  const sizes = [
    { id: "s1", displayName: "1호" },
    { id: "s2", displayName: "2호" },
    { id: "s3", displayName: "3호", topDisplayName: "1호" },
  ];
  const filling = (sizePrices: { sizeId: string; price: number }[], price = 0) =>
    selectOption({
      name: "필링",
      choices: [{ label: "딸기", price, visible: EnableStatus.ENABLE, sizePrices }],
    });
  const save = (option: CustomOptionDto, list = sizes) =>
    normalizeCustomOptionsForSave([option], [], list)[0].choices![0];

  it("사이즈마다 다르면 그대로 남기고, price에는 가장 낮은 금액을 적는다", () => {
    const choice = save(
      filling([
        { sizeId: "s1", price: 5000 },
        { sizeId: "s2", price: 7000 },
        { sizeId: "s3", price: 10000 },
      ]),
    );
    expect(choice.price).toBe(5000);
    expect(choice.sizePrices).toHaveLength(3);
    expect(choicePriceForSize(choice, "s2")).toBe(7000);
    expect(choicePriceForSize(choice, "s3")).toBe(10000);
  });

  it("모두 같으면 금액 하나로 줄인다", () => {
    const choice = save(
      filling(
        sizes.map(({ id }) => ({ sizeId: id, price: 3000 })),
        99,
      ),
    );
    expect(choice.price).toBe(3000);
    expect(choice).not.toHaveProperty("sizePrices");
  });

  it("지운 사이즈의 금액은 버린다. 남은 사이즈가 하나면 금액 하나가 된다", () => {
    const choice = save(
      filling([
        { sizeId: "s1", price: 5000 },
        { sizeId: "s_deleted", price: 1000 },
      ]),
      [sizes[0]],
    );
    expect(choice.price).toBe(5000);
    expect(choice).not.toHaveProperty("sizePrices");
  });

  it("금액이 빠진 사이즈가 있으면 막는다(조용히 낮은 금액으로 팔리지 않게)", () => {
    expect(() => save(filling([{ sizeId: "s1", price: 5000 }]), sizes.slice(0, 2))).toThrow(
      "'딸기'의 '2호' 추가금을 입력해주세요",
    );
    expect(() =>
      save(
        filling([
          { sizeId: "s1", price: 5000 },
          { sizeId: "s2", price: 7000 },
        ]),
      ),
    ).toThrow("'딸기'의 '2단 (아래 3호 + 위 1호)' 추가금을 입력해주세요");
  });

  it("보내지 않으면 지금처럼 추가금 하나", () => {
    const choice = save(filling([], 2000));
    expect(choice.price).toBe(2000);
    expect(choicePriceForSize(choice, "s1")).toBe(2000);
    expect(choicePriceForSize(choice, null)).toBe(2000);
  });

  it("DB의 형식이 깨진 사이즈별 금액은 버리고 price로 셈한다", () => {
    const [option] = parseCustomOptions([
      {
        id: "opt_1",
        type: CustomOptionType.SINGLE_SELECT,
        name: "필링",
        required: false,
        visible: EnableStatus.ENABLE,
        choices: [
          {
            id: "c1",
            label: "딸기",
            price: 1000,
            visible: EnableStatus.ENABLE,
            sizePrices: [{ sizeId: "s1", price: "9" }, null],
          },
        ],
      },
    ]);
    expect(option.choices![0]).not.toHaveProperty("sizePrices");
    expect(choicePriceForSize(option.choices![0], "s1")).toBe(1000);
  });
});
