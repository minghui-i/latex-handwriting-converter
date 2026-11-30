#!/usr/bin/env bash
# Reports which AWS actions the current credentials may use for this project.
# Read-only: it uses describe/list calls, EC2 --dry-run, and the IAM policy
# simulator. It creates nothing and prints no secret values.
#
#   AWS_REGION=us-east-1 infra/check-permissions.sh
set -uo pipefail
export AWS_REGION="${AWS_REGION:-us-east-1}" AWS_PAGER=""

probe() {
  local label="$1"; shift
  local out
  out=$("$@" 2>&1)
  local rc=$?
  if [ $rc -eq 0 ] || grep -q "DryRunOperation" <<<"$out"; then
    printf '  %-8s %s\n' "ALLOWED" "$label"
  elif grep -qiE "AccessDenied|UnauthorizedOperation|not authorized|explicit deny" <<<"$out"; then
    printf '  %-8s %s\n' "DENIED" "$label"
  else
    printf '  %-8s %s: %s\n' "UNKNOWN" "$label" "$(tr '\n' ' ' <<<"$out" | cut -c1-160)"
  fi
}

echo "== Identity"
arn=$(aws sts get-caller-identity --query Arn --output text) || { echo "No working AWS credentials."; exit 1; }
echo "  $arn  (region $AWS_REGION)"
user="${arn##*/}"

echo "== Policies attached to this user (if readable)"
aws iam list-attached-user-policies --user-name "$user" --query 'AttachedPolicies[].PolicyName' --output text 2>/dev/null | tr '\t' '\n' | sed 's/^/  managed: /'
aws iam list-user-policies --user-name "$user" --query 'PolicyNames' --output text 2>/dev/null | tr '\t' '\n' | sed 's/^/  inline:  /'
for g in $(aws iam list-groups-for-user --user-name "$user" --query 'Groups[].GroupName' --output text 2>/dev/null); do
  echo "  group $g:"
  aws iam list-attached-group-policies --group-name "$g" --query 'AttachedPolicies[].PolicyName' --output text 2>/dev/null | tr '\t' '\n' | sed 's/^/    managed: /'
  aws iam list-group-policies --group-name "$g" --query 'PolicyNames' --output text 2>/dev/null | tr '\t' '\n' | sed 's/^/    inline:  /'
done

echo "== Policy simulator (most precise, if allowed)"
actions=(
  ec2:RunInstances ec2:CreateSecurityGroup ec2:AllocateAddress ec2:AssociateAddress
  ecr:CreateRepository ecr:PutLifecyclePolicy ecr:GetAuthorizationToken
  ssm:PutParameter ssm:GetParameter ssm:SendCommand ssm:StartSession
  secretsmanager:CreateSecret secretsmanager:GetSecretValue
  iam:CreateRole iam:AttachRolePolicy iam:PutRolePolicy iam:CreateInstanceProfile
  iam:AddRoleToInstanceProfile iam:PassRole iam:CreateOpenIDConnectProvider
  s3:CreateBucket lambda:CreateFunction ecs:CreateCluster
)
if sim=$(aws iam simulate-principal-policy --policy-source-arn "$arn" --action-names "${actions[@]}" \
    --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text 2>&1); then
  while IFS= read -r line; do echo "  $line"; done <<<"$sim"
else
  echo "  simulator not allowed; falling back to direct probes"
fi

echo "== EC2"
probe "ec2:DescribeImages" aws ec2 describe-images --owners amazon --filters 'Name=name,Values=al2023-ami-2023.*-x86_64' --max-items 1
probe "ec2:DescribeVpcs" aws ec2 describe-vpcs --filters Name=isDefault,Values=true
ami=$(aws ec2 describe-images --owners amazon --filters 'Name=name,Values=al2023-ami-2023.*-x86_64' \
  --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text 2>/dev/null)
if [ -n "$ami" ] && [ "$ami" != "None" ]; then
  probe "ec2:RunInstances t3.small (dry run)" aws ec2 run-instances --dry-run --image-id "$ami" --instance-type t3.small
  probe "ec2:RunInstances t3.micro (dry run)" aws ec2 run-instances --dry-run --image-id "$ami" --instance-type t3.micro
fi
vpc=$(aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text 2>/dev/null)
probe "ec2:CreateSecurityGroup (dry run)" aws ec2 create-security-group --dry-run --group-name ink2tex-permcheck --description permcheck ${vpc:+--vpc-id "$vpc"}
probe "ec2:AllocateAddress (dry run)" aws ec2 allocate-address --dry-run --domain vpc

echo "== ECR"
probe "ecr:DescribeRepositories" aws ecr describe-repositories --max-items 1
probe "ecr:GetAuthorizationToken" aws ecr get-authorization-token --query 'authorizationData[0].expiresAt'

echo "== Secrets"
probe "ssm:DescribeParameters" aws ssm describe-parameters --max-items 1
probe "secretsmanager:ListSecrets" aws secretsmanager list-secrets --max-items 1

echo "== IAM (reads; creation can only be checked by the simulator above)"
probe "iam:ListRoles" aws iam list-roles --max-items 1
probe "iam:ListOpenIDConnectProviders" aws iam list-open-id-connect-providers
echo "  Existing instance profiles (one could be reused instead of creating a role):"
aws iam list-instance-profiles --query 'InstanceProfiles[].[InstanceProfileName,Roles[0].RoleName]' --output text 2>/dev/null | sed 's/^/    /' || echo "    (not readable)"
echo "  Existing roles mentioning ec2/lab/github/deploy:"
aws iam list-roles --query 'Roles[].RoleName' --output text 2>/dev/null | tr '\t' '\n' | grep -iE 'ec2|lab|github|deploy|ssm' | sed 's/^/    /' || true
