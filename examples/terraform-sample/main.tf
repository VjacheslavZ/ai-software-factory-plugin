provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = var.project
      ManagedBy = "terraform"
    }
  }
}

module "assets" {
  source      = "./modules/static-site-bucket"
  bucket_name = "${var.project}-assets"
}
