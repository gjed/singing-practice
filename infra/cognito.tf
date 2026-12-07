# Sign-in for the site: one Cognito user pool, a managed login domain and one public app client for the single-page
# site. Anyone can sign up (the community gallery needs it). The sign-in methods are an email one-time code and
# passkeys, no password: see the comments on sign_in_policy for what Cognito forces on that.
#
# Cost: the Essentials plan includes the first 10,000 monthly active users a month for free, per account. A user is
# active in a month when they sign up, sign in or change their account in it. Above that it is 0.015 USD per user, and
# the budget in cost.tf watches it. Plus features, advanced security and SMS are not used, and cost extra.
resource "aws_cognito_user_pool" "main" {
  name = "singing-practice"
  tags = local.tags_auth

  # Passkeys, email-code sign-in and the managed login branding need Essentials or Plus. Not Lite.
  user_pool_tier      = "ESSENTIALS"
  deletion_protection = "ACTIVE"

  # The email address is the username, verified by the code Cognito sends at sign-up. Usernames are case-insensitive,
  # so a user who types Name@Example.com finds the account made with name@example.com.
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  # A changed email address takes effect only after the new address is verified.
  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  # MFA stays off: passkeys with user verification and the email code are the whole sign-in, and the MFA message
  # templates cannot be set with MFA off.
  mfa_configuration = "OFF"

  # Cognito does not let a pool drop PASSWORD from the first factors (the console says "the Password option is always
  # available"; the CloudFormation and CDK tooling fail without it). It is listed because it has to be. Nothing in
  # this stack offers it: the app client below allows no password flow.
  sign_in_policy {
    allowed_first_auth_factors = ["PASSWORD", "EMAIL_OTP", "WEB_AUTHN"]
  }

  # The relying party id is the host passkeys are bound to. It is the managed login host (the prefix domain below),
  # which is what Cognito defaults to, but written down so that a later custom domain does not silently change it.
  # User verification is required: a passkey that does not check the user (PIN, fingerprint, face) is just a file on
  # the device, and the site has nothing else behind the account.
  web_authn_configuration {
    relying_party_id  = local.cognito_domain_host
    user_verification = "required"
  }

  # Sent by Cognito unless both SES variables are set. The default sender is capped at 50 emails a day for the whole
  # account in the region and sends from Cognito's own address. No SES resource is created here: the identity is the
  # maintainer's to arrange, and its ARN comes in through ses_source_arn.
  email_configuration {
    email_sending_account = local.ses_enabled ? "DEVELOPER" : "COGNITO_DEFAULT"
    source_arn            = var.ses_source_arn
    from_email_address    = var.ses_from_email
  }

  # The sign-up verification email, in Italian and English in one message: a pool has one template, and Cognito does
  # not pass the language chosen on the sign-in page to it. Italian first, as the site's default language.
  # The sign-in code email cannot be changed here (its template is the MFA one, rejected with MFA off or the default
  # sender), so it stays Cognito's default English text.
  verification_message_template {
    default_email_option = "CONFIRM_WITH_CODE"
    email_subject        = "Singing Practice: codice di verifica / verification code"
    email_message        = "Il tuo codice di verifica per Singing Practice / Your Singing Practice verification code: {####}"
  }
}
