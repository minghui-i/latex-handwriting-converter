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
- **Secrets** live in GitHub Actions: `GEMINI_API_KEY` for the Gemini key,
  or `APP_ENV` for multiple settings in dotenv format. Manual deployments
  can use a gitignored `.env.production` file. Settings are streamed over
  SSH to mode-600 files and passed only to the web container.
- **Deploys** run after Terraform applies. CI reads the current public IP,
  registry, and URLs from Terraform outputs, then copies the Compose files,
  supplies an ECR login token, and starts the containers over SSH.
- **No Elastic IP is reserved.** EC2 assigns a public IPv4 address to the
  running instance. A stop/start or replacement can change it. Each deploy
  updates the HTTPS hostnames to match; the workflow summary shows the URLs.
- **The host has no AWS credentials or IAM role.** The course account cannot
  create IAM roles or use SSM or Secrets Manager. AWS calls run on the laptop
  or Actions runner using credentials with EC2, ECR, and state-bucket access.
- **Terraform state** is shared in a private, versioned S3 bucket with native
  S3 locking. The bucket is created separately by `infra/setup-state.sh`, so
  destroying the application does not delete its state history.

## 1. Prerequisites

- AWS CLI credentials for EC2, ECR, and S3 state access; verify them with
  `aws sts get-caller-identity`.
- Terraform 1.10 or newer (S3 lockfile support). CI uses 1.17.2.
- S3 permission to create/configure the state bucket once. Normal CI runs
  need to list the bucket, read/write `ink2tex/terraform.tfstate`, and
  read/write/delete its `.tflock` object. See the
  [Terraform S3 backend permissions](https://developer.hashicorp.com/terraform/language/backend/s3#permissions-required).
  No IAM role, SSM, or DynamoDB setup is needed. If S3 is also blocked in your
  account, a shared backend must be provided before Actions can run apply.

## 2. Keep the existing deploy key

If `ink2tex-deploy` already exists, reuse it. For a fresh setup, create it
from the repo root (both files are gitignored):

```bash
ssh-keygen -t ed25519 -N '' -C ink2tex-deploy -f ink2tex-deploy
```

CI derives the Terraform public key from the `SSH_PRIVATE_KEY` secret, so
there is no separate public-key setting to keep in sync.

## 3. Migrate the existing Terraform state once

Run this on the laptop and checkout containing your existing
`infra/terraform.tfstate` and `.terraform/` directory:

```bash
cd infra
./setup-state.sh
```

The script defaults to bucket `ink2tex-tfstate-<account-id>-us-east-1`, enables
versioning, blocks public access, enables encryption, and runs
`terraform init -migrate-state`. Accept Terraform's state-copy prompt.
Set `TF_STATE_BUCKET` and `AWS_REGION` when invoking the script if you need
another dedicated state bucket or region. The script prints the GitHub
variable values to use in step 5.

This migration keeps Terraform's record of resources already created. Do
not discard the local state or initialize CI against an empty state. CI
checks that the shared state object exists before it applies.

For a completely new stack with no existing state, run `terraform apply`
once after initialization (supplying `ssh_public_key` as before). This
creates the initial shared state before you enable automated releases.

The next apply removes `aws_eip.host` and `aws_eip_association.host`. It also
replaces the EC2 instance because its startup configuration changed. Review
the plan and back up any data on an existing host before that replacement.
The new public IP and URLs are discovered automatically.

## 4. Configure app secrets

In GitHub, open **Settings → Secrets and variables → Actions → New repository
secret**. Name it `GEMINI_API_KEY` and paste the API key as its value.

For additional settings, use a secret named `APP_ENV` containing dotenv
settings (not JSON). When set, `APP_ENV` takes precedence over the standalone
`GEMINI_API_KEY`, so include the key in it too:

```dotenv
GEMINI_API_KEY=YOUR_KEY
RATE_LIMIT_RECOGNIZE_PER_DAY=100
```

Other settings from `.env.example` can go in the same secret. They are
provided only to the deploy step, never to image builds. Changes take effect
on the next deploy.

For manual deploys, create a file from the repo root and edit it to add your
key (do not overwrite an existing file):

```bash
install -m 600 .env.example .env.production
```

`.env.production` is excluded from git and Docker builds. `APP_ENV_FILE`
selects another file; relative paths resolve from your current directory.
Missing, empty, or assignment-free settings stop deployment before it
contacts the host.

## 5. Configure GitHub Actions

In **Settings → Secrets and variables → Actions**, set:

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `TF_STATE_BUCKET` | Bucket printed by `setup-state.sh`, after migration completes |
| Variable | `AWS_REGION` | `us-east-1` (the default) |
| Secret | `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Credentials with EC2, ECR, and state-bucket access |
| Secret | `AWS_SESSION_TOKEN` | Only if using temporary credentials; renew them when they expire |
| Secret | `SSH_PRIVATE_KEY` | Contents of the existing `ink2tex-deploy` private key |
| Secret | `GEMINI_API_KEY` | Your Gemini API key, or use `APP_ENV` for dotenv settings |

`DEPLOY_HOST` and `APP_URL` repository variables are no longer used. CI reads
both from the Terraform apply that just ran. OIDC would require an IAM
identity provider and role, which this account cannot create, so this setup
uses the stored AWS credentials.

## 6. Deploy

Commit and push the changes to `main`, or use **Actions → CI/CD → Run
workflow** on `main` after the updated workflow is pushed. The pipeline:

1. Runs lint, type checks, unit tests, and the Next.js build.
2. Checks the deployment scripts and Terraform formatting/validation.
3. Builds and smoke-tests the local Compose stack.
4. Checks required deployment settings and shared state, then plans and
   applies Terraform using that state.
5. Reads the current public IP and URLs, builds and pushes images to ECR,
   and deploys them over SSH.
6. Smoke-tests the public app and writes the app/status links to the run
   summary and production deployment.

Pull requests only run validation; they never apply or deploy. Main-branch
runs are serialized, and S3 locking also protects the state from concurrent
Terraform operations. The instance needs a few minutes to install Docker
on first boot; the deploy script waits for that setup to finish.

For a manual deployment from the repo root, refresh infrastructure first
so Terraform knows the current address, then deploy an image tag already
in ECR:

```bash
terraform -chdir=infra apply
scripts/deploy-remote.sh "$(terraform -chdir=infra output -raw public_ip)" <tag>
```

After a stop/start, rerun CI or these commands to update host settings and
HTTPS hostnames. Old URLs are no longer valid when the IP changes. Caddy
may need a short time to obtain certificates for the new hostnames.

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
| Public IPv4 while the instance is running | $3.65 |
| 20 GB gp3 EBS | $1.60 |
| ECR (lifecycle keeps 15 images per repo) | < $1 |
| S3 state bucket | Usage-based storage/request charges |

AWS charges $0.005/hour for both ordinary public IPv4 addresses and Elastic
IPs. Removing the Elastic IP eliminates a separately reserved address;
it does not eliminate the public IPv4 charge while the app is running.
See [AWS VPC pricing](https://aws.amazon.com/vpc/pricing/).

To remove the app infrastructure, run `terraform destroy` (ECR repositories
and images are deleted too). The S3 state bucket remains for recovery;
its stored versions and requests can still incur charges.

## Limitations

- **Changing address.** Stopping/starting or replacing EC2 changes the public
  IP and app/status URLs. Rerun deployment and update bookmarks and Uptime
  Kuma monitors that use the public URLs.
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
