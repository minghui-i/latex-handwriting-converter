terraform {
  required_version = ">= 1.10"

  # Bucket and region are supplied to terraform init. setup-state.sh migrates
  # the existing local state before GitHub Actions is allowed to apply.
  backend "s3" {
    key          = "ink2tex/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = var.project
      ManagedBy = "terraform"
    }
  }
}
