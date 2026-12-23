/** 짝이 없는 이모지 반쪽(서로게이트). JSON·DB가 글자로 받지 않는다 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const NUL = "\u0000";

/** DB에 저장할 수 없는 글자(NUL, 반으로 잘린 이모지)를 뺀다. 하나라도 섞이면 저장이 통째로 실패한다(500) */
export function toStorableText(text: string): string {
  return (text.includes(NUL) ? text.replaceAll(NUL, "") : text).replace(LONE_SURROGATE, "");
}

/** 글을 앞에서 max칸까지 자른다. 이모지 한가운데면 반쪽을 버린다(`slice`는 반쪽을 남겨 저장이 실패한다) */
export function cutText(text: string, max: number): string {
  return toStorableText(text.slice(0, max));
}
