output "region" {
  value = var.region
}

output "instance_id" {
  value = aws_instance.openabs.id
}

output "deploy_document" {
  value = aws_ssm_document.deploy.name
}

output "deploy_role_arn" {
  value = aws_iam_role.github_deploy.arn
}

output "settings_path" {
  value = local.settings_path
}

output "tailscale_key_parameter" {
  value = "${local.parameter_root}/bootstrap/TS_AUTHKEY"
}
