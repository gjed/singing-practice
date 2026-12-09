# The API's code: one function, api/src/router.ts, which serves every route (picked by the event's routeKey). One function
# means one cold start path, one role and one artefact. Its zip is made here, from the file `make api-build` writes
# (api/build.ts). Every plan reads that file, the tests of `make infra-check` included, so that make builds it first.
# A real plan or apply needs it too: run `make api-build` first (docs/infra.md).
data "archive_file" "api" {
  type        = "zip"
  source_file = "${path.module}/../api/dist/index.mjs"
  output_path = "${path.module}/../api/dist/api.zip"
}

resource "aws_cloudwatch_log_group" "api_function" {
  name              = "/aws/lambda/singing-practice-api"
  retention_in_days = var.api_log_retention_days
  tags              = local.tags_logs
}

# The CI apply role can create `singing-practice-*` roles only with this permissions boundary (homelab-aws). The boundary
# allows exactly what the inline policy below grants: a new permission in the policy needs the same one in the boundary
# in homelab-aws (an operator apply there), or the function silently loses it, because the effective permissions are the
# intersection of the two.
resource "aws_iam_role" "api" {
  name                 = "singing-practice-api"
  tags                 = local.tags_auth
  permissions_boundary = "arn:aws:iam::884725729277:policy/homelab-role-boundary-singing-practice"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# What the handlers call, on this table and its indexes, and writing the function's log. A transaction needs the actions
# of what it writes (PutItem, UpdateItem), there is no action of its own. Nothing else: no scan, no table management, no
# other table. The one `*` is the log stream under the function's own log group: stream names are made at run time.
resource "aws_iam_role_policy" "api" {
  name = "singing-practice-api"
  role = aws_iam_role.api.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "TableItems"
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:BatchGetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:BatchWriteItem",
        ]
        Resource = [aws_dynamodb_table.main.arn]
      },
      {
        Sid    = "TableQueries"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          aws_dynamodb_table.main.arn,
          "${aws_dynamodb_table.main.arn}/index/by-cursor",
          "${aws_dynamodb_table.main.arn}/index/gallery",
          "${aws_dynamodb_table.main.arn}/index/owner",
        ]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = ["${aws_cloudwatch_log_group.api_function.arn}:*"]
      },
    ]
  })
}

# nodejs26.x is the latest Node.js runtime Lambda has, and the version of .nvmrc, which the code is written and tested
# on. arm64 is cheaper a second and as fast for this code. 256 MB because Lambda gives CPU in proportion to memory and
# the cold start (the SDK and the parser load) is what a user waits for; the free allowance (400,000 GB-seconds a month)
# is far above what this API uses. The timeout is the longest write: a batch transaction that DynamoDB throttles and
# the SDK retries.
resource "aws_lambda_function" "api" {
  function_name = "singing-practice-api"
  description   = "Library and gallery API of the site (api/ in the repository)."
  # Written out, not read from aws_iam_role.api.arn: the provider checks that `role` is an ARN at plan time, and the mock
  # provider the tests use makes up ids that are not. The name still ties the function to the role.
  role = "arn:aws:iam::${var.aws_account_id}:role/${aws_iam_role.api.name}"
  tags = local.tags_compute

  runtime       = "nodejs26.x"
  architectures = ["arm64"]
  handler       = "index.handler"
  memory_size   = 256
  timeout       = 10

  filename         = data.archive_file.api.output_path
  source_code_hash = data.archive_file.api.output_base64sha256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }

  # The log group above, so that its retention applies. The function would otherwise make its own, kept for ever.
  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.api_function.name
  }

  depends_on = [aws_iam_role_policy.api]
}
