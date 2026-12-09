# Infrastructure

How to run the OpenTofu stack in `infra/`. The stack, its inputs and its tags are described in
[infra/README.md](../infra/README.md). The state bucket, the state role and the MFA session workflow belong to
[gjed/homelab-aws](https://github.com/gjed/homelab-aws): this repository copies their names as literals and never reads
their state.

The maintainer plans and applies from the workstation, with MFA. CI only checks the stack (`make infra-check`, the
Infra job of the PR check). Planning and applying from CI, with scoped roles, is tracked in
[#204](https://github.com/gjed/singing-practice/issues/204).

## Prerequisite in homelab-aws

The backend assumes the state role `homelab-tfstate-singing-practice-infra`, and CI will later use the entry role
`homelab-ci-singing-practice`. Neither exists until homelab-aws has:

- an entry `"singing-practice/infra"` in `consumer_roles` in `stacks/aws-bootstrap/terraform.tfvars`, with a description
- the repository id `1474079316` for `singing-practice` in `github_repo_ids` in `stacks/aws-bootstrap/locals.tf`
  (`gh api repos/gjed/singing-practice --jq .id`)

The repository is new to CI there, so the change creates its entry role, and that is an operator apply: follow
"Operator applies" in homelab-aws's `docs/conventions.md` (disable the apply workflow, merge, apply from the
workstation, plan again until it shows no changes, enable the workflow).

## Credentials

The session and the passphrase come from a checkout of homelab-aws, with its `.age/keys.txt`. Run steps 1 and 2 in that
checkout, in the shell you will run OpenTofu from, then change to this repository.

1. Get MFA session credentials, valid for 12 hours, and load them into the shell:

   ```sh
   make auth
   unset AWS_PROFILE
   . "$XDG_RUNTIME_DIR/homelab-aws/aws-session.env"
   ```

1. Export the state passphrase, the same escrowed one every homelab stack uses. Keep it out of files and out of your
   shell history:

   ```sh
   export TF_VAR_state_passphrase="$(sops decrypt --extract '["state_passphrase"]' secrets/state.sops.yaml)"
   ```

1. Export the alert addresses. The repository is public, so they are not committed. This is a JSON list, or put
   `alert_emails = ["..."]` in `infra/*.auto.tfvars`, which Git ignores:

   ```sh
   export TF_VAR_alert_emails='["you@example.com"]'
   ```

## Run it

From the root of this repository, in the same shell. Build the API handler first: the plan zips it into the Lambda
function, and fails when `api/dist/index.mjs` is missing ([The API](#the-api) below).

```sh
make api-build
tofu -chdir=infra init
tofu -chdir=infra plan -out=infra.tfplan
```

Read the plan. Then apply that plan and plan again, without building in between:

```sh
tofu -chdir=infra apply infra.tfplan
tofu -chdir=infra plan
```

The second plan must show no changes. The plan file is encrypted and Git ignores it; delete it after the apply.

After the first apply, AWS emails each alert address once to confirm the budget subscription. Confirm it, or the alerts
will not arrive.

## Checks without credentials

```sh
make infra-check
```

It builds the API handler (`make api-build`, which needs Node and the npm dependencies, like the rest of the repository),
then runs `tofu fmt -check`, `init -backend=false`, `validate` and `test` with a mock provider. The handler is built because
the tests zip it, as a plan does, so a clean checkout needs no build output of its own. Use the OpenTofu version in
`.opentofu-version` or a later 1.x. Run it before every PR that touches `infra/` or `api/`. `make all` does not run it, so
the release workflow does not need OpenTofu.

## Updating the provider lock file

`infra/.terraform.lock.hcl` is committed and CI runs `init` with `-lockfile=readonly`. After changing a provider
version, refresh it for every platform in use:

```sh
tofu -chdir=infra init -backend=false -upgrade
tofu -chdir=infra providers lock -platform=linux_amd64 -platform=linux_arm64 -platform=darwin_amd64 -platform=darwin_arm64
```

## After the apply: the sign-in values

The apply creates the user pool, its managed login domain, the site's app client and the branding. None of the outputs is
secret. Read them and copy them as literals to the places that need them, since no stack reads another's state:

```sh
tofu -chdir=infra output
```

- `managed_login_base_url`, `app_client_id` and the callback URL the site uses: the site, which builds the authorize URL
  `<managed_login_base_url>/oauth2/authorize?response_type=code&client_id=<app_client_id>&redirect_uri=<callback>`
  with a PKCE challenge, the scopes `openid email aws.cognito.signin.user.admin` and a `lang` (below).
- `issuer_url` and `app_client_id`: the JWT authorizer of the API ([#30](https://github.com/gjed/singing-practice/issues/30)).
  The tokens' `iss` is `issuer_url`, and the id token's `aud` (the access token's `client_id`) is the client id. Nothing is
  copied for it: the authorizer is in this stack and reads the pool and the client directly ([The API](#the-api)).
- `user_pool_id` and `user_pool_arn`: later infrastructure that needs the pool, for example the permission that lets an
  API function delete a user.

The callback and sign-out URLs of the app client are the variables `cognito_callback_urls` and `cognito_logout_urls`.
Their defaults are the pages the site is expected to have (`auth/callback/` in Italian at the root and in English under
`/en/`, and the home pages for sign-out), plus the local Hugo server. The site owns those pages: if it moves them, change
the variables in the same pull request, because Cognito rejects any URL that is not listed exactly.

The scope `aws.cognito.signin.user.admin` is what lets a signed-in user call the user pool API with their own access
token, which is how they delete their own account ([#33](https://github.com/gjed/singing-practice/issues/33)).

## The API

The apply also creates the API of the site ([docs/api.md](api.md)): an HTTP API with a Cognito JWT authorizer, one Lambda
function behind it, one DynamoDB table, and their log groups and role. They are in the same stack and state as the user
pool, so nothing is copied between them. The code is in `api/`; `infra/lambda.tf` zips one built file of it.

### Build, then plan

The Lambda function is the zip of `api/dist/index.mjs`, which is not committed. Run the steps in this order, from the root of
the repository, in the shell with the credentials ("Credentials" above):

1. `make api-build` bundles the handler into `api/dist/index.mjs`. Do it again after any change under `api/` or to the parser
   in `engine/`: a plan with a stale file deploys the stale handler, and one with no file fails with
   `could not archive missing file`.
1. `tofu -chdir=infra init`, then `tofu -chdir=infra plan -out=infra.tfplan`. The first plan after this change must show
   **24 to add, 0 to change, 0 to destroy**: the table, the two log groups, the role and its policy, the function, the HTTP
   API, its authorizer, integration, 13 routes and stage, and the permission that lets the API invoke the function. A plan
   that changes or destroys the user pool, its domain or its client is wrong: stop. (For a stack that already has the API
   of an earlier version, see "Moderation" below: the plan is smaller.)
1. `tofu -chdir=infra apply infra.tfplan`, without running `make api-build` between the plan and the apply: the zip is read
   again at apply.
1. `tofu -chdir=infra plan` again. It must show no changes.

The operator of the apply needs the rights to create these: IAM roles (`iam:CreateRole`, `iam:PutRolePolicy`,
`iam:PassRole`), Lambda, API Gateway, DynamoDB, and the log groups. The API Gateway stage also adds a resource policy to its
access log group, which needs `logs:PutResourcePolicy`. The state role of homelab-aws covers none of these: they come from the
operator's own session.

### Copy `api_url` to the site

```sh
tofu -chdir=infra output api_url
```

The output is the base URL, `https://<id>.execute-api.eu-central-1.amazonaws.com`, with no stage and no trailing slash. It is not
a secret. Copy it as a literal into `baseUrl` under `[params.api]` in `site/hugo.toml`, which is a build-time Hugo parameter,
empty until the stack is applied ([docs/auth.md](auth.md)), in the same way as `managed_login_base_url` and `app_client_id`.
The site then sends the access token to it ([docs/api.md](api.md)). The CORS origins of the API are the variables
`api_site_origin` (`https://gjed.github.io`) and `api_local_origin` (`http://localhost:1313`): change them in the same pull
request if the site moves to another host.

### Cost and limits

The API is built to stay inside the 5 USD budget of `cost.tf`:

- DynamoDB is `PROVISIONED` at 25 read and 25 write units in total across the table and its two global indexes, which is the
  free tier of the whole account (with no end date). If the account already uses some of that allowance in other tables, this
  table goes over it and is billed by the hour: check the account first. A test asserts the total.
- Lambda is far below its free allowance. The logs are a few MB a month, kept `api_log_retention_days` (14) days, and carry
  no IP address, token or user id.
- An HTTP API request costs about 1.1 USD per million after the free allowance. The throttle is the ceiling: `api_throttle_rate`
  (2 a second) and `api_throttle_burst` (5) on every route, and 1 and 2 on the five heavy ones. Each route is throttled on its
  own, so the most the API can bill is the sum of the routes, about 21 requests a second; sustained for a month that is well
  over 5 USD. It would take a flood to get there, and the budget alerts at 80 percent of the limit long before the month
  ends. Lower the two variables, or remove the stage, if it happens.
- Point-in-time recovery is on, with 35 days of history: it costs about 0.2 USD a GB a month, so cents for this table. To
  restore, use the console or `aws dynamodb restore-table-to-point-in-time` into a new table, and copy what is needed.
  The table has deletion protection: switch it off in the console before a destroy.

### Moderation: the report route and `vex admin`

Reporting and hiding gallery entries ([docs/api.md](api.md), "Moderation") add one route and a new handler, and nothing
else: no table, index, attribute or capacity changes, no time to live, and the role keeps the DynamoDB actions it has (a
report is a transaction of `PutItem` and `UpdateItem`). On a stack that already has the API, with the steps above:

1. `make api-build`, then `tofu -chdir=infra plan -out=infra.tfplan`. The plan must show **1 to add, 2 to change, 0 to
   destroy**: the new route `aws_apigatewayv2_route.main["POST /gallery/{id}/report"]` to add; to change in place,
   `aws_apigatewayv2_stage.default` (a throttle setting for the new route) and `aws_lambda_function.api` (its code, the
   `source_code_hash`). Nothing is replaced. A plan that touches the table, the role or the user pool is wrong: stop.
1. `tofu -chdir=infra apply infra.tfplan`, then `tofu -chdir=infra plan` again: no changes.

#### Hide and restore an entry

`vex admin hide <entry id>` and `vex admin restore <entry id>` are the maintainer's tool. They are not an API route and use
no Cognito role: the command talks to the DynamoDB table directly, with **your own AWS credentials** (the SDK's default
chain, so `AWS_PROFILE` and `AWS_REGION` work as they do for the AWS CLI). The profile needs `dynamodb:GetItem` and
`dynamodb:UpdateItem` on the table. The table name is `--table`, or the environment variable `SINGING_PRACTICE_TABLE`:

```sh
export AWS_PROFILE=<your profile> AWS_REGION=eu-central-1
export SINGING_PRACTICE_TABLE=$(tofu -chdir=infra output -raw table_name)
npm run --silent vex -- admin hide Zr3mK0p2VbQw9xYhL4tNcA
# hidden Zr3mK0p2VbQw9xYhL4tNcA
npm run --silent vex -- admin restore Zr3mK0p2VbQw9xYhL4tNcA
# restored Zr3mK0p2VbQw9xYhL4tNcA
```

The id is the `id` of an entry in the gallery (the site shows it, and `GET /gallery` returns it). Each command prints one line:
`hidden`, `already hidden`, `restored`, `already visible` (both are safe to repeat), or `no such entry` on the error output with
exit code 1. Exit code 1 too for a missing table name and for credentials AWS refuses, with a message that says what to
set. Hiding is the same change a third report makes. Restoring lists the entry again at its own place in the publish order
and sets its count of reports to 0: the accounts that reported it cannot report it again.

### The deleted-account marker: the table's time to live

`DELETE /me` writes a marker row that refuses the account's writes for the token's lifetime ([docs/api.md](api.md#the-deleted-account-marker)),
and the table expires it with a time to live on `expiresAt`. It is a change of the table in place (`aws_dynamodb_table.main`, a `ttl`
block, with the function's code), so it needs an apply, and the apply role needs `dynamodb:UpdateTimeToLive`. A first apply that fails
with `AccessDenied` on that action is one operator apply in homelab-aws; nothing in this repository changes for it.

## Sign-in methods

A user signs in with a passkey, an email one-time code or a password, on the managed login pages. This reverses the
"email code and passkeys only" answer of [#40](https://github.com/gjed/singing-practice/issues/40): password sign-in is
allowed, and Cognito does not let a user pool drop it anyway. There are no social identity providers, and anyone can sign
up with an email address, verified by a code.

- The app client allows choice-based sign-in (`ALLOW_USER_AUTH`), which carries the three choices, and the token refresh.
  It allows no direct password flow: that is for apps that build their own sign-in form.
- Passwords keep Cognito's default policy, and a forgotten one is reset by a code sent to the verified email address.
- The passkey cannot be made the preferred first factor from here. The preferred challenge (`PREFERRED_CHALLENGE`) is a
  parameter of the sign-in API calls: the user pool, the app client and the managed login branding have no setting for
  it. A site that builds its own sign-in form can pass `WEB_AUTHN`; managed login decides the order itself.
- A passkey can be registered only after a first sign-in, which managed login offers after sign-up.
- Signing in with an email code works only once the emails go through SES (below). Until then, sign-up with its
  verification code, password sign-in and passkeys work, and the email-code sign-in is expected not to.

## Sign-in languages

Managed login is English unless the request names a language. The site must add `lang=it` or `lang=en` to the authorize
URL, according to the page the user comes from (the Italian site is at the root, the English one under `/en/`). Cognito
then stores the choice in a cookie, so later pages use it without the parameter, until a request names another language.
The sign-in, sign-up and passkey pages are translated by Cognito. Cognito offers no way to change that text, only to pick
its language, and the branding in this stack sets colours only.

What stays English:

- The wording of the managed login pages that Cognito owns, if the site forgets `lang`.
- The email that carries the sign-in code. Its template is the MFA one, which the API rejects when MFA is off and when
  the default sender is used, so it keeps Cognito's default text.
- The page title and any text outside Cognito's templates: there is no site name on the pages, because there is no
  logo and the text cannot be changed.

The sign-up verification email is the one email the stack words itself. A user pool has one template per message, and
Cognito does not pass the language chosen on the page to it, so the subject and the body hold Italian and English
together.

## Passkeys and the domain

The passkey relying party id is the managed login host, `<prefix>.auth.eu-central-1.amazoncognito.com`, and user
verification is required. A passkey is bound to that host: it works nowhere else, and registering it needs a first
sign-in. If a custom domain (for example `auth.<your domain>`) is added later, managed login must use it as the relying
party id, and every passkey registered on the prefix host stops working, so users register again. Changing
`cognito_domain_prefix` does the same. Settle the domain before the site has users, or accept that they re-register.

## Sending sign-in emails from pernigo.dev

By default Cognito sends the pool's emails, from its own address, with a cap of 50 emails a day for the whole account in
the region (the quota resets at 09:00 UTC), and a user sees Cognito's address as the sender. Cognito's documentation also
says that sending the one-time code of the email sign-in needs Amazon SES. So until the emails go through SES, sign-up
(with its verification code), password sign-in and passkeys are what to expect to work, and the email-code sign-in is
expected not to.

The stack creates an SES identity for `auth.pernigo.dev` (the variable `ses_domain`) with Easy DKIM and the MAIL FROM
domain `bounce.auth.pernigo.dev`, in eu-central-1: Cognito accepts an SES identity in the pool's own Region, and Cognito
recommends it. It needs no sending authorization policy, because that is only for the default sender with a custom From
address and for identities in another Region: with `DEVELOPER` sending Cognito uses a service-linked role that it
creates itself.

The stack creates **no DNS records**. The DNS of `pernigo.dev` is at Hetzner, the stack has no Hetzner provider and no
Hetzner token, and records that change once do not earn a provider and a credential. The apply outputs the exact records
and you add them by hand, once. Moving them into the stack later is possible: Hetzner's DNS zones are managed by the
`hcloud_zone_rrset` resource of the `hetznercloud/hcloud` provider, which needs a Hetzner Cloud API token. That is not
part of this change.

The pool does not switch to SES by itself. A pool pointed at an identity that is not verified cannot send its sign-up
emails, so the flag `ses_sending_enabled` is `false` by default. The first apply creates the identity and leaves the pool
on the Cognito default sender. You set the flag after SES verified the identity. If you set it too early, the plan fails
with a message saying that the identity is not verified.

Follow the steps in this order.

1. **Apply with the flag off.** Plan, and read it: it adds `aws_sesv2_email_identity.sender` and
   `aws_sesv2_email_identity_mail_from_attributes.sender`, and changes nothing else (the user pool stays as it is).
   Apply that plan and plan again: it must show no changes.

1. **Read the DNS records.**

   ```sh
   tofu -chdir=infra output dns_records
   ```

   There are six records: three CNAME records for DKIM (their names carry SES's random tokens, so they differ per
   identity), an MX and a TXT (SPF) record for the MAIL FROM domain, and a TXT record for DMARC. Names are relative to
   the zone (`dns_zone`, `pernigo.dev`), the CNAME and MX values end in a dot, TXT values are in quotes, and the MX record
   has a priority. None is secret.

   | Type  | Name                      | Value                                         |
   | ----- | ------------------------- | --------------------------------------------- |
   | CNAME | `<token>._domainkey.auth` | `<token>.dkim.amazonses.com.` (three of them) |
   | MX    | `bounce.auth`             | `feedback-smtp.eu-central-1.amazonses.com.`   |
   | TXT   | `bounce.auth`             | `"v=spf1 include:amazonses.com ~all"`         |
   | TXT   | `_dmarc.auth`             | `"v=DMARC1; p=none"`                          |

   The MX record has priority 10.

1. **Add them at Hetzner.** In the [Hetzner Console](https://console.hetzner.com), open the project that holds the zone,
   choose DNS in the left menu, open the zone `pernigo.dev`, choose the record type and fill the form. The fields are
   Type, Name, Value and TTL (the MX form also asks for a priority). Copy name and value from the output exactly:

   - A name is relative to the zone: `bounce.auth` is `bounce.auth.pernigo.dev`. Enter it as printed, without the zone and
     without a trailing dot.
   - A CNAME and an MX value are complete names, and end in a dot, as printed.
   - A TXT value is entered in quotes.
   - TTL: 3600 seconds. Hetzner accepts 60 seconds at least. A low value only matters while you are still correcting
     a record.

   The zone must be delegated to Hetzner's name servers, or the records have no effect (Hetzner deletes a zone that is
   not delegated after 28 days). Do not put any other record on `bounce.auth.pernigo.dev`: SES needs exactly one MX
   record there, and a CNAME cannot share a name with another record.

1. **Wait until SES verifies the identity.** DNS changes at Hetzner are visible within minutes, and SES checks for the
   records itself. In the SES console of eu-central-1, open Configuration, then Identities, then `auth.pernigo.dev`:
   the status must be Verified, and DKIM Successful. From the shell, with the session credentials of "Credentials":

   ```sh
   aws sesv2 get-email-identity --region eu-central-1 --email-identity auth.pernigo.dev \
     --query '{sending: VerifiedForSendingStatus, dkim: DkimAttributes.Status, mailFrom: MailFromAttributes.MailFromDomainStatus}'
   ```

   `sending` must be `true` and `dkim` `SUCCESS`. SES keeps looking for the DNS records for up to 72 hours. `mailFrom`
   may stay `PENDING` longer: the sign-in emails go out meanwhile, with SES's own MAIL FROM domain (the stack's
   `behavior_on_mx_failure` is `USE_DEFAULT_VALUE`, so a missing MX record never rejects an email), and DMARC passes on
   DKIM alone.

1. **Request SES production access.** A new account starts in the SES sandbox, for each Region on its own. In the
   sandbox SES sends only to verified addresses and domains, at most 200 messages a day and one a second, so most
   sign-ups would fail. Production access is a form, not an OpenTofu resource. In the SES console of eu-central-1,
   choose Account dashboard, then View Get set up page, then Request production access. The form asks for:

   - Mail type: Transactional (one-to-one messages triggered by a user action).
   - Website URL: the site, `https://gjed.github.io/singing-practice/`.
   - Additional contacts: up to four addresses that receive messages about the account.
   - Preferred contact language: English or Japanese.
   - An acknowledgement that you only send to people who asked for it and handle bounces and complaints.

   AWS answers within 96 hours, and may ask for more information. Do not go on until the account shows production
   access.

1. **Set the flag, apply.** Put `ses_sending_enabled = true` in an ignored `infra/*.auto.tfvars`, or export
   `TF_VAR_ses_sending_enabled=true`. Plan, and read it: only the user pool changes, in `email_configuration`, which
   moves to `DEVELOPER` sending from `Singing Practice <noreply@auth.pernigo.dev>`. The first time, Cognito creates a
   service-linked role, so the operator needs `iam:CreateServiceLinkedRole`. Apply, then plan again: no changes.

1. **Check a real sign-up.** Sign up through managed login (the site's sign-in page, or
   `managed_login_base_url` with the authorize URL) with an address you can read that is not verified in SES, which
   also proves that the account is out of the sandbox. Check that the message arrives, that the sender is
   `Singing Practice <noreply@auth.pernigo.dev>`, and that it is not in the spam folder. In the message source, the
   authentication results must show DKIM, SPF and DMARC passing.

Until production access is granted, **leave the flag off for public use**: with it on, a sign-up from an address that
is not verified in SES fails to get its code. While the flag is off, the default sender's cap of 50 emails a day for the
whole account applies, and the email-code sign-in does not work.

An SES identity that the stack does not manage still works: leave the flag off and set `ses_source_arn` and
`ses_from_email` together (the plan fails if only one is set, or if the flag is on as well). The identity must be in
eu-central-1, us-east-1, us-west-2 or eu-west-1, and the account out of the sandbox.

### Why it is built like this

- **A sending subdomain, not `pernigo.dev`.** The mail of the root domain keeps its own reputation, and a problem with
  sign-in mail (a burst of sign-ups to bad addresses, a spam complaint) cannot lower it. No mailbox exists on the
  subdomain, and replies to `noreply@` go nowhere.
- **A custom MAIL FROM domain.** DMARC passes through the aligned DKIM signature alone, so it is not required. It costs two
  extra records, and it gives an aligned SPF as a second way to pass DMARC and keeps bounces on the domain. If the MX
  record is missing, SES falls back to its own MAIL FROM domain and the mail still goes out.
- **DMARC `p=none`.** The record exists, so that receivers see a policy, and asks for nothing yet. The subdomain carries
  only these emails, so `quarantine` or `reject` would be safe, after reports have shown that only SES sends from it:
  set `ses_dmarc_report_email` (an address on `pernigo.dev`: receivers send reports to another domain only if it
  publishes an authorization record, which a mailbox provider never does), apply (the output then carries `rua`), edit
  the TXT record at Hetzner, read the aggregate reports for a while, then change `p=none` to `p=quarantine` at Hetzner
  (the output keeps showing `p=none`).
- **The records are outputs and not resources**, because of the DNS host (above).
- **A new `ses_domain` is a new identity**, with new DKIM tokens. Set `ses_sending_enabled = false` and apply before
  you change it: the replacement deletes the identity the pool sends with. Add the records again, delete the old ones,
  and set the flag again once SES has verified the new identity.
