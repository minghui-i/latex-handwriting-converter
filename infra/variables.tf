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

variable "ssh_public_key" {
  description = "Public half of the deploy key (contents of ink2tex-deploy.pub). The private half goes in the SSH_PRIVATE_KEY GitHub secret."
  type        = string

  validation {
    condition     = can(regex("^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256) ", var.ssh_public_key))
    error_message = "Paste an OpenSSH public key, e.g. the contents of ink2tex-deploy.pub."
  }
}

variable "ssh_cidrs" {
  description = "Who may reach port 22. Key-only auth; GitHub-hosted runners have no fixed IPs, so CI deploys need 0.0.0.0/0."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "compose_version" {
  description = "Docker Compose CLI plugin version installed on the host."
  type        = string
  default     = "v5.8.1"
}
