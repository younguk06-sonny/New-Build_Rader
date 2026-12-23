#!/usr/bin/env bash
# 일부 공공기관 사이트(경기도청 등)가 중간 인증서를 보내지 않아 생기는 TLS 오류 보완:
# 인증기관이 공식 배포하는 중간 인증서를 받아 extra-ca.pem 에 모읍니다. 검증은 그대로 켜 둡니다.
out=${1:-extra-ca.pem}; : > "$out"
for url in \
  http://crt.sectigo.com/SectigoPublicServerAuthenticationCAOVR36.crt \
  http://crt.sectigo.com/SectigoPublicServerAuthenticationRootR46_USERTrust.crt \
  http://secure.globalsign.com/cacert/gsgccr6alphasslca2025.crt \
  http://secure.globalsign.com/cacert/gsgccr46alphasslca2025.crt \
  http://cacerts.digicert.com/RapidSSLG5TLSRSA4096SHA3842022CA1.crt; do
  for t in 1 2 3; do curl -sf -m 20 "$url" -o /tmp/ca.bin && break; sleep 3; done
  pem=$(openssl x509 -inform DER -in /tmp/ca.bin -outform PEM 2>/dev/null || openssl x509 -in /tmp/ca.bin -outform PEM 2>/dev/null)
  if [ -n "$pem" ]; then echo "$pem" >> "$out"; echo "ok $url"; else echo "fail $url"; fi
done
