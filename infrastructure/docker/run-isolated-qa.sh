#!/bin/sh
set -eu
# All services are local, disposable build-only databases. No production credentials.
pg_ctlcluster 15 main start
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -c "ALTER USER postgres PASSWORD 'test-only-password';"
runuser -u postgres -- createdb flowclaim_test
mkdir -p /tmp/flowclaim-mongo
mongod --dbpath /tmp/flowclaim-mongo --bind_ip 127.0.0.1 --port 27017 --fork --logpath /tmp/flowclaim-mongo.log
redis-server --bind 127.0.0.1 --port 6379 --daemonize yes --save "" --appendonly no
trap 'redis-cli shutdown nosave || true; mongod --dbpath /tmp/flowclaim-mongo --shutdown || true; pg_ctlcluster 15 main stop || true; rm -rf /tmp/flowclaim-mongo' EXIT
runuser -u node -- env DATABASE_URL=postgresql://postgres:test-only-password@127.0.0.1:5432/flowclaim_test MONGO_URI=mongodb://127.0.0.1:27017/flowclaim_test REDIS_URL=redis://127.0.0.1:6379 JWT_SECRET=integration-only-jwt-secret-000000000000000 INTERNAL_API_TOKEN=integration-only-internal-token-000000000000 MAIL_ENABLED=false EMAIL_USER=test@example.com EMAIL_PASS=not-a-real-credential FRONTEND_URL=http://localhost:5173 RUN_INTEGRATION=1 RUN_OCR_INTEGRATION=1 OCR_PYTHON=python3 npm run test:integration
echo "ISOLATED_WORKFLOW_QA_PASSED"
