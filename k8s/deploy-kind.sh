#!/usr/bin/env bash
# One-shot deploy to a local self-hosted Kubernetes cluster (kind).
#   ./k8s/deploy-kind.sh
# Then:  kubectl -n llm-logging port-forward svc/web 8088:80   &&  open http://localhost:8088
set -euo pipefail

CLUSTER="llm-logging"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Refreshing schema copy for kustomize"
cp "$ROOT/db/init.sql" "$ROOT/k8s/init.sql"

echo "==> Ensuring kind cluster '$CLUSTER' exists"
if ! kind get clusters | grep -qx "$CLUSTER"; then
  kind create cluster --name "$CLUSTER"
fi

echo "==> Building images"
docker build -t llm-logging/ingestion:latest   -f "$ROOT/services/ingestion/Dockerfile"   "$ROOT"
docker build -t llm-logging/consumer:latest    -f "$ROOT/services/consumer/Dockerfile"    "$ROOT"
docker build -t llm-logging/chatbot-api:latest -f "$ROOT/services/chatbot-api/Dockerfile" "$ROOT"
docker build -t llm-logging/web:latest         -f "$ROOT/web/Dockerfile"                  "$ROOT"

echo "==> Loading images into kind"
for img in ingestion consumer chatbot-api web; do
  kind load docker-image "llm-logging/$img:latest" --name "$CLUSTER"
done

echo "==> Applying manifests"
kubectl apply -k "$ROOT/k8s"

echo "==> Waiting for rollouts"
for d in postgres redis ingestion consumer chatbot-api web; do
  kubectl -n llm-logging rollout status "deploy/$d" --timeout=180s
done

cat <<'EOF'

✅ Deployed to kind.

Open the app:
  kubectl -n llm-logging port-forward svc/web 8088:80
  open http://localhost:8088

Tear down:
  kind delete cluster --name llm-logging
EOF
