locals {
  region = "eu-central-1"

  # Stack-constant tags. Component and Criticality are set per resource, from local.tags_*.
  #
  # Stack is "singing-practice" and not "infra" on purpose: the budget in cost.tf filters on this value, and no
  # other repository in the account uses it. homelab-aws sets Stack to the name of its stack directory, so "infra"
  # could one day collide with another repository's stack.
  default_tags = {
    ManagedBy  = "opentofu"
    Repository = "gjed/singing-practice"
    Stack      = "singing-practice"
  }

  # Allowed values: docs/conventions.md in gjed/homelab-aws. Add a map per component and criticality pair that a
  # resource needs. Add a module only when a second stack reuses them.
  tags_cost = {
    Component   = "cost"
    Criticality = "standard"
  }

  # The conventions have no auth component. "iam" is the nearest: the user pool is the identity provider of the site.
  # "standard" and not "critical": a critical resource needs backup or versioning, and a user pool has neither. Its
  # protection is deletion_protection in cognito.tf.
  tags_auth = {
    Component   = "iam"
    Criticality = "standard"
  }

  # The managed login host. The user pool needs it as the passkey relying party id before the domain resource exists
  # (the domain needs the pool), so it is built here and not read from the domain.
  cognito_domain_host = "${var.cognito_domain_prefix}.auth.${local.region}.amazoncognito.com"

  # Email goes through SES only when both variables are set (variables.tf validates that they come together).
  ses_enabled = var.ses_source_arn != null && var.ses_from_email != null
}
