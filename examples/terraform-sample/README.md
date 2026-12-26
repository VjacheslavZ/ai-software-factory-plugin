# Terraform sample for the AI Software Factory

A root module with one S3 bucket module and a mocked `terraform test`, used to try the factory on infrastructure. No AWS credentials are needed: gates run `fmt`, `validate` and `test` with a mock provider.

```bash
claude --plugin-dir ../..
/factory:init
/factory:run "enable versioning on the assets bucket and add a lifecycle rule that expires noncurrent versions after 30 days"
```

The factory never runs `terraform apply`; the draft PR states the command for a human to run.
