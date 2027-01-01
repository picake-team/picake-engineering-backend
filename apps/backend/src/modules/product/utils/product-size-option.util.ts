import { BadRequestException } from "@nestjs/common";
import {
  CakeSizeDisplayName,
  EnableStatus,
  PRODUCT_ERROR_MESSAGES,
  TIER_CAKE_SIZES,
} from "@apps/backend/modules/product/constants/product.constants";
import type { CreateCakeSizeOptionDto } from "@apps/backend/modules/product/dto/product-create.dto";

/** DB(products.cake_size_options)에 저장되는 사이즈 */
export type StoredSizeOption = {
  id: string;
  visible: EnableStatus;
  /** 사이즈. 2단이면 아래 케이크 */
  displayName: CakeSizeDisplayName;
  /** 2단이면 위 케이크 사이즈. 없으면 1단 */
  topDisplayName?: CakeSizeDisplayName;
  lengthCm: number;
  price: number;
  description?: string;
  /** 몇 명이 먹는지(사장님이 적은 값). 둘은 늘 같이 있다 */
  minPeople?: number;
  maxPeople?: number;
};

/**
 * 손님·사장님에게 보이는 사이즈 이름. 2단이면 "2단 (아래 1호 + 위 1호)".
 * 주문에는 이 이름을 그대로 남기므로(order_items.size_display_name) 주문서·알림·후기에도 2단으로 보인다.
 * 웹 두 곳(web-user·web-seller의 cake-size.util)과 글자까지 같아야 한다.
 */
export function sizeOptionLabel(size: {
  displayName: string;
  topDisplayName?: string | null;
}): string {
  return size.topDisplayName
    ? `2단 (아래 ${size.displayName} + 위 ${size.topDisplayName})`
    : size.displayName;
}

/** DB에서 읽은 사이즈(주문 금액을 셈할 때 쓰는 칸만) */
export type ParsedSizeOption = {
  id: string;
  visible: EnableStatus;
  displayName: string;
  topDisplayName?: string;
  lengthCm?: number;
  description?: string;
  price: number;
};

/** DB Json → 사이즈 목록 (형식이 깨진 항목은 버림) */
export function parseSizeOptions(options: unknown): ParsedSizeOption[] {
  if (!Array.isArray(options)) {
    return [];
  }

  return options
    .map((option) => {
      if (!option || typeof option !== "object") {
        return null;
      }

      const candidate = option as Record<string, unknown>;
      if (
        typeof candidate.id !== "string" ||
        typeof candidate.visible !== "string" ||
        typeof candidate.displayName !== "string" ||
        typeof candidate.price !== "number"
      ) {
        return null;
      }

      const parsed: ParsedSizeOption = {
        id: candidate.id,
        visible: candidate.visible as EnableStatus,
        displayName: candidate.displayName,
        price: candidate.price,
      };
      if (typeof candidate.topDisplayName === "string") {
        parsed.topDisplayName = candidate.topDisplayName;
      }
      if (typeof candidate.lengthCm === "number") {
        parsed.lengthCm = candidate.lengthCm;
      }
      if (typeof candidate.description === "string") {
        parsed.description = candidate.description;
      }
      return parsed;
    })
    .filter((option): option is ParsedSizeOption => option !== null);
}

function generateSizeOptionId(): string {
  return `size_${Math.random().toString(36).substring(2, 10)}`;
}

function tierFields(option: CreateCakeSizeOptionDto): Pick<StoredSizeOption, "topDisplayName"> {
  const { displayName, topDisplayName } = option;
  if (!topDisplayName) return {};
  const bottom = TIER_CAKE_SIZES.indexOf(displayName);
  const top = TIER_CAKE_SIZES.indexOf(topDisplayName);
  if (bottom < 0 || top < 0) throw new BadRequestException(PRODUCT_ERROR_MESSAGES.TIER_SIZE_ONLY);
  if (top > bottom) throw new BadRequestException(PRODUCT_ERROR_MESSAGES.TIER_TOP_TOO_BIG);
  return { topDisplayName };
}

/** 한 칸만 적으면 그 수로 맞추고("4명"), 거꾸로 적으면 작은 쪽부터 저장한다 */
function peopleFields(
  option: CreateCakeSizeOptionDto,
): Pick<StoredSizeOption, "minPeople" | "maxPeople"> {
  const counts = [option.minPeople, option.maxPeople].filter(
    (count): count is number => typeof count === "number",
  );
  if (counts.length === 0) return {};
  return { minPeople: Math.min(...counts), maxPeople: Math.max(...counts) };
}

/**
 * 판매자가 보낸 사이즈 목록을 저장 형태로 바꾼다(보낸 목록이 전부 — 안 보낸 칸은 없어진다).
 * 화면이 새 사이즈에 미리 붙인 id도 그대로 쓴다 — 사이즈마다 다른 추가금(sizePrices)이 그 id를 가리킨다.
 * id가 없거나 같은 id가 두 번 오면 새로 만든다
 */
export function normalizeSizeOptionsForSave(input: CreateCakeSizeOptionDto[]): StoredSizeOption[] {
  const usedIds = new Set<string>();
  return input.map((option) => {
    const id = option.id && !usedIds.has(option.id) ? option.id : generateSizeOptionId();
    usedIds.add(id);
    return {
      id,
      visible: option.visible,
      displayName: option.displayName,
      ...tierFields(option),
      lengthCm: option.lengthCm,
      price: option.price,
      description: option.description,
      ...peopleFields(option),
    };
  });
}
