# Recording the Security Deposit for a New Tenant

A guide for employees. Security is collected **once**, when a new tenant moves in. Car parking is optional and is collected separately.

## Quick summary

1. **Units** tab → **+ Assign** the tenant to the vacant unit (optionally enter the security amount).
2. Open the tenant's **👤 Tenant** profile → **💰 Security & Parking** → **Collect security**.
3. Enter the amount and payment mode → **Record payment**.

Step 3 is what writes the money into the books. The security field in step 1 only notes the agreed amount.

## Step 1 — Assign the new tenant

1. Go to **Units** and find the vacant unit.
2. Tap **+ Assign**.
3. Fill in name, phone, email, payment day, move-in date and opening meter reading.
4. Enter the **Security Deposit (₹)** if it is already agreed (for example 8000).
5. Save. The unit becomes *occupied*.

> If the security field is left empty, you can still enter the amount in Step 2.

## Step 2 — Collect the security

1. In **Units**, tap **👤 Tenant** on the occupied unit to open the **Tenant Profile**.
2. Scroll to **💰 Security & Parking**. It shows the current status:
   - `Not collected`, or
   - `₹8,000 noted, not yet collected here` (when an amount was entered in Step 1).
3. Tap **Collect security**.
4. In the form:
   | Field | What to enter |
   |---|---|
   | Amount (₹) | Security received. Pre-filled when an amount was noted. |
   | Payment mode | CASH, UPI, BANK, CHEQUE or OTHER. |
   | Reference | Shown for non-cash modes — UPI transaction id, cheque number, etc. |
   | Note | Optional remark. |
5. Tap **Record payment**.

### What happens when you save

- The unit's security deposit is set to the amount and stamped with the date.
- A **Daily Ledger inflow** is added (category `security-deposit`, with the mode you chose). It counts in the day's cash or digital totals and in the end-of-day close.
- The section now reads `₹8,000 collected on <date>` and the **Collect security** button is disabled and shows **Security collected**.

## Rules

- **Once only.** After security is collected the button is disabled for that tenancy. If a wrong amount was entered, ask an admin to correct the ledger entry.
- **Amount must be more than 0.**
- When the tenant moves out, the flag is cleared so the next tenant starts fresh. A room transfer carries the deposit with the tenant.

## Optional — car parking

Only for tenants who use the parking space.

1. In the same **💰 Security & Parking** section tap **Collect parking**.
2. Enter the amount, choose the **month** and the payment mode.
3. Tap **Record payment**.

A Daily Ledger inflow (category `parking`) is added and the unit remembers the monthly charge. The same month can't be collected twice.

## At move-out

When the tenant is removed, the final-bill screen shows the deposit held (less any checklist deduction) and lets you **adjust it against the final invoice** and/or **refund the rest** (recorded as a Daily Ledger outflow, category `Security Refund`).

See also: [Security Deposited section](SECURITY_DEPOSIT_SECTION.md) — how deposits are shown in the Daily Ledger.
