mock_provider "aws" {}

variables {
  aws_account_id   = "123456789012"
  state_passphrase = "0123456789abcdef0123456789abcdef"
  alert_emails     = ["alerts@example.com", "second@example.com"]
}

run "budget_is_5_usd_per_month" {
  command = plan

  assert {
    condition     = aws_budgets_budget.monthly.name == "singing-practice-monthly" && aws_budgets_budget.monthly.budget_type == "COST"
    error_message = "budget must be the COST budget singing-practice-monthly"
  }

  assert {
    condition     = aws_budgets_budget.monthly.limit_amount == "5" && aws_budgets_budget.monthly.limit_unit == "USD" && aws_budgets_budget.monthly.time_unit == "MONTHLY"
    error_message = "budget must be 5 USD per month"
  }
}

run "budget_has_both_thresholds" {
  command = plan

  assert {
    condition     = length(aws_budgets_budget.monthly.notification) == 2
    error_message = "budget must have exactly two notifications"
  }

  assert {
    condition     = contains([for n in aws_budgets_budget.monthly.notification : "${n.comparison_operator}-${n.threshold}-${n.threshold_type}-${n.notification_type}"], "GREATER_THAN-80-PERCENTAGE-ACTUAL")
    error_message = "budget must alert at 80% ACTUAL"
  }

  assert {
    condition     = contains([for n in aws_budgets_budget.monthly.notification : "${n.comparison_operator}-${n.threshold}-${n.threshold_type}-${n.notification_type}"], "GREATER_THAN-100-PERCENTAGE-FORECASTED")
    error_message = "budget must alert at 100% FORECASTED"
  }

  assert {
    condition = alltrue([
      for n in aws_budgets_budget.monthly.notification : toset(n.subscriber_email_addresses) == toset(var.alert_emails)
    ])
    error_message = "every budget notification must go to every alert email"
  }
}

run "budget_filters_on_the_stack_tag" {
  command = plan

  assert {
    condition     = length(aws_budgets_budget.monthly.cost_filter) == 1
    error_message = "budget must have exactly one cost filter"
  }

  assert {
    condition     = [for f in aws_budgets_budget.monthly.cost_filter : "${f.name}=${join(",", f.values)}"] == ["TagKeyValue=user:Stack$singing-practice"]
    error_message = "budget must filter on the Stack tag value singing-practice"
  }

  assert {
    condition     = local.default_tags.Stack == "singing-practice"
    error_message = "the Stack default tag must be singing-practice, the value the budget filters on"
  }
}

run "resources_have_component_and_criticality_tags" {
  command = plan

  assert {
    condition     = aws_budgets_budget.monthly.tags["Component"] == "cost" && aws_budgets_budget.monthly.tags["Criticality"] == "standard"
    error_message = "the budget must carry Component=cost and Criticality=standard"
  }
}

run "default_tags_are_constant" {
  command = plan

  assert {
    condition     = local.default_tags == { ManagedBy = "opentofu", Repository = "gjed/singing-practice", Stack = "singing-practice" }
    error_message = "default_tags must be ManagedBy, Repository and Stack only"
  }
}

run "invalid_aws_account_id_fails" {
  command = plan

  variables {
    aws_account_id = "1234"
  }

  expect_failures = [var.aws_account_id]
}

run "short_state_passphrase_fails" {
  command = plan

  variables {
    state_passphrase = "too-short"
  }

  expect_failures = [var.state_passphrase]
}

run "empty_alert_emails_fail" {
  command = plan

  variables {
    alert_emails = []
  }

  expect_failures = [var.alert_emails]
}

run "invalid_alert_emails_fail" {
  command = plan

  variables {
    alert_emails = ["not-an-email"]
  }

  expect_failures = [var.alert_emails]
}
