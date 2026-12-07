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
}
