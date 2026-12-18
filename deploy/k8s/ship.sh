#!/usr/bin/env bash
# Builds the image here, loads it into the node's containerd, applies the manifests and waits for
# the rollout. The old pod keeps serving until the new one answers /healthz.
#   deploy/k8s/ship.sh <user@host> <ssh-port>
set -euo pipefail
host=${1:?usage: ship.sh <user@host> <ssh-port>}
port=${2:?usage: ship.sh <user@host> <ssh-port>}
cd "$(dirname "$0")/../.."
tag=$(git rev-parse --short=10 HEAD)
git diff --quiet HEAD -- . ':!deploy' || { echo "uncommitted changes: the tag would not name what is built" >&2; exit 1; }
image="universitypapers-site:$tag"

docker build --platform linux/amd64 -t "$image" .
docker save "$image" | ssh -p "$port" "$host" "k3s ctr images import -"
sed "s#universitypapers-site:unset#docker.io/library/$image#" deploy/k8s/site.yaml | ssh -p "$port" "$host" "k3s kubectl apply -f -"
ssh -p "$port" "$host" "k3s kubectl -n universitypapers rollout status deploy/site --timeout=180s"
echo "shipped $image"
