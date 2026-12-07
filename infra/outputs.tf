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
  description = "Issuer of the tokens, https://cognito-idp.eu-central-1.amazonaws.com/<user pool id>. The JWT authorizer of the API (issue #30) checks the iss claim against it, and the site finds the signing keys under it."
  value       = "https://cognito-idp.${local.region}.amazonaws.com/${aws_cognito_user_pool.main.id}"
}

output "managed_login_base_url" {
  description = "Base URL of managed login. The site sends users to <this>/oauth2/authorize with response_type=code, the app client id, a callback URL, a PKCE challenge and lang=it or lang=en."
  value       = "https://${aws_cognito_user_pool_domain.main.domain}.auth.${local.region}.amazoncognito.com"
}
