-- 손님 홈 맨 위는 2027-01-01부터 늘 흰색이라 배너 색을 쓰지 않는다(서버 v0.0.107부터 읽지 않음)
ALTER TABLE "home_banners" DROP COLUMN "top_color";
