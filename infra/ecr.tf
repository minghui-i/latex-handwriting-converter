locals {
  images = toset(["web", "compiler"])
}

resource "aws_ecr_repository" "app" {
  for_each = local.images

  name                 = "${var.project}-${each.key}"
  image_tag_mutability = "MUTABLE" # "latest" moves; every build is also tagged with its commit SHA
  force_delete         = true      # lets `terraform destroy` remove repositories that still hold images

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "app" {
  for_each   = aws_ecr_repository.app
  repository = each.value.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the 15 most recent images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 15
      }
      action = { type = "expire" }
    }]
  })
}
