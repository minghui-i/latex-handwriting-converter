locals {
  # Every parameter under this path becomes a line in the host's .env (see deploy/deploy.sh).
  ssm_prefix = "/${var.project}/app"
}

# Terraform creates the parameter with a placeholder and never manages its
# value, so the real key stays out of Terraform state and git. Set it with:
#
#   aws ssm put-parameter --name /ink2tex/app/GEMINI_API_KEY \
#     --type SecureString --overwrite --value "<your key>"
resource "aws_ssm_parameter" "gemini_api_key" {
  name        = "${local.ssm_prefix}/GEMINI_API_KEY"
  description = "Google Gemini API key used by the web container"
  type        = "SecureString"
  value       = "CHANGE_ME"

  lifecycle {
    ignore_changes = [value]
  }
}
