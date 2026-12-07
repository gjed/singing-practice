# infra

The OpenTofu stack of the site's AWS backend: one root module, one state. It follows the conventions of
[gjed/homelab-aws](https://github.com/gjed/homelab-aws/blob/main/docs/conventions.md) ("Stack layout" and
"Tagging"), which owns the state bucket and the roles this stack uses. How to run it is in
[docs/infra.md](../docs/infra.md).

## What is in it

| Resource                     | File      | What                                                            |
| ---------------------------- | --------- | --------------------------------------------------------------- |
| `aws_budgets_budget.monthly` | `cost.tf` | `singing-practice-monthly`, 5 USD per month, on the `Stack` tag |

The budget alerts at 80 percent of the limit (actual spend) and at 100 percent (forecast), by email. It sits beside the
account-wide 10 USD `homelab-monthly` budget in homelab-aws, which stays the account guard. The `Stack` tag is an
activated cost allocation tag there, which is what makes the filter work. The budget only counts resources that carry
the tag, and provider `default_tags` gives it to every taggable resource in this stack.

Later work adds its resources to this stack: Cognito, the API and the sync storage.

| File               | Content                                                                                |
| ------------------ | -------------------------------------------------------------------------------------- |
| `versions.tf`      | Required versions, the S3 backend and the enforced state and plan encryption.          |
| `providers.tf`     | The `aws` provider: region, allowed account and default tags.                          |
| `locals.tf`        | Region, default tags and the tags a resource sets itself (`Component`, `Criticality`). |
| `variables.tf`     | The inputs below.                                                                      |
| `cost.tf`          | The budget.                                                                            |
| `terraform.tfvars` | The non-secret inputs: the account id.                                                 |
| `tests/`           | Mock-provider tests (`command = plan`), no credentials needed.                         |

## Tags

Provider `default_tags` set `ManagedBy = "opentofu"`, `Repository = "gjed/singing-practice"` and
`Stack = "singing-practice"` on every taggable resource. `Stack` is the repository name and not `infra` so that the
budget filters on a value no other repository uses. Each resource also sets `Component` and `Criticality` from the
allowed values in homelab-aws's conventions (`cost` and `standard` for the budget), through a map in `locals.tf`.

## Inputs

| Name               | Type           | Default | Description                                                                                                                                                                         |
| ------------------ | -------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aws_account_id`   | `string`       | none    | ID of the AWS account, 12 digits. The provider refuses any other account. Set in the committed `terraform.tfvars`.                                                                  |
| `state_passphrase` | `string`       | none    | Passphrase for the state and plan encryption, at least 32 characters, sensitive. Set through `TF_VAR_state_passphrase`, never in a file.                                            |
| `alert_emails`     | `list(string)` | none    | Addresses that receive the budget alerts, at least one. Not in `terraform.tfvars`, because the repository is public: set `TF_VAR_alert_emails` or an ignored `infra/*.auto.tfvars`. |

## Outputs

None. A value a later piece needs becomes a described output in the change that adds the resource.

## Run it

`make infra-check` from the repository root runs `tofu fmt -check`, `init -backend=false`, `validate` and `test`. It
needs no AWS credentials and never touches the state. The real `init`, `plan` and `apply` need MFA session credentials
and the state passphrase: see [docs/infra.md](../docs/infra.md).
