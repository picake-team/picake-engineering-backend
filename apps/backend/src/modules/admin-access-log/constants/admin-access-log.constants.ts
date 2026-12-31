/**
 * 관리자 권한을 주고 거두는 경로(가입·승인·API 키·탈퇴). 접속 기록 가운데 이 줄만 3년 남긴다
 * (개인정보의 안전성 확보조치 기준 제5조 ③). 관리자 계정·키를 다루는 경로를 새로 만들면 여기에 더한다.
 */
export const ADMIN_PERMISSION_ROUTES = [
  "/admin/auth/register",
  "/admin/admin-management/",
  "/admin/api-keys",
  "/admin/mypage/withdraw",
] as const;
