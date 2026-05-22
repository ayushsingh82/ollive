# Kubernetes deployment (self-hosted)

Manifests (kustomize) to run the whole system on a self-hosted cluster. Tested
on a local [kind](https://kind.sigs.k8s.io) cluster.

## One-shot deploy (kind)

```bash
./k8s/deploy-kind.sh
```

This creates a kind cluster, builds the four app images, loads them into the
cluster, and applies the manifests. Then expose the UI:

```bash
kubectl -n llm-logging port-forward svc/web 8088:80
open http://localhost:8088
```

## Manual apply (any cluster)

```bash
# images must be available to the cluster (push to a registry or `kind load`)
cp db/init.sql k8s/init.sql        # kustomize can't read above its own root
kubectl apply -k k8s/
kubectl -n llm-logging rollout status deploy/web --timeout=180s
```

## What gets created (namespace `llm-logging`)

| Resource | Purpose |
| --- | --- |
| `postgres` (Deployment + PVC + Service) | chat + logs storage |
| `redis` (Deployment + Service) | event bus (Redis Streams) |
| `ingestion` (Deployment + Service) | producer: validate → publish |
| `consumer` (Deployment) | drains stream → Postgres (scale replicas freely) |
| `chatbot-api` (Deployment + Service) | chat + SSE streaming |
| `web` (Deployment + Service + Ingress) | UI + reverse proxy |
| `app-config` (ConfigMap), `app-secrets` (Secret), `db-init` (ConfigMap) | config / schema |

## Using real providers

Edit the `app-secrets` generator in `kustomization.yaml` (or create the Secret
directly) with `GEMINI_API_KEY` / `DEEPSEEK_API_KEY`, and set
`DEFAULT_PROVIDER` in `app-config`. With no keys, it runs on the built-in `mock`
provider.

## Ingress

`ingress.yaml` assumes an ingress controller (e.g. ingress-nginx). If you don't
have one, just `port-forward svc/web` as shown above.

## Scaling the consumer

```bash
kubectl -n llm-logging scale deploy/consumer --replicas=3
```

The Redis consumer group load-balances stream entries across replicas — no code
change needed.

## Tear down

```bash
kind delete cluster --name llm-logging
```
