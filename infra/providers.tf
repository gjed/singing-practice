provider "aws" {
  region = local.region

  # Credentials for any other account cannot plan or apply this stack.
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = local.default_tags
  }
}
