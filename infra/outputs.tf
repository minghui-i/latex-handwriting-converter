output "app_url" {
  description = "Public HTTPS URL, read by CI after terraform apply."
  value       = "https://${local.site_host}"
}

output "status_url" {
  description = "Uptime Kuma dashboard (create the admin account on first visit)."
  value       = "https://${local.status_host}"
}

output "public_ip" {
  description = "Current deploy target, read by CI after terraform apply."
  value       = aws_instance.host.public_ip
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

output "ssh_command" {
  value = "ssh -i ink2tex-deploy ec2-user@${aws_instance.host.public_ip}"
}
