# None of these is secret. The site and the API copy them as literals (docs/infra.md).

output "user_pool_id" {
  description = "ID of the Cognito user pool."
  value       = aws_cognito_user_pool.main.id
}

output "user_pool_arn" {
  description = "ARN of the Cognito user pool."
  value       = aws_cognito_user_pool.main.arn
}

output "app_client_id" {
  description = "ID of the public app client of the site. Not a secret: the client has none, and the id is in every sign-in URL."
  value       = aws_cognito_user_pool_client.site.id
}

output "issuer_url" {
  description = "Issuer of the tokens, https://cognito-idp.eu-central-1.amazonaws.com/<user pool id>. The JWT authorizer of the API (apigateway.tf) checks the iss claim against it, and the site finds the signing keys under it."
  value       = local.cognito_issuer
}

output "managed_login_base_url" {
  description = "Base URL of managed login. The site sends users to <this>/oauth2/authorize with response_type=code, the app client id, a callback URL, a PKCE challenge and lang=it or lang=en."
  value       = "https://${aws_cognito_user_pool_domain.main.domain}.auth.${local.region}.amazoncognito.com"
}

output "dns_records" {
  description = "The DNS records that verify the SES sending subdomain and authenticate its mail, to add by hand at the DNS host of pernigo.dev (Hetzner): three DKIM CNAME records, the MAIL FROM MX and SPF records and the DMARC record. Names are relative to dns_zone (bounce.auth for bounce.auth.pernigo.dev), the CNAME and MX values are complete names with a trailing dot, TXT values are quoted, priority is set for the MX record only. Not secret. Known after the first apply."
  value       = local.ses_dns_records
}

output "ses_identity_arn" {
  description = "ARN of the SES domain identity. It is what ses_source_arn of an unmanaged setup would hold; with ses_sending_enabled the user pool uses it itself."
  value       = aws_sesv2_email_identity.sender.arn
}

output "ses_from_address" {
  description = "From address the user pool uses for its emails once ses_sending_enabled is true: ses_from_email, or Singing Practice <noreply@ses_domain> when that is null."
  value       = local.ses_from_email
}

output "api_url" {
  description = "Base URL of the API, https://<id>.execute-api.eu-central-1.amazonaws.com, with no stage and no trailing slash. Not a secret. The site reads it as a build-time value (docs/infra.md); routes are appended to it, for example <api_url>/gallery."
  value       = aws_apigatewayv2_api.main.api_endpoint
}

output "table_name" {
  description = "Name of the DynamoDB table of the API. Not a secret. For the operator: restoring from point-in-time recovery, or reading the table in the console."
  value       = aws_dynamodb_table.main.name
}
