import { createHash } from "node:crypto";

const BUCKET_MS = 5 * 60_000;

/**
 * 같은 것을 5분 안에 또 보내면 한 번만 되게 하는 번호(AI가 답을 못 받아 다시 부를 때).
 * 채팅·예약·견적 요청은 같은 번호로 다시 오면 앞에 만든 것을 그대로 돌려준다
 */
export function repeatKey(...parts: string[]): string {
  const bucket = String(Math.floor(Date.now() / BUCKET_MS));
  return createHash("sha256")
    .update(JSON.stringify([bucket, ...parts]))
    .digest("hex");
}
