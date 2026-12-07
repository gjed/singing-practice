# infra

The OpenTofu stack of the site's AWS backend: one root module, one state. It follows the conventions of
[gjed/homelab-aws](https://github.com/gjed/homelab-aws/blob/main/docs/conventions.md) ("Stack layout" and
"Tagging"), which owns the state bucket and the roles this stack uses. How to run it is in
[docs/infra.md](../docs/infra.md).

## What is in it

| Resource                                               | File         | What                                                                                    |
| ------------------------------------------------------ | ------------ | --------------------------------------------------------------------------------------- |
| `aws_budgets_budget.monthly`                           | `cost.tf`    | `singing-practice-monthly`, 5 USD per month, on the `Stack` tag                         |
| `aws_cognito_user_pool.main`                           | `cognito.tf` | The users: Essentials plan, email as username, password, email code and passkey sign-in |
| `aws_cognito_user_pool_domain.main`                    | `cognito.tf` | Managed login (version 2) on a Cognito prefix domain, no custom domain or certificate   |
| `aws_cognito_user_pool_client.site`                    | `cognito.tf` | The public app client of the site: authorization code with PKCE, no secret              |
| `aws_cognito_managed_login_branding.site`              | `cognito.tf` | The site's colours on the sign-in pages, light and dark                                 |
| `aws_sesv2_email_identity.sender`                      | `ses.tf`     | The SES domain identity of the sending subdomain, with Easy DKIM                        |
| `aws_sesv2_email_identity_mail_from_attributes.sender` | `ses.tf`     | The custom MAIL FROM domain `bounce.<subdomain>`                                        |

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
| `ses.tf`           | The SES identity that sends the sign-in emails, and its MAIL FROM domain.              |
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
  email-code sign-in does not until the emails go through SES (below). A passkey is registered after the first sign-in, and is the
  passwordless sign-in that works until then.

The sign-in pages are English unless the site asks for another language: `lang=it` or `lang=en` on the authorize URL. The
sign-up verification email is Italian and English in one message. The sign-in code email stays English. Details are in
[docs/infra.md](../docs/infra.md).

### Cost

The user pool is on the Essentials plan, which passkeys, email-code sign-in and the managed login branding need. Its
free allowance is the first 10,000 monthly active users a month, per account. Above that each user costs 0.015 USD. No
Plus feature, advanced security or SMS is used.

### Email

Cognito sends the pool's emails itself, from its own address, until `ses_sending_enabled` is `true`. That default sender
is capped at 50 emails a day for the whole account in the region, which also covers any other pool in it.

`ses.tf` creates an SES domain identity for a sending subdomain of `pernigo.dev` (`ses_domain`, `auth.pernigo.dev`), with
Easy DKIM and a custom MAIL FROM domain `bounce.<ses_domain>`. It creates no DNS record: the DNS of `pernigo.dev` is at
Hetzner and the stack has no Hetzner provider. The `dns_records` output lists the records (three DKIM CNAME records, the
MAIL FROM MX and SPF records, and a DMARC record with `p=none`) for the maintainer to add by hand, once.

The flag stays `false` for the first apply, which creates the identity and leaves the pool on the default sender. After
the records are added and SES has verified the identity, set it to `true`: the pool then sends through the identity from
`Singing Practice <noreply@<ses_domain>>` (`DEVELOPER` sending). While the identity is not verified the plan fails. The
SES account must also be out of the sandbox, which only lets it send to verified addresses, and which the provider
cannot see: the maintainer requests production access in the console. The order of the steps is in
[docs/infra.md](../docs/infra.md#sending-sign-in-emails-from-pernigodev).

`ses_source_arn` and `ses_from_email` stay for an identity the stack does not manage. They are set together, and not
together with the flag. The identity must be in eu-central-1 (the pool's region and the stack's), us-east-1, us-west-2 or
eu-west-1.

## Tags

Provider `default_tags` set `ManagedBy = "opentofu"`, `Repository = "gjed/singing-practice"` and
`Stack = "singing-practice"` on every taggable resource. `Stack` is the repository name and not `infra` so that the
budget filters on a value no other repository uses. Each resource also sets `Component` and `Criticality` from the
allowed values in homelab-aws's conventions (`cost` and `standard` for the budget, `iam` and `standard` for the user pool, `edge` and `standard` for the SES
identity), through a map in `locals.tf`. The domain, the app client, the branding and the MAIL FROM settings take no tags.

## Inputs

| Name                     | Type           | Default                                           | Description                                                                                                                                                                                                                                        |
| ------------------------ | -------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aws_account_id`         | `string`       | none                                              | ID of the AWS account, 12 digits. The provider refuses any other account. Set in the committed `terraform.tfvars`.                                                                                                                                 |
| `state_passphrase`       | `string`       | none                                              | Passphrase for the state and plan encryption, at least 32 characters, sensitive. Set through `TF_VAR_state_passphrase`, never in a file.                                                                                                           |
| `alert_emails`           | `list(string)` | none                                              | Addresses that receive the budget alerts, at least one. Not in `terraform.tfvars`, because the repository is public: set `TF_VAR_alert_emails` or an ignored `infra/*.auto.tfvars`.                                                                |
| `cognito_domain_prefix`  | `string`       | `gjed-singing-practice`                           | Prefix of the managed login domain, which is also the passkey relying party id. Lowercase letters, numbers and hyphens, without `aws`, `amazon` or `cognito`. Unique per region across all accounts.                                               |
| `cognito_callback_urls`  | `list(string)` | the site's `auth/callback/` pages and a local one | Callback URLs of the app client. HTTPS or `http://localhost` only.                                                                                                                                                                                 |
| `cognito_logout_urls`    | `list(string)` | the site's home pages and a local one             | Sign-out URLs of the app client. HTTPS or `http://localhost` only.                                                                                                                                                                                 |
| `dns_zone`               | `string`       | `pernigo.dev`                                     | DNS zone at the DNS host that holds the records. `dns_records` gives names relative to it, and `ses_domain` must be a subdomain of it. Nothing is created in it.                                                                                   |
| `ses_domain`             | `string`       | `auth.pernigo.dev`                                | Sending subdomain of the SES identity: a lowercase hostname with at least three labels, under `dns_zone`. Changing it replaces the identity, with new DKIM tokens: turn `ses_sending_enabled` off and apply first, then add the DNS records again. |
| `ses_sending_enabled`    | `bool`         | `false`                                           | Whether the pool sends through the stack's SES identity. Set `true` only after the identity is verified and the account is out of the SES sandbox. Not with `ses_source_arn`.                                                                      |
| `ses_dmarc_report_email` | `string`       | `null`                                            | Address for the DMARC aggregate reports (`rua`), on `dns_zone` or a subdomain of it. `null` publishes the DMARC record without reporting. Not in a committed file: the repository is public.                                                       |
| `ses_source_arn`         | `string`       | `null`                                            | ARN of an SES identity the stack does not manage. Set it together with `ses_from_email`, or leave both `null`.                                                                                                                                     |
| `ses_from_email`         | `string`       | `null`                                            | From address, an address or `Name <address>`. With `ses_source_arn` for an unmanaged identity; with `ses_sending_enabled` it defaults to `Singing Practice <noreply@<ses_domain>>`.                                                                |

## Outputs

None is secret. The site and the API copy them as literals.

| Name                     | Description                                                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `user_pool_id`           | ID of the user pool.                                                                                                                |
| `user_pool_arn`          | ARN of the user pool.                                                                                                               |
| `app_client_id`          | ID of the site's public app client.                                                                                                 |
| `issuer_url`             | Token issuer, `https://cognito-idp.eu-central-1.amazonaws.com/<user pool id>`, for the API's JWT authorizer.                        |
| `managed_login_base_url` | Base URL of managed login, where the site sends users to sign in.                                                                   |
| `dns_records`            | The DKIM, MAIL FROM and DMARC records to add at the DNS host, with `name` (relative to `dns_zone`), `type`, `value` and `priority`. |
| `ses_identity_arn`       | ARN of the SES identity.                                                                                                            |
| `ses_from_address`       | From address of the sign-in emails once they go through SES.                                                                        |

## Run it

`make infra-check` from the repository root runs `tofu fmt -check`, `init -backend=false`, `validate` and `test`. It
needs no AWS credentials and never touches the state. The real `init`, `plan` and `apply` need MFA session credentials
and the state passphrase: see [docs/infra.md](../docs/infra.md).
