// The chart of accounts students pick from in journal entries. Instructors can
// add their own accounts in settings (one per line, "Name | Type"). Any account
// that appears in an answer key is always available too.

export const ACCOUNT_TYPES = ['Assets', 'Liabilities', 'Equity', 'Revenues', 'Expenses', 'Other']

const A = (type, names) => names.map((name) => ({ name, type }))

export const DEFAULT_CHART = [
  ...A('Assets', [
    'Cash', 'Accounts Receivable', 'Allowance for Doubtful Accounts', 'Notes Receivable', 'Interest Receivable',
    'Inventory', 'Supplies', 'Prepaid Insurance', 'Prepaid Rent', 'Land', 'Buildings', 'Equipment', 'Vehicles',
    'Accumulated Depreciation',
  ]),
  ...A('Liabilities', [
    'Accounts Payable', 'Notes Payable', 'Wages Payable', 'Salaries Payable', 'Interest Payable', 'Utilities Payable',
    'Unearned Revenue', 'Income Taxes Payable', 'Sales Tax Payable', 'Bonds Payable',
  ]),
  ...A('Equity', ['Common Stock', 'Retained Earnings', 'Dividends', "Owner's Capital", "Owner's Drawings", 'Income Summary']),
  ...A('Revenues', [
    'Service Revenue', 'Sales Revenue', 'Interest Revenue', 'Rent Revenue', 'Fees Earned',
    'Sales Returns and Allowances', 'Sales Discounts',
  ]),
  ...A('Expenses', [
    'Cost of Goods Sold', 'Wages Expense', 'Salaries Expense', 'Rent Expense', 'Supplies Expense', 'Utilities Expense',
    'Insurance Expense', 'Depreciation Expense', 'Interest Expense', 'Advertising Expense', 'Bad Debt Expense',
    'Income Tax Expense', 'Repairs Expense', 'Telephone Expense',
  ]),
]

export function parseExtraAccounts(text) {
  const out = []
  for (const line of String(text || '').split('\n')) {
    const [rawName, rawType] = line.split('|')
    const name = (rawName || '').replace(/\s+/g, ' ').trim()
    if (!name || name.length > 80) continue
    const type = ACCOUNT_TYPES.find((t) => t.toLowerCase() === (rawType || '').trim().toLowerCase()) || 'Other'
    out.push({ name, type })
  }
  return out
}

// The default chart, plus the instructor's own accounts, plus any account an
// answer key needs that isn't already listed.
export function buildChart(extraText = '', keyNames = []) {
  const seen = new Map()
  const add = (a) => seen.set(a.name.toLowerCase(), a)
  DEFAULT_CHART.forEach(add)
  parseExtraAccounts(extraText).forEach(add)
  for (const n of keyNames) if (!seen.has(String(n).toLowerCase())) add({ name: n, type: 'Other' })
  return [...seen.values()]
}

export function groupChart(chart) {
  return ACCOUNT_TYPES.map((type) => ({
    type,
    accounts: chart.filter((a) => a.type === type).map((a) => a.name),
  })).filter((g) => g.accounts.length)
}
