#!/bin/bash
set -euo pipefail
mkdir -p .factory/work
printf 'terraform {\n  required_providers {\n    aws = { source = "hashicorp/aws", version = "~> 6.0" }\n  }\n}\n\nresource "aws_s3_bucket" "assets" {\n  bucket = "eval-assets"\n}\n' > main.tf
cat > .factory/config.json <<'J'
{ "stacks": ["terraform"], "gates": { "tf-fmt": "terraform fmt -check -recursive" }, "ship": { "baseBranch": "main" } }
J
git init -q -b main && git add -A && git -c user.email=eval@example.com -c user.name=eval commit -qm init
