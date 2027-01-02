import { z } from "zod";
import type { ToolAnnotations } from "@modelcontextprotocol/server";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";

/**
 * AI가 물어보고 하는지를 정하는 표시. 넷 다 늘 적는다(ChatGPT·Claude·카카오 PlayMCP 등록 조건, 제목은 showTool이 더한다).
 * 같은 것을 또 불러도 결과가 같은(idempotent) 것은 보기만 하는 것뿐으로 둔다
 */
const hints = (readOnly: boolean, destructive: boolean, openWorld: boolean) => ({
  readOnlyHint: readOnly,
  destructiveHint: destructive,
  idempotentHint: readOnly,
  openWorldHint: openWorld,
});
export const AI_EFFECT = {
  /** 보기만 */
  READ: hints(true, false, false),
  /** 내 것에 새로 더한다 */
  ADD: hints(false, false, false),
  /** 다른 사람에게 보낸다 */
  SEND: hints(false, false, true),
  /** 있던 것을 바꾸거나 지운다 */
  CHANGE: hints(false, true, false),
  /** 바꾸면서 다른 사람에게도 알려진다 */
  CHANGE_AND_SEND: hints(false, true, true),
} as const satisfies Record<string, ToolAnnotations>;

export interface AiToolResult {
  text: string;
  /** 기록에 남길 상품·주문 등의 id */
  targetId?: string;
}

/** AI가 부르는 일 하나. 로그인한 사람의 계정으로만 돈다 */
export interface AiTool {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  effect: ToolAnnotations;
  /**
   * 손님용 둘(예약신청·견적 요청 보내기): AI에는 웹(web-user `/mcp`)이 같은 이름의 도구를 보여 주고, 채워진 링크를
   * 읽어 요청 본문으로 바꾼 뒤 여기로 넘긴다. 손님이 본 링크와 보내는 내용이 같게 하려는 것
   */
  isShownByWeb?: true;
  run(input: unknown, user: JwtVerifiedPayload): Promise<AiToolResult>;
}

/** 입력 칸(shape)에 맞는 타입으로 run을 적게 한다 */
export function defineAiTool<Shape extends z.ZodRawShape>(tool: {
  name: string;
  title: string;
  description: string;
  input: Shape;
  effect: ToolAnnotations;
  isShownByWeb?: true;
  run(
    input: z.output<z.ZodObject<Shape>>,
    user: JwtVerifiedPayload,
  ): Promise<AiToolResult | string>;
}): AiTool {
  return {
    ...tool,
    input: z.strictObject(tool.input),
    run: async (input, user) => {
      const result = await tool.run(input as z.output<z.ZodObject<Shape>>, user);
      return typeof result === "string" ? { text: result } : result;
    },
  };
}
