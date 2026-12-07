# The sender of the sign-in emails: an Amazon SES domain identity for a subdomain of pernigo.dev (ses_domain), with Easy
# DKIM and a custom MAIL FROM domain. The stack creates NO DNS records. The DNS of pernigo.dev is hosted at Hetzner, and
# this stack has no Hetzner provider and no Hetzner token, so the maintainer adds the records by hand, once, from the
# dns_records output (docs/infra.md, "Sending sign-in emails from pernigo.dev"). Moving them into the stack later is
# possible (Hetzner has an OpenTofu provider, hetznercloud/hcloud, which manages its DNS zones) and is not part of this.
#
# Region: the identity is in the provider's region, eu-central-1, the pool's. Cognito requires its SES identity in a
# Region that its table of supported Regions lists for the pool's Region. For a Frankfurt pool that is eu-central-1
# itself, or us-east-1, us-west-2 or eu-west-1 (the "backwards compatible" option), and Cognito recommends the pool's own
# Region for best performance. No sending authorization policy is needed: that is only for the Cognito default sender
# with a custom From address, or for an identity in an alternate Region. With DEVELOPER sending Cognito gets its access
# through a service-linked role in the account, which Cognito creates when the pool switches (iam:CreateServiceLinkedRole).
#
# Why SES v2: the v2 identity needs only the three DKIM CNAME records to verify a domain (the v1 resource also wants a
# separate _amazonses TXT record), and its ARN, arn:aws:ses:<region>:<account>:identity/<domain>, is the one Cognito's
# source_arn takes.
#
# Why a subdomain and not pernigo.dev: the root domain's mail (people, other services) keeps its own reputation, and a
# problem with sign-in mail, such as a spam wave of sign-ups, cannot lower it.
resource "aws_sesv2_email_identity" "sender" {
  email_identity = var.ses_domain
  tags           = local.tags_email

  # Easy DKIM: SES holds the key and signs, and publishes three tokens that become the CNAME records. 2048 bits is also
  # the default, written down so that it stays so.
  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

# Messages carry a MAIL FROM (envelope) domain under our control, bounce.<ses_domain>, instead of amazonses.com. DMARC
# passes through aligned DKIM alone, so this is not required for it; it adds an aligned SPF as a second path, and keeps
# bounces on our own domain, for the price of two more records (an MX and an SPF TXT). The MAIL FROM domain must be a
# subdomain of the identity and used for nothing else.
#
# USE_DEFAULT_VALUE: if the MX record is missing or later removed, SES falls back to its amazonses.com MAIL FROM and the
# mail still goes out (DKIM still aligns, so DMARC still passes). REJECT_MESSAGE would instead refuse every sign-in
# email on a DNS mistake, which costs more than the lost SPF alignment.
resource "aws_sesv2_email_identity_mail_from_attributes" "sender" {
  email_identity         = aws_sesv2_email_identity.sender.email_identity
  mail_from_domain       = local.ses_mail_from_domain
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}
