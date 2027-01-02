-- 챗GPT·클로드 같은 AI가 내용을 채워 준 주소로 들어온 견적 요청·예약을 센다(기획 I-110, 2027-01-02).
-- 값만 더하므로 옛 서버와 함께 돌아도 된다

-- AlterEnum
ALTER TYPE "QuoteRequestEntry" ADD VALUE 'AI';

-- AlterEnum
ALTER TYPE "OrderEntrySource" ADD VALUE 'AI';
