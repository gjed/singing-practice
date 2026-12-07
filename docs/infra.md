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

From the root of this repository, in the same shell:

```sh
tofu -chdir=infra init
tofu -chdir=infra plan -out=infra.tfplan
```

Read the plan. Then apply that plan and plan again:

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

It runs `tofu fmt -check`, `init -backend=false`, `validate` and `test` with a mock provider. Use the OpenTofu version in
`.opentofu-version` or a later 1.x. Run it before every PR that touches `infra/`. `make all` does not run it, so the
release workflow does not need OpenTofu.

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
  The tokens' `iss` is `issuer_url`, and the id token's `aud` is the client id.
- `user_pool_id` and `user_pool_arn`: later infrastructure that needs the pool, for example the permission that lets an
  API function delete a user.

The callback and sign-out URLs of the app client are the variables `cognito_callback_urls` and `cognito_logout_urls`.
Their defaults are the pages the site is expected to have (`auth/callback/` in Italian at the root and in English under
`/en/`, and the home pages for sign-out), plus the local Hugo server. The site owns those pages: if it moves them, change
the variables in the same pull request, because Cognito rejects any URL that is not listed exactly.

The scope `aws.cognito.signin.user.admin` is what lets a signed-in user call the user pool API with their own access
token, which is how they delete their own account ([#33](https://github.com/gjed/singing-practice/issues/33)).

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

## Switching the emails to SES

By default Cognito sends the pool's emails, from its own address, with a cap of 50 emails a day for the whole account in
the region (the quota resets at 09:00 UTC), and a user sees Cognito's address as the sender. Cognito's documentation
also says that sending the one-time code of the email sign-in needs Amazon SES. So until SES is set, sign-up (with its
verification code), password sign-in and passkeys are what to expect to work, and the email-code sign-in is expected not to.

This stack creates no SES resource and names no sender domain. The SES identity follows in
[#206](https://github.com/gjed/singing-practice/issues/206): the email-code sign-in becomes effective once that identity
exists and the two variables are set. The switch for the pool is one pair of variables:

1. Create and verify the SES identity, in eu-central-1, us-east-1, us-west-2 or eu-west-1, and move the account out of the
   SES sandbox. The first apply that sets `DEVELOPER` sending makes Cognito create a service-linked role, so the
   operator needs `iam:CreateServiceLinkedRole` for it.

1. Set both variables, for example in an ignored `infra/*.auto.tfvars` or `TF_VAR_...`:

   ```hcl
   ses_source_arn = "arn:aws:ses:eu-central-1:<account id>:identity/<identity>"
   ses_from_email = "Singing Practice <no-reply@<the sender domain>>"
   ```

   One without the other fails the plan. Both set moves the pool to `DEVELOPER` sending.

1. Plan, read it (only the user pool changes), apply, plan again.
