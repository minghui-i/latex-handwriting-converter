## The App

**URL**: [https\://54.158.25.92.sslip.io/](https://54.158.25.92.sslip.io/) (the app), [https\://status.54.158.25.92.sslip.io/](https://status.54.158.25.92.sslip.io/) (Uptime Kuma)

1. **Website**, which is the  [`Next.js`](http://Next.js) app, which routes `/api/recognize` internally and routes `/api/compile` that calls the compiler container (a separate `Dockerfile`). This part also includes the code for sending API calls to Gemini.  
   1. We used a multi-stage in the web Dockerfile to build this one layer at a time  
2. **Compiler**, which is the compiler building in a separate `Dockerfile`  
3. **Uptime Kuma**, which monitors the two using HTTP (internal) endpoints  
   1. Both **Website** and **Compiler** have healthcheck endpoints to ping

**Docker Compose** runs all of them together as services and links them via internal networks to allow for internal health checks and `depends-on`.

**Docker Compose** pulls the Docker images from ECR (our web and our compiler) and Docker Hub (Caddy and Uptime Kuma), a total of 4 images. We have two Docker files (one for web, which includes the frontend source code and the code to call Gemini and another Docker file for the compiler backend).

## Terraform

- The two `Dockerfile`s for the website (`ink2tex`) and compiler (`ink2tex-compiler`) are both stored in ECR repositories as images  
- We have an EC2 instance for running the Docker Compose file.  
- We also have a S3 bucket to store the Terraform state. By storing the Terraform state in a S3 bucket, this allows for a single source of truth for the resources needed by this application so that Frankie and I don’t have different configurations of cloud resources. This would also make sure that no duplicated resources are created with this state file shared on the AWS account.&nbsp;

## Github CI/CD

- Upon pushing, the CI/CD runs a suite of tests, `terraform fmt` and tests, and then builds the dockerfiles into images and pushes them to ECR, and also sends EC2 a temporary ECR login and app settings. The EC2 instance then just pulls and starts the images to build the application.&nbsp;  
- When changes are pushed to the `main` branch, Github CI runs `terraform apply` to create the EC2 instance. Then, Github CI copies over the docker compose file, Caddyfile, and \`[deploy.sh](http://deploy.sh)\` and copies over secrets (i.e., Gemini key) the EC2 instance so that the instance can pull the needed images from ECR. It also copies over the Gemini API key managed by Github to the instance so that the EC2 instance can make API calls to Gemini for recognition.

## Monitoring with Uptime Kuma

There are three levels of monitoring

- Docker: each container has a healthcheck and a `restart: unless-stopped` to keep the containers running  
- `/api/health`: reports whether the compiler is reachable and whether a Gemini key is configured  
- Uptime Kuma: checks the internal networks and the public API health

![Uptime Kuma Screenshot](./assets/uptime_kuma.png)