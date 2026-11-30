data "aws_caller_identity" "current" {}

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
  description = "Public HTTP/HTTPS, plus key-only SSH for deploys"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "SSH (key-only) for deploys"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = var.ssh_cidrs
  }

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
    description = "Outbound: ECR, Gemini API, Lets Encrypt"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

locals {
  # sslip.io resolves <ip>.sslip.io (and any subdomain of it) to <ip>, which
  # gives Caddy a real hostname to get a Let's Encrypt certificate for.
  site_host   = "${aws_instance.host.public_ip}.sslip.io"
  status_host = "status.${aws_instance.host.public_ip}.sslip.io"
  registry    = "${data.aws_caller_identity.current.account_id}.dkr.ecr.${var.aws_region}.amazonaws.com"
}

resource "aws_key_pair" "deploy" {
  key_name   = "${var.project}-deploy"
  public_key = var.ssh_public_key
}

# No instance profile: the course account can't create IAM roles. The host
# holds no AWS credentials at all; the deployer logs it in to ECR and hands it
# the app secrets over SSH on each deploy.
resource "aws_instance" "host" {
  associate_public_ip_address = true
  ami                         = data.aws_ami.al2023.id
  instance_type               = var.instance_type
  key_name                    = aws_key_pair.deploy.key_name
  vpc_security_group_ids      = [aws_security_group.host.id]

  metadata_options {
    http_tokens = "required" # IMDSv2 only
  }

  root_block_device {
    volume_size = var.root_volume_gb
    volume_type = "gp3"
    encrypted   = true
  }

  # Only installs Docker. The deploy script writes host settings using this
  # instance's current public IP, which can change after a stop/start.
  user_data = templatefile("${path.module}/user-data.sh.tftpl", {
    compose_version = var.compose_version
  })
  user_data_replace_on_change = true

  # New AMIs are published regularly; don't replace the instance for them.
  lifecycle {
    ignore_changes = [ami]
  }

  tags = { Name = "${var.project}-host" }
}
