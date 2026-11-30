locals {
  settings = merge(var.settings, {
    ALARM_EMAIL = var.alarm_email
  })
}

resource "aws_ssm_parameter" "settings" {
  for_each       = local.settings
  name           = "${local.settings_path}/${each.key}"
  type           = "String"
  insecure_value = each.value
}

resource "aws_ssm_document" "deploy" {
  name            = local.deploy_document
  document_type   = "Command"
  document_format = "YAML"

  content = templatefile("${path.module}/deploy-document.yaml.tftpl", {
    repo_clone_url = local.repo_clone_url
    parameter_root = local.parameter_root
  })
}
