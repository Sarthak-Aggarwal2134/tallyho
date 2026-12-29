import { describe, expect, it } from 'vitest'
import { findDefinitions } from '@shared/codeIndex'
import { definitionsIn, indexOf, linksIn } from './world'

describe('Terraform', () => {
  const files = {
    'main.tf': `locals {
  name = "x-\${var.region}"
}
resource "aws_vpc" "main" {
  cidr     = local.name
  provider = aws.west
  dynamic "setting" {
    for_each = var.all
    content { value = setting.value }
  }
  ids = [for v in data.aws_subnet.all[*].id : v.id]
}
module "net" {
  source  = "./modules/net"
  size    = each.value
  version = "1"
}
module "far" { source = "team/net/aws" }
`,
    'variables.tf': 'variable "region" {}\nvariable "all" { type = map(string) }\nprovider "aws" { alias = "west" }\ndata "aws_subnet" "all" {}\noutput "id" { value = module.net["a"].id }\n',
    'prod.tfvars': 'region = "eu"\n',
    'modules/net/main.tf': 'variable "size" {}\noutput "id" { value = aws_vpc.main.id }\nresource "aws_vpc" "main" {}\n'
  }
  it('knows each block by its address, in all files of a folder, and what goes into a module and comes out of it', async () => {
    const index = await indexOf(files)
    expect(definitionsIn(index, 'main.tf')).toEqual(['variable local.name:2-2', 'resource aws_vpc.main:4-12', 'module module.net:13-17', 'module module.far:18-18'])
    expect(linksIn(index).map((l) => l.replace(' refers ', ' > '))).toEqual([
      'main.tf#local.name > variables.tf#var.region',
      'main.tf#aws_vpc.main > main.tf#local.name',
      'main.tf#aws_vpc.main > variables.tf#provider.aws.west',
      'main.tf#aws_vpc.main > variables.tf#var.all',
      'main.tf#aws_vpc.main > variables.tf#data.aws_subnet.all',
      'main.tf#module.net > modules/net/main.tf#var.size',
      'variables.tf#output.id > main.tf#module.net',
      'variables.tf#output.id > modules/net/main.tf#output.id',
      'prod.tfvars > variables.tf#var.region',
      'modules/net/main.tf#output.id > modules/net/main.tf#aws_vpc.main'
    ])
    expect(linksIn(index, 'imports')).toEqual(['main.tf imports modules/net/main.tf'])
    expect(findDefinitions(index, 'region').found.map((d) => d.kind)).toEqual(['input'])
    expect(findDefinitions(index, 'var.region').total).toBe(1)
  })
})

describe('YAML', () => {
  it('Kubernetes: an object by its kind and name, the near one before the one in another folder, and a service by its labels', async () => {
    const app = (name: string): string => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    metadata:
      labels: {app: web, tier: front}
    spec:
      serviceAccountName: ${name}
      containers:
        - envFrom: [{configMapRef: {name: settings}}]
---
apiVersion: v1
kind: Service
metadata: {name: web}
spec:
  selector:
    app: web
`
    const config = 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n'
    const index = await indexOf({ 'dev/app.yaml': app('robot'), 'dev/config.yaml': config, 'live/config.yaml': config, 'dev/kustomization.yaml': 'resources:\n  - app.yaml\n  - ../base\n  - https://example.test/x.yaml\n', 'base/kustomization.yaml': 'resources: []\n' })
    expect(linksIn(index, 'refers', 'imports')).toEqual(['dev/app.yaml#Deployment/web refers dev/config.yaml#ConfigMap/settings', 'dev/app.yaml#Service/web refers dev/app.yaml#Deployment/web', 'dev/kustomization.yaml imports dev/app.yaml', 'dev/kustomization.yaml imports base/kustomization.yaml'])
  })

  it('GitHub Actions: jobs that need each other, and files of the repo that they use; and Compose', async () => {
    const index = await indexOf({
      '.github/workflows/ci.yml': 'on: push\njobs:\n  build:\n    runs-on: x\n    steps:\n      - uses: actions/checkout@v4\n      - uses: ./.github/actions/setup\n  test:\n    needs: [build]\n    uses: ./.github/workflows/test.yml\n',
      '.github/workflows/test.yml': 'jobs: {}\n',
      '.github/actions/setup/action.yml': 'runs:\n  using: composite\n',
      'compose.yaml': 'services:\n  db: {image: pg}\n  web:\n    build: .\n    depends_on: [db]\n'
    })
    expect(linksIn(index, 'refers', 'imports')).toEqual(['.github/workflows/ci.yml#test refers .github/workflows/ci.yml#build', '.github/workflows/ci.yml imports .github/actions/setup/action.yml', '.github/workflows/ci.yml imports .github/workflows/test.yml', 'compose.yaml#services/web refers compose.yaml#services/db'])
  })

  it('Helm: the values of the chart, and the templates that take in each other', async () => {
    const index = await indexOf({
      'chart/Chart.yaml': 'name: x\n',
      'chart/values.yaml': 'image:\n  tag: "1"\nnote: |\n  text: none\n',
      'other/values.yaml': 'image: {}\n',
      'chart/templates/_helpers.tpl': '{{- define "x.name" -}}\n{{ if .Values.image }}a{{ end }}\n{{- end }}\n',
      'chart/templates/app.yaml': 'kind: Service\nmetadata:\n  name: web\nspec:\n  image: {{ .Values.image.tag }}\n  name: {{ include "x.name" . }}\n  x: {{ $.Values.image.gone.far }}\n'
    })
    expect(definitionsIn(index, 'chart/values.yaml')).toEqual(['input image:1-2', 'input image.tag:2-2', 'input note:3-3'])
    expect(definitionsIn(index, 'chart/templates/_helpers.tpl')).toEqual(['function x.name:1-3'])
    expect(linksIn(index)).toEqual(['chart/templates/_helpers.tpl#x.name refers chart/values.yaml#image', 'chart/templates/app.yaml refers chart/values.yaml#image.tag', 'chart/templates/app.yaml calls chart/templates/_helpers.tpl#x.name', 'chart/templates/app.yaml refers chart/values.yaml#image'])
  })

  it('keeps the words, as it can name what it has no rules for', async () => {
    const index = await indexOf({ 'a.py': 'def nightly(): pass\n', 'jobs.yaml': 'run: jobs.nightly\n' })
    expect(index.words).toEqual({ nightly: ['jobs.yaml'] })
  })
})

describe('Bazel', () => {
  it('targets by their labels, files of a target, and functions that are loaded', async () => {
    const index = await indexOf({
      'MODULE.bazel': 'module(name = "shop")\n',
      'tools/go.bzl': 'load(":help.bzl", helper = "help")\ndef library(name, **kw):\n    helper()\n',
      'tools/help.bzl': 'def help(): pass\n',
      'tools/BUILD': '',
      'app/BUILD.bazel': 'load("//tools:go.bzl", "library")\nload("@rules//x:y.bzl", "far")\nlibrary(\n    name = "app",\n    srcs = ["main.go", "gone.go"],\n    deps = [":near", "//lib", "@shop//lib:other", "@else//lib"],\n)\nfar(name = "near")\n',
      'app/main.go': 'package main\n',
      'lib/BUILD.bazel': 'filegroup(name = "lib")\nfilegroup(name = "other", srcs = glob(["*.go"]))\n'
    })
    expect(definitionsIn(index, 'app/BUILD.bazel')).toEqual(['target app:4-7', 'target near:8-8'])
    expect(linksIn(index, 'calls', 'refers', 'imports')).toEqual([
      'tools/go.bzl#library calls tools/help.bzl#help', 'tools/go.bzl imports tools/help.bzl', 'app/BUILD.bazel#app calls tools/go.bzl#library', 'app/BUILD.bazel#app refers app/BUILD.bazel#near', 'app/BUILD.bazel#app refers lib/BUILD.bazel#lib',
      'app/BUILD.bazel#app refers lib/BUILD.bazel#other', 'app/BUILD.bazel imports tools/go.bzl', 'app/BUILD.bazel#app imports app/main.go'
    ])
  })
})
