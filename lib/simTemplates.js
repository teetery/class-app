// Starting points for accounting problems. Each one is ordinary question text
// that the editor inserts for you to change.

export const TEMPLATES = [
  {
    id: 'matching',
    name: 'Matching',
    blurb: 'Pair each item with its type. An option can be used more than once, which also sorts items into categories.',
    text: `1. Match each account to its type.
type: match
match: Cash | Asset
match: Accounts Receivable | Asset
match: Accounts Payable | Liability
match: Service Revenue | Revenue
match: Rent Expense | Expense
option: Equity
points: 1 + 4
explain: Receivables are owed to us (an asset); payables are owed by us (a liability).`,
  },
  {
    id: 'sorting',
    name: 'Sorting',
    blurb: 'Students put steps in order. Write them in the right order; students see them shuffled.',
    text: `1. Put the steps of the accounting cycle in order.
type: sort
step: Record transactions in the journal
step: Post to the ledger
step: Prepare an unadjusted trial balance
step: Record the adjusting entries
step: Prepare the financial statements
step: Close the books
points: 1 + 5`,
  },
  {
    id: 'journal',
    name: 'Journal entry',
    blurb: 'Students record one entry, with their own numbers.',
    text: `1. On December 31, {company} owes its employees for {days} days of work at ${'$'}{rate} per day. Record the adjusting entry.
let company = pick Hartwell Consulting, Brookside Design, Cedar Grove Landscaping
let rate = random 150..250 step 10
let days = random 2..4
type: journal
entry: Dec 31
Dr Wages Expense | rate * days
Cr Wages Payable | rate * days`,
  },
  {
    id: 'adjusting',
    name: 'Adjusting entries',
    blurb: 'Several entries graded together, with partial credit for each line.',
    text: `1. {company} prepares its adjusting entries at December 31. (a) The Supplies account shows ${'$'}{bought}, but only ${'$'}{onhand} of supplies are left. (b) Equipment that cost ${'$'}{cost} has a {life}-year life and no salvage value; record one year of depreciation. (c) Employees earned ${'$'}{wages} that has not been paid.
let company = pick Hartwell Consulting, Brookside Design, Cedar Grove Landscaping
let bought = random 900..1500 step 50
let onhand = random 200..500 step 50
let cost = random 20000..60000 step 5000
let life = pick 4, 5, 10
let wages = random 1200..3600 step 100
type: journal
entry: (a) Supplies used
Dr Supplies Expense | bought - onhand
Cr Supplies | bought - onhand
entry: (b) Depreciation
Dr Depreciation Expense | cost / life
Cr Accumulated Depreciation | cost / life
entry: (c) Accrued wages
Dr Wages Expense | wages
Cr Wages Payable | wages`,
  },
  {
    id: 'taccount',
    name: 'T-accounts',
    blurb: 'Students post transactions and find each ending balance.',
    text: `1. {company} began the month with ${'$'}{cash} in Cash. Post the two transactions to the T-accounts and find each ending balance.
let company = pick Hartwell Consulting, Brookside Design, Cedar Grove Landscaping
let cash = random 4000..9000 step 500
let fees = random 1200..3000 step 100
let rent = random 600..1200 step 50
type: taccount
ask: postings
account: Cash | begin Dr cash
account: Service Revenue
account: Rent Expense
entry: (a) Collected fees from clients
Dr Cash | fees
Cr Service Revenue | fees
entry: (b) Paid the month's rent
Dr Rent Expense | rent
Cr Cash | rent`,
  },
  {
    id: 'statement',
    name: 'Financial statement',
    blurb: 'Fill-in-the-cell statement; each blank is graded on its own.',
    text: `1. Complete the income statement for {company} for the year ended December 31.
let company = pick Hartwell Consulting, Brookside Design, Cedar Grove Landscaping
let rev = random 40000..90000 step 1000
let wages = random 15000..30000 step 500
let rent = random 6000..12000 step 500
type: statement
title: {company}
subtitle: Income Statement for the Year Ended December 31
heading: Revenues
row: > Service revenue | rev
heading: Expenses
row: > Wages expense | ? wages
row: > Rent expense | ? rent
row: Total expenses | ? wages + rent | single
row: Net income | ? rev - wages - rent | double`,
  },
  {
    id: 'scenario',
    name: 'Multi-step scenario',
    blurb: 'One story and one set of numbers, released a stage at a time.',
    text: `Scenario: Hartwell Consulting
Hartwell Consulting earned ${'$'}{rev} in fees this year and paid ${'$'}{rent} in rent. At December 31 it owes its employees for {days} days of work at ${'$'}{rate} per day.
let rev = random 40000..90000 step 1000
let rent = random 6000..12000 step 500
let rate = random 150..250 step 10
let days = random 2..4

1. Stage 1. Record the adjusting entry for the wages Hartwell owes at December 31.
type: journal
entry: Dec 31
Dr Wages Expense | rate * days
Cr Wages Payable | rate * days

2. Stage 2. Post that entry to the T-accounts and find each ending balance.
type: taccount
ask: postings
account: Wages Expense
account: Wages Payable
entry: Dec 31
Dr Wages Expense | rate * days
Cr Wages Payable | rate * days

3. Stage 3. Complete the income statement, including the wages from stage 1.
type: statement
title: Hartwell Consulting
subtitle: Income Statement for the Year Ended December 31
row: Service revenue | rev
row: Rent expense | ? rent
row: Wages expense | ? rate * days
row: Net income | ? rev - rent - rate * days | double

Scenario: none`,
  },
  {
    id: 'formula',
    name: 'Number question, random numbers',
    blurb: 'An ordinary number question where every student gets different figures.',
    text: `1. {company} borrows ${'$'}{principal} for {months} months at {rate}% a year. How much interest is owed when the note matures?
let company = pick Hartwell Consulting, Brookside Design, Cedar Grove Landscaping
let principal = random 10000..50000 step 5000
let rate = pick 4, 5, 6, 8
let months = pick 3, 6, 9
answer: principal * rate% * months / 12 ± 0.5`,
  },
]
