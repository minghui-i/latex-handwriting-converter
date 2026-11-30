output "app_url" {
  description = "Public HTTPS URL of the app (APP_URL GitHub variable)."
  value       = "https://${local.site_host}"
}

output "status_url" {
  description = "Uptime Kuma dashboard (create the admin account on first visit)."
  value       = "https://${local.status_host}"
}

output "public_ip" {
  description = "Deploy target (DEPLOY_HOST GitHub variable)."
  value       = aws_eip.host.public_ip
}

output "instance_id" {
  value = aws_instance.host.id
}

output "ecr_registry" {
  value = local.registry
}

output "ecr_repositories" {
  value = { for k, repo in aws_ecr_repository.app : k => repo.repository_url }
}

output "secret_id" {
  description = "Store app secrets here with `aws secretsmanager put-secret-value`."
  value       = aws_secretsmanager_secret.app.name
}

output "ssh_command" {
  value = "ssh -i ink2tex-deploy ec2-user@${aws_eip.host.public_ip}"
}
