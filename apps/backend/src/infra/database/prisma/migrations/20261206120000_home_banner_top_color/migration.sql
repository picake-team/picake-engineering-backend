-- AlterTable: 배너 그림 맨 위 줄의 대표 색(손님 홈 맨 위 줄·탭 바탕이 따라감). 비어 있어도 되는 칸이라 기존 행은 그대로(서버가 채움)
ALTER TABLE "home_banners" ADD COLUMN "top_color" TEXT;
