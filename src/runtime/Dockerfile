FROM node:22-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip python3-venv git curl ca-certificates unzip util-linux \
 && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash \
 && bun --version
RUN mkdir -p /tmp/home /abs && chmod 1777 /tmp/home /tmp
ENV HOME=/tmp/home
WORKDIR /abs
