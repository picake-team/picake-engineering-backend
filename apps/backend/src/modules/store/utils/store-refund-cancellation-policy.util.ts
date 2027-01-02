import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { STORE_REFUND_POLICY_TEXT_MAX_LENGTH } from "@apps/backend/modules/store/constants/store.constants";
import {
  RefundCancellationPolicyDto,
  RefundRuleItemDto,
} from "@apps/backend/modules/store/dto/store-refund-cancellation-policy.dto";

const EMPTY_POLICY = (): RefundCancellationPolicyDto => ({
  rules: [{ daysBeforePickup: 0, refundDescription: "" }],
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseRuleItem(raw: unknown): RefundRuleItemDto | null {
  if (!isRecord(raw)) return null;
  const d = raw.daysBeforePickup;
  if (typeof d !== "number" || !Number.isInteger(d) || d < 0 || d > 999) return null;
  const refundDescription =
    typeof raw.refundDescription === "string" ? raw.refundDescription.trim() : "";
  return { daysBeforePickup: d, refundDescription };
}

function parseRulesArray(arr: unknown): RefundRuleItemDto[] | null {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const rules: RefundRuleItemDto[] = [];
  for (const item of arr) {
    const r = parseRuleItem(item);
    if (!r) return null;
    rules.push(r);
  }
  if (rules.length > 30) return null;
  return rules;
}

/** 직접 적은 글. 없거나 빈칸뿐이면 "" */
function policyText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * DB JSON → API 응답용.
 * - 줄로 정한 규정: `{ rules: [...] }`
 * - 직접 적은 글: `{ rules: [], text }` (글로 적은 규정에만 `text`가 있다)
 * - 이전 단일 객체: `{ daysBeforePickup, refundDescription }` → rules 1개로 승격
 */
export function refundCancellationPolicyFromDb(value: unknown): RefundCancellationPolicyDto {
  const fallback = EMPTY_POLICY;
  if (!isRecord(value)) return fallback();

  const text = policyText(value.text);
  if (text) return { rules: [], text };

  const fromRules = parseRulesArray(value.rules);
  if (fromRules) {
    return { rules: fromRules };
  }

  const d = value.daysBeforePickup;
  if (typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 999) {
    const refundDescription =
      typeof value.refundDescription === "string" ? value.refundDescription.trim() : "";
    return { rules: [{ daysBeforePickup: d, refundDescription }] };
  }

  return fallback();
}

export function assertRefundCancellationPolicyOrThrow(dto: RefundCancellationPolicyDto): void {
  const text = policyText(dto.text);
  if (text) {
    if (text.length > STORE_REFUND_POLICY_TEXT_MAX_LENGTH) {
      throw new BadRequestException(
        `환불·취소 규정은 ${STORE_REFUND_POLICY_TEXT_MAX_LENGTH.toLocaleString()}자 이하로 입력해 주세요.`,
      );
    }
    return;
  }
  const { rules } = dto;
  if (!Array.isArray(rules) || rules.length === 0 || rules.length > 30) {
    throw new BadRequestException("환불·취소 규칙은 1개 이상 30개 이하여야 합니다.");
  }
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    const d = r.daysBeforePickup;
    if (d === undefined || !Number.isInteger(d) || d < 0 || d > 999) {
      throw new BadRequestException(
        `${i + 1}번째 규칙: 픽업 며칠 전은 0~999 사이 정수로 입력해 주세요.`,
      );
    }
    const t = (r.refundDescription ?? "").trim();
    if (!t) {
      throw new BadRequestException(`${i + 1}번째 규칙: 환불·취소 조건은 빈 값일 수 없습니다.`);
    }
    if (t.length > 500) {
      throw new BadRequestException(`${i + 1}번째 규칙: 환불·취소 조건은 500자 이하여야 합니다.`);
    }
  }
}

export function sanitizeRefundCancellationPolicyForDb(
  dto: RefundCancellationPolicyDto,
): Prisma.InputJsonValue {
  assertRefundCancellationPolicyOrThrow(dto);
  const text = policyText(dto.text);
  if (text) return { rules: [], text } as Prisma.InputJsonValue;
  const rules = dto.rules.map((r) => ({
    daysBeforePickup: r.daysBeforePickup,
    refundDescription: r.refundDescription.trim(),
  }));
  return { rules } as Prisma.InputJsonValue;
}
