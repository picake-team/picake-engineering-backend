import { describe, expect, it } from "vitest";
import { cutText, toStorableText } from "./storable-text.util";

describe("toStorableText", () => {
  it("온전한 글·이모지는 그대로 둔다", () => {
    const text = "생일 축하해 🎂👨‍👩‍👧 café\n둘째 줄";
    expect(toStorableText(text)).toBe(text);
  });

  it("NUL과 이모지 반쪽만 뺀다", () => {
    expect(toStorableText("가\u0000나")).toBe("가나");
    expect(toStorableText("가\ud83d")).toBe("가");
    expect(toStorableText("\ude00나")).toBe("나");
    expect(toStorableText("\ud83d\ud83d\ude00")).toBe("😀");
  });
});

describe("cutText", () => {
  it("이모지 한가운데를 자르면 반쪽을 버린다", () => {
    expect(cutText("가나다😀라", 4)).toBe("가나다");
    expect(cutText("가나다😀라", 5)).toBe("가나다😀");
    expect(cutText("가나", 5)).toBe("가나");
  });
});
