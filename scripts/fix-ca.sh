#!/usr/bin/env bash
# 일부 공공기관 사이트가 중간 인증서를 보내지 않아 생기는 TLS 오류 보완:
# 인증서의 AIA(CA Issuers) 주소를 따라가며 중간 인증서를 받아 extra-ca.pem 에 모읍니다(검증은 그대로 켜 둠).
out=${1:-extra-ca.pem}; : > "$out"
aia() { openssl x509 -noout -text 2>/dev/null | grep -A1 "CA Issuers" | grep -o 'http[^ ]*' | head -1; }
for h in www.gg.go.kr www.gb.go.kr www.incheon.go.kr www.daegu.go.kr land.seoul.go.kr; do
  url=$(echo | timeout 15 openssl s_client -connect "$h:443" -servername "$h" 2>/dev/null | aia)
  [ -z "$url" ] && { echo "$h: no AIA"; continue; }
  for depth in 1 2 3; do
    curl -s -m 15 "$url" -o /tmp/ca.bin || break
    pem=$(openssl x509 -inform DER -in /tmp/ca.bin -outform PEM 2>/dev/null || openssl x509 -in /tmp/ca.bin -outform PEM 2>/dev/null)
    [ -z "$pem" ] && break
    echo "$pem" >> "$out"; echo "$h <- $url"
    url=$(echo "$pem" | aia); [ -z "$url" ] && break
  done
done
