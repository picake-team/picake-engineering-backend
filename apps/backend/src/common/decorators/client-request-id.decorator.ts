import { applyDecorators } from "@nestjs/common";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, Matches } from "class-validator";

/**
 * 손님 화면이 만든 보내기 번호(예약신청·견적 요청). 같은 손님이 같은 번호로 다시 보내면 새로 만들지 않고 앞에 만든 것을 돌려준다 —
 * 저장은 됐는데 응답이 끊겨 "실패"를 본 손님이 다시 눌러도 두 건이 생기지 않게(12-23 검토). 화면은 내용이 바뀌면 새 번호를 만든다.
 */
export function IsClientRequestId(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({
      description:
        "보내기 번호(화면이 만든다). 같은 번호로 다시 보내면 앞에 만든 것을 그대로 돌려준다. 예전 화면은 보내지 않는다",
      example: "r1797984575510k3v9x2ab",
    }),
    IsOptional(),
    Matches(/^[A-Za-z0-9_-]{8,64}$/, { message: "보내기 번호가 올바르지 않아요." }),
  );
}
