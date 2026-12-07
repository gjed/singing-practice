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

run "sign_in_is_email_code_and_passkey" {
  command = plan

  assert {
    condition     = toset(aws_cognito_user_pool.main.sign_in_policy[0].allowed_first_auth_factors) == toset(["PASSWORD", "EMAIL_OTP", "WEB_AUTHN"])
    error_message = "first factors must be the email code and the passkey, plus the PASSWORD that Cognito cannot drop"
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

run "issuer_is_the_cognito_idp_url_of_the_user_pool" {
  command = plan

  assert {
    condition     = output.issuer_url == "https://cognito-idp.eu-central-1.amazonaws.com/${aws_cognito_user_pool.main.id}"
    error_message = "the issuer must be the cognito-idp URL of the user pool"
  }
}
