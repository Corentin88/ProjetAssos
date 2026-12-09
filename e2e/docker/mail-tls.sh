#!/bin/sh
# Autorité de certification et certificat STARTTLS de Mailpit, propres à l'environnement E2E.
# Le backend de production exige STARTTLS : il fait confiance à cette autorité via NODE_EXTRA_CA_CERTS.
# Généré une fois par volume ; `npm run env:clean` supprime le volume avec le reste de l'environnement.
set -eu
directory=/run/e2e-tls
if [ -s "$directory/ca.pem" ] && [ -s "$directory/mailpit.pem" ] && [ -s "$directory/mailpit-key.pem" ]; then
  exit 0
fi
work=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=ProjetAssos E2E CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -keyout "$work/ca-key.pem" -out "$work/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=mailpit" -keyout "$work/mailpit-key.pem" -out "$work/mailpit.csr" 2>/dev/null
printf 'subjectAltName=DNS:mailpit\nextendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:FALSE\n' > "$work/ext.cnf"
openssl x509 -req -in "$work/mailpit.csr" -CA "$work/ca.pem" -CAkey "$work/ca-key.pem" -CAcreateserial \
  -days 30 -extfile "$work/ext.cnf" -out "$work/mailpit.pem" 2>/dev/null
install -m 0644 "$work/ca.pem" "$directory/ca.pem"
install -m 0644 "$work/mailpit.pem" "$directory/mailpit.pem"
install -m 0600 "$work/mailpit-key.pem" "$directory/mailpit-key.pem"
# La clé de l'autorité n'est jamais conservée : aucun autre certificat ne peut être émis.
rm -rf "$work"
