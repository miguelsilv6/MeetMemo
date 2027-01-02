FROM nginx:alpine

# Install OpenSSL for certificate generation
RUN apk add --no-cache openssl

# Create SSL directory
RUN mkdir -p /etc/ssl/private

# Generate self-signed SSL certificate (valid for 10 years)
# For production, replace with real certificates from Let's Encrypt
RUN openssl req -x509 -newkey rsa:4096 \
    -keyout /etc/ssl/private/key.pem \
    -out /etc/ssl/certs/cert.pem \
    -days 3650 \
    -nodes \
    -subj "/C=US/ST=State/L=City/O=MeetMemo/CN=localhost"

# Set proper permissions
RUN chmod 600 /etc/ssl/private/key.pem && \
    chmod 644 /etc/ssl/certs/cert.pem

# nginx configuration; the image's entrypoint fills in these two at start
# (and nothing else: nginx has variables of its own).
ENV HTTPS_PORT=443 TRUSTED_PROXY=127.0.0.1 NGINX_ENVSUBST_FILTER='^(HTTPS_PORT|TRUSTED_PROXY)$'
COPY nginx.conf /etc/nginx/templates/default.conf.template

EXPOSE 80 443

CMD ["nginx", "-g", "daemon off;"]
