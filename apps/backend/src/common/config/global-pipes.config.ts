import { PipeTransform, ValidationPipe } from "@nestjs/common";
import { StorableTextPipe } from "@apps/backend/common/pipes/storable-text.pipe";

/** 모든 요청이 지나는 파이프. main.ts와 e2e 시험 앱이 같이 쓴다(한쪽만 바뀌지 않게) */
export function createGlobalPipes(): PipeTransform[] {
  return [
    // DB가 받지 않는 글자(NUL·반으로 잘린 이모지)를 먼저 뺀다
    new StorableTextPipe(),
    // class-validator로 DTO 검사
    new ValidationPipe({
      whitelist: true, // DTO에 정의되지 않은 속성 제거
      forbidNonWhitelisted: true, // DTO에 정의되지 않은 속성이 있으면 에러 발생
      transform: true, // 자동 타입 변환 (string -> number 등)
    }),
  ];
}
