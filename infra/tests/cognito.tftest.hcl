mock_provider "aws" {}

variables {
  aws_account_id   = "123456789012"
  state_passphrase = "0123456789abcdef0123456789abcdef"
  alert_emails     = ["alerts@example.com"]
}

run "user_pool_is_essentials_and_protected" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool.main.user_pool_tier == "ESSENTIALS"
    error_message = "the user pool must be on the Essentials tier"
  }

  assert {
    condition     = aws_cognito_user_pool.main.deletion_protection == "ACTIVE"
    error_message = "the user pool must have deletion protection on"
  }

  assert {
    condition     = aws_cognito_user_pool.main.mfa_configuration == "OFF" && length(aws_cognito_user_pool.main.user_pool_add_ons) == 0
    error_message = "MFA must be off and there must be no advanced security add-on"
  }
}

run "sign_in_is_password_email_code_and_passkey" {
  command = plan

  assert {
    condition     = toset(aws_cognito_user_pool.main.sign_in_policy[0].allowed_first_auth_factors) == toset(["PASSWORD", "EMAIL_OTP", "WEB_AUTHN"])
    error_message = "first factors must be the password, the email code and the passkey"
  }

  assert {
    condition     = toset(aws_cognito_user_pool.main.username_attributes) == toset(["email"]) && toset(aws_cognito_user_pool.main.auto_verified_attributes) == toset(["email"])
    error_message = "the email address must be the username and be verified"
  }

  assert {
    condition     = aws_cognito_user_pool.main.username_configuration[0].case_sensitive == false
    error_message = "usernames must be case-insensitive"
  }
}

run "forgotten_passwords_are_reset_by_email" {
  command = plan

  assert {
    condition     = length(aws_cognito_user_pool.main.account_recovery_setting[0].recovery_mechanism) == 1 && one(aws_cognito_user_pool.main.account_recovery_setting[0].recovery_mechanism).name == "verified_email"
    error_message = "account recovery must be by the verified email address only"
  }
}

run "passkeys_are_bound_to_the_managed_login_host_and_verify_the_user" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool.main.web_authn_configuration[0].user_verification == "required"
    error_message = "passkeys must require user verification"
  }

  assert {
    condition     = aws_cognito_user_pool.main.web_authn_configuration[0].relying_party_id == "gjed-singing-practice.auth.eu-central-1.amazoncognito.com"
    error_message = "the relying party id must be the managed login host"
  }

}

run "relying_party_id_is_the_host_of_the_user_pool_domain" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool.main.web_authn_configuration[0].relying_party_id == "${aws_cognito_user_pool_domain.main.domain}.auth.eu-central-1.amazoncognito.com"
    error_message = "the relying party id must be the host of the user pool domain"
  }
}

run "managed_login_v2_on_a_prefix_domain" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool_domain.main.managed_login_version == 2
    error_message = "the domain must serve managed login version 2"
  }

  assert {
    condition     = aws_cognito_user_pool_domain.main.domain == "gjed-singing-practice" && aws_cognito_user_pool_domain.main.certificate_arn == null
    error_message = "the domain must be the default prefix, with no certificate"
  }

  assert {
    condition     = aws_cognito_managed_login_branding.site.client_id == aws_cognito_user_pool_client.site.id && aws_cognito_managed_login_branding.site.use_cognito_provided_values != true
    error_message = "the branding must be custom and belong to the site client"
  }

  assert {
    condition     = jsondecode(aws_cognito_managed_login_branding.site.settings).components.primaryButton.lightMode.defaults.backgroundColor == "ec9d53ff"
    error_message = "the primary button must use the accent colour of the site"
  }

  assert {
    condition     = jsondecode(aws_cognito_managed_login_branding.site.settings).categories.global.colorSchemeMode == "DYNAMIC"
    error_message = "the colour scheme must follow the browser, so the dark colours are used"
  }

  assert {
    condition     = length(aws_cognito_managed_login_branding.site.asset) == 0
    error_message = "the branding must carry no image"
  }
}

run "app_client_is_a_public_code_grant_client" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool_client.site.generate_secret == false
    error_message = "the app client must have no secret"
  }

  assert {
    condition     = aws_cognito_user_pool_client.site.allowed_oauth_flows_user_pool_client == true && toset(aws_cognito_user_pool_client.site.allowed_oauth_flows) == toset(["code"])
    error_message = "the authorization code grant must be the only grant"
  }

  assert {
    condition     = toset(aws_cognito_user_pool_client.site.allowed_oauth_scopes) == toset(["openid", "email", "aws.cognito.signin.user.admin"])
    error_message = "scopes must be openid, email and aws.cognito.signin.user.admin"
  }

  assert {
    condition     = toset(aws_cognito_user_pool_client.site.explicit_auth_flows) == toset(["ALLOW_USER_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]) && toset(aws_cognito_user_pool_client.site.supported_identity_providers) == toset(["COGNITO"])
    error_message = "the client must allow choice-based sign-in and refresh only, with no direct password flow and no social provider"
  }

  assert {
    condition     = aws_cognito_user_pool_client.site.prevent_user_existence_errors == "ENABLED"
    error_message = "user existence errors must be prevented"
  }

  assert {
    condition     = toset(aws_cognito_user_pool_client.site.callback_urls) == toset(var.cognito_callback_urls) && toset(aws_cognito_user_pool_client.site.logout_urls) == toset(var.cognito_logout_urls)
    error_message = "the client must allow the callback and sign-out URLs of the variables"
  }
}

run "tokens_last_one_hour_and_thirty_days_with_rotation" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool_client.site.access_token_validity == 1 && aws_cognito_user_pool_client.site.id_token_validity == 1 && aws_cognito_user_pool_client.site.refresh_token_validity == 30
    error_message = "access and id tokens must last 1, the refresh token 30"
  }

  assert {
    condition     = aws_cognito_user_pool_client.site.token_validity_units[0].access_token == "hours" && aws_cognito_user_pool_client.site.token_validity_units[0].id_token == "hours" && aws_cognito_user_pool_client.site.token_validity_units[0].refresh_token == "days"
    error_message = "access and id tokens must be in hours and the refresh token in days"
  }

  assert {
    condition     = aws_cognito_user_pool_client.site.refresh_token_rotation[0].feature == "ENABLED" && aws_cognito_user_pool_client.site.enable_token_revocation == true
    error_message = "refresh token rotation and token revocation must be on"
  }
}

run "user_pool_carries_component_and_criticality_tags" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool.main.tags["Component"] == "iam" && aws_cognito_user_pool.main.tags["Criticality"] == "standard"
    error_message = "the user pool must carry Component=iam and Criticality=standard"
  }

  assert {
    condition     = local.tags_auth == { Component = "iam", Criticality = "standard" }
    error_message = "tags_auth must be Component and Criticality only"
  }
}

run "emails_use_the_cognito_sender_by_default" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].email_sending_account == "COGNITO_DEFAULT"
    error_message = "emails must go through the Cognito default sender"
  }

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].source_arn == null && aws_cognito_user_pool.main.email_configuration[0].from_email_address == null
    error_message = "no SES identity or from address may be set by default"
  }

  assert {
    condition     = aws_cognito_user_pool.main.verification_message_template[0].default_email_option == "CONFIRM_WITH_CODE" && strcontains(aws_cognito_user_pool.main.verification_message_template[0].email_message, "{####}")
    error_message = "the verification email must carry the code"
  }
}

run "both_ses_variables_switch_to_developer_sending" {
  command = plan

  variables {
    ses_source_arn = "arn:aws:ses:eu-central-1:123456789012:identity/example.com"
    ses_from_email = "Singing Practice <no-reply@example.com>"
  }

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].email_sending_account == "DEVELOPER"
    error_message = "emails must go through SES when both variables are set"
  }

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].source_arn == "arn:aws:ses:eu-central-1:123456789012:identity/example.com" && aws_cognito_user_pool.main.email_configuration[0].from_email_address == "Singing Practice <no-reply@example.com>"
    error_message = "the user pool must use the SES identity and from address"
  }
}

run "ses_arn_alone_fails" {
  command = plan

  variables {
    ses_source_arn = "arn:aws:ses:eu-central-1:123456789012:identity/example.com"
  }

  expect_failures = [var.ses_source_arn]
}

run "ses_from_address_alone_fails" {
  command = plan

  variables {
    ses_from_email = "no-reply@example.com"
  }

  expect_failures = [var.ses_source_arn]
}

run "ses_arn_in_an_unsupported_region_fails" {
  command = plan

  variables {
    ses_source_arn = "arn:aws:ses:ap-south-1:123456789012:identity/example.com"
    ses_from_email = "no-reply@example.com"
  }

  expect_failures = [var.ses_source_arn]
}

run "bad_domain_prefix_fails" {
  command = plan

  variables {
    cognito_domain_prefix = "my-cognito-app"
  }

  expect_failures = [var.cognito_domain_prefix]
}

run "uppercase_domain_prefix_fails" {
  command = plan

  variables {
    cognito_domain_prefix = "Singing-Practice"
  }

  expect_failures = [var.cognito_domain_prefix]
}

run "non_https_callback_url_fails" {
  command = plan

  variables {
    cognito_callback_urls = ["http://example.com/auth/callback/"]
  }

  expect_failures = [var.cognito_callback_urls]
}

run "non_https_logout_url_fails" {
  command = plan

  variables {
    cognito_logout_urls = ["http://example.com/"]
  }

  expect_failures = [var.cognito_logout_urls]
}

run "custom_domain_prefix_is_the_relying_party_id" {
  command = plan

  variables {
    cognito_domain_prefix = "other-prefix"
  }

  assert {
    condition     = aws_cognito_user_pool.main.web_authn_configuration[0].relying_party_id == "other-prefix.auth.eu-central-1.amazoncognito.com"
    error_message = "the relying party id must follow the domain prefix"
  }

}

run "custom_callback_and_logout_urls_are_used" {
  command = plan

  variables {
    cognito_callback_urls = ["https://example.org/cb/", "http://localhost:8080/cb/"]
    cognito_logout_urls   = ["https://example.org/"]
  }

  assert {
    condition     = toset(aws_cognito_user_pool_client.site.callback_urls) == toset(["https://example.org/cb/", "http://localhost:8080/cb/"])
    error_message = "the client must use the callback URLs given"
  }

  assert {
    condition     = toset(aws_cognito_user_pool_client.site.logout_urls) == toset(["https://example.org/"])
    error_message = "the client must use the sign-out URLs given"
  }
}

run "issuer_is_the_cognito_idp_url_of_the_user_pool" {
  command = plan

  assert {
    condition     = output.issuer_url == "https://cognito-idp.eu-central-1.amazonaws.com/${aws_cognito_user_pool.main.id}"
    error_message = "the issuer must be the cognito-idp URL of the user pool"
  }
}

run "managed_login_base_url_is_the_prefix_domain" {
  command = plan

  assert {
    condition     = output.managed_login_base_url == "https://gjed-singing-practice.auth.eu-central-1.amazoncognito.com"
    error_message = "the managed login base URL must be the prefix domain"
  }
}
