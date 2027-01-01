#!/bin/bash
# Builds one part of the code it is called in, for the practice server:
#   build.sh server
#   build.sh website <web address>
# Runs on the machine of the tests, or on the practice server itself with `deploy --build-there`. The packages and the
# Prisma client are there already.
set -euo pipefail
export NODE_OPTIONS=--max-old-space-size=6144

case $1 in
server)
  cd apps/api
  # The types are checked by `npm run test:aws`; checking them again would not fit in the practice server's memory.
  echo '{ "extends": "./tsconfig.build.json", "compilerOptions": { "noCheck": true, "declaration": false, "sourceMap": false } }' >tsconfig.practice.json
  npx nest build -p tsconfig.practice.json
  test -f dist/main.js
  # The assets of nest-cli.json.
  diff -r src/common/pdf/fonts dist/common/pdf/fonts
  ;;
website)
  cd apps/web
  # The practice website never counts visits in the real analytics, and its links stay on this address.
  export VITE_GOOGLE_ANALYTICS_ID=G-PRACTICE
  export VITE_APP_URL="https://$2" VITE_MARKETING_URL="https://$2" VITE_PUBLIC_URL="https://$2"
  npm run build
  test -f dist/index.html
  ;;
*)
  echo "Unknown part: $1" >&2
  exit 1
  ;;
esac
