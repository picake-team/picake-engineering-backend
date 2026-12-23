/**
 * 업로드 관련 상수
 */
export const UPLOAD_CONSTANTS = {
  // 차단된 파일 확장자 (실행 파일 등). 사진인지는 이름이 아니라 내용으로 본다(file-validator.util)
  BLOCKED_EXTENSIONS: [
    ".exe",
    ".bat",
    ".cmd",
    ".com",
    ".pif",
    ".scr",
    ".vbs",
    ".js",
    ".jar",
    ".sh",
    ".php",
    ".jsp",
    ".asp",
    ".aspx",
    ".py",
    ".rb",
    ".pl",
    ".cgi",
    ".dll",
    ".so",
    ".dmg",
    ".app",
  ] as readonly string[],

  // 최대 파일 크기 (10MB)
  MAX_FILE_SIZE: 10 * 1024 * 1024, // 10MB in bytes

  // 업로드 디렉토리 (S3 내부 경로)
  UPLOAD_DIRECTORY: "uploads",
} as const;

/**
 * 업로드 관련 에러 메시지
 */
export const UPLOAD_ERROR_MESSAGES = {
  FILE_NOT_UPLOADED: "파일이 업로드되지 않았어요.",
  /** 파일이 한도를 넘음(multer가 막으면 ErrorResponseInterceptor가 이 글로 바꾼다) */
  FILE_TOO_LARGE: `파일이 너무 커요. ${UPLOAD_CONSTANTS.MAX_FILE_SIZE / (1024 * 1024)}MB 이하로 올려 주세요.`,
  /**
   * 받지 않는 형식. 손님·사장님 화면에 그대로 보여서 확장자·MIME 같은 말을 쓰지 않는다
   * (어떤 형식이 막혔는지는 Sentry에 하루 한 번, 12-23 검토 — "지원하지 않는 파일 형식입니다: .heic"이 그대로 보였다)
   */
  NOT_ALLOWED_PHOTO: "이 파일은 올릴 수 없어요. JPG·PNG 사진으로 골라 주세요.",
} as const;

export const SWAGGER_EXAMPLES = {
  FILE_URL:
    "https://s3.ap-northeast-1.amazonaws.com/picake-uploads-staging-apne1/uploads/profile.png",
};
