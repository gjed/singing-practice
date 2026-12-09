# `data.archive_file.api` zips api/dist/index.mjs, so every test of this stack reads the built handler: `make infra-check`
# builds it first (`make api-build`).
mock_provider "aws" {}

variables {
  aws_account_id   = "123456789012"
  state_passphrase = "0123456789abcdef0123456789abcdef"
  alert_emails     = ["alerts@example.com"]
}

run "authorizer_checks_the_user_pool_issuer_and_the_site_client" {
  command = plan

  assert {
    condition     = aws_apigatewayv2_authorizer.cognito.authorizer_type == "JWT"
    error_message = "the authorizer must be a JWT authorizer"
  }

  assert {
    condition     = aws_apigatewayv2_authorizer.cognito.jwt_configuration[0].issuer == "https://cognito-idp.eu-central-1.amazonaws.com/${aws_cognito_user_pool.main.id}"
    error_message = "the issuer must be the cognito-idp URL of the user pool"
  }

  assert {
    condition     = aws_apigatewayv2_authorizer.cognito.jwt_configuration[0].issuer == output.issuer_url
    error_message = "the issuer must be the one the output tells the site"
  }

  assert {
    condition     = toset(aws_apigatewayv2_authorizer.cognito.jwt_configuration[0].audience) == toset([aws_cognito_user_pool_client.site.id])
    error_message = "the audience must be the app client of the site and nothing else"
  }

  assert {
    condition     = toset(aws_apigatewayv2_authorizer.cognito.identity_sources) == toset(["$request.header.Authorization"])
    error_message = "the token must come from the Authorization header"
  }
}

run "every_route_but_the_public_gallery_reads_needs_the_token" {
  command = plan

  assert {
    condition     = length(aws_apigatewayv2_route.main) == 13
    error_message = "the API must have 13 routes"
  }

  assert {
    condition     = toset([for key, route in aws_apigatewayv2_route.main : key if route.authorization_type == "NONE"]) == toset(["GET /gallery", "GET /gallery/{id}"])
    error_message = "only the two public gallery reads may have no authorizer"
  }

  assert {
    condition     = alltrue([for key, route in aws_apigatewayv2_route.main : route.authorization_type == "JWT" && route.authorizer_id == aws_apigatewayv2_authorizer.cognito.id if route.authorization_type != "NONE"])
    error_message = "every other route must use the JWT authorizer"
  }

  assert {
    condition     = alltrue([for key, route in aws_apigatewayv2_route.main : route.route_key == key])
    error_message = "a route's key must be its name in the map"
  }

  assert {
    condition     = alltrue([for key, route in aws_apigatewayv2_route.main : route.target == "integrations/${aws_apigatewayv2_integration.api.id}"])
    error_message = "every route must run the one integration"
  }
}

run "integration_is_the_function_with_payload_2" {
  command = plan

  assert {
    condition     = aws_apigatewayv2_integration.api.integration_type == "AWS_PROXY" && aws_apigatewayv2_integration.api.payload_format_version == "2.0"
    error_message = "the integration must be a Lambda proxy with the 2.0 payload the handler reads"
  }

  assert {
    condition     = aws_lambda_permission.api_gateway.principal == "apigateway.amazonaws.com" && aws_lambda_permission.api_gateway.action == "lambda:InvokeFunction"
    error_message = "API Gateway must be allowed to invoke the function"
  }

  assert {
    condition     = aws_lambda_permission.api_gateway.source_arn == "arn:aws:execute-api:eu-central-1:123456789012:${aws_apigatewayv2_api.main.id}/*/*"
    error_message = "only this API may invoke the function"
  }
}

run "cors_allows_the_site_and_the_local_server_only" {
  command = plan

  assert {
    condition     = toset(aws_apigatewayv2_api.main.cors_configuration[0].allow_origins) == toset(["https://gjed.github.io", "http://localhost:1313"])
    error_message = "CORS must allow the site and the local Hugo server"
  }

  assert {
    condition     = !contains(aws_apigatewayv2_api.main.cors_configuration[0].allow_origins, "*") && alltrue([for o in aws_apigatewayv2_api.main.cors_configuration[0].allow_origins : !strcontains(o, "*")])
    error_message = "CORS must never allow a wildcard origin"
  }

  assert {
    condition     = aws_apigatewayv2_api.main.cors_configuration[0].allow_credentials != true
    error_message = "CORS must not allow credentials: the token is sent in a header"
  }

  assert {
    condition     = toset(aws_apigatewayv2_api.main.cors_configuration[0].allow_methods) == toset(["GET", "POST", "PUT", "DELETE"]) && !contains(aws_apigatewayv2_api.main.cors_configuration[0].allow_methods, "*")
    error_message = "CORS must allow the four methods of the API and no wildcard"
  }

  assert {
    condition     = toset(aws_apigatewayv2_api.main.cors_configuration[0].allow_headers) == toset(["authorization", "content-type"])
    error_message = "CORS must allow the two request headers the site sends"
  }
}

run "cors_origins_follow_the_variables" {
  command = plan

  variables {
    api_site_origin  = "https://example.org"
    api_local_origin = "http://localhost:8080"
  }

  assert {
    condition     = toset(aws_apigatewayv2_api.main.cors_configuration[0].allow_origins) == toset(["https://example.org", "http://localhost:8080"])
    error_message = "CORS must allow the origins of the variables"
  }
}

run "no_local_origin_when_it_is_null" {
  command = plan

  variables {
    api_local_origin = null
  }

  assert {
    condition     = aws_apigatewayv2_api.main.cors_configuration[0].allow_origins == toset(["https://gjed.github.io"])
    error_message = "a null local origin must leave the site origin alone"
  }
}

run "plain_http_site_origin_fails" {
  command = plan

  variables {
    api_site_origin = "http://example.org"
  }

  expect_failures = [var.api_site_origin]
}

run "wildcard_site_origin_fails" {
  command = plan

  variables {
    api_site_origin = "*"
  }

  expect_failures = [var.api_site_origin]
}

run "wildcard_host_site_origin_fails" {
  command = plan

  variables {
    api_site_origin = "https://*.example.org"
  }

  expect_failures = [var.api_site_origin]
}

run "site_origin_with_a_path_fails" {
  command = plan

  variables {
    api_site_origin = "https://gjed.github.io/singing-practice"
  }

  expect_failures = [var.api_site_origin]
}

run "https_local_origin_fails" {
  command = plan

  variables {
    api_local_origin = "https://localhost:1313"
  }

  expect_failures = [var.api_local_origin]
}

run "non_localhost_http_local_origin_fails" {
  command = plan

  variables {
    api_local_origin = "http://example.org"
  }

  expect_failures = [var.api_local_origin]
}

run "wildcard_local_origin_fails" {
  command = plan

  variables {
    api_local_origin = "*"
  }

  expect_failures = [var.api_local_origin]
}

run "stage_is_throttled_by_default_and_per_route" {
  command = plan

  assert {
    condition     = aws_apigatewayv2_stage.default.name == "$default" && aws_apigatewayv2_stage.default.auto_deploy == true
    error_message = "the stage must be the auto-deployed $default stage, so the URL has no stage in it"
  }

  assert {
    condition     = aws_apigatewayv2_stage.default.default_route_settings[0].throttling_rate_limit == 2 && aws_apigatewayv2_stage.default.default_route_settings[0].throttling_burst_limit == 5
    error_message = "the stage default must be 2 a second with a burst of 5"
  }

  assert {
    condition     = toset([for s in aws_apigatewayv2_stage.default.route_settings : s.route_key]) == toset(keys(aws_apigatewayv2_route.main))
    error_message = "every route must have its own throttle setting"
  }

  assert {
    condition     = alltrue([for s in aws_apigatewayv2_stage.default.route_settings : s.throttling_rate_limit >= 1 && s.throttling_burst_limit >= 1 && s.throttling_rate_limit <= 2 && s.throttling_burst_limit <= 5])
    error_message = "no route may be throttled above the stage default"
  }

  assert {
    condition = alltrue([
      for s in aws_apigatewayv2_stage.default.route_settings :
      s.throttling_rate_limit == 1 && s.throttling_burst_limit == 2 if contains(["POST /items/batch", "PUT /profile", "POST /gallery", "POST /gallery/{id}/report", "DELETE /me"], s.route_key)
    ])
    error_message = "the heavy routes must be held to 1 a second with a burst of 2"
  }
}

run "throttle_follows_the_variables_and_never_exceeds_them" {
  command = plan

  variables {
    api_throttle_rate  = 1
    api_throttle_burst = 3
  }

  assert {
    condition     = aws_apigatewayv2_stage.default.default_route_settings[0].throttling_rate_limit == 1 && aws_apigatewayv2_stage.default.default_route_settings[0].throttling_burst_limit == 3
    error_message = "the stage default must follow the variables"
  }

  assert {
    condition     = alltrue([for s in aws_apigatewayv2_stage.default.route_settings : s.throttling_rate_limit <= 1 && s.throttling_burst_limit <= 3])
    error_message = "a route's throttle must not exceed the variables"
  }
}

run "burst_below_rate_fails" {
  command = plan

  variables {
    api_throttle_rate  = 10
    api_throttle_burst = 5
  }

  expect_failures = [var.api_throttle_burst]
}

run "unthrottled_rate_fails" {
  command = plan

  variables {
    api_throttle_rate = 0
  }

  expect_failures = [var.api_throttle_rate]
}

run "access_log_goes_to_a_log_group_without_the_caller" {
  command = plan

  assert {
    condition     = aws_apigatewayv2_stage.default.access_log_settings[0].destination_arn == "arn:aws:logs:eu-central-1:123456789012:log-group:${aws_cloudwatch_log_group.api_access.name}"
    error_message = "the stage must log to the access log group"
  }

  assert {
    condition     = alltrue([for needle in ["sourceIp", "identity", "claims", "userAgent", "queryString", "path", "Authorization", "email"] : !strcontains(lower(aws_apigatewayv2_stage.default.access_log_settings[0].format), lower(needle))])
    error_message = "the access log must not carry an IP address, a user agent, a token, a claim, a query string or a path"
  }

  assert {
    condition     = strcontains(aws_apigatewayv2_stage.default.access_log_settings[0].format, "$context.routeKey") && strcontains(aws_apigatewayv2_stage.default.access_log_settings[0].format, "$context.status")
    error_message = "the access log must say which route answered with which status"
  }
}

run "logs_are_kept_for_14_days_by_default" {
  command = plan

  assert {
    condition     = aws_cloudwatch_log_group.api_access.retention_in_days == 14 && aws_cloudwatch_log_group.api_function.retention_in_days == 14
    error_message = "both log groups must expire after 14 days"
  }

  assert {
    condition     = aws_cloudwatch_log_group.api_function.name == "/aws/lambda/${aws_lambda_function.api.function_name}"
    error_message = "the function's log group must be the one Lambda would use, so it is not made twice"
  }

  assert {
    condition     = aws_lambda_function.api.logging_config[0].log_group == aws_cloudwatch_log_group.api_function.name
    error_message = "the function must log to the group that has the retention"
  }
}

run "log_retention_follows_its_variable" {
  command = plan

  variables {
    api_log_retention_days = 90
  }

  assert {
    condition     = aws_cloudwatch_log_group.api_access.retention_in_days == 90 && aws_cloudwatch_log_group.api_function.retention_in_days == 90
    error_message = "both log groups must follow api_log_retention_days"
  }
}

run "log_retention_cloudwatch_does_not_offer_fails" {
  command = plan

  variables {
    api_log_retention_days = 10
  }

  expect_failures = [var.api_log_retention_days]
}

run "table_is_provisioned_and_protected" {
  command = plan

  assert {
    condition     = aws_dynamodb_table.main.billing_mode == "PROVISIONED"
    error_message = "the table must be provisioned: on-demand has no free allowance for requests"
  }

  assert {
    condition     = aws_dynamodb_table.main.deletion_protection_enabled == true
    error_message = "the table must have deletion protection"
  }

  assert {
    condition     = aws_dynamodb_table.main.point_in_time_recovery[0].enabled == true
    error_message = "the table must have point-in-time recovery: it holds the only server copy of the users' data"
  }

  assert {
    condition     = aws_dynamodb_table.main.hash_key == "pk" && aws_dynamodb_table.main.range_key == "sk"
    error_message = "the table key must be pk and sk"
  }
}

run "capacity_is_inside_the_free_tier_in_total" {
  command = plan

  assert {
    condition     = aws_dynamodb_table.main.read_capacity + sum([for g in aws_dynamodb_table.main.global_secondary_index : g.read_capacity]) <= 25
    error_message = "read capacity of the table and its global secondary indexes together must not pass the 25 free units"
  }

  assert {
    condition     = aws_dynamodb_table.main.write_capacity + sum([for g in aws_dynamodb_table.main.global_secondary_index : g.write_capacity]) <= 25
    error_message = "write capacity of the table and its global secondary indexes together must not pass the 25 free units"
  }

  assert {
    condition     = alltrue([for g in aws_dynamodb_table.main.global_secondary_index : g.read_capacity >= 1 && g.write_capacity >= 1]) && aws_dynamodb_table.main.read_capacity >= 1 && aws_dynamodb_table.main.write_capacity >= 1
    error_message = "every part must have capacity"
  }

  assert {
    condition     = length(aws_dynamodb_table.main.global_secondary_index) == 2 && length(aws_dynamodb_table.main.local_secondary_index) == 1
    error_message = "the table must have the two global indexes and the local one the handlers query"
  }
}

run "indexes_are_the_ones_the_handlers_query" {
  command = plan

  assert {
    condition     = toset([for g in aws_dynamodb_table.main.global_secondary_index : g.name]) == toset(["gallery", "owner"]) && one(aws_dynamodb_table.main.local_secondary_index).name == "by-cursor"
    error_message = "the indexes must be gallery, owner and by-cursor, as api/src/dynamo.ts names them"
  }

  assert {
    condition     = one(aws_dynamodb_table.main.local_secondary_index).range_key == "cursor" && one(aws_dynamodb_table.main.local_secondary_index).projection_type == "KEYS_ONLY"
    error_message = "by-cursor must be on the cursor and hold only the keys, so the value is stored once"
  }

  assert {
    condition     = alltrue([for g in aws_dynamodb_table.main.global_secondary_index : g.projection_type == "ALL"])
    error_message = "the global indexes must project every attribute: the lists return the whole entry"
  }

  assert {
    condition     = toset([for a in aws_dynamodb_table.main.attribute : a.name]) == toset(["pk", "sk", "cursor", "listPK", "listSK", "ownerSub", "publishedAt"])
    error_message = "the attributes must be exactly the key attributes of the table and its indexes"
  }
}

# Reporting writes a row for the reporter and moves the count of the entry (and, on the third report, hides it) in one
# transaction: PutItem and UpdateItem, which the role has, and DeleteItem when a report is taken back. It needs no index,
# no attribute and no capacity of its own, so the table is the one the other tests assert.
run "report_route_is_signed_in_heavy_and_needs_no_table_change" {
  command = plan

  assert {
    condition     = aws_apigatewayv2_route.main["POST /gallery/{id}/report"].authorization_type == "JWT" && aws_apigatewayv2_route.main["POST /gallery/{id}/report"].authorizer_id == aws_apigatewayv2_authorizer.cognito.id
    error_message = "reporting must need a token: the reporter is the account, and a report must not come from nobody"
  }

  assert {
    condition = one([
      for s in aws_apigatewayv2_stage.default.route_settings : s.throttling_rate_limit == 1 && s.throttling_burst_limit == 2 if s.route_key == "POST /gallery/{id}/report"
    ])
    error_message = "reporting must be held to 1 a second with a burst of 2: it writes the entry and both of its indexes"
  }

  assert {
    condition = alltrue([
      for action in ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"] :
      contains(flatten([for s in jsondecode(aws_iam_role_policy.api.policy).Statement : s.Action if s.Sid == "TableItems"]), action)
    ])
    error_message = "the role must allow the item writes of a report transaction on the table"
  }
}

# The deleted-account marker (api/src/account.ts) is the one row with `expiresAt`, in epoch seconds. DynamoDB deletes it
# after the expiry, at no write cost, usually within hours; the API compares the expiry itself, so the late deletion is
# harmless. Enabling a time to live on an existing table is an UpdateTimeToLive call at the next apply. `expiresAt` is not
# a key or an index key, so it is not a declared attribute (the test above lists the declared ones).
run "table_expires_the_deleted_account_marker_by_expiresAt" {
  command = plan

  assert {
    condition     = length(aws_dynamodb_table.main.ttl) == 1 && one(aws_dynamodb_table.main.ttl).attribute_name == "expiresAt" && one(aws_dynamodb_table.main.ttl).enabled == true
    error_message = "the table must expire rows by their `expiresAt` attribute, which the API writes in epoch seconds"
  }

  assert {
    condition     = !contains([for a in aws_dynamodb_table.main.attribute : a.name], "expiresAt")
    error_message = "expiresAt is not a key: it must not be a declared attribute"
  }
}

run "function_is_one_small_arm64_node_function" {
  command = plan

  assert {
    condition     = aws_lambda_function.api.runtime == "nodejs26.x" && aws_lambda_function.api.handler == "index.handler"
    error_message = "the function must run index.handler on Node.js 26, the version of .nvmrc"
  }

  assert {
    condition     = toset(aws_lambda_function.api.architectures) == toset(["arm64"])
    error_message = "the function must run on arm64"
  }

  assert {
    condition     = aws_lambda_function.api.memory_size == 256 && aws_lambda_function.api.timeout == 10
    error_message = "the function must have 256 MB and a 10 second timeout"
  }

  assert {
    condition     = aws_lambda_function.api.environment[0].variables == tomap({ TABLE_NAME = aws_dynamodb_table.main.name })
    error_message = "the function must get the table name and nothing else"
  }

  assert {
    condition     = aws_lambda_function.api.role == "arn:aws:iam::123456789012:role/${aws_iam_role.api.name}"
    error_message = "the function must run as its own role"
  }

  assert {
    condition     = aws_lambda_function.api.filename == data.archive_file.api.output_path && aws_lambda_function.api.source_code_hash == data.archive_file.api.output_base64sha256
    error_message = "the function must be the zip of the built handler, redeployed when it changes"
  }
}

run "role_has_only_the_table_actions_on_the_table_and_its_indexes" {
  command = plan

  assert {
    condition     = jsondecode(aws_iam_role.api.assume_role_policy).Statement[0].Principal.Service == "lambda.amazonaws.com"
    error_message = "only Lambda may assume the role"
  }

  assert {
    condition = alltrue(flatten([
      for s in jsondecode(aws_iam_role_policy.api.policy).Statement :
      [for r in s.Resource : r != "*" && !strcontains(r, "*") if s.Sid != "Logs"]
    ]))
    error_message = "no resource of the DynamoDB statements may be a wildcard"
  }

  assert {
    condition = alltrue(flatten([
      for s in jsondecode(aws_iam_role_policy.api.policy).Statement :
      [for r in s.Resource : r == aws_dynamodb_table.main.arn || startswith(r, "${aws_dynamodb_table.main.arn}/index/") if s.Sid != "Logs"]
    ]))
    error_message = "the DynamoDB statements must name only the table and its indexes"
  }

  assert {
    condition = toset(flatten([for s in jsondecode(aws_iam_role_policy.api.policy).Statement : s.Action if s.Sid != "Logs"])) == toset([
      "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem", "dynamodb:Query",
    ])
    error_message = "the role must hold exactly the DynamoDB actions the handlers call: no scan, no table management"
  }

  assert {
    condition = toset(flatten([for s in jsondecode(aws_iam_role_policy.api.policy).Statement : s.Resource if s.Sid == "TableQueries"])) == toset([
      aws_dynamodb_table.main.arn,
      "${aws_dynamodb_table.main.arn}/index/by-cursor",
      "${aws_dynamodb_table.main.arn}/index/gallery",
      "${aws_dynamodb_table.main.arn}/index/owner",
    ])
    error_message = "queries must be allowed on the table and on each of its three indexes"
  }

  assert {
    condition     = toset(flatten([for s in jsondecode(aws_iam_role_policy.api.policy).Statement : s.Resource if s.Sid == "TableItems"])) == toset([aws_dynamodb_table.main.arn])
    error_message = "item actions must be allowed on the table only"
  }

  assert {
    condition = alltrue([
      for s in jsondecode(aws_iam_role_policy.api.policy).Statement :
      s.Effect == "Allow" && alltrue([for a in s.Action : !strcontains(a, "*")])
    ])
    error_message = "every statement must allow, and name its actions"
  }

  assert {
    condition     = toset(flatten([for s in jsondecode(aws_iam_role_policy.api.policy).Statement : s.Resource if s.Sid == "Logs"])) == toset(["${aws_cloudwatch_log_group.api_function.arn}:*"]) && toset(flatten([for s in jsondecode(aws_iam_role_policy.api.policy).Statement : s.Action if s.Sid == "Logs"])) == toset(["logs:CreateLogStream", "logs:PutLogEvents"])
    error_message = "logging must be allowed on the streams of the function's own log group, and nothing more"
  }
}

run "role_has_the_permissions_boundary_the_ci_apply_role_requires" {
  command = plan

  assert {
    condition     = aws_iam_role.api.permissions_boundary == "arn:aws:iam::884725729277:policy/homelab-role-boundary-singing-practice"
    error_message = "the role must have the singing-practice permissions boundary of homelab-aws: without it the CI apply cannot create the role"
  }
}

run "everything_is_tagged_with_component_and_criticality" {
  command = plan

  assert {
    condition     = aws_dynamodb_table.main.tags["Component"] == "storage" && aws_dynamodb_table.main.tags["Criticality"] == "standard"
    error_message = "the table must be storage and standard"
  }

  assert {
    condition     = aws_lambda_function.api.tags["Component"] == "compute" && aws_lambda_function.api.tags["Criticality"] == "standard"
    error_message = "the function must be compute and standard"
  }

  assert {
    condition     = aws_apigatewayv2_api.main.tags["Component"] == "edge" && aws_apigatewayv2_api.main.tags["Criticality"] == "standard" && aws_apigatewayv2_stage.default.tags["Component"] == "edge" && aws_apigatewayv2_stage.default.tags["Criticality"] == "standard"
    error_message = "the API and its stage must be edge and standard"
  }

  assert {
    condition     = aws_iam_role.api.tags["Component"] == "iam" && aws_iam_role.api.tags["Criticality"] == "standard"
    error_message = "the role must be iam and standard"
  }

  assert {
    condition     = alltrue([for g in [aws_cloudwatch_log_group.api_access, aws_cloudwatch_log_group.api_function] : g.tags["Component"] == "monitoring" && g.tags["Criticality"] == "disposable"])
    error_message = "the log groups must be monitoring and disposable"
  }

  assert {
    condition     = alltrue([for t in [local.tags_storage, local.tags_compute, local.tags_edge, local.tags_logs] : toset(keys(t)) == toset(["Component", "Criticality"])])
    error_message = "the tag maps must hold Component and Criticality only"
  }

  assert {
    condition = alltrue([
      for t in [local.tags_cost, local.tags_auth, local.tags_storage, local.tags_compute, local.tags_edge, local.tags_logs] :
      contains(["state", "iam", "cost", "monitoring", "backup", "network", "compute", "storage", "k8s", "vcs", "edge"], t.Component) && contains(["critical", "standard", "disposable"], t.Criticality)
    ])
    error_message = "every tag value must be one the conventions in homelab-aws allow"
  }
}

run "outputs_give_the_api_url_and_the_table_name" {
  command = plan

  assert {
    condition     = output.api_url == aws_apigatewayv2_api.main.api_endpoint
    error_message = "api_url must be the endpoint of the API"
  }

  assert {
    condition     = output.table_name == "singing-practice"
    error_message = "table_name must be the name of the table"
  }
}
