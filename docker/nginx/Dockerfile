FROM nginx:1.31-trixie

RUN apt update
RUN apt install --yes --no-install-recommends openssl

COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/mime.types /etc/nginx/mime.types
COPY docker/nginx/generate-cert.sh /docker-entrypoint.d/10-generate-cert.sh

EXPOSE 80
EXPOSE 443
