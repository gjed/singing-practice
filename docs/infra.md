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
