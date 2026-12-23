import { validateSync } from "class-validator";
import { describe, expect, it } from "vitest";
import * as business from "@apps/backend/modules/business/decorators/validators.decorator";
import * as store from "@apps/backend/modules/store/decorators/validators.decorator";

/** 글자 칸에 숫자·배열·객체가 오면 400이어야 한다(12-23 검토: trim이 없어 500이었다) */
describe("직접 만든 글자 검사기는 글자가 아닌 값에도 오류를 던지지 않는다", () => {
  const constraints = Object.entries({ ...business, ...store }).filter(
    ([name, value]) => name.endsWith("Constraint") && typeof value === "function",
  ) as [string, new () => { validate: (value: unknown, args?: unknown) => boolean }][];

  it("검사기를 모두 찾는다", () => {
    expect(constraints.length).toBeGreaterThan(10);
    expect(validateSync({})).toBeDefined();
  });

  it.each(constraints)("%s", (_name, Constraint) => {
    for (const value of [-1, 0, 1.5, true, [], {}, [null], [["a"]], { a: 1 }])
      expect(() => new Constraint().validate(value, { object: {}, constraints: [] })).not.toThrow();
  });
});
