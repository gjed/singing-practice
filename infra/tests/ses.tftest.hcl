mock_provider "aws" {}

variables {
  aws_account_id   = "123456789012"
  state_passphrase = "0123456789abcdef0123456789abcdef"
  alert_emails     = ["alerts@example.com"]
}

run "identity_is_the_sending_subdomain_with_easy_dkim" {
  command = plan

  assert {
    condition     = aws_sesv2_email_identity.sender.email_identity == "auth.pernigo.dev"
    error_message = "the identity must be the sending subdomain, not the root domain"
  }

  assert {
    condition     = aws_sesv2_email_identity.sender.dkim_signing_attributes[0].next_signing_key_length == "RSA_2048_BIT"
    error_message = "DKIM must be Easy DKIM with 2048-bit keys"
  }
}

run "custom_mail_from_domain_falls_back_to_the_ses_default" {
  command = plan

  assert {
    condition     = aws_sesv2_email_identity_mail_from_attributes.sender.mail_from_domain == "bounce.auth.pernigo.dev"
    error_message = "the MAIL FROM domain must be bounce. under the sending subdomain"
  }

  assert {
    condition     = aws_sesv2_email_identity_mail_from_attributes.sender.behavior_on_mx_failure == "USE_DEFAULT_VALUE"
    error_message = "a missing MX record must not reject sign-in emails"
  }
}

run "identity_carries_component_and_criticality_tags" {
  command = plan

  assert {
    condition     = aws_sesv2_email_identity.sender.tags["Component"] == "edge" && aws_sesv2_email_identity.sender.tags["Criticality"] == "standard"
    error_message = "the identity must carry Component=edge and Criticality=standard"
  }

  assert {
    condition     = local.tags_email == { Component = "edge", Criticality = "standard" }
    error_message = "tags_email must be Component and Criticality only"
  }
}

run "pool_stays_on_the_cognito_sender_with_the_flag_off" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].email_sending_account == "COGNITO_DEFAULT"
    error_message = "the pool must keep the Cognito default sender until ses_sending_enabled is true"
  }

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].source_arn == null && aws_cognito_user_pool.main.email_configuration[0].from_email_address == null
    error_message = "the pool must not name the identity before it is verified"
  }
}

run "pool_sends_through_the_verified_identity_with_the_flag_on" {
  command = plan

  variables {
    ses_sending_enabled = true
  }

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      arn                         = "arn:aws:ses:eu-central-1:123456789012:identity/auth.pernigo.dev"
      verified_for_sending_status = true
    }
  }

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].email_sending_account == "DEVELOPER"
    error_message = "the pool must send through SES when ses_sending_enabled is true"
  }

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].source_arn == "arn:aws:ses:eu-central-1:123456789012:identity/auth.pernigo.dev"
    error_message = "the pool must use the ARN of the stack's identity"
  }

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].from_email_address == "Singing Practice <noreply@auth.pernigo.dev>"
    error_message = "the pool must send from noreply@ on the sending subdomain"
  }
}

run "an_unverified_identity_blocks_the_switch" {
  command = plan

  variables {
    ses_sending_enabled = true
  }

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      arn                         = "arn:aws:ses:eu-central-1:123456789012:identity/auth.pernigo.dev"
      verified_for_sending_status = false
    }
  }

  expect_failures = [aws_cognito_user_pool.main]
}

run "a_custom_from_address_is_used_with_the_flag_on" {
  command = plan

  variables {
    ses_sending_enabled = true
    ses_from_email      = "Sing <hello@auth.pernigo.dev>"
  }

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      arn                         = "arn:aws:ses:eu-central-1:123456789012:identity/auth.pernigo.dev"
      verified_for_sending_status = true
    }
  }

  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].from_email_address == "Sing <hello@auth.pernigo.dev>"
    error_message = "ses_from_email must win over the default From address"
  }
}

run "flag_and_an_unmanaged_identity_do_not_combine" {
  command = plan

  variables {
    ses_sending_enabled = true
    ses_source_arn      = "arn:aws:ses:eu-central-1:123456789012:identity/example.com"
    ses_from_email      = "no-reply@example.com"
  }

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      arn                         = "arn:aws:ses:eu-central-1:123456789012:identity/auth.pernigo.dev"
      verified_for_sending_status = true
    }
  }

  expect_failures = [var.ses_source_arn]
}

run "dns_records_hold_dkim_mail_from_and_dmarc_records" {
  command = plan

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      dkim_signing_attributes = { tokens = ["tok1", "tok2", "tok3"] }
    }
  }

  assert {
    condition     = length(output.dns_records) == 6
    error_message = "the records must be three DKIM, MAIL FROM MX and SPF, and DMARC"
  }

  assert {
    condition = alltrue([
      for i, t in ["tok1", "tok2", "tok3"] :
      output.dns_records[i] == { name = "${t}._domainkey.auth", type = "CNAME", value = "${t}.dkim.amazonses.com.", priority = null }
    ])
    error_message = "each DKIM token must become a CNAME record under _domainkey"
  }

  assert {
    condition     = output.dns_records[3] == { name = "bounce.auth", type = "MX", value = "feedback-smtp.eu-central-1.amazonses.com.", priority = 10 }
    error_message = "the MAIL FROM domain needs the MX record of the identity's region, with priority 10"
  }

  assert {
    condition     = output.dns_records[4] == { name = "bounce.auth", type = "TXT", value = "\"v=spf1 include:amazonses.com ~all\"", priority = null }
    error_message = "the MAIL FROM domain needs the SPF record, quoted"
  }

  assert {
    condition     = output.dns_records[5] == { name = "_dmarc.auth", type = "TXT", value = "\"v=DMARC1; p=none\"", priority = null }
    error_message = "the DMARC record must be p=none without reporting by default"
  }
}

run "dmarc_report_address_adds_rua" {
  command = plan

  variables {
    ses_dmarc_report_email = "dmarc@pernigo.dev"
  }

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      dkim_signing_attributes = { tokens = ["tok1", "tok2", "tok3"] }
    }
  }

  assert {
    condition     = output.dns_records[5].value == "\"v=DMARC1; p=none; rua=mailto:dmarc@pernigo.dev\""
    error_message = "the DMARC record must name the report address as rua"
  }
}

run "identity_arn_and_from_address_are_output" {
  command = plan

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      arn = "arn:aws:ses:eu-central-1:123456789012:identity/auth.pernigo.dev"
    }
  }

  assert {
    condition     = output.ses_identity_arn == "arn:aws:ses:eu-central-1:123456789012:identity/auth.pernigo.dev"
    error_message = "ses_identity_arn must be the ARN of the identity"
  }

  assert {
    condition     = output.ses_from_address == "Singing Practice <noreply@auth.pernigo.dev>"
    error_message = "ses_from_address must be the default From address"
  }
}

run "custom_sending_domain_moves_every_record" {
  command = plan

  variables {
    dns_zone   = "example.org"
    ses_domain = "mail.example.org"
  }

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      dkim_signing_attributes = { tokens = ["tok1", "tok2", "tok3"] }
    }
  }

  assert {
    condition     = aws_sesv2_email_identity.sender.email_identity == "mail.example.org" && aws_sesv2_email_identity_mail_from_attributes.sender.mail_from_domain == "bounce.mail.example.org"
    error_message = "the identity and the MAIL FROM domain must follow ses_domain"
  }

  assert {
    condition     = output.dns_records[0].name == "tok1._domainkey.mail" && output.dns_records[5].name == "_dmarc.mail" && output.ses_from_address == "Singing Practice <noreply@mail.example.org>"
    error_message = "the records and the From address must follow ses_domain"
  }
}

run "root_domain_as_sending_domain_fails" {
  command = plan

  variables {
    ses_domain = "pernigo.dev"
  }

  expect_failures = [var.ses_domain]
}

run "uppercase_sending_domain_fails" {
  command = plan

  variables {
    ses_domain = "Auth.pernigo.dev"
  }

  expect_failures = [var.ses_domain]
}

run "sending_domain_with_a_path_fails" {
  command = plan

  variables {
    ses_domain = "auth.pernigo.dev/x"
  }

  expect_failures = [var.ses_domain]
}

run "bad_dmarc_report_address_fails" {
  command = plan

  variables {
    ses_dmarc_report_email = "dmarc@pernigo.dev; p=reject"
  }

  expect_failures = [var.ses_dmarc_report_email]
}

run "sending_domain_outside_the_dns_zone_fails" {
  command = plan

  variables {
    ses_domain = "auth.example.org"
  }

  expect_failures = [var.ses_domain]
}

run "record_names_are_relative_to_the_zone_with_a_deeper_sending_domain" {
  command = plan

  variables {
    ses_domain = "mail.auth.pernigo.dev"
  }

  override_resource {
    target = aws_sesv2_email_identity.sender
    values = {
      dkim_signing_attributes = { tokens = ["tok1", "tok2", "tok3"] }
    }
  }

  assert {
    condition     = output.dns_records[0].name == "tok1._domainkey.mail.auth" && output.dns_records[3].name == "bounce.mail.auth" && output.dns_records[5].name == "_dmarc.mail.auth"
    error_message = "the names must be the sending domain without the zone, then the record prefix"
  }
}

run "dmarc_report_address_on_another_domain_fails" {
  command = plan

  variables {
    ses_dmarc_report_email = "someone@gmail.com"
  }

  expect_failures = [var.ses_dmarc_report_email]
}
