variable "project" {
  type    = string
  default = "openabs"
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "aws_profile" {
  type    = string
  default = "default"
}

variable "aws_account_id" {
  type    = string
  default = ""
}

variable "github_owner" {
  type = string
}

variable "github_repo" {
  type = string
}

variable "github_branch" {
  type    = string
  default = "master"

  validation {
    condition     = contains(["main", "master"], var.github_branch)
    error_message = "github_branch must be main or master."
  }
}

variable "github_oidc_sub_prefix" {
  type = string

  validation {
    condition     = startswith(var.github_oidc_sub_prefix, "repo:") && !endswith(var.github_oidc_sub_prefix, ":")
    error_message = "github_oidc_sub_prefix must be the sub_claim_prefix from gh api repos/<owner>/<repo>/actions/oidc/customization/sub."
  }
}

variable "instance_type" {
  type    = string
  default = "t4g.large"
}

variable "volume_size" {
  type    = number
  default = 50
}

variable "snapshots_kept" {
  type    = number
  default = 7
}

variable "log_retention_days" {
  type    = number
  default = 30
}

variable "alarm_email" {
  type = string
}

variable "settings" {
  type = map(string)
  default = {
    OPENABS_IDLE_MINUTES = "10"
    OPENABS_DATA         = "/var/lib/openabs"
  }

  validation {
    condition     = alltrue([for k in keys(var.settings) : can(regex("^[A-Z_][A-Z0-9_]*$", k))])
    error_message = "Each setting name must match ^[A-Z_][A-Z0-9_]*$."
  }
}
