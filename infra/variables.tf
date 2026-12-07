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

variable "cognito_domain_prefix" {
  description = "Prefix of the Cognito managed login domain, <prefix>.auth.eu-central-1.amazoncognito.com. Unique per region across all AWS accounts, so a taken prefix fails at apply. It is also the passkey relying party id: changing it after users registered passkeys makes those passkeys stop working."
  type        = string
  default     = "gjed-singing-practice"

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", var.cognito_domain_prefix)) && !can(regex("aws|amazon|cognito", var.cognito_domain_prefix))
    error_message = "cognito_domain_prefix must be 1 to 63 lowercase letters, numbers or hyphens, start and end with a letter or number, and not contain aws, amazon or cognito."
  }
}

variable "cognito_callback_urls" {
  description = "Allowed callback URLs of the app client, where Cognito sends the user with the authorization code. Each must be HTTPS, or http://localhost for local development. The callback pages belong to the site, so change these if it moves them."
  type        = list(string)
  default = [
    "https://gjed.github.io/singing-practice/auth/callback/",
    "https://gjed.github.io/singing-practice/en/auth/callback/",
    "http://localhost:1313/singing-practice/auth/callback/",
  ]

  validation {
    condition     = length(var.cognito_callback_urls) > 0 && alltrue([for u in var.cognito_callback_urls : can(regex("^(https://[^/[:space:]#*]+|http://localhost(:[0-9]+)?)(/[^[:space:]#*]*)?$", u))])
    error_message = "cognito_callback_urls must be a non-empty list of HTTPS or http://localhost URLs, without a fragment or a wildcard."
  }
}

variable "cognito_logout_urls" {
  description = "Allowed sign-out URLs of the app client, where Cognito sends the user after sign-out. Each must be HTTPS, or http://localhost for local development."
  type        = list(string)
  default = [
    "https://gjed.github.io/singing-practice/",
    "https://gjed.github.io/singing-practice/en/",
    "http://localhost:1313/singing-practice/",
  ]

  validation {
    condition     = length(var.cognito_logout_urls) > 0 && alltrue([for u in var.cognito_logout_urls : can(regex("^(https://[^/[:space:]#*]+|http://localhost(:[0-9]+)?)(/[^[:space:]#*]*)?$", u))])
    error_message = "cognito_logout_urls must be a non-empty list of HTTPS or http://localhost URLs, without a fragment or a wildcard."
  }
}

variable "dns_zone" {
  description = "DNS zone at the DNS host (Hetzner) that holds the records of ses_domain, the maintainer's domain. The dns_records output gives record names relative to it, as the Hetzner DNS console and API take them. Nothing is created in it."
  type        = string
  default     = "pernigo.dev"

  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.dns_zone))
    error_message = "dns_zone must be a lowercase domain name such as example.com."
  }
}

variable "ses_domain" {
  description = "Sending subdomain of the SES identity in ses.tf: the domain of the sign-in emails' From address, the one the DKIM, DMARC and MAIL FROM records are made for. A subdomain, not the root domain, so the root domain's mail reputation stays separate. Changing it replaces the identity, with new DKIM tokens: turn ses_sending_enabled off and apply first, then add the DNS records again."
  type        = string
  default     = "auth.pernigo.dev"

  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.){2,}[a-z]{2,63}$", var.ses_domain)) && endswith(var.ses_domain, ".${var.dns_zone}")
    error_message = "ses_domain must be a lowercase hostname with at least three labels, a subdomain of dns_zone such as auth.pernigo.dev."
  }
}

variable "ses_sending_enabled" {
  description = "Whether the user pool sends its emails through the SES identity of ses.tf (DEVELOPER sending) instead of the Cognito default sender. Keep false for the first apply, which creates the identity: a pool pointed at an identity that is not verified yet cannot send its sign-up emails. Set true after the DNS records are added and the identity is verified, and the account is out of the SES sandbox. The plan fails while the identity is not verified. Do not combine with ses_source_arn."
  type        = bool
  default     = false
}

variable "ses_dmarc_report_email" {
  description = "Address that receives the DMARC aggregate reports of ses_domain, added to the DMARC record as rua. It must be on dns_zone (or a subdomain of it): receivers send reports to another domain only if that domain publishes an authorization record (RFC 7489, section 7.1), which a mailbox provider does not. Null (the default) publishes the record without reporting. Not in terraform.tfvars, because this repository is public: set TF_VAR_ses_dmarc_report_email or an ignored infra/*.auto.tfvars."
  type        = string
  default     = null

  validation {
    condition     = var.ses_dmarc_report_email == null || (can(regex("^[^@[:space:];,\"]+@[^@[:space:];,\"]+\\.[^@[:space:];,\"]+$", var.ses_dmarc_report_email)) && (endswith(var.ses_dmarc_report_email, "@${var.dns_zone}") || endswith(var.ses_dmarc_report_email, ".${var.dns_zone}")))
    error_message = "ses_dmarc_report_email must be an email address on dns_zone (pernigo.dev) or a subdomain of it: reports are not sent to another domain."
  }
}

variable "ses_source_arn" {
  description = "ARN of an Amazon SES identity that the stack does not manage, to send the user pool's emails. Null (the default) sends them with the Cognito default sender, which is capped at 50 emails a day for the whole account, or with the identity of ses.tf when ses_sending_enabled is true. Set it together with ses_from_email. The identity must be in eu-central-1, us-east-1, us-west-2 or eu-west-1, and out of the SES sandbox."
  type        = string
  default     = null

  validation {
    condition     = var.ses_source_arn == null || can(regex("^arn:aws:ses:(eu-central-1|us-east-1|us-west-2|eu-west-1):[0-9]{12}:identity/.+$", var.ses_source_arn))
    error_message = "ses_source_arn must be the ARN of an SES identity in eu-central-1, us-east-1, us-west-2 or eu-west-1."
  }

  validation {
    condition     = var.ses_sending_enabled || (var.ses_source_arn == null) == (var.ses_from_email == null)
    error_message = "ses_source_arn and ses_from_email must be set together, or both left null."
  }

  validation {
    condition     = !var.ses_sending_enabled || var.ses_source_arn == null
    error_message = "ses_source_arn is for an identity the stack does not manage: leave it null when ses_sending_enabled is true."
  }
}

variable "ses_from_email" {
  description = "From address of the user pool's emails, on the SES identity of ses_source_arn: an address or \"Name <address>\". Null (the default) keeps the Cognito default sender and its address, or with ses_sending_enabled uses Singing Practice <noreply@ses_domain>. Set it together with ses_source_arn."
  type        = string
  default     = null

  validation {
    condition     = var.ses_from_email == null || can(regex("^([^<>@\"]+ <[^<>@[:space:]]+@[^<>@[:space:]]+\\.[^<>@[:space:]]+>|[^<>@[:space:]]+@[^<>@[:space:]]+\\.[^<>@[:space:]]+)$", var.ses_from_email))
    error_message = "ses_from_email must be an email address or \"Name <address>\"."
  }
}

variable "api_site_origin" {
  description = "Origin of the site, the one browser origin the API's CORS allows besides api_local_origin: https://<host>, no path. Change it if the site moves to another host, for example a custom domain."
  type        = string
  default     = "https://gjed.github.io"

  validation {
    condition     = can(regex("^https://[^/[:space:]*]+$", var.api_site_origin))
    error_message = "api_site_origin must be an HTTPS origin (https://<host>) without a path or a wildcard."
  }
}

variable "api_local_origin" {
  description = "Origin of the local Hugo server, also allowed by the API's CORS: http://localhost or http://localhost:<port>. Null removes it, for an API that only the published site may call."
  type        = string
  default     = "http://localhost:1313"

  validation {
    condition     = var.api_local_origin == null || can(regex("^http://localhost(:[0-9]{1,5})?$", var.api_local_origin))
    error_message = "api_local_origin must be http://localhost or http://localhost:<port>, or null."
  }
}

variable "api_throttle_rate" {
  description = "Requests a second the API accepts on each route, sustained. Above it API Gateway answers 429. A request that gets through costs about 1.1 USD per million (HTTP API, eu-central-1) once the free allowance is used, so this bounds the bill: 2 a second on one route for a whole month is about 5.8 USD. The routes that write much or cost much (the heavy ones in apigateway.tf) are held to 1 a second whatever this is."
  type        = number
  default     = 2

  validation {
    condition     = var.api_throttle_rate >= 1 && var.api_throttle_rate <= 20 && floor(var.api_throttle_rate) == var.api_throttle_rate
    error_message = "api_throttle_rate must be a whole number from 1 to 20."
  }
}

variable "api_throttle_burst" {
  description = "Requests a route accepts at once, above its sustained rate, before API Gateway answers 429. At least api_throttle_rate."
  type        = number
  default     = 5

  validation {
    condition     = var.api_throttle_burst >= 1 && var.api_throttle_burst <= 100 && floor(var.api_throttle_burst) == var.api_throttle_burst
    error_message = "api_throttle_burst must be a whole number from 1 to 100."
  }

  validation {
    condition     = var.api_throttle_burst >= var.api_throttle_rate
    error_message = "api_throttle_burst must be at least api_throttle_rate."
  }
}

variable "api_log_retention_days" {
  description = "Days the API's logs are kept: the access log of the gateway and the log of the function. Neither holds an address, an IP, a token or a user id. One of the values CloudWatch Logs allows."
  type        = number
  default     = 14

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.api_log_retention_days)
    error_message = "api_log_retention_days must be a retention period CloudWatch Logs supports: 1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288 or 3653."
  }
}
