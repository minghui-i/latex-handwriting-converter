#!/usr/bin/env bash
# Deploys an image tag to the EC2 host over SSH. Used by the CI deploy job and
# for manual deploys/rollbacks from a laptop:
#
#   scripts/deploy-remote.sh <host> <image-tag>
#
# Needs: AWS credentials (ECR), an SSH key the host accepts
# (SSH_KEY, default ./ink2tex-deploy), and app settings in dotenv format.
# Set APP_ENV (GitHub Actions secret) or APP_ENV_FILE (path relative to the
# caller's directory). Otherwise uses GEMINI_API_KEY if set, or reads
# .env.production in the repo root.
# Optional: AWS_REGION (us-east-1), ECR_REGISTRY, SITE_ADDRESS, STATUS_ADDRESS.
set -euo pipefail

HOST="${1:?usage: deploy-remote.sh <host> <image-tag>}"
TAG="${2:?usage: deploy-remote.sh <host> <image-tag>}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
SSH_KEY="${SSH_KEY:-ink2tex-deploy}"
DIR=/opt/ink2tex

repo_root="$(cd "$(dirname "$0")/.." && pwd)"

# Check before contacting the host. Missing configuration must never erase
# the running app's secrets. Read the file as data; never source or eval it.
if [ -n "${APP_ENV:-}" ] && [ -n "${APP_ENV_FILE:-}" ]; then
  echo "Set either APP_ENV or APP_ENV_FILE, not both." >&2
  exit 1
fi
if [ -n "${APP_ENV:-}" ]; then
  app_env="$APP_ENV"
elif [ -z "${APP_ENV_FILE:-}" ] && [ -n "${GEMINI_API_KEY:-}" ]; then
  app_env="GEMINI_API_KEY=$GEMINI_API_KEY"
else
  env_file="${APP_ENV_FILE:-$repo_root/.env.production}"
  if [ ! -f "$env_file" ] || [ ! -r "$env_file" ]; then
    echo "App settings missing: set GEMINI_API_KEY or APP_ENV in GitHub Actions secrets, or provide APP_ENV_FILE (default: .env.production)." >&2
    exit 1
  fi
  app_env=$(cat -- "$env_file")
fi
if ! grep -Eq '^[A-Za-z_][A-Za-z0-9_]*=' <<<"$app_env"; then
  echo "App settings must contain dotenv assignments such as GEMINI_API_KEY=your-key." >&2
  exit 1
fi

registry="${ECR_REGISTRY:-$(aws sts get-caller-identity --query Account --output text).dkr.ecr.${AWS_REGION}.amazonaws.com}"
site_address="${SITE_ADDRESS:-${HOST}.sslip.io}"
status_address="${STATUS_ADDRESS:-status.${HOST}.sslip.io}"

cd "$repo_root"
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

echo "Updating host settings for $site_address..."
# host.env is sourced by the host's Bash script, so quote values as shell data.
printf 'ECR_REGISTRY=%q\nSITE_ADDRESS=%q\nSTATUS_ADDRESS=%q\n' "$registry" "$site_address" "$status_address" |
  remote "umask 077 && cat > $DIR/host.env.next && chmod 600 $DIR/host.env.next && mv $DIR/host.env.next $DIR/host.env"

echo "Sending app settings over SSH..."
printf '%s\n' "$app_env" |
  remote "umask 077 && cat > $DIR/app.env.next && chmod 600 $DIR/app.env.next && mv $DIR/app.env.next $DIR/app.env"
unset app_env APP_ENV GEMINI_API_KEY

echo "Logging the host in to ECR..."
aws ecr get-login-password | remote "docker login --username AWS --password-stdin $registry >/dev/null"

remote "$DIR/deploy.sh '$TAG'"
