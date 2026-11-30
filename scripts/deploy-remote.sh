#!/usr/bin/env bash
# Deploys an image tag to the EC2 host over SSH. Used by the CI deploy job and
# for manual deploys/rollbacks from a laptop:
#
#   scripts/deploy-remote.sh <host> <image-tag>
#
# Needs: AWS credentials (ECR + Secrets Manager read), an SSH key the host
# accepts (SSH_KEY, default ./ink2tex-deploy), jq.
# Optional: AWS_REGION (us-east-1), SECRET_ID (ink2tex/app).
set -euo pipefail

HOST="${1:?usage: deploy-remote.sh <host> <image-tag>}"
TAG="${2:?usage: deploy-remote.sh <host> <image-tag>}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
SECRET_ID="${SECRET_ID:-ink2tex/app}"
SSH_KEY="${SSH_KEY:-ink2tex-deploy}"
DIR=/opt/ink2tex

cd "$(dirname "$0")/.."
ssh_opts=(-i "$SSH_KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
# shellcheck disable=SC2029  # arguments are meant to expand locally
remote() { ssh "${ssh_opts[@]}" "ec2-user@$HOST" "$@"; }

echo "Waiting for first-boot setup on $HOST..."
for i in $(seq 1 60); do
  remote "test -f $DIR/.bootstrap-done" 2>/dev/null && break
  [ "$i" = 60 ] && { echo "Host never finished first-boot setup (see /var/log/ink2tex-bootstrap.log)" >&2; exit 1; }
  sleep 5
done

echo "Copying Compose files and deploy script..."
scp "${ssh_opts[@]}" -q docker-compose.yml deploy/deploy.sh "ec2-user@$HOST:$DIR/"
scp "${ssh_opts[@]}" -q deploy/Caddyfile "ec2-user@$HOST:$DIR/deploy/"
remote "chmod 700 $DIR/deploy.sh"

echo "Sending app secrets from Secrets Manager ($SECRET_ID)..."
# A secret with no value yet (fresh `terraform apply`) deploys without a key;
# /api/health then reports "degraded" until one is stored.
if secret=$(aws secretsmanager get-secret-value --secret-id "$SECRET_ID" --query SecretString --output text 2>/dev/null); then
  jq -e 'type == "object"' <<<"$secret" >/dev/null 2>&1 || {
    echo "Secret $SECRET_ID must be a JSON object like {\"GEMINI_API_KEY\":\"...\"}" >&2; exit 1; }
  jq -r 'to_entries[] | select(.value != "" and .value != "CHANGE_ME") | "\(.key)=\(.value)"' <<<"$secret" |
    remote "umask 077 && cat > $DIR/app.env"
else
  echo "  no secret value stored yet; deploying without AI recognition"
  remote "umask 077 && : > $DIR/app.env"
fi

echo "Logging the host in to ECR..."
registry="${ECR_REGISTRY:-$(aws sts get-caller-identity --query Account --output text).dkr.ecr.${AWS_REGION}.amazonaws.com}"
aws ecr get-login-password | remote "docker login --username AWS --password-stdin $registry >/dev/null"

remote "$DIR/deploy.sh '$TAG'"
