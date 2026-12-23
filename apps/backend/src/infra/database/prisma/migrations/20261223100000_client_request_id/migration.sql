-- 예약신청·견적 요청에 손님 화면이 만든 보내기 번호를 더한다(2026-12-23).
-- 서버는 저장했는데 응답이 끊기면(10초 초과, 앱 전환) 손님은 "실패"를 보고 다시 눌러 같은 예약·요청이 두 건 생겼다.
-- 같은 손님이 같은 번호로 다시 보내면 새로 만들지 않고 앞에 만든 것을 돌려준다.
-- 비어 있어도 되는 열을 더하기만 하므로 옛 서버도 그대로 돈다(비어 있는 줄끼리는 겹치지 않음).
ALTER TABLE "orders" ADD COLUMN "client_request_id" TEXT;
CREATE UNIQUE INDEX "orders_consumer_id_client_request_id_key" ON "orders"("consumer_id", "client_request_id");

ALTER TABLE "quote_requests" ADD COLUMN "client_request_id" TEXT;
CREATE UNIQUE INDEX "quote_requests_consumer_id_client_request_id_key" ON "quote_requests"("consumer_id", "client_request_id");
