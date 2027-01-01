-- 요일마다 다른 영업시간(주말만 일찍 닫는 가게). 비어 있으면 지금처럼 매일 같은 시간
ALTER TABLE "stores" ADD COLUMN "weekday_hours" JSONB NOT NULL DEFAULT '[]';
