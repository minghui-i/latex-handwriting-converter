output "app_url" {
  description = "Public HTTPS URL of the app."
  value       = "https://${local.site_host}"
}

output "status_url" {
  description = "Uptime Kuma dashboard (create the admin account on first visit)."
  value       = "https://${local.status_host}"
}

output "public_ip" {
  value = aws_eip.host.public_ip
}

output "instance_id" {
  description = "Set as the INSTANCE_ID GitHub Actions variable."
  value       = aws_instance.host.id
}

output "ecr_registry" {
  value = local.registry
}

output "ecr_repositories" {
  value = { for k, repo in aws_ecr_repository.app : k => repo.repository_url }
}

output "github_actions_role_arn" {
  description = "Set as the AWS_ROLE_ARN GitHub Actions variable."
  value       = aws_iam_role.github_actions.arn
}

output "gemini_parameter_name" {
  description = "Store the Gemini key here with `aws ssm put-parameter --overwrite`."
  value       = aws_ssm_parameter.gemini_api_key.name
}
