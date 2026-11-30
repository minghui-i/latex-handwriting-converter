# Deploying Ink2TeX to AWS

The production stack is one EC2 instance running Docker Compose:

```
                 Internet
                    │  80 / 443 (TCP+UDP)
          ┌─────────▼─────────┐
          │ caddy             │  TLS via Let's Encrypt, security headers, access logs
          └──┬─────────────┬──┘
   <ip>.sslip.io     status.<ip>.sslip.io
          │                 │
   ┌──────▼──────┐   ┌──────▼───────┐
   │ web (Next)  │   │ uptime-kuma  │  monitors + alerts
   └──────┬──────┘   └──────┬───────┘
          │  "compiler" network (internal: no internet)
   ┌──────▼──────────────────▼──┐
   │ compiler (Tectonic)        │  read-only FS, no capabilities, no secrets,
   └────────────────────────────┘  CPU/memory/PID limits
```

- **Images** are built by GitHub Actions and pushed to two ECR repositories
  (`ink2tex-web`, `ink2tex-compiler`) tagged with the commit SHA and `latest`.
- **Secrets** (the Gemini key) live in SSM Parameter Store as SecureStrings
  under `/ink2tex/app/`. `deploy.sh` on the instance reads them with the
  instance's IAM role and writes a root-only `.env` that only the `web`
  container receives.
- **Deploys** use SSM Run Command, so port 22 stays closed and there are no
  SSH keys. GitHub authenticates to AWS with OIDC, so no AWS access keys are
  stored in GitHub.
- **Everything AWS-side** is in `infra/` (Terraform).

## 1. Prerequisites

- An AWS account and the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
  logged in as an admin user (`aws configure` or `aws login`). Check with
  `aws sts get-caller-identity`.
- [Terraform](https://developer.hashicorp.com/terraform/install) 1.6+.
- The GitHub repository this code is pushed to. The default is
  `minghui-i/latex-handwriting-converter`; change `github_repo` in
  `infra/variables.tf` (or pass `-var github_repo=owner/name`) if it differs.

## 2. Create the infrastructure

```bash
cd infra
terraform init
terraform apply          # review the plan, type "yes"
terraform output
```

If your account already has a GitHub OIDC provider (from another project),
apply with `-var create_github_oidc_provider=false`.

The instance boots, installs Docker and the Compose plugin, and writes
`/opt/ink2tex/`. The first deploy is skipped because ECR is still empty;
that's expected.

## 3. Store the Gemini key

Terraform creates the parameter with a `CHANGE_ME` placeholder and ignores
its value afterwards, so the real key never appears in Terraform state or git:

```bash
aws ssm put-parameter --name /ink2tex/app/GEMINI_API_KEY \
  --type SecureString --overwrite --value 'YOUR_KEY'
```

Any other variable from `.env.example` can be added the same way
(e.g. `/ink2tex/app/RATE_LIMIT_RECOGNIZE_PER_DAY`). Values are picked up on
the next deploy.

## 4. Connect GitHub Actions

In the GitHub repo, open **Settings → Secrets and variables → Actions →
Variables** and add these from `terraform output`:

| Variable | Value |
| --- | --- |
| `AWS_ROLE_ARN` | `github_actions_role_arn` |
| `AWS_REGION` | `us-east-1` (or your region) |
| `INSTANCE_ID` | `instance_id` |
| `APP_URL` | `app_url` |

They're not secret (an ARN and an instance ID are useless without the OIDC
trust), which is why they're variables rather than secrets.

Recommended: under **Settings → Environments → production**, limit
deployment branches to `main`. The IAM role trusts that environment, so
this keeps other branches from deploying.

## 5. Deploy

Push to `main` (or re-run the latest workflow). The pipeline:

1. **test**: lint, type-check, unit tests, `next build`
2. **terraform**: `fmt -check` and `validate`
3. **smoke**: builds both images, starts the full Compose stack, and runs
   `scripts/smoke-test.sh` (health, homepage, compile, error line numbers,
   the `\input{/etc/passwd}` block, mock recognition)
4. **publish**: pushes both images to ECR
5. **deploy**: sends the current Compose/Caddy files plus `deploy.sh <sha>`
   to the instance over SSM, then smoke-tests the public URL (without
   calling the AI)

Open `app_url`. The first HTTPS request can take a few seconds while Caddy
gets the certificate.

Manual redeploy or rollback, from your machine:

```bash
aws ssm send-command --instance-ids "$(terraform -chdir=infra output -raw instance_id)" \
  --document-name AWS-RunShellScript \
  --parameters 'commands=["/opt/ink2tex/deploy.sh <tag>"]'
```

Shell on the instance (no SSH needed):
`aws ssm start-session --target <instance_id>` (needs the
[Session Manager plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html)).

## 6. Monitoring with Uptime Kuma

Open `status_url` and create the admin account. **Do this right away:**
until an admin exists, anyone who opens the URL can claim it.

Suggested monitors:

| Name | Type | Target | Why |
| --- | --- | --- | --- |
| App health | HTTP(s) | `https://<ip>.sslip.io/api/health` | Full path: DNS, TLS, Caddy, web, compiler, AI key configured. Returns 503 when degraded |
| Homepage | HTTP(s) - Keyword | `https://<ip>.sslip.io/`, keyword `Ink2TeX` | Catches a page that loads but renders wrong |
| Compiler (internal) | HTTP(s) | `http://compiler:8080/health` | Reaches the isolated network directly, so you can tell which tier failed |
| TLS certificate | (built in) | enable "Certificate Expiry Notification" on the App health monitor | Warns before Let's Encrypt renewal problems become outages |

Then under **Settings → Notifications**, add a channel (Discord webhook,
email via SMTP, Slack, ntfy, …) and attach it to the monitors.

Alert demo:

```bash
aws ssm start-session --target <instance_id>
sudo docker compose -f /opt/ink2tex/docker-compose.yml stop compiler
#  -> "Compiler (internal)" and "App health" go red, a notification fires
sudo docker compose -f /opt/ink2tex/docker-compose.yml start compiler
```

Logs: every service writes JSON lines to stdout;
`sudo docker compose -f /opt/ink2tex/docker-compose.yml logs -f web compiler caddy`.

## Costs (us-east-1, approximate)

| Resource | ~Monthly |
| --- | --- |
| t3.small EC2 | $15 |
| Public IPv4 (Elastic IP) | $3.60 |
| 20 GB gp3 EBS | $1.60 |
| ECR (lifecycle keeps 15 images per repo) | < $1 |
| SSM Parameter Store (standard) | free |

To stop all charges: `terraform destroy` (ECR repositories are deleted
along with their images).

## Limitations

- **One host.** An instance or AZ failure is downtime until a new instance
  is created. Containers restart automatically, and the instance can be
  recreated from Terraform in minutes.
- **The compiler is offline.** Packages are pre-downloaded when the image is
  built (`compiler/warmup.tex`). A document that uses a package outside that
  set gets a clear "isn't available on this server" error. To add one, put
  it in `warmup.tex` and rebuild.
- **In-memory caches and rate limits** reset on restart and wouldn't be shared
  across multiple web replicas.
- **No user accounts.** Rate limits per client IP, plus a daily cap, protect
  the AI quota.
