import { ArgumentMetadata, Injectable, PipeTransform } from "@nestjs/common";
import { toStorableText } from "@apps/backend/common/utils/storable-text.util";

/**
 * 요청(본문·주소·쿼리)의 글에서 DB가 받지 않는 글자를 뺀다. 검사(ValidationPipe)보다 먼저.
 * 이모지가 글자 수에서 반으로 잘려 오거나(화면의 slice) 주소에 %00이 붙어 오면 저장·찾기가 빈 500으로 끝났다(12-23 검토).
 */
@Injectable()
export class StorableTextPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    // custom = 로그인한 사람·올린 파일처럼 서버가 만든 값
    if (metadata.type === "custom") return value;
    if (typeof value === "string") return toStorableText(value);
    // 깊이 겹친 본문에도 멈추지 않게 재귀 대신 목록으로 돈다
    const queue: unknown[] = [value];
    while (queue.length > 0) {
      const node = queue.pop();
      if (node === null || typeof node !== "object") continue;
      const box = node as Record<string, unknown>;
      for (const key of Object.keys(box)) {
        const child = box[key];
        if (typeof child === "string") box[key] = toStorableText(child);
        else if (child !== null && typeof child === "object") queue.push(child);
      }
    }
    return value;
  }
}
