# Sign-in for the site: one Cognito user pool, a managed login domain and one public app client for the single-page
# site. Anyone can sign up (the community gallery needs it). The sign-in methods are a passkey, an email one-time code
# and a password. Password sign-in is allowed on purpose, which reverses the "email code and passkeys only" answer of
# issue #40 (it is also what Cognito forces: a pool cannot drop PASSWORD). No social identity providers.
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

  # MFA stays off: Cognito does not allow required MFA together with the email code, and optional MFA would stop
  # users who set it up from signing in with a passkey or code. Passwords keep Cognito's default policy.
  mfa_configuration = "OFF"

  # A forgotten password is reset by a code sent to the verified email address.
  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  # Password sign-in is allowed, next to the email code and the passkey (Cognito could not drop it anyway: the console
  # says "the Password option is always available"). Which method a user sees first is not configurable: the preferred
  # factor (PREFERRED_CHALLENGE) is a parameter of the sign-in API calls, and neither this resource, the app client
  # nor the managed login branding has a setting for it.
  sign_in_policy {
    allowed_first_auth_factors = ["PASSWORD", "EMAIL_OTP", "WEB_AUTHN"]
  }

  # The relying party id is left to Cognito's default, the pool's prefix domain (the managed login host). Setting the
  # prefix domain explicitly fails on create: the domain resource below needs the pool, so it does not exist yet and
  # Cognito refuses the id. A later custom domain needs the relying party set to it in the same change.
  # User verification is required: a passkey that does not check the user (PIN, fingerprint, face) is just a file on
  # the device, and the site has nothing else behind the account.
  web_authn_configuration {
    user_verification = "required"
  }

  # Sent by Cognito itself until ses_sending_enabled is true (the identity of ses.tf sends) or both ses_source_arn and
  # ses_from_email are set (an identity the stack does not manage). The default sender is capped at 50 emails a day for
  # the whole account in the region and sends from Cognito's own address.
  #
  # The flag stays false until the identity is verified: a pool pointed at an unverified identity cannot send its
  # sign-up emails. The precondition makes the plan fail instead (it is checked at apply when the identity does not
  # exist yet). Sandbox status is not visible to the provider, so leaving the sandbox is on the maintainer
  # (docs/infra.md).
  email_configuration {
    email_sending_account = local.ses_enabled ? "DEVELOPER" : "COGNITO_DEFAULT"
    source_arn            = local.pool_ses_source_arn
    from_email_address    = local.pool_ses_from_email
  }

  lifecycle {
    precondition {
      condition     = !var.ses_sending_enabled || aws_sesv2_email_identity.sender.verified_for_sending_status
      error_message = "ses_sending_enabled is true but the SES identity ${var.ses_domain} is not verified yet. Add the DNS records from the dns_records output, wait until SES verifies the identity, then plan again."
    }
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

# The managed login (version 2, the one with branding and passkeys) on a Cognito prefix domain. No custom domain, so
# no certificate. The domain exists before the branding and the client's sign-in pages.
resource "aws_cognito_user_pool_domain" "main" {
  domain                = var.cognito_domain_prefix
  user_pool_id          = aws_cognito_user_pool.main.id
  managed_login_version = 2
}

# The app client of the single-page site. A public client: it has no secret, because code running in a browser cannot
# keep one. The authorization code grant with PKCE is the only flow; there is no implicit grant.
resource "aws_cognito_user_pool_client" "site" {
  name         = "singing-practice-site"
  user_pool_id = aws_cognito_user_pool.main.id

  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  supported_identity_providers         = ["COGNITO"]

  # aws.cognito.signin.user.admin lets a signed-in user call the user pool API with their own access token, which is
  # how they delete their own account (issue #33). openid and email give the id token and the address.
  allowed_oauth_scopes = ["openid", "email", "aws.cognito.signin.user.admin"]

  callback_urls = var.cognito_callback_urls
  logout_urls   = var.cognito_logout_urls

  # Managed login's choice-based sign-in is ALLOW_USER_AUTH, and it carries the password, email-code and passkey choices
  # that sign_in_policy allows. The direct password flows (ALLOW_USER_PASSWORD_AUTH, ALLOW_USER_SRP_AUTH) are for apps
  # that build their own sign-in form and send the password themselves: not needed.
  #
  # ALLOW_REFRESH_TOKEN_AUTH is left out on purpose: Cognito refuses it on a client with refresh token rotation (create
  # fails with "ALLOW_REFRESH_TOKEN_AUTH is not a permitted ExplicitAuthFlow when refresh token rotation is enabled").
  # The flow only enables the REFRESH_TOKEN_AUTH call of InitiateAuth, which the site never makes: it refreshes at the
  # OAuth token endpoint (grant_type=refresh_token, site/assets/js/auth.ts), which works with rotation on and returns the
  # new refresh token.
  explicit_auth_flows = ["ALLOW_USER_AUTH"]

  # LEGACY, not ENABLED: with ENABLED, managed login answers an unknown address as if it had sent a code, so a visitor
  # with no account waits for an email that never comes and gets no hint to create one. LEGACY makes it say the account
  # does not exist. The cost is that anyone can check whether an address has an account (user enumeration), accepted for
  # this site (#227).
  prevent_user_existence_errors = "LEGACY"
  enable_token_revocation       = true

  access_token_validity  = 1
  id_token_validity      = 1
  refresh_token_validity = 30

  token_validity_units {
    access_token  = "hours"
    id_token      = "hours"
    refresh_token = "days"
  }

  # Each refresh returns a new refresh token and retires the old one. The short grace period keeps two tabs that
  # refresh at the same moment from signing the user out.
  refresh_token_rotation {
    feature                    = "ENABLED"
    retry_grace_period_seconds = 10
  }
}

# Managed login branding for the site's client: the colours of the site (the Tangerine palette of
# site/data/themes.yaml, light and dark) and nothing else. Cognito cannot change the text of the pages, only localise it
# (docs/infra.md), and there is no logo or other image here: the project has none made for this, and an image is not
# guessed. Unlisted settings keep Cognito's defaults. Colours are rrggbbaa.
locals {
  branding_settings = {
    categories = {
      global = {
        colorSchemeMode = "DYNAMIC"
      }
    }

    components = {
      pageBackground = {
        image     = { enabled = false }
        lightMode = { color = "f2f3f6ff" }
        darkMode  = { color = "101115ff" }
      }

      form = {
        lightMode = { backgroundColor = "ffffffff", borderColor = "c9ccd3ff" }
        darkMode  = { backgroundColor = "1a1c20ff", borderColor = "3d4046ff" }
      }

      pageText = {
        lightMode = { bodyColor = "1e212aff", descriptionColor = "595d68ff", headingColor = "1e212aff" }
        darkMode  = { bodyColor = "edeef2ff", descriptionColor = "abaeb6ff", headingColor = "edeef2ff" }
      }

      primaryButton = {
        lightMode = {
          defaults = { backgroundColor = "ec9d53ff", textColor = "1e212aff" }
          hover    = { backgroundColor = "ec9d53ff", textColor = "1e212aff" }
          active   = { backgroundColor = "ec9d53ff", textColor = "1e212aff" }
        }
        darkMode = {
          defaults = { backgroundColor = "eea563ff", textColor = "1e212aff" }
          hover    = { backgroundColor = "eea563ff", textColor = "1e212aff" }
          active   = { backgroundColor = "eea563ff", textColor = "1e212aff" }
        }
      }
    }

    componentClasses = {
      link = {
        lightMode = {
          defaults = { textColor = "995600ff" }
          hover    = { textColor = "1e212aff" }
        }
        darkMode = {
          defaults = { textColor = "f5b57cff" }
          hover    = { textColor = "edeef2ff" }
        }
      }
    }
  }
}

resource "aws_cognito_managed_login_branding" "site" {
  user_pool_id = aws_cognito_user_pool.main.id
  client_id    = aws_cognito_user_pool_client.site.id
  settings     = jsonencode(local.branding_settings)

  # The branding needs the domain to serve managed login version 2.
  depends_on = [aws_cognito_user_pool_domain.main]
}
