export const workspaces = {
  employee: { path: '/dashboard', label: 'Expense claims' },
  manager: { path: '/manager', label: 'Review queue' },
  finance_manager: { path: '/finance', label: 'Finance workspace' },
  admin: { path: '/admin', label: 'Administration' },
};

export function homeFor(role) {
  return Object.hasOwn(workspaces, role) ? workspaces[role].path : '/';
}
