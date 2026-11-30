data "aws_vpc" "default" {
  default = true
}

data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-x86_64"]
  }
  filter {
    name   = "architecture"
    values = ["x86_64"]
  }
  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

resource "aws_security_group" "host" {
  name        = "${var.project}-host"
  description = "Public HTTP/HTTPS only; administration goes through SSM Session Manager"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "HTTP (redirects to HTTPS, ACME challenges)"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTP/3"
    from_port   = 443
    to_port     = 443
    protocol    = "udp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    description = "Outbound: ECR, SSM, Gemini API, Lets Encrypt"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# Allocated before the instance so its address can be baked into the hostname.
resource "aws_eip" "host" {
  domain = "vpc"
  tags   = { Name = "${var.project}-host" }
}

locals {
  # sslip.io resolves <ip>.sslip.io (and any subdomain of it) to <ip>, which
  # gives Caddy a real hostname to get a Let's Encrypt certificate for.
  site_host   = "${aws_eip.host.public_ip}.sslip.io"
  status_host = "status.${aws_eip.host.public_ip}.sslip.io"
  registry    = "${data.aws_caller_identity.current.account_id}.dkr.ecr.${var.aws_region}.amazonaws.com"
}

resource "aws_instance" "host" {
  ami                    = data.aws_ami.al2023.id
  instance_type          = var.instance_type
  iam_instance_profile   = aws_iam_instance_profile.host.name
  vpc_security_group_ids = [aws_security_group.host.id]

  metadata_options {
    http_tokens                 = "required" # IMDSv2 only
    http_put_response_hop_limit = 2          # lets containers reach instance credentials if ever needed
  }

  root_block_device {
    volume_size = var.root_volume_gb
    volume_type = "gp3"
    encrypted   = true
  }

  user_data = templatefile("${path.module}/user-data.sh.tftpl", {
    compose_version = var.compose_version
    aws_region      = var.aws_region
    ecr_registry    = local.registry
    ssm_prefix      = local.ssm_prefix
    site_address    = local.site_host
    status_address  = local.status_host
    compose_file    = file("${path.module}/../docker-compose.yml")
    caddyfile       = file("${path.module}/../deploy/Caddyfile")
    deploy_script   = file("${path.module}/../deploy/deploy.sh")
  })
  user_data_replace_on_change = true

  # The AMI parameter updates regularly; don't replace the instance for it.
  lifecycle {
    ignore_changes = [ami]
  }

  tags = { Name = "${var.project}-host" }

  depends_on = [aws_ecr_repository.app, aws_ssm_parameter.gemini_api_key]
}

resource "aws_eip_association" "host" {
  instance_id   = aws_instance.host.id
  allocation_id = aws_eip.host.id
}
