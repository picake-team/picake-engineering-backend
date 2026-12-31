-- 스토어의 업태·종목을 더 받지 않는다(2026-12-31, 첫 화면 6칸 → 4칸). 국세청 확인에도 손님 고지에도 쓰지 않던 값이다.
-- 열은 두 번에 나눠 지운다: 여기서는 비워 둘 수 있게만 하고(새 서버는 쓰지 않음, 옛 서버로 되돌아가도 그대로 돈다), 다음 배포에서 지운다.
ALTER TABLE "stores" ALTER COLUMN "business_sector" DROP NOT NULL;
ALTER TABLE "stores" ALTER COLUMN "business_type" DROP NOT NULL;
