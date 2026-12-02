# FlowClaim frontend

The React app provides workspaces for employees, managers, administrators, and finance managers. From the repository root, use `npm run dev:frontend` to start Vite. For an end-to-end setup with the API, worker, and databases, follow the [local setup guide](../docs/setup-guide.md).

| Area | Source |
| --- | --- |
| Routes and workspace access | [App.jsx](src/App.jsx) and [workspace definitions](src/context/workspaces.js) |
| Sign-in and session state | [AuthContext.jsx](src/context/AuthContext.jsx) and [API client](src/services/api.js) |
| Employee claims and manager review | [Dashboard](src/components/dashboard/Dashboard.jsx) and [claim dialogs](src/components/claims/) |
| Users, policy, and queue monitoring | [Admin dashboard](src/pages/AdminDashboard/index.jsx) |
| Budgets, ledger, and reimbursements | [Finance dashboard](src/pages/FinanceDashboard/index.jsx) |

The route guard controls workspace navigation. The API also checks permissions for each protected operation. When changing a request or response, check the corresponding [API contract](../docs/api-contracts.md).

Run `npm --prefix frontend run lint` and `npm run build:frontend` from the repository root to check frontend changes.
