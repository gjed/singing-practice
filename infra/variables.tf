variable "aws_account_id" {
  description = "ID of the AWS account. The provider refuses any other account."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be a 12-digit AWS account ID."
  }
}

variable "state_passphrase" {
  description = "Passphrase for the state and plan encryption, the same one homelab-aws uses. Set through TF_VAR_state_passphrase, never in a file."
  type        = string
  sensitive   = true

  validation {
    condition     = length(var.state_passphrase) >= 32
    error_message = "state_passphrase must be at least 32 characters."
  }
}

variable "alert_emails" {
  description = "Email addresses that receive the budget alerts. Not in terraform.tfvars, because this repository is public: set TF_VAR_alert_emails or an ignored infra/*.auto.tfvars."
  type        = list(string)

  validation {
    condition     = length(var.alert_emails) > 0 && alltrue([for e in var.alert_emails : can(regex("^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$", e))])
    error_message = "alert_emails must be a non-empty list of email addresses."
  }
}
