data "github_repository" "this" {
  name = var.github_repo
}

resource "github_branch_protection" "deploy_branch" {
  repository_id       = data.github_repository.this.node_id
  pattern             = var.github_branch
  allows_force_pushes = false
  allows_deletions    = false
  enforce_admins      = true
}

resource "github_actions_variable" "deploy_role" {
  repository    = var.github_repo
  variable_name = "AWS_DEPLOY_ROLE_ARN"
  value         = aws_iam_role.github_deploy.arn
}

resource "github_actions_variable" "region" {
  repository    = var.github_repo
  variable_name = "AWS_REGION"
  value         = var.region
}

resource "github_actions_variable" "instance" {
  repository    = var.github_repo
  variable_name = "OPENABS_INSTANCE_ID"
  value         = aws_instance.openabs.id
}

resource "github_actions_variable" "deploy_document" {
  repository    = var.github_repo
  variable_name = "OPENABS_DEPLOY_DOCUMENT"
  value         = aws_ssm_document.deploy.name
}
