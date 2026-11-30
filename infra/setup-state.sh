#!/usr/bin/env bash
# Create a private state bucket and migrate this checkout's existing state.
# Run once from the laptop that holds terraform.tfstate, before enabling CI.
# Optional: TF_STATE_BUCKET, AWS_REGION (defaults to us-east-1).
set -euo pipefail
export AWS_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""
cd "$(dirname "$0")"

account=$(aws sts get-caller-identity --query Account --output text)
bucket="${TF_STATE_BUCKET:-ink2tex-tfstate-${account}-${AWS_REGION}}"

if result=$(aws s3api head-bucket --bucket "$bucket" --expected-bucket-owner "$account" 2>&1); then
  echo "Using state bucket $bucket."
elif grep -qE '\(404\)|Not Found|NoSuchBucket' <<<"$result"; then
  echo "Creating state bucket $bucket..."
  args=(--bucket "$bucket" --region "$AWS_REGION")
  if [ "$AWS_REGION" != us-east-1 ]; then
    args+=(--create-bucket-configuration "LocationConstraint=$AWS_REGION")
  fi
  aws s3api create-bucket "${args[@]}" >/dev/null
else
  printf '%s\n' "$result" >&2
  echo "Cannot access the state bucket. S3 permissions are required for shared Terraform state." >&2
  exit 1
fi

aws s3api put-public-access-block --bucket "$bucket" --expected-bucket-owner "$account" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-versioning --bucket "$bucket" --expected-bucket-owner "$account" \
  --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket "$bucket" --expected-bucket-owner "$account" \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

# Terraform asks before copying state. Do not use -reconfigure here: it would
# skip migrating the local state that tracks the existing EC2/ECR resources.
terraform init -migrate-state \
  -backend-config="bucket=$bucket" \
  -backend-config="region=$AWS_REGION"

printf '\nGitHub Actions variables:\n  TF_STATE_BUCKET=%s\n  AWS_REGION=%s\n' "$bucket" "$AWS_REGION"
echo "If this is a new stack with no existing state, run terraform apply once before enabling CI."
