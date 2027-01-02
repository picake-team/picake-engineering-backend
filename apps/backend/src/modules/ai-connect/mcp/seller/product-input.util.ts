import { randomUUID } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import {
  CakeSizeDisplayName,
  CUSTOM_OPTION_LIMITS,
  CustomOptionType,
  EnableStatus,
} from "@apps/backend/modules/product/constants/product.constants";
import type {
  CreateCakeSizeOptionDto,
  CustomOptionDto,
} from "@apps/backend/modules/product/dto/product-create.dto";
import { sizeOptionLabel } from "@apps/backend/modules/product/utils/product-size-option.util";

/** 지름을 안 적었을 때 넣는 흔한 값(cm). 사장님 상품 화면이 먼저 넣어 두는 값(web-seller `cake-size.util`)과 같게 */
const USUAL_DIAMETER_CM: Record<CakeSizeDisplayName, number> = {
  [CakeSizeDisplayName.DOSIRAK]: 10,
  [CakeSizeDisplayName.MINI]: 12,
  [CakeSizeDisplayName.SIZE_1]: 15,
  [CakeSizeDisplayName.SIZE_2]: 18,
  [CakeSizeDisplayName.SIZE_3]: 21,
};

/**
 * AI가 적은 크기·고르기 항목을 저장하는 꼴로 바꾼다. AI는 사람처럼 이름과 "그 크기의 값"만 적고,
 * 번호(id)와 "가장 싼 크기에 더하는 값" 셈은 여기서 한다. 이름이 같으면 저장된 번호를 그대로 쓴다
 */
export const SIZE_INPUT = z.strictObject({
  size: z.enum(CakeSizeDisplayName).describe("Cake size. For a two-tier cake, the bottom tier."),
  top_size: z
    .enum(CakeSizeDisplayName)
    .optional()
    .describe("Only for a two-tier cake: the top tier. Not 도시락, not larger than size."),
  price: z
    .number()
    .int()
    .positive()
    .describe("Full price in won of the cake in this size (not an extra charge)."),
  diameter_cm: z
    .number()
    .positive()
    .optional()
    .describe(
      "Not for a two-tier cake. If left out, the saved or usual one is used (1호 15, 2호 18); tell the owner which, so they can correct it.",
    ),
  min_people: z.number().int().positive().optional().describe("How many people it serves, from."),
  max_people: z.number().int().positive().optional().describe("How many people it serves, to."),
  note: z.string().max(100).optional(),
  hidden: z.boolean().optional().describe("true hides this size from customers."),
});
export type SizeInput = z.output<typeof SIZE_INPUT>;

const KINDS = {
  choose_one: CustomOptionType.SINGLE_SELECT,
  choose_many: CustomOptionType.MULTI_SELECT,
  text: CustomOptionType.TEXT,
  photo: CustomOptionType.IMAGE,
} as const;

export const OPTION_INPUT = z.strictObject({
  name: z
    .string()
    .describe('What the customer picks or writes, e.g. "맛", "레터링 문구". Never "사이즈".'),
  kind: z
    .enum(["choose_one", "choose_many", "text", "photo"])
    .describe("choose_one/choose_many need choices. Only one photo item per product."),
  required: z.boolean(),
  choices: z
    .array(
      z.strictObject({
        label: z.string(),
        extra_price: z.number().int().min(0).optional().describe("Extra charge in won. Default 0."),
        extra_price_by_size: z
          .array(z.strictObject({ size: z.string(), extra_price: z.number().int().min(0) }))
          .optional()
          .describe(
            'Only when the extra charge differs by size. Cover every size, named as get_product shows it, e.g. "1호".',
          ),
        hidden: z.boolean().optional(),
      }),
    )
    .optional(),
  max_choices: z.number().int().positive().optional().describe("For choose_many."),
  max_length: z
    .number()
    .int()
    .positive()
    .max(CUSTOM_OPTION_LIMITS.MAX_TEXT_LENGTH)
    .optional()
    .describe("For text: longest text a customer may write."),
  placeholder: z.string().optional().describe("For text: example shown in the empty field."),
  max_photos: z.number().int().positive().max(CUSTOM_OPTION_LIMITS.MAX_IMAGE_COUNT).optional(),
  hidden: z.boolean().optional(),
});
export type OptionInput = z.output<typeof OPTION_INPUT>;

const visibility = (hidden?: boolean) => (hidden ? EnableStatus.DISABLE : EnableStatus.ENABLE);

/** 판매가는 손님에게 보이는 가장 싼 크기의 값이고, 크기마다 그보다 더 받는 값을 적는다 */
export function toSizeOptions(
  input: readonly SizeInput[],
  saved: readonly Pick<
    CreateCakeSizeOptionDto,
    "id" | "displayName" | "topDisplayName" | "lengthCm"
  >[] = [],
): { salePrice: number; cakeSizeOptions: (CreateCakeSizeOptionDto & { id: string })[] } {
  const shown = input.filter((size) => !size.hidden);
  const salePrice = Math.min(...(shown.length > 0 ? shown : input).map((size) => size.price));
  const used = new Set<string>();
  const cakeSizeOptions = input.map((size) => {
    const name = sizeOptionLabel({ displayName: size.size, topDisplayName: size.top_size });
    if (used.has(name)) throw new BadRequestException(`같은 크기(${name})가 두 번 있어요.`);
    used.add(name);
    const before = saved.find((s) => sizeOptionLabel(s) === name);
    return {
      id: before?.id ?? `size_${randomUUID().slice(0, 8)}`,
      visible: visibility(size.hidden),
      displayName: size.size,
      topDisplayName: size.top_size,
      lengthCm: size.top_size
        ? 0
        : (size.diameter_cm ?? before?.lengthCm ?? USUAL_DIAMETER_CM[size.size]),
      price: Math.max(0, size.price - salePrice),
      description: size.note,
      minPeople: size.min_people,
      maxPeople: size.max_people,
    };
  });
  return { salePrice, cakeSizeOptions };
}

export function toCustomOptions(
  input: readonly OptionInput[],
  sizes: readonly Pick<CreateCakeSizeOptionDto, "id" | "displayName" | "topDisplayName">[],
  saved: readonly CustomOptionDto[] = [],
): CustomOptionDto[] {
  const sizeIdOf = (name: string) => {
    const id = sizes.find((size) => sizeOptionLabel(size) === name)?.id;
    if (!id) throw new BadRequestException(`'${name}' 크기가 이 상품에 없어요.`);
    return id;
  };
  return input.map((option) => {
    const type = KINDS[option.kind];
    const before = saved.find((s) => s.name === option.name.trim() && s.type === type);
    return {
      id: before?.id,
      type,
      name: option.name,
      required: option.required,
      visible: visibility(option.hidden),
      choices: option.choices?.map((choice) => ({
        id: before?.choices?.find((c) => c.label === choice.label.trim())?.id,
        label: choice.label,
        price: choice.extra_price ?? 0,
        sizePrices: choice.extra_price_by_size?.map(({ size, extra_price }) => ({
          sizeId: sizeIdOf(size),
          price: extra_price,
        })),
        visible: visibility(choice.hidden),
      })),
      maxSelect: option.max_choices,
      maxLength:
        type === CustomOptionType.TEXT
          ? (option.max_length ?? CUSTOM_OPTION_LIMITS.MAX_TEXT_LENGTH)
          : undefined,
      placeholder: option.placeholder,
      maxCount:
        type === CustomOptionType.IMAGE
          ? (option.max_photos ?? CUSTOM_OPTION_LIMITS.MAX_IMAGE_COUNT)
          : undefined,
    };
  });
}
