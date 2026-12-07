terraform {
  required_version = ">= 1.13.9, < 2.0.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.12"
    }

    # Zips the built handler (api/dist/index.mjs) for the Lambda function in lambda.tf.
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }

  # Backend blocks cannot use variables: every value is a literal. The bucket and the role live in
  # gjed/homelab-aws, which creates the role from its consumer_roles entry "singing-practice/infra".
  backend "s3" {
    bucket       = "gjed-homelab-tfstate"
    key          = "singing-practice/infra/terraform.tfstate"
    region       = "eu-central-1"
    use_lockfile = true

    assume_role = {
      # State role from homelab-aws. MFA for the operator (docs/infra.md).
      role_arn = "arn:aws:iam::884725729277:role/homelab-tfstate-singing-practice-infra"
    }
  }

  # Same passphrase and same settings as homelab-aws and its other consumers (one escrow item). State and plans
  # are encrypted, and unencrypted data is rejected (enforced = true).
  encryption {
    key_provider "pbkdf2" "state" {
      passphrase = var.state_passphrase
    }

    method "aes_gcm" "state" {
      keys = key_provider.pbkdf2.state
    }

    state {
      method   = method.aes_gcm.state
      enforced = true
    }

    plan {
      method   = method.aes_gcm.state
      enforced = true
    }
  }
}
