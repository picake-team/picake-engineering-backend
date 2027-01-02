/**
 * "요즘 뜨는 검색어" 후보 — 네이버 검색어 트렌드로 비교할 케이크 검색어 묶음.
 *
 * 운영자가 마음대로 더하고 빼도 된다(우리 가게 상품과 맞지 않아도 됨 — 바깥에서 실제로 찾는 말).
 * - label: 화면에 보이는 글(사람들이 실제로 찾는 말 그대로)
 * - query: 누르면 우리 검색창에 넣는 말
 * - keywords: 네이버에서 같이 세는 검색어(띄어 쓴 것·붙여 쓴 것, 5개까지)
 * 가게·프랜차이즈 이름은 넣지 않는다. 기준 말 "케이크"만 단독으로 넣지 않는다(모든 요청에 기준으로 들어감).
 * 묶음 4개가 요청 하나라 72개면 새로 받을 때마다 18번 부른다(한 달 5만 번까지).
 */
export type SearchTrendKeywordGroup = {
  label: string;
  query: string;
  keywords: string[];
};

/** "생일" → 생일 케이크(띄어 쓴 것·붙여 쓴 것) */
export function cake(word: string, ...extraKeywords: string[]): SearchTrendKeywordGroup {
  const label = `${word} 케이크`;
  return { label, query: label, keywords: [label, `${word}케이크`, ...extraKeywords] };
}

export const SEARCH_TREND_KEYWORD_GROUPS: readonly SearchTrendKeywordGroup[] = [
  // 언제·누구에게
  cake("생일"),
  cake("생신"),
  cake("크리스마스"),
  cake("연말"),
  cake("신년", "새해 케이크", "새해케이크"),
  cake("기념일"),
  cake("결혼기념일"),
  cake("프로포즈"),
  cake("웨딩"),
  cake("백일", "100일 케이크", "100일케이크"),
  cake("돌", "첫돌케이크"),
  cake("베이비샤워"),
  cake("환갑"),
  cake("칠순"),
  cake("팔순"),
  cake("어버이날"),
  cake("스승의날", "스승의 날 케이크"),
  cake("졸업"),
  cake("수능"),
  cake("퇴사"),
  cake("전역"),
  cake("승진"),
  cake("개업"),
  cake("발렌타인", "발렌타인데이 케이크", "발렌타인데이케이크"),
  cake("화이트데이"),
  cake("할로윈", "핼러윈 케이크", "핼러윈케이크"),

  // 주문 제작·디자인
  cake("주문제작", "주문 제작 케이크"),
  cake("커스텀"),
  cake("디자인"),
  cake("레터링"),
  cake("드로잉"),
  cake("포토", "사진 케이크", "사진케이크"),
  cake("캐릭터"),
  cake("곰돌이"),
  cake("강아지"),
  cake("리본"),
  cake("빈티지"),
  cake("하트"),
  cake("숫자"),
  cake("용돈", "돈 케이크", "돈케이크"),
  cake("꽃", "플라워 케이크", "플라워케이크"),
  cake("생화"),
  cake("앙금플라워"),
  cake("입체"),
  cake("2단"),
  cake("미니"),
  cake("도시락"),
  { label: "떡케이크", query: "떡케이크", keywords: ["떡케이크", "떡 케이크"] },
  { label: "컵케이크", query: "컵케이크", keywords: ["컵케이크", "컵 케이크"] },
  { label: "케이크 토퍼", query: "케이크 토퍼", keywords: ["케이크 토퍼", "케이크토퍼"] },

  // 맛·재료
  cake("생크림"),
  cake("딸기"),
  cake("초코", "초콜릿 케이크", "초콜릿케이크"),
  cake("치즈"),
  cake("티라미수"),
  cake("당근"),
  cake("고구마"),
  cake("말차", "녹차 케이크", "녹차케이크"),
  cake("얼그레이"),
  cake("레드벨벳"),
  cake("버터크림"),
  cake("아이스크림"),
  cake("비건"),
  cake("쌀"),
  cake("저당"),
  cake("흑임자"),
  cake("쑥"),
  cake("무화과"),
  cake("블루베리"),
  cake("레몬"),
  cake("망고"),
  cake("복숭아"),
];
