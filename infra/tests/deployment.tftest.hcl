mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }

  mock_resource "aws_instance" {
    defaults = { public_ip = "198.51.100.42" }
  }
}

run "deploy_to_the_instance_address" {
  command = apply

  variables {
    ssh_public_key = "ssh-ed25519 mock-public-key"
  }

  assert {
    condition     = output.public_ip == "198.51.100.42"
    error_message = "Deployment must use the instance's current public IP."
  }

  assert {
    condition     = output.app_url == "https://198.51.100.42.sslip.io" && output.status_url == "https://status.198.51.100.42.sslip.io"
    error_message = "HTTPS hostnames must follow the current deployment address."
  }
}
