data "aws_caller_identity" "current" {}

# App secrets as one JSON object, e.g. {"GEMINI_API_KEY": "..."}. Terraform
# creates only the container; the value is set with
#   aws secretsmanager put-secret-value --secret-id ink2tex/app --secret-string '{"GEMINI_API_KEY":"..."}'
# so it never appears in git or Terraform state. The deploy script reads it
# with the deployer's credentials and writes it to the host over SSH.
resource "aws_secretsmanager_secret" "app" {
  name        = "${var.project}/app"
  description = "Runtime secrets for the ${var.project} web container"

  # Delete immediately on destroy so the name can be reused by a fresh apply.
  recovery_window_in_days = 0
}
