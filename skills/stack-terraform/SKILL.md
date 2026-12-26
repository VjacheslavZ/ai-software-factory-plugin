---
name: stack-terraform
description: AI Software Factory stack adapter for Terraform / AWS - module layout, variable and provider conventions, S3/IAM/network practice, safe testing with terraform test and mock providers, and the rule that the factory never applies. Loaded by factory agents when .factory/config.json lists the "terraform" stack.
user-invocable: false
---

# Stack adapter: Terraform + AWS

Read the repository first: where root modules and `modules/` live, the AWS provider version in `required_providers`, the backend, the tagging convention (`default_tags` or a `tags` variable), and naming patterns. Existing patterns win over this list.

## The hard rule
The factory **never** runs `terraform apply`, `destroy`, `import`, `taint`, `state rm/mv/push`, or AWS CLI commands that create, change or delete resources. A guard hook blocks them. Allowed: `fmt`, `init -backend=false`, `validate`, `test` (with mocks, see below), `show`, and `plan` only when the project configured credentials for it. The PR states the apply command; a human runs it.

## Conventions
- `terraform fmt` clean; one concern per file (`main.tf`, `variables.tf`, `outputs.tf`, `versions.tf`).
- Every variable has `type` and `description`; add `validation` blocks for constrained values; no secrets as variable defaults. Mark sensitive variables and outputs `sensitive = true`.
- Pin providers with a lower bound and major constraint, e.g. `version = "~> 5.0"`; do not add new providers without the plan saying so.
- No hardcoded account IDs, regions or ARNs: use variables, `data "aws_caller_identity"`, `data "aws_region"`, `data "aws_partition"`.
- Use `for_each` with stable keys rather than `count` for collections, so removing an item does not shift and recreate others.
- Renaming or moving a resource: add a `moved {}` block instead of letting it be destroyed and recreated.

## AWS practice
- **S3 (provider v4+):** separate resources: `aws_s3_bucket`, `aws_s3_bucket_versioning`, `aws_s3_bucket_server_side_encryption_configuration`, and `aws_s3_bucket_public_access_block` with all four flags `true` unless the spec says the bucket is public. Add `aws_s3_bucket_ownership_controls` (`BucketOwnerEnforced`) for new buckets.
- **IAM:** least privilege: specific actions and resource ARNs, no `"*"` actions; use `aws_iam_policy_document` data sources rather than inline JSON strings.
- **Network:** no `0.0.0.0/0` ingress except 80/443 on public load balancers; databases and caches in private subnets.
- **Stateful resources** (RDS, DynamoDB, buckets with data, KMS keys): encryption on, backups or versioning on, `lifecycle { prevent_destroy = true }` where losing it would be an incident.

## Tests: `terraform test` without touching real infrastructure
`terraform test` runs `apply` by default. Every `*.tftest.hcl` the factory writes must either declare `mock_provider "aws" {}` (Terraform 1.7+) or set `command = plan` in every `run` block. The gate script and the guard refuse to run test files that do neither.

```hcl
# tests/bucket.tftest.hcl
mock_provider "aws" {}

run "ac1_versioning_enabled" {
  command = plan
  variables { bucket_name = "factory-example" }
  assert {
    condition     = aws_s3_bucket_versioning.this.versioning_configuration[0].status == "Enabled"
    error_message = "AC-1: versioning must be enabled"
  }
}
```

Name runs after the acceptance criteria they prove (`ac1_...`). Assert on configuration values, not on computed attributes the mock fakes.

## Anti-patterns reviewers flag
- Any planned destroy or replace of an existing resource without justification in `plan.md`.
- Changing a resource's name, identifier or other immutable attribute (forces replacement).
- Public buckets, missing public access blocks, unencrypted storage, wildcard IAM.
- Secrets in `.tf`, `.tfvars` or variable defaults.
- Editing backend or state configuration as part of a feature.
