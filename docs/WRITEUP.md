# CIS 1912 Final Project — Ink2TeX

Ink2TeX turns handwriting into a typeset PDF. You write math on an iPad,
press Compile, and a multimodal model transcribes the ink into LaTeX. The
LaTeX goes into a full document in the editor, Tectonic compiles it, and the
PDF appears next to it. It's hosted on AWS (EC2 + Docker Compose) at
`https://<public-ip>.sslip.io`. See [DEPLOYMENT.md](DEPLOYMENT.md) for the
architecture diagram and setup steps.

The eight topics below are grouped by the pillar they mainly serve.
*Draft paragraphs: edit them into your own words.*

## Reproducibility

### Dockerfile

Each service has a multi-stage Dockerfile: `Dockerfile` for the Next.js web
app, and `compiler/Dockerfile` for the LaTeX compiler. The web image installs
from `package-lock.json` with `npm ci`, builds in a separate stage, and
copies only Next's standalone output into a slim `node:22-alpine` runtime,
which runs as the non-root `node` user. The compiler image installs a pinned
Tectonic release binary for the target CPU architecture. At build time it
compiles `warmup.tex`, so every LaTeX package it needs is baked into the
image. The result is the same compiler, with the same packages, every time,
and it needs no network at runtime. Both images declare a `HEALTHCHECK`.
Without Docker, each machine would need the right Node version and a
manually installed TeX distribution, and "works on my machine" bugs (like a
different package version changing the output) would be impossible to rule
out.

### Docker Compose

`docker-compose.yml` defines the whole system as four services: the Caddy
reverse proxy, the web app, the compiler, and Uptime Kuma. It also defines
their networks, volumes, health-gated startup order (`depends_on:
condition: service_healthy`), and security settings. One file brings up an
identical stack on a laptop, in CI, and on EC2; only the image tags and
hostnames change, through environment variables. Compose is also what lets
us isolate the compiler. It runs with a read-only filesystem, all Linux
capabilities dropped, CPU/memory/PID limits, no environment secrets, and
only an `internal` network, so it can't reach the internet. That matters
because LaTeX is a programming language that runs user-supplied code.
Without Compose we'd be hand-writing `docker run` commands with dozens of
flags, and they would drift between environments.

### Terraform

Application infrastructure lives in `infra/`:
- the EC2 instance with an assigned public IP and its security group
- both ECR repositories with lifecycle policies
- the SSH key pair used for deploys

The instance's `user_data` is rendered from a template. It installs Docker
and the Compose plugin. Each deploy writes the registry and hostnames using
the current instance address. State is stored in a versioned S3 bucket with
locking, so local and CI applies manage the same resources. The state bucket
is created separately by `infra/setup-state.sh`. The app infrastructure can be created with
`terraform apply`, reviewed as a plan before any change, and torn down with
`terraform destroy`. That made it cheap to experiment without leaving
forgotten, billable resources behind. Without Terraform, the setup would be
a long list of console clicks: security group rules, key pair, instance
networking, registry policies. Those are easy to get subtly wrong, and impossible to
review or recreate exactly.

## Portability

### ECR (container registry)

GitHub Actions builds both images once and pushes them to Amazon ECR. Each
image gets an immutable-in-practice commit-SHA tag, plus `latest`. The EC2
host only pulls; it never builds. So the exact bytes that passed the smoke
test in CI are what run in production, and a rollback is just
`deploy-remote.sh <host> <older-sha>`. ECR is private and authenticated
with IAM. There is no long-lived registry password: each deploy hands the
host a 12-hour ECR token, so the server never holds AWS credentials of its
own. Scan-on-push flags
known vulnerabilities, and a lifecycle policy keeps the last 15 images to
cap storage costs. Without a registry, we'd have to build on the server,
which is slow, needs build tools and source code in production, and can
produce a slightly different image than the one we tested.

### Secrets management (GitHub Actions)

The Gemini API key lives in the encrypted `GEMINI_API_KEY` GitHub Actions
secret; `APP_ENV` can supply the key and other dotenv settings together. Manual deploys read a gitignored `.env.production`
file instead. The key never appears in git, Terraform state, or image
builds. On every deploy, `scripts/deploy-remote.sh` streams the settings
over SSH into a mode-600 file owned by `ec2-user`. Compose passes that file
only to the `web` container. The compiler, which runs untrusted LaTeX, never
receives it, and its process environment is also explicitly reduced to
`PATH`/`HOME`. Rotating the key means updating the secret and redeploying.
Our course AWS account blocks SSM Parameter Store, Secrets Manager creation,
and IAM changes. The host holds no AWS credentials; the deployer (CI or a
laptop) supplies the app settings and an ECR login token. Missing settings
stop deployment before contacting the host instead of clearing its secrets.
The remaining weak spot is that GitHub Actions
uses a stored access key, kept as an encrypted GitHub secret. With IAM
access we'd switch to OIDC, so there would be no long-lived key. Without
any of this, the key would end up in a committed `.env`, pasted into the
server by hand, or in the compiler's environment, where a malicious
document could try to print it into a PDF.

### TLS (Caddy + Let's Encrypt)

Caddy terminates HTTPS and gets and renews Let's Encrypt certificates
automatically. We use `<public-ip>.sslip.io`, a free wildcard DNS service
that resolves to the IP embedded in the name. That gives us a real
hostname without buying a domain. No Elastic IP is reserved; the hostname
changes after a stop/start or instance replacement, and deployment refreshes
it from Terraform outputs. Caddy also
redirects HTTP to HTTPS, serves HTTP/3, sets HSTS and other security
headers, compresses responses, and routes `status.<ip>.sslip.io` to Uptime
Kuma. HTTPS is more than cosmetic here: the app uses the Web Crypto API to
hash handwriting images for caching, and browsers only expose it in secure
contexts. Over plain HTTP from an iPad, that part of the app breaks.
Without TLS, the app would be partly broken on real devices, and the
monitoring login would travel in plaintext.

## Observability

### Uptime Kuma (health checks + alerting)

The web app exposes `/api/health`. It reports whether the compiler is
reachable and whether an AI key is configured, and returns 503 when the
app is degraded. It never calls the AI, so frequent checks cost nothing.
The compiler has its own `/health`. Uptime Kuma runs in the same Compose
project with three monitors:
- the public HTTPS health URL, which tests DNS, TLS, Caddy, the web app and
  the compiler end to end, and warns before the certificate expires
- a keyword check on the homepage
- a check on the compiler that reaches it directly over the internal network

These alert through a notification channel (Discord/email). Having both the
outside-in and the inside checks tells us which tier failed. Docker
healthchecks gate startup order, and `restart: unless-stopped` brings
crashed containers back. All
services log JSON lines (request, status, duration, cache hits, AI
model/attempts), which `docker compose logs` can filter. Without this, we'd
find out the site was down when a user told us, with no idea whether it
was the certificate, the app, or the compiler.

### GitHub Actions CI/CD + automated tests

Every push and pull request runs four quality gates:
- lint, type-check and unit tests (Vitest: LaTeX templating, rate limiting,
  the compiler's security deny-list and error parsing), plus a production
  build
- deploy-script regression tests and `terraform fmt`/`validate`
- a smoke job that builds both real images, starts the full Compose stack,
  and runs `scripts/smoke-test.sh` against it: health, homepage, a real PDF
  compile, a TeX error reporting the right line, a blocked
  `\input{/etc/passwd}`, and mock recognition

On pushes and manual runs on `main`, if those pass, the pipeline applies
Terraform with the shared state, reads the current public IP, pushes the
images to ECR, and deploys over SSH with a dedicated key-only deploy key. Then it
runs the same smoke test against the public HTTPS URL. A bad commit can't
reach production, and every deploy is recorded, with logs, in the Actions
tab. Without CI/CD, deploys would be manual and inconsistent, and
regressions like breaking the security filter would only be noticed in
production.
