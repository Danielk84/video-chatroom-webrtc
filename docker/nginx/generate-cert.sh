#!/bin/sh
set -eu

cert_dir="${CERT_DIR:-/etc/nginx/certs}"
hostname="${CERT_HOSTNAME:-localhost}"
cert_file="$cert_dir/ecdsa-cert.pem"
key_file="$cert_dir/ecdsa-key.pem"

mkdir -p "$cert_dir"

if [ -s "$cert_file" ] && [ -s "$key_file" ]; then
  exit 0
fi

echo "Generating self-signed certificate for $hostname"

openssl req -x509 -newkey ec \
  -pkeyopt ec_paramgen_curve:P-256 \
  -noenc \
  -sha384 \
  -days 365 \
  -subj "/CN=$hostname" \
  -addext "subjectAltName=DNS:$hostname" \
  -keyout "$key_file" \
  -out "$cert_file"

chmod 600 "$key_file"
chmod 644 "$cert_file"
