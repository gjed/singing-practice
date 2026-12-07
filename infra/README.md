# infra

The OpenTofu stack of the site's AWS backend: one root module, one state. It follows the conventions of
[gjed/homelab-aws](https://github.com/gjed/homelab-aws/blob/main/docs/conventions.md) ("Stack layout" and
"Tagging"), which owns the state bucket and the roles this stack uses. How to run it is in
[docs/infra.md](../docs/infra.md).

## What is in it

| Resource                                  | File         | What                                                                                    |
| ----------------------------------------- | ------------ | --------------------------------------------------------------------------------------- |
| `aws_budgets_budget.monthly`              | `cost.tf`    | `singing-practice-monthly`, 5 USD per month, on the `Stack` tag                         |
| `aws_cognito_user_pool.main`              | `cognito.tf` | The users: Essentials plan, email as username, password, email code and passkey sign-in |
| `aws_cognito_user_pool_domain.main`       | `cognito.tf` | Managed login (version 2) on a Cognito prefix domain, no custom domain or certificate   |
| `aws_cognito_user_pool_client.site`       | `cognito.tf` | The public app client of the site: authorization code with PKCE, no secret              |
| `aws_cognito_managed_login_branding.site` | `cognito.tf` | The site's colours on the sign-in pages, light and dark                                 |

The budget alerts at 80 percent of the limit (actual spend) and at 100 percent (forecast), by email. It sits beside the
account-wide 10 USD `homelab-monthly` budget in homelab-aws, which stays the account guard. The `Stack` tag is an
activated cost allocation tag there, which is what makes the filter work. The budget only counts resources that carry
the tag, and provider `default_tags` gives it to every taggable resource in this stack.

Later work adds its resources to this stack: the API and the sync storage.

| File               | Content                                                                                |
| ------------------ | -------------------------------------------------------------------------------------- |
| `versions.tf`      | Required versions, the S3 backend and the enforced state and plan encryption.          |
| `providers.tf`     | The `aws` provider: region, allowed account and default tags.                          |
| `locals.tf`        | Region, default tags and the tags a resource sets itself (`Component`, `Criticality`). |
| `variables.tf`     | The inputs below.                                                                      |
| `outputs.tf`       | The outputs below.                                                                     |
| `cost.tf`          | The budget.                                                                            |
| `cognito.tf`       | The user pool, its domain, the app client and the sign-in branding.                    |
| `terraform.tfvars` | The non-secret inputs: the account id.                                                 |
| `tests/`           | Mock-provider tests (`command = plan`), no credentials needed.                         |

## Sign-in

The sign-in methods are a passkey, an email one-time code and a password. Anyone can sign up. The email address is the
username, verified by a code, and usernames are case-insensitive. There are no social identity providers.

Three things to know:

- Password sign-in is allowed on purpose. This reverses the "email code and passkeys only" answer of
  [#40](https://github.com/gjed/singing-practice/issues/40) (Cognito also does not let a pool drop it). The managed login
  pages offer it through the app client's choice-based sign-in, and the passwords keep Cognito's default policy.
- No setting makes the passkey the preferred first factor. The preferred challenge is a parameter of the sign-in API
  calls, and the pool, the app client and the branding have none. A site that builds its own sign-in form can pass it.
- Signing in with an email code needs Amazon SES. With the default sender, sign-up, passwords and passkeys work, and the
  email-code sign-in does not until SES is set (below). A passkey is registered after the first sign-in, and is the
  passwordless sign-in that works until then.

The sign-in pages are English unless the site asks for another language: `lang=it` or `lang=en` on the authorize URL. The
sign-up verification email is Italian and English in one message. The sign-in code email stays English. Details are in
[docs/infra.md](../docs/infra.md).

### Cost

The user pool is on the Essentials plan, which passkeys, email-code sign-in and the managed login branding need. Its
free allowance is the first 10,000 monthly active users a month, per account. Above that each user costs 0.015 USD. No
Plus feature, advanced security or SMS is used.

### Email

Cognito sends the pool's emails itself, from its own address, unless `ses_source_arn` and `ses_from_email` are both set.
That default sender is capped at 50 emails a day for the whole account in the region, which also covers any other pool
in it. The stack creates no SES resource, and the SES identity follows in
[#206](https://github.com/gjed/singing-practice/issues/206). Setting the two variables to an SES identity is the whole
switch, and it moves the pool to `DEVELOPER` sending. For this pool (eu-central-1) the identity must be in eu-central-1,
us-east-1, us-west-2 or eu-west-1, and the account must be out of the SES sandbox.

## Tags

Provider `default_tags` set `ManagedBy = "opentofu"`, `Repository = "gjed/singing-practice"` and
`Stack = "singing-practice"` on every taggable resource. `Stack` is the repository name and not `infra` so that the
budget filters on a value no other repository uses. Each resource also sets `Component` and `Criticality` from the
allowed values in homelab-aws's conventions (`cost` and `standard` for the budget, `iam` and `standard` for the user pool),
through a map in `locals.tf`. The domain, the app client and the branding take no tags.

## Inputs

| Name                    | Type           | Default                                           | Description                                                                                                                                                                                          |
| ----------------------- | -------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aws_account_id`        | `string`       | none                                              | ID of the AWS account, 12 digits. The provider refuses any other account. Set in the committed `terraform.tfvars`.                                                                                   |
| `state_passphrase`      | `string`       | none                                              | Passphrase for the state and plan encryption, at least 32 characters, sensitive. Set through `TF_VAR_state_passphrase`, never in a file.                                                             |
| `alert_emails`          | `list(string)` | none                                              | Addresses that receive the budget alerts, at least one. Not in `terraform.tfvars`, because the repository is public: set `TF_VAR_alert_emails` or an ignored `infra/*.auto.tfvars`.                  |
| `cognito_domain_prefix` | `string`       | `gjed-singing-practice`                           | Prefix of the managed login domain, which is also the passkey relying party id. Lowercase letters, numbers and hyphens, without `aws`, `amazon` or `cognito`. Unique per region across all accounts. |
| `cognito_callback_urls` | `list(string)` | the site's `auth/callback/` pages and a local one | Callback URLs of the app client. HTTPS or `http://localhost` only.                                                                                                                                   |
| `cognito_logout_urls`   | `list(string)` | the site's home pages and a local one             | Sign-out URLs of the app client. HTTPS or `http://localhost` only.                                                                                                                                   |
| `ses_source_arn`        | `string`       | `null`                                            | ARN of the SES identity that sends the emails. Set it together with `ses_from_email`, or leave both `null` for the Cognito default sender.                                                           |
| `ses_from_email`        | `string`       | `null`                                            | From address on that identity, an address or `Name <address>`. Set it together with `ses_source_arn`.                                                                                                |

## Outputs

None is secret. The site and the API copy them as literals.

| Name                     | Description                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `user_pool_id`           | ID of the user pool.                                                                                         |
| `user_pool_arn`          | ARN of the user pool.                                                                                        |
| `app_client_id`          | ID of the site's public app client.                                                                          |
| `issuer_url`             | Token issuer, `https://cognito-idp.eu-central-1.amazonaws.com/<user pool id>`, for the API's JWT authorizer. |
| `managed_login_base_url` | Base URL of managed login, where the site sends users to sign in.                                            |

## Run it

`make infra-check` from the repository root runs `tofu fmt -check`, `init -backend=false`, `validate` and `test`. It
needs no AWS credentials and never touches the state. The real `init`, `plan` and `apply` need MFA session credentials
and the state passphrase: see [docs/infra.md](../docs/infra.md).
