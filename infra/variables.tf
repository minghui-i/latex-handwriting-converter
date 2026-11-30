variable "aws_region" {
  description = "AWS region to deploy into."
  type        = string
  default     = "us-east-1"
}

variable "project" {
  description = "Name prefix for all resources."
  type        = string
  default     = "ink2tex"
}

variable "instance_type" {
  description = "EC2 instance type. t3.small (2 GiB) fits web + compiler + Caddy + Uptime Kuma."
  type        = string
  default     = "t3.small"
}

variable "root_volume_gb" {
  description = "Root EBS volume size in GiB (Docker images + Kuma data)."
  type        = number
  default     = 20
}

variable "github_repo" {
  description = "GitHub repository (owner/name) allowed to deploy through OIDC."
  type        = string
  default     = "minghui-i/latex-handwriting-converter"
}

variable "github_branch" {
  description = "Branch whose workflow runs may push images and deploy."
  type        = string
  default     = "main"
}

variable "create_github_oidc_provider" {
  description = "Create the GitHub Actions OIDC identity provider. Set false if the account already has one."
  type        = bool
  default     = true
}

variable "compose_version" {
  description = "Docker Compose CLI plugin version installed on the host."
  type        = string
  default     = "v5.8.1"
}
