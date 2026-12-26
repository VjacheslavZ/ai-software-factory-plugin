variable "region" {
  type        = string
  description = "AWS region to deploy into."
  default     = "eu-central-1"
}

variable "project" {
  type        = string
  description = "Project name, used as a prefix for resource names and as a tag."

  validation {
    condition     = can(regex("^[a-z0-9-]{3,40}$", var.project))
    error_message = "project must be 3-40 lowercase letters, digits or hyphens."
  }
}
