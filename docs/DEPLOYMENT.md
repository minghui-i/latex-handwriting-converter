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
- **Secrets** (the Gemini key) live in AWS Secrets Manager as one JSON secret,
  `ink2tex/app`. On each deploy, `scripts/deploy-remote.sh` reads it and writes
  it over SSH to a file on the host that only `ec2-user` can read, and Compose
  passes it only to the `web` container.
- **Deploys** run `scripts/deploy-remote.sh` from GitHub Actions (or your
  laptop). It copies the Compose files over SSH, logs the host in to ECR with
  a short-lived token (12 h), and restarts the stack with the new image tag.
- **The host has no AWS credentials or IAM role.** Our course account can't
  create IAM roles or use SSM, so everything that needs AWS access happens on
  the deployer's side. SSH accepts only the deploy key (no passwords).
- **Everything AWS-side** is in `infra/` (Terraform): EC2 instance, security
  group, Elastic IP, key pair, ECR repositories, and the Secrets Manager secret.

## 1. Prerequisites

- The [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html),
  logged in (`aws sts get-caller-identity` works). `infra/check-permissions.sh`
  shows which of the needed actions your user is allowed.
- [Terraform](https://developer.hashicorp.com/terraform/install) 1.6+ and `jq`.

## 2. Create a deploy key

From the repo root (both files are gitignored):

```bash
ssh-keygen -t ed25519 -N '' -C ink2tex-deploy -f ink2tex-deploy
```

## 3. Create the infrastructure

```bash
cd infra
echo "ssh_public_key = \"$(cat ../ink2tex-deploy.pub)\"" > terraform.tfvars
terraform init
terraform apply          # review the plan, type "yes"
terraform output
```

The instance boots and installs Docker and the Compose plugin (about two
minutes). Nothing runs on it until the first deploy.

## 4. Store the Gemini key

Terraform creates the secret with no value, so the real key never appears in
Terraform state or git:

```bash
aws secretsmanager put-secret-value --secret-id ink2tex/app \
  --secret-string '{"GEMINI_API_KEY":"YOUR_KEY"}'
```

Any other variable from `.env.example` can go in the same JSON object, e.g.
`{"GEMINI_API_KEY":"...","RATE_LIMIT_RECOGNIZE_PER_DAY":"100"}`. Changes take
effect on the next deploy.

## 5. Connect GitHub Actions

In the GitHub repo, open **Settings → Secrets and variables → Actions**.

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `AWS_REGION` | `us-east-1` |
| Variable | `DEPLOY_HOST` | `terraform output -raw public_ip` |
| Variable | `APP_URL` | `terraform output -raw app_url` |
| Secret | `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | An access key for an IAM user that can push to ECR and read `ink2tex/app` |
| Secret | `SSH_PRIVATE_KEY` | Contents of `ink2tex-deploy` (the private half) |

About the access key: OIDC, where GitHub gets short-lived AWS credentials
without stored keys, would be better, but it needs an IAM identity provider
and role, which this account can't create. If `aws configure get
aws_access_key_id` prints a key, that's the one your CLI uses. Delete it
from GitHub once the course is over. If your CLI uses temporary credentials
(SSO), they'll expire, and you'll need to deploy from your laptop instead
(see below).

## 6. Deploy

Push to `main` (or re-run the latest workflow). The pipeline:

1. **test**: lint, type-check, unit tests, `next build`
2. **terraform**: `fmt -check` and `validate`
3. **smoke**: builds both images, starts the full Compose stack, and runs
   `scripts/smoke-test.sh` (health, homepage, compile, fonts, error line
   numbers, the `\input{/etc/passwd}` block, mock recognition)
4. **publish**: pushes both images to ECR
5. **deploy**: `scripts/deploy-remote.sh <ip> <sha>`, then smoke-tests the
   public URL (without calling the AI)

Open `app_url`. The first HTTPS request can take a few seconds while Caddy
gets the certificate.

Manual deploy or rollback from your laptop (any tag already in ECR):

```bash
scripts/deploy-remote.sh "$(terraform -chdir=infra output -raw public_ip)" <tag>
```

Shell on the instance: `ssh -i ink2tex-deploy ec2-user@<public_ip>`.

## 7. Monitoring with Uptime Kuma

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
ssh -i ink2tex-deploy ec2-user@<public_ip>
docker compose -f /opt/ink2tex/docker-compose.yml stop compiler
#  -> "Compiler (internal)" and "App health" go red, a notification fires
docker compose -f /opt/ink2tex/docker-compose.yml start compiler
```

Logs: every service writes JSON lines to stdout;
`docker compose -f /opt/ink2tex/docker-compose.yml logs -f web compiler caddy` (over SSH).

## Costs (us-east-1, approximate)

| Resource | ~Monthly |
| --- | --- |
| t3.small EC2 | $15 |
| Public IPv4 (Elastic IP) | $3.60 |
| 20 GB gp3 EBS | $1.60 |
| ECR (lifecycle keeps 15 images per repo) | < $1 |
| Secrets Manager (1 secret) | $0.40 |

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
- **Port 22 is open to the internet.** GitHub-hosted runners have no fixed
  IPs, so CI deploys need it. Login is key-only. Set `ssh_cidrs` to your own
  IP if you only deploy from your laptop.
- **No user accounts.** Rate limits per client IP, plus a daily cap, protect
  the AI quota.
