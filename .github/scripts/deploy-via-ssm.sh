#!/usr/bin/env bash
# Actions 러너에서 돈다: 배포 묶음을 서버(EC2)로 보내고 deploy-on-server.sh를 돌린 뒤 그 출력을 보여 준다.
#
#   bash .github/scripts/deploy-via-ssm.sh <staging|production>     (deploy.tar.gz·server.env가 있는 레포 루트에서)
#
# 서버에 SSH로 들어가지 않는다(2026-12-31, 22번 포트를 닫으려고 바꿈). AWS에 저장된 키 없이 이 워크플로의 태그로만 받는 역할(OIDC)로
#   1) 비공개 S3 임시 자리(하루 뒤 저절로 지워짐)에 묶음·환경 파일·배포 글을 올리고
#   2) 10분짜리 주소를 SSM 명령으로 서버에 넘겨 받게 한 뒤 돌리고
#   3) 끝나면(실패해도) S3에서 바로 지운다.
# 역할·임시 자리는 picake-hq infra/deploy-access.sh가 만든다. 공개 레포라 계정 번호·주소가 기록에 보이지 않게 가린다.
set -euo pipefail
ENV=$1
export AWS_PAGER="" AWS_DEFAULT_REGION=ap-northeast-2 AWS_REGION=ap-northeast-2
ACC=$(aws sts get-caller-identity --query Account --output text); echo "::add-mask::$ACC"
AT="s3://picake-deploy-$ACC/$ENV/$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"

ID=$(aws ec2 describe-instances --filters "Name=tag:Name,Values=picake-backend-$ENV" "Name=instance-state-name,Values=running" \
  --query 'Reservations[].Instances[].InstanceId' --output text)
if ! [[ "$ID" =~ ^i-[0-9a-f]+$ ]]; then
  echo "::error title=Server not found::켜져 있는 $ENV 서버를 하나로 찾지 못했습니다. 서버에는 아무것도 바꾸지 않았습니다."
  exit 1
fi

trap 'aws s3 rm "$AT" --recursive --only-show-errors || echo "::warning::S3 임시 파일을 지우지 못했습니다(하루 뒤 저절로 지워짐)"' EXIT
URLS=()
for f in deploy.tar.gz:release.tar.gz server.env:server.env .github/scripts/deploy-on-server.sh:deploy-on-server.sh; do
  aws s3 cp "${f%%:*}" "$AT/${f##*:}" --only-show-errors
  url=$(aws s3 presign "$AT/${f##*:}" --expires-in 600); echo "::add-mask::$url"
  URLS+=("${f##*:}" "$url")
done
rm -f server.env
echo "묶음 올림 ($(du -h deploy.tar.gz | cut -f1))"

# 서버에서 root로 도는 부분: 받을 자리를 만들어 내려받고, 한 번에 하나만 ec2-user로 돌리고, 자리를 지운다.
# SSM은 출력을 앞 24000자만 주므로, 길면(실패해 앱 기록까지 찍을 때) 가운데를 줄여 맨 끝의 되돌리기 결과가 보이게 한다
IFS= read -r -d '' REMOTE <<'SH' || true
set -euo pipefail
D=$(mktemp -d /home/ec2-user/.deploy.XXXXXX)
trap 'rm -rf "$D"' EXIT
while [ $# -gt 0 ]; do curl -fsS --retry 3 --max-time 300 -o "$D/$1" "$2"; shift 2; done
chown -R ec2-user:ec2-user "$D"
code=0
flock -n -o -E 75 /run/picake-deploy.lock sudo -u ec2-user -i bash "$D/deploy-on-server.sh" "$ENV" "$D" >"$D/out" 2>&1 || code=$?
if [ "$(wc -m <"$D/out")" -gt 23000 ]; then head -n 60 "$D/out"; echo "…(가운데 줄임)…"; tail -n 100 "$D/out" | cut -c1-200; else cat "$D/out"; fi
[ "$code" -ne 75 ] || echo "❌ 다른 배포가 돌고 있어 시작하지 않았습니다. 끝난 뒤 다시 돌리세요."
exit "$code"
SH
SCRIPT="#!/bin/bash
ENV=$ENV
set -- $(printf '%q ' "${URLS[@]}")
$REMOTE"
CID=$(aws ssm send-command --instance-ids "$ID" --document-name AWS-RunShellScript --timeout-seconds 120 \
  --comment "backend $ENV ${GITHUB_REF_NAME}" --parameters "$(jq -n --arg s "$SCRIPT" '{commands: [$s], executionTimeout: ["1200"]}')" --query Command.CommandId --output text)

STATUS=Pending
for _ in $(seq 1 420); do
  sleep 3
  STATUS=$(aws ssm get-command-invocation --command-id "$CID" --instance-id "$ID" --query Status --output text 2>/dev/null || echo Pending)
  case "$STATUS" in Pending | InProgress | Delayed) ;; *) break ;; esac
done
echo "──────── 서버 출력 ────────"
aws ssm get-command-invocation --command-id "$CID" --instance-id "$ID" --query StandardOutputContent --output text
ERR=$(aws ssm get-command-invocation --command-id "$CID" --instance-id "$ID" --query StandardErrorContent --output text)
[ -z "$ERR" ] || printf '── 오류 출력 ──\n%s\n' "$ERR"
echo "────────────────────────"
if [ "$STATUS" != Success ]; then
  echo "::error title=Deploy failed::서버 배포가 실패했습니다($STATUS). 위 출력에서 롤백 결과를 확인하세요."
  exit 1
fi
