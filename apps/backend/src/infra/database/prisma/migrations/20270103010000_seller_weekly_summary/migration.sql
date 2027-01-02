-- 사장님 주간 통계 알림(기획 I-119): 월요일 10시에 지난주 방문한 손님 수를 알린다. 스토어마다 켜고 끄고(기본 켬),
-- 보낸 월요일을 적어 한 주에 한 번만 보낸다. 값과 칸을 더하기만 하므로 옛 서버와 함께 돌아도 된다
-- (옛 서버의 판매자 알림 조회는 ORDER·STORE만 거르므로 STATISTICS 행을 읽지 않는다).

-- AlterEnum
ALTER TYPE "NotificationCategory" ADD VALUE 'STATISTICS';

-- AlterTable
ALTER TABLE "user_notification_preferences" ADD COLUMN     "weekly_summary_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "weekly_summary_sent_on" TEXT;
