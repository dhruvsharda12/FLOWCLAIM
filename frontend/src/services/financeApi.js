import {apiRequest} from "./api.js";
const request=(path,options={})=>apiRequest("/finance"+path,options);
export const financeApi = {
  getReimbursements: ({page=1,pageSize=20}={})=>request(`/reimbursements?page=${page}&pageSize=${pageSize}`),
  settle: (id,paymentReference)=>request(`/reimbursements/${encodeURIComponent(id)}/settle`,{method:"POST",body:JSON.stringify({paymentReference})}),
  /**
   * Fetches paginated budgets with optional filtering.
   * @param {{ page?: number, pageSize?: number, period?: string, employeeId?: string }} params
   * @returns {Promise<import('@flowclaim/shared-types').Paginated<import('@flowclaim/shared-types').BudgetDto>>}
   */
  async getBudgets(params = {}) {
    const qs = new URLSearchParams({
      page: String(params.page || 1),
      pageSize: String(params.pageSize || 20),
      ...(params.period ? { period: params.period } : {}),
      ...(params.employeeId ? { employeeId: params.employeeId } : {}),
    });
    return request(`/budgets?${qs}`);
  },

  /**
   * Upserts or creates a budget limit for an employee in a given period.
   * @param {{ employeeId: string, period: string, limitMinor: number }} payload
   * @returns {Promise<import('@flowclaim/shared-types').BudgetDto>}
   */
  async upsertBudget(payload) {
    return request('/budgets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /**
   * Fetches paginated ledger entries.
   * @param {{ page?: number, pageSize?: number, claimId?: string, employeeId?: string }} params
   * @returns {Promise<import('@flowclaim/shared-types').Paginated<import('@flowclaim/shared-types').LedgerEntryDto>>}
   */
  async getLedgerEntries(params = {}) {
    const qs = new URLSearchParams({
      page: String(params.page || 1),
      pageSize: String(params.pageSize || 20),
      ...(params.claimId ? { claimId: params.claimId } : {}),
      ...(params.employeeId ? { employeeId: params.employeeId } : {}),
    });
    return request(`/ledger?${qs}`);
  },

  /**
   * Fetches paginated audit events.
   * @param {{ page?: number, pageSize?: number, claimId?: string }} params
   * @returns {Promise<import('@flowclaim/shared-types').Paginated<import('@flowclaim/shared-types').AuditEventDto>>}
   */
  async getAuditEvents(params = {}) {
    const qs = new URLSearchParams({
      page: String(params.page || 1),
      pageSize: String(params.pageSize || 20),
      ...(params.claimId ? { claimId: params.claimId } : {}),
    });
    return request(`/audit?${qs}`);
  },
};
