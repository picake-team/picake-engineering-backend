import type { INestApplication } from "@nestjs/common";
import compression from "compression";

/** 이보다 작은 응답은 줄여도 얻는 것이 없다(한 번에 나가는 묶음 하나 안) */
export const COMPRESSION_THRESHOLD_BYTES = 1024;

/**
 * 응답을 gzip·br로 줄여 보낸다. 앞의 nginx는 JSON을 줄이지 않아(기본값은 HTML만) 상품 목록이 그대로 나갔다 —
 * 상품 20개 목록 54KB가 5KB가 된다(2026-12-23 전체 검토 11바퀴). 휴대폰 회선에서 왕복 두세 번이 줄어든다.
 * 로그인 정보는 쿠키가 아니라 Authorization 머리글로 와서, 줄인 크기로 비밀을 맞히는 공격(BREACH)에 해당하지 않는다.
 * main.ts와 E2E 테스트 앱이 같이 부른다(`app.init()`/`listen()` 전에).
 */
export function applyCompression(app: INestApplication): void {
  app.use(compression({ threshold: COMPRESSION_THRESHOLD_BYTES }));
}
