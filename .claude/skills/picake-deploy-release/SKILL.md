---
name: picake-deploy-release
description: 서버(EC2) 태그 배포·배포 상태 확인. "배포해줘", "스테이징에 올려줘", "프로덕션 배포", /push-staging·/push-production에 쓴다. 웹은 web 레포 같은 스킬.
---

# 배포 (태그 기반 CI/CD)

Git 태그 push를 트리거로 GitHub Actions가 자동 배포합니다. 사람이 직접 서버에 접속해서 배포하지 않습니다. 웹(Vercel) 배포는 `picake-engineering-web` 레포의 같은 skill을 씁니다.

## 0. 승인 규칙

- 사용자가 명시적으로 배포를 요청하지 않으면 태그를 만들거나 push하지 않습니다.
- **staging**: `/push-staging` 실행이나 "스테이징에 올려줘" 같은 명시적 요청 자체가 승인입니다. 중간에 다시 묻지 않습니다.
- **production**: 실제 사용자에게 나가므로 **머지 직전(6-4) 한 번** 확인을 받습니다. 그 외 단계는 묻지 않습니다.
- 대상·버전이 애매하면(아래 3·4번) 진행 전에 확인합니다.

## 1. 푸시 대상 remote 결정 (`$REMOTE`)

태그·브랜치 push와 fetch는 **picake-team 원본 레포**를 가리키는 remote로 합니다. 개인 포크를 쓰는 환경에서는 `origin`에 push URL이 두 개(개인 포크 + picake-team) 걸려 포크에도 함께 쏘므로 원본은 `upstream`으로 따로 둡니다. 포크 없이 직접 clone한 환경에는 `upstream`이 없고 `origin`이 곧 원본입니다.

```bash
# upstream이 있으면 upstream, 없으면 origin (Bash 호출마다 다시 정의해야 합니다)
REMOTE=$(git remote | grep -qx upstream && echo upstream || echo origin)
git remote get-url "$REMOTE"   # picake-team/picake-engineering-backend 인지 확인
```

URL이 `picake-team/picake-engineering-backend`이 아니면 **멈추고** 사용자에게 알립니다.

## 2. 사전 확인

```bash
git status --short
git log --oneline -5
git fetch "$REMOTE" --tags --quiet
```

- 커밋 안 된 변경이 있으면 **멈추고** 알립니다(`/commit` 안내). 배포는 커밋된 것만 나갑니다.
- 로컬 브랜치가 `$REMOTE`보다 뒤처져 있으면 알리고 멈춥니다.

## 3. 배포 대상

이 레포는 backend 전용이라 배포 대상은 항상 `backend`입니다.

## 4. 버전 계산 (마지막 태그 +1)

버전은 임의로 정하지 않고, **같은 프로젝트+환경의 마지막 태그에서 패치 자리만 +1** 합니다.

```bash
PREFIX="backend/<환경>"          # 환경: staging | production
LAST=$(git tag --list "$PREFIX-v*" --sort=-v:refname | head -1)
VER=${LAST##*-v}
NEXT="$PREFIX-v${VER%.*}.$(( ${VER##*.} + 1 ))"
echo "$LAST → $NEXT"
```

- 태그 형식은 `backend/<환경>-vX.Y.Z`입니다.
- 해당 조합의 태그가 하나도 없거나 major/minor를 올려야 하는 변경이면 임의로 판단하지 말고 확인합니다.

## 5. staging 배포

**먼저 서버를 켭니다**(staging은 쓸 때만 켬, 2026-12-31): 작업 공간 폴더에서 `bash picake-hq/infra/staging.sh on "무엇을 확인하는지"`. 꺼진 채 태그를 올리면 빌드 전에 멈춥니다 — 켜고 `gh run rerun <run-id>`(전체 다시). 확인이 끝나면 `off`(다른 대화가 쓰고 있을 수 있으면 두기, 매일 04:00에 저절로 꺼짐).

현재 브랜치를 push하고 태그를 붙입니다. 현재 브랜치가 `staging`이 아니면 어떤 브랜치를 배포하는지 보고에 명시합니다.

```bash
git push "$REMOTE" <현재브랜치>
git tag -a "$NEXT" -m "backend staging <버전> — <핵심 변경 한 줄>"
git push "$REMOTE" "$NEXT"
```

이어서 7~10번을 진행합니다(워크플로우: `deploy-staging-backend-ec2.yml`).

## 6. production 배포

### 6-1. 사전 확인

```bash
git log --oneline "$REMOTE"/main.."$REMOTE"/staging
```

- 비어 있으면 배포할 게 없다는 뜻이니 알리고 멈춥니다.
- **호환 안 되는 migration**(enum 값 빼기, 열 지우기·이름 바꾸기, 열 형식 바꾸기)이 들어 있는지 `git diff --stat "$REMOTE"/main.."$REMOTE"/staging -- apps/backend/src/infra/database/prisma/migrations`로 봅니다(새 `migration.sql`이 있으면 열어 `DROP`·`RENAME`·`ALTER TYPE`·`ALTER COLUMN … TYPE`를 찾습니다. 11-15부터 적힌 `apps/backend/prisma/migrations`는 없는 폴더라 늘 비어 보였다 — 12-23 검토). 있으면 보고에 적고 아래를 지킵니다(2026-11-15 카테고리 enum에서 배움).
  - 값·열을 지우는 것은 **두 번에 나눠 냅니다**: 먼저 코드에서만 안 쓰게 내보내고(DB는 그대로), 다음 배포에서 DB를 지웁니다. 한 번에 내면 새 서버가 켜지다 실패해 이전 버전으로 되돌아갈 때 이전 서버가 DB에 없는 값을 써서 500이 납니다(다음 배포가 성공해 되돌릴 곳이 새 버전이 될 때까지).
  - 열 형식을 바꾸면(enum 다시 만들기 포함) migration부터 옛 서버가 내려갈 때까지 몇 초 동안 옛 서버의 그 표 조회가 `cached plan must not change result type`으로 실패할 수 있습니다. 손님이 적은 시간에 내고, 배포 뒤 상용 서버 로그를 운영자에게 확인받습니다.
- **스테이징에 먼저 올라갔는지 확인합니다.** 해당 커밋을 담은 staging 태그가 없으면 알리고 staging 배포를 먼저 할지 확인합니다.

### 6-2. `staging → main` PR 생성

제목·본문은 [[picake-git-pr-create]] skill 형식을 따릅니다. 본문에는 왜 이 변경이 필요했는지, 판단이 갈릴 수 있었던 지점, 스테이징에서 확인한 결과를 담습니다.

```bash
gh pr create --repo picake-team/picake-engineering-backend --base main --head staging \
  --title "[APP][TYPE]: 설명" --body-file <임시파일>
```

### 6-3. 필수 체크 통과 대기

`main` 브랜치 보호는 `test-backend` 체크를 요구합니다.

```bash
for i in $(seq 1 15); do
  st=$(gh pr view <번호> --repo picake-team/picake-engineering-backend --json mergeStateStatus -q '.mergeStateStatus')
  echo "[$i] $st"
  case "$st" in CLEAN|UNSTABLE|HAS_HOOKS) break;; esac
  sleep 20
done
```

- `UNSTABLE` = 필수 체크는 통과, 비필수만 진행 중 → **머지 가능**
- `BLOCKED`이 계속되면 어떤 체크가 막고 있는지 확인해 보고합니다.

```bash
gh pr view <번호> --repo picake-team/picake-engineering-backend --json statusCheckRollup \
  --template '{{range .statusCheckRollup}}{{.name}}={{.conclusion}} ({{.status}}){{"\n"}}{{end}}'
```

`test-backend`는 backend 변경이 없으면(문서만 바뀐 PR 등) 테스트를 건너뛰고 **수 초 만에 skip+success** 합니다. 여기서 오래 걸리면 워크플로우 쪽 문제입니다. `--admin`으로 브랜치 보호를 우회하지 **않습니다.**

### 6-4. 머지 직전 확인 (production의 유일한 확인 지점)

PR 번호·제목과 포함된 커밋, 배포 대상과 환경, 마지막 production 태그 → 새 태그, 스테이징에서 확인된 사항을 보여주고 승인받습니다.

### 6-5. 머지 → 태그

**production 태그는 반드시 main의 머지 커밋에 붙입니다**(staging 브랜치 커밋이 아님). 기존 릴리스가 전부 이 방식입니다.

```bash
gh pr merge <번호> --repo picake-team/picake-engineering-backend --merge
git fetch "$REMOTE" --quiet
MERGE=$(gh pr view <번호> --repo picake-team/picake-engineering-backend --json mergeCommit -q '.mergeCommit.oid')
git tag -a "$NEXT" "$MERGE" -m "backend production <버전> — <핵심 변경 한 줄>"
git push "$REMOTE" "$NEXT"
```

이어서 7~10번을 진행합니다(워크플로우: `deploy-production-backend-ec2.yml`).

## 7. 트리거 확인 (필수)

**⚠️ 태그가 여러 개면 한 명령에 묶지 말고 하나씩 push합니다.** 여러 태그를 한 번에 push하면 태그 자체는 정상 생성되는데도(`git ls-remote`로 확인 가능) GitHub Actions가 전혀 트리거되지 않는 현상을 확인했습니다(4개 동시 push → 4개 다 무반응, 개별로 나눠 재시도하니 정상 트리거).

```bash
sleep 15
gh run list --repo picake-team/picake-engineering-backend --workflow <워크플로우 파일> --limit 3 \
  --json databaseId,headBranch,status,conclusion \
  --template '{{range .}}{{.databaseId}} {{.headBranch}} {{.status}} {{.conclusion}}{{"\n"}}{{end}}'
```

run이 안 생겼으면 그 태그만 지우고 다시 push합니다.

```bash
git push "$REMOTE" :refs/tags/"$NEXT"
git push "$REMOTE" "$NEXT"
```

## 8. 완료까지 관찰

```bash
gh run watch <run-id> --repo picake-team/picake-engineering-backend --exit-status
```

실패하면 로그를 확인해 원인을 보고합니다. 배포 워크플로는 두 단계입니다(2026-11-09, PR #37부터).

1. **빌드**(`Build release in Amazon Linux 2023`): Actions에서 서버와 같은 Amazon Linux 2023으로 의존성 설치·Prisma 생성·빌드를 해서 묶음을 만듭니다. 서버에서는 빌드하지 않습니다(11-04 서버 메모리 부족으로 빌드가 죽은 일 때문). 여기서 실패하면 서버는 전혀 건드리지 않았습니다.
2. **배포**(`Deploy to EC2`): 묶음을 S3 임시 자리에 올리고 SSM으로 서버에서 `.github/scripts/deploy-on-server.sh`를 돌립니다(2026-12-31부터 SSH를 쓰지 않음, 22번 닫힘). DB 백업 → 마이그레이션 → 새 버전으로 바꿔 켜고 health를 확인합니다. 바꾸기 전에 실패하면 지금 버전이 그대로 돌고, 켠 뒤 실패하면 직전 백업 폴더로 **자동으로 되돌립니다**. 되돌렸으면 서버는 이전 버전이므로 "배포 실패, 이전 버전으로 되돌림"이라고 보고하고 원인(마이그레이션·환경값·health)을 로그에서 찾습니다. 마이그레이션은 되돌리지 않으므로 이미 적용됐는지 로그의 `Applying migration`으로 확인합니다. 로그의 `값이 바뀐 환경 변수`에는 `SENTRY_RELEASE`와 이번에 일부러 바꾼 것만 있어야 합니다.
3. 끝나면 `Notify Discord`가 【PICAKE】개발로 결과를 보냅니다(staging·production 모두). 단계는 보내기에 실패해도 success이므로, 보고에는 로그의 `Discord notification sent (HTTP 2xx)`가 있는지 적습니다.

### 예전 버전으로 되돌리기

- 배포 직후 고장: 다시 배포하지 말고 문제 커밋을 되돌린 커밋(revert)을 `staging → main`으로 올려 새 태그로 냅니다. 급하면 서버의 직전 폴더(`~/picake.backup.<시각>`)로 바꿔 켭니다(순서는 `deploy-on-server.sh`의 `rollback_deployment`).
- **production v0.0.101·staging v0.0.303까지의 태그는 다시 돌려도 배포되지 않습니다**(그때 워크플로는 22번 포트로 들어감). 그 버전이 필요하면 지금 `main`에서 코드를 그 상태로 되돌린 커밋을 만들어 냅니다.

## 9. 실동작 검증 (필수)

배포 성공 로그만 믿지 말고 실제 응답을 확인합니다.

**staging**

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api-staging.picakes.com/health
```

변경한 API가 있으면 해당 경로도 직접 요청합니다.

**production**

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.picakes.com/health
```

변경한 API가 있으면 해당 경로를 직접 요청해 반영 여부를 확인합니다.

## 10. 보고

- 태그명, run 결과, (production이면) PR 번호·머지 커밋
- 실동작 검증 결과, 확인한 API 경로와 응답
- staging이었다면 운영 배포는 `/push-production`이라고 안내

## 워크플로우

| 환경       | 워크플로우 파일                                       | 플랫폼  |
| ---------- | ----------------------------------------------------- | ------- |
| staging    | `.github/workflows/deploy-staging-backend-ec2.yml`    | AWS EC2 |
| production | `.github/workflows/deploy-production-backend-ec2.yml` | AWS EC2 |
