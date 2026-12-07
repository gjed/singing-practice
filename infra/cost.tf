# A 5 USD monthly guard on this project's own resources. It sits beside the account-wide 10 USD "homelab-monthly"
# budget in gjed/homelab-aws, which stays the account guard.
#
# The filter works because "Stack" is an activated cost allocation tag in homelab-aws. The budget only sees the
# cost of resources that carry the tag, which provider default_tags gives every taggable resource in this stack.
# Untagged costs and resources outside this stack are not counted here, only by the account budget.
resource "aws_budgets_budget" "monthly" {
  name         = "singing-practice-monthly"
  budget_type  = "COST"
  limit_amount = "5"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  tags         = local.tags_cost

  # Format "user:<TagKey>$<TagValue>".
  cost_filter {
    name   = "TagKeyValue"
    values = [format("user:Stack$%s", local.default_tags.Stack)]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.alert_emails
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = var.alert_emails
  }
}
