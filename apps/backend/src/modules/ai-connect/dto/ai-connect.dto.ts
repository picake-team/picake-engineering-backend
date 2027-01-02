import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, Matches, MaxLength } from "class-validator";

/** AI 앱이 연결 화면(`/ai/connect`) 주소에 적어 보낸 값 그대로 */
export class AiConnectRequestDto {
  @ApiProperty({
    description: "AI 앱 번호(client_id)",
    example: "https://claude.ai/oauth/mcp-client",
  })
  @IsString()
  @MaxLength(2000)
  clientId: string;

  @ApiProperty({
    description: "허락한 뒤 돌아갈 주소(redirect_uri)",
    example: "https://claude.ai/api/mcp/auth_callback",
  })
  @IsString()
  @MaxLength(1000)
  redirectUri: string;

  @ApiProperty({ description: "code만 받는다(response_type)", example: "code" })
  @IsString()
  @MaxLength(20)
  responseType: string;

  @ApiPropertyOptional({
    description: "PKCE(code_challenge). 비밀값을 미리 정해 둔 AI(PlayMCP)만 빼도 된다",
  })
  @IsOptional()
  @Matches(/^[\w-]{43,128}$/)
  codeChallenge?: string;

  @ApiPropertyOptional({ description: "S256만 받는다(code_challenge_method)", example: "S256" })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  codeChallengeMethod?: string;

  @ApiPropertyOptional({ description: "AI 앱이 돌려받을 값(state)" })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  state?: string;

  @ApiPropertyOptional({ description: "연결할 주소(resource)", example: "https://picakes.com/mcp" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  resource?: string;
}

export class AiConnectPreviewDto {
  @ApiProperty({ description: "화면에 보일 AI 이름", example: "Claude" })
  appName: string;

  @ApiProperty({
    description: "만든 회사(나라, 개인정보 연락처). 이 컴퓨터의 프로그램이면 null",
    example: "Anthropic, PBC(미국, privacy@anthropic.com)",
    nullable: true,
    type: String,
  })
  company: string | null;

  @ApiPropertyOptional({
    description: "허락 화면의 목적(따로 정한 AI만, 없으면 화면이 정한 글)",
    example:
      "카카오 PlayMCP 연동과 관리, 내가 부탁한 일의 호출과 응답 처리, 서비스 품질 개선, 고객 문의 대응",
  })
  purpose?: string;

  @ApiProperty({ description: "허락하면 돌아갈 곳", example: "claude.ai" })
  host: string;

  @ApiProperty({ description: "이 컴퓨터에 깔린 프로그램인지(주의 글을 보인다)", example: false })
  isLocal: boolean;

  @ApiProperty({ description: "취소하면 갈 주소" })
  cancelUrl: string;
}

export class AiConnectRedirectDto {
  @ApiProperty({ description: "AI 앱으로 돌아갈 주소(한 번만 쓰는 코드가 들어 있다)" })
  redirectUrl: string;
}

export class AiConnectionDto {
  @ApiProperty({ description: "AI 앱", example: "claude" })
  app: string;

  @ApiProperty({ example: "Claude" })
  appName: string;

  @ApiProperty({ description: "처음 연결한 때" })
  connectedAt: Date;

  @ApiPropertyOptional({ description: "마지막으로 일한 때", nullable: true })
  lastUsedAt: Date | null;
}

export class AiConnectionListDto {
  @ApiProperty({ description: "AI 앱에 붙여 넣을 주소", example: "https://picakes.com/mcp" })
  address: string;

  @ApiProperty({ type: [AiConnectionDto] })
  connections: AiConnectionDto[];
}
