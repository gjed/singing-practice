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

  # The SES identity: "edge" because it is what the internet sees of the site's mail (the DNS-verified sender), and
  # "standard" because losing it stops sign-up emails but loses no data, and it is rebuilt by an apply and three DNS
  # records. Not "critical", which would need backup or versioning.
  tags_email = {
    Component   = "edge"
    Criticality = "standard"
  }

  # The API's data and its code. "storage" and "compute" are conventions components. "standard" and not "critical" for the
  # table, although it holds the only server copy of what users sync: a critical resource needs backup or versioning and
  # alerting, and this stack has no alarm yet. The table has point-in-time recovery and deletion protection (dynamodb.tf).
  tags_storage = {
    Component   = "storage"
    Criticality = "standard"
  }

  tags_compute = {
    Component   = "compute"
    Criticality = "standard"
  }

  # The API Gateway front door: "edge" is the conventions component for what the internet reaches first.
  tags_edge = {
    Component   = "edge"
    Criticality = "standard"
  }

  # Logs are rebuilt by running the API, and expire on their own.
  tags_logs = {
    Component   = "monitoring"
    Criticality = "disposable"
  }

  # The issuer of the tokens of the user pool: the "iss" claim, which the API's JWT authorizer checks.
  cognito_issuer = "https://cognito-idp.${local.region}.amazonaws.com/${aws_cognito_user_pool.main.id}"

  # The browser origins the API's CORS allows. The local one is dropped when its variable is null.
  api_cors_origins = compact([var.api_site_origin, var.api_local_origin])

  # The managed login host. The user pool needs it as the passkey relying party id before the domain resource exists
  # (the domain needs the pool), so it is built here and not read from the domain.
  cognito_domain_host = "${var.cognito_domain_prefix}.auth.${local.region}.amazoncognito.com"

  # Email goes through SES when the flag is on (the identity of ses.tf sends), or when both variables are set (an identity
  # that the stack does not manage; variables.tf validates that they come together and that the flag is off then).
  ses_enabled = var.ses_sending_enabled || (var.ses_source_arn != null && var.ses_from_email != null)

  ses_mail_from_domain = "bounce.${var.ses_domain}"
  ses_default_from     = "Singing Practice <noreply@${var.ses_domain}>"
  ses_from_email       = coalesce(var.ses_from_email, local.ses_default_from)

  # What the user pool is given. The stack's own identity only when the flag is on, never before: a pool pointed at an
  # identity that is not verified yet cannot send its sign-up emails.
  pool_ses_source_arn = var.ses_sending_enabled ? aws_sesv2_email_identity.sender.arn : var.ses_source_arn
  pool_ses_from_email = var.ses_sending_enabled ? local.ses_from_email : var.ses_from_email

  # The DNS records the maintainer adds by hand at Hetzner. Hetzner takes a record name relative to the zone (its API says
  # it must not end with a dot or the zone name), so ses_domain_label is ses_domain without the zone: auth for
  # auth.pernigo.dev. The CNAME and MX targets are complete names with a trailing dot, and the TXT values carry the quotes
  # Hetzner requires. The DKIM tokens are known after the identity is created.
  ses_domain_label = trimsuffix(var.ses_domain, ".${var.dns_zone}")

  ses_dns_records = concat(
    [
      for token in aws_sesv2_email_identity.sender.dkim_signing_attributes[0].tokens : {
        name     = "${token}._domainkey.${local.ses_domain_label}"
        type     = "CNAME"
        value    = "${token}.dkim.amazonses.com."
        priority = null
      }
    ],
    [
      {
        name     = "bounce.${local.ses_domain_label}"
        type     = "MX"
        value    = "feedback-smtp.${local.region}.amazonses.com."
        priority = 10
      },
      {
        name     = "bounce.${local.ses_domain_label}"
        type     = "TXT"
        value    = "\"v=spf1 include:amazonses.com ~all\""
        priority = null
      },
      {
        name     = "_dmarc.${local.ses_domain_label}"
        type     = "TXT"
        value    = "\"v=DMARC1; p=none${var.ses_dmarc_report_email == null ? "" : "; rua=mailto:${var.ses_dmarc_report_email}"}\""
        priority = null
      },
    ],
  )
}
