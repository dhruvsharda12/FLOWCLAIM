# FlowClaim API

The Express API starts in [server.js](src/server.js), which initializes the database schema and indexes before accepting traffic. [app.js](src/app.js) registers the middleware and routers. Public and authenticated routes are organized by feature in [modules](src/modules/). The worker reads and updates claims through [internal.routes.js](src/routes/internal.routes.js).

From the repository root, run `npm run dev:backend` to start the API and `npm run test:backend` to run its unit tests. See the [setup guide](../docs/setup-guide.md) for environment variables and the [API contracts](../docs/api-contracts.md) for endpoint details.
