# The HTTP API in front of the function. Every route runs the one function; every route but the two public gallery reads
# needs a token. The routes are listed once, below, and api/test/routes.test.ts checks the list against the handler's.
#
# Which token the site sends: the access token, as `Authorization: Bearer <access token>`. The authorizer accepts the id
# token as well: an HTTP API JWT authorizer checks `aud` (the id token carries it) or `client_id` (the access token
# carries it) against the audience, which is the site's app client, and `iss` against the user pool. The access token is
# the one to send because it holds no email address, and it is what the site already holds for the calls that Cognito's own
# API takes. The handlers read the owner from the `sub` claim, which both carry, and from nothing in the request.
#
# Cost, against the 5 USD budget of cost.tf: an HTTP API request costs about 1.1 USD per million (eu-central-1), and it is
# the only part of this API with no free allowance that lasts. Lambda (1 million requests and 400,000 GB-seconds a
# month) and DynamoDB (provisioned, dynamodb.tf) are free at this size; logs are a few MB a month under the 5 GB free.
# So the throttle is the cost ceiling. HTTP API throttles each route on its own, so the most the API can bill is the sum
# of the routes' rates: with the defaults (2 a second on the 8 plain routes, 1 on the 5 heavy ones) about 21 requests a
# second, which sustained for a month would be well over 5 USD. It would take that flood to get there, and the budget
# alerts at 80 percent of the limit (cost.tf) long before the month ends: lower api_throttle_rate then, or remove the
# stage. A WAF would cap it harder and costs more than the API itself.
locals {
  # "METHOD /path" => public: no token; heavy: held to a lower rate, because the call writes much or reads much.
  # api/src/router.ts has the same keys.
  api_routes = {
    "GET /items"                = { public = false, heavy = false }
    "PUT /items/{kind}/{id}"    = { public = false, heavy = false }
    "DELETE /items/{kind}/{id}" = { public = false, heavy = false }
    "POST /items/batch"         = { public = false, heavy = true }
    "GET /profile"              = { public = false, heavy = false }
    "PUT /profile"              = { public = false, heavy = true }
    "POST /gallery"             = { public = false, heavy = true }
    "POST /gallery/{id}/report" = { public = false, heavy = true }
    "GET /gallery/mine"         = { public = false, heavy = false }
    "DELETE /gallery/{id}"      = { public = false, heavy = false }
    "DELETE /me"                = { public = false, heavy = true }
    "GET /gallery"              = { public = true, heavy = false }
    "GET /gallery/{id}"         = { public = true, heavy = false }
  }

  api_heavy_throttle = { rate = 1, burst = 2 }
}

resource "aws_apigatewayv2_api" "main" {
  name          = "singing-practice"
  description   = "Library and gallery API of the site."
  protocol_type = "HTTP"
  tags          = local.tags_edge

  # The site's origin, and the local Hugo server's. Never "*". The preflight (OPTIONS) is answered by the gateway.
  cors_configuration {
    allow_origins  = local.api_cors_origins
    allow_methods  = ["GET", "POST", "PUT", "DELETE"]
    allow_headers  = ["authorization", "content-type"]
    expose_headers = ["retry-after"]
    max_age        = 3600
  }
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.main.id
  name             = "cognito"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.site.id]
    issuer   = local.cognito_issuer
  }
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_method     = "POST"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "main" {
  for_each = local.api_routes

  api_id             = aws_apigatewayv2_api.main.id
  route_key          = each.key
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = each.value.public ? "NONE" : "JWT"
  authorizer_id      = each.value.public ? null : aws_apigatewayv2_authorizer.cognito.id
}

# Only this API can invoke the function, whichever route. The ARN is written out rather than read from execution_arn (and the
# log group's below from its arn): the provider checks them as ARNs at plan time, and the mock provider of the tests makes up
# ids that are not.
resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "AllowHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "arn:aws:execute-api:${local.region}:${var.aws_account_id}:${aws_apigatewayv2_api.main.id}/*/*"
}

resource "aws_cloudwatch_log_group" "api_access" {
  name              = "/aws/apigateway/singing-practice"
  retention_in_days = var.api_log_retention_days
  tags              = local.tags_logs
}

# The $default stage: the URL has no stage in its path. Auto-deployed, so a route change is live at apply. API Gateway adds
# the log group's resource policy itself (the operator of the apply needs logs:PutResourcePolicy for the first one).
resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.main.id
  name        = "$default"
  auto_deploy = true
  tags        = local.tags_edge

  default_route_settings {
    throttling_rate_limit  = var.api_throttle_rate
    throttling_burst_limit = var.api_throttle_burst
  }

  # One setting per route, so that each rate is written down and checked: the heavy routes have their own.
  dynamic "route_settings" {
    for_each = local.api_routes

    content {
      route_key              = aws_apigatewayv2_route.main[route_settings.key].route_key
      throttling_rate_limit  = route_settings.value.heavy ? min(var.api_throttle_rate, local.api_heavy_throttle.rate) : var.api_throttle_rate
      throttling_burst_limit = route_settings.value.heavy ? min(var.api_throttle_burst, local.api_heavy_throttle.burst) : var.api_throttle_burst
    }
  }

  # What a request was, never who sent it: no IP address, no token, no user id, no query string.
  access_log_settings {
    destination_arn = "arn:aws:logs:${local.region}:${var.aws_account_id}:log-group:${aws_cloudwatch_log_group.api_access.name}"
    format = jsonencode({
      requestId      = "$context.requestId"
      requestTime    = "$context.requestTime"
      routeKey       = "$context.routeKey"
      status         = "$context.status"
      responseLength = "$context.responseLength"
      latencyMs      = "$context.responseLatency"
      authError      = "$context.authorizer.error"
      integrationErr = "$context.integrationErrorMessage"
    })
  }
}
