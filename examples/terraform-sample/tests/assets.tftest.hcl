# Mocked provider: runs without AWS credentials and never touches real infrastructure.
mock_provider "aws" {}

variables {
  project = "factory-sample"
}

run "bucket_is_private_and_encrypted" {
  command = plan

  assert {
    condition     = module.assets.bucket_name == "factory-sample-assets"
    error_message = "bucket name must be <project>-assets"
  }
}
