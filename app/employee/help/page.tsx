"use client";

import Link from "next/link";

export default function EmployeeHelpPage() {
    return (
        <div className="min-h-screen bg-gray-100 pb-12">
            <nav className="bg-orange-600 px-4 py-4 flex justify-between items-center text-white shadow-md sticky top-0 z-10">
                <div>
                    <h1 className="text-xl font-bold tracking-tight">Staff Help Center</h1>
                    <p className="text-xs text-orange-200">Business rules & how to use the Staff Portal</p>
                </div>
                <Link href="/employee" className="text-sm bg-orange-700 hover:bg-orange-800 px-3 py-2 rounded-md font-medium transition shadow-sm">
                    ← Back to Portal
                </Link>
            </nav>

            <main className="p-4 max-w-3xl mx-auto mt-4 space-y-6">

                {/* QUICK INDEX */}
                <section className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                    <div className="bg-gray-900 px-6 py-4">
                        <h2 className="text-lg font-bold text-white">📇 Quick Index</h2>
                    </div>
                    <div className="p-5 grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm">
                        {[
                            ["🧭", "Finding your way", "navigation"],
                            ["🏠", "Home & Today", "today"],
                            ["💰", "What the invoice covers", "invoice-covers"],
                            ["📅", "Payment Day", "payment-day"],
                            ["⚡", "Meter Readings", "meter"],
                            ["🧾", "Generating Invoices", "invoices"],
                            ["💵", "Collecting Payments", "collect"],
                            ["🔁", "Partial Payments", "partial"],
                            ["🏦", "Daily Ledger", "ledger"],
                            ["🧹", "Expenses & Fund", "expenses"],
                            ["🏘", "Monthly overview", "monthly"],
                            ["🔧", "Maintenance tasks", "tasks"],
                            ["📋", "Checklist & Inventory", "checklist"],
                            ["🏘️", "Units & Tenants", "units"],
                            ["🗑️", "Soft-Delete", "delete"],
                            ["🔒", "Manager-only", "manager"],
                            ["🧭", "Common Scenarios", "scenarios"],
                        ].map(([e, t, id]) => (
                            <a key={id} href={`#${id}`} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-gray-50 hover:bg-orange-50 border border-gray-200 text-gray-700 hover:text-orange-700 transition">
                                <span className="text-lg">{e}</span>
                                <span className="text-xs font-medium">{t}</span>
                            </a>
                        ))}
                    </div>
                </section>

                {/* FINDING YOUR WAY */}
                <section id="navigation" className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 text-sm text-gray-700 space-y-2 scroll-mt-20">
                    <h2 className="text-base font-bold text-gray-900">🧭 Finding your way</h2>
                    <p>Use the bar at the bottom: <strong>🏠 Home</strong> · <strong>💳 Collect</strong> (Collections, Monthly) · <strong>📓 Books</strong> (Daily, Expenses, Ledger) · <strong>🔧 Tasks</strong> (Open, Done) · <strong>☰ More</strong> (Meter, Units, Occupancy, Checklist, Inventory, Help). Switch between the screens of a section with the buttons at the top. The <strong>❓</strong> next to them opens the part of this guide for the screen you are on.</p>
                    <p>The app reopens where you left off. To send someone straight to a screen, share a link like <code>/employee?tab=meter</code>.</p>
                    <p>Deleting asks for a reason (tap a common one or type your own). After settling an expense you can tap <strong>Undo</strong> for a few seconds.</p>
                    <p><strong>No signal?</strong> Keep working — entries are saved on the phone and sent later. The badge at the top shows <strong>⏳ N waiting to sync</strong> until they reach the server. Open the app once while online each day, and install it from the browser menu (<em>Add to Home screen</em>).</p>
                    <p>Lists show about the last 3 months. Pick an older month, or tap <strong>Load all history</strong>, to see more.</p>
                </section>

                <section id="today" className="bg-white rounded-xl shadow-sm border border-orange-200 overflow-hidden scroll-mt-20">
                    <div className="bg-orange-50 px-6 py-4 border-b border-orange-200">
                        <h2 className="text-lg font-bold text-orange-800">🏠 Home & the Today list</h2>
                    </div>
                    <div className="p-6 space-y-2 text-sm text-gray-700">
                        <p>Start every day on <strong>Home → 📋 Today</strong>. It lists what needs doing, grouped by building in walking order:</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>💰 Rent due</strong> — the unit&apos;s payment day has come and money is still owed. Tap <strong>💳 Record payment</strong>, <strong>📞 Call</strong>, <strong>💬 WhatsApp</strong> or <strong>📝 Log follow-up</strong>.</li>
                            <li><strong>Promised today</strong> / <strong>Broken promise</strong> — from follow-ups you logged. Tenants who promised a later date are left out until that day.</li>
                            <li><strong>🔔 Reminded</strong> — the tenant got an automatic Telegram reminder today; chase the others first.</li>
                            <li><strong>⚡ Meter round</strong> and <strong>📝 Draft readings</strong> — readings still to take or invoices still to generate this month.</li>
                            <li><strong>🔧 Old tickets</strong> (open 3+ days) and <strong>📦 Move-outs</strong> within 7 days (notice given or lease ending) — tap one to open the move-out checklist for that unit.</li>
                            <li>Below it, <strong>🗓 Coming up (30 days)</strong> lists every move-out in the next month, with <strong>📋 Move-out checklist</strong> and <strong>👤 Profile</strong>.</li>
                        </ul>
                        <p>Items disappear once the payment is recorded, the reading saved or the ticket resolved. The month summary, overdue list and activity are under <strong>📊 More</strong> on Home.</p>
                    </div>
                </section>

                <section id="monthly" className="bg-white rounded-xl shadow-sm border border-emerald-200 overflow-hidden scroll-mt-20">
                    <div className="bg-emerald-50 px-6 py-4 border-b border-emerald-200">
                        <h2 className="text-lg font-bold text-emerald-800">🏘 Monthly overview</h2>
                    </div>
                    <div className="p-6 space-y-2 text-sm text-gray-700">
                        <p><strong>Collect → Monthly</strong> shows every occupied unit for a month, grouped as <strong>✅ Rent Paid</strong>, <strong>⏳ Rent Pending</strong>, <strong>⚡ Electricity Pending</strong> and <strong>📭 No Invoice Yet</strong>. Use it to plan the collection walk.</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li>Each pending row has <strong>💳 Record payment</strong>, <strong>📞 Call</strong>, <strong>💬 WhatsApp</strong> (pre-filled with the balance still owed) and <strong>📝 Log follow-up</strong>.</li>
                            <li><strong>⚡ Enter meter</strong> on a No Invoice Yet row opens the Meter screen on that unit; <strong>📝 Draft saved</strong> means the reading is taken and only the invoice is missing.</li>
                            <li>Picking an older month loads that month automatically.</li>
                        </ul>
                    </div>
                </section>

                <section id="tasks" className="bg-white rounded-xl shadow-sm border border-orange-200 overflow-hidden scroll-mt-20">
                    <div className="bg-orange-50 px-6 py-4 border-b border-orange-200">
                        <h2 className="text-lg font-bold text-orange-800">🔧 Maintenance tasks</h2>
                    </div>
                    <div className="p-6 space-y-2 text-sm text-gray-700">
                        <p><strong>Tasks → Open</strong> lists every open ticket, newest first; <strong>Done</strong> lists resolved ones (the last few months — tap <strong>Load all history</strong> for older).</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>🚨 Report an Issue</strong> for a unit or a common area, with a category, a description and optional photos or videos.</li>
                            <li>Move a ticket to <strong>in progress</strong> when you start, and add comments as you go — the tenant can follow it.</li>
                            <li><strong>Resolve</strong> needs a <strong>proof-of-fix photo</strong>; a completion note is optional.</li>
                            <li>A ticket open for 3 days or more appears in Home → Today.</li>
                        </ul>
                    </div>
                </section>

                <section id="checklist" className="bg-white rounded-xl shadow-sm border border-pink-200 overflow-hidden scroll-mt-20">
                    <div className="bg-pink-50 px-6 py-4 border-b border-pink-200">
                        <h2 className="text-lg font-bold text-pink-800">📋 Checklist, 📦 Inventory & 📊 Occupancy</h2>
                    </div>
                    <div className="p-6 space-y-2 text-sm text-gray-700">
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>📋 Checklist</strong> (☰ More): pick <strong>Move-in</strong> or <strong>Move-out</strong> and the unit, then add each room with its condition, any damage and a photo. A move-out checklist can record a <strong>security-deposit deduction</strong>, which is taken off the refund when the tenant is removed.</li>
                            <li><strong>📦 Inventory</strong>: items kept in each building (quantity, location, condition). Use <strong>−</strong> / <strong>+</strong> to update the count as things are used or bought.</li>
                            <li><strong>📊 Occupancy</strong>: occupied and vacant units per building at a glance.</li>
                        </ul>
                    </div>
                </section>

                {/* WHAT THE INVOICE COVERS */}
                <section id="invoice-covers" className="bg-white rounded-xl shadow-sm border border-amber-200 overflow-hidden scroll-mt-20">
                    <div className="bg-amber-50 px-6 py-4 border-b border-amber-200">
                        <h2 className="text-lg font-bold text-amber-800">💰 1. What the invoice covers</h2>
                    </div>
                    <div className="p-6 space-y-3 text-sm text-gray-700">
                        <p>Every invoice generated for a billing month carries <strong>two different charges</strong> for <strong>two different periods</strong>:</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                                <p className="font-bold text-blue-800">🏠 Rent</p>
                                <p className="text-xs text-blue-700 mt-1">Covers the <strong>upcoming month</strong> — from tenant&apos;s payment day to the same day next month.</p>
                            </div>
                            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
                                <p className="font-bold text-yellow-800">⚡ Electricity</p>
                                <p className="text-xs text-yellow-700 mt-1">Covers the <strong>month that just ended</strong> — the units read now were consumed last month.</p>
                            </div>
                        </div>
                        <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 text-xs text-gray-700">
                            <p className="font-bold mb-1">Example (invoice dated 8 Sep 2026, tenant&apos;s payment day = 8):</p>
                            <p>🏠 Rent → <strong>8 Sep 2026 – 8 Oct 2026</strong></p>
                            <p>⚡ Electricity → <strong>August 2026</strong></p>
                        </div>
                        <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-green-800 text-xs">
                            <strong>The app shows both periods</strong> in the Meter tab preview, on every Collections row, and on the Tenant portal.
                        </div>
                    </div>
                </section>

                {/* PAYMENT DAY */}
                <section id="payment-day" className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden scroll-mt-20">
                    <div className="bg-indigo-50 px-6 py-4 border-b border-indigo-200">
                        <h2 className="text-lg font-bold text-indigo-800">📅 2. Payment Day & Billing Month</h2>
                    </div>
                    <div className="p-6 space-y-3 text-sm text-gray-700">
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>Payment Day</strong> is stored per-tenant (1–31). Edit from <strong>Tenant Profile → 📅 Payment & Security</strong>.</li>
                            <li>If not set, the app treats it as the <strong>1st of the month</strong>.</li>
                            <li><strong>Tenant Profile → 💰 Security & Parking</strong>: <strong>Collect security</strong> is a one-time payment per tenancy; <strong>Collect parking</strong> is optional, taken month by month for tenants who use parking. Both are added to the Daily Ledger as inflows.</li>
                            <li>The <strong>Billing Month</strong> picker in Meter tab decides which month the invoice belongs to.</li>
                        </ul>
                        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-red-800 text-xs">
                            <strong>⚠️ Do NOT back-date</strong> a billing month unless you&apos;re correcting a mistake — it looks like double-billing.
                        </div>
                    </div>
                </section>

                {/* METER READINGS */}
                <section id="meter" className="bg-white rounded-xl shadow-sm border border-purple-200 overflow-hidden scroll-mt-20">
                    <div className="bg-purple-50 px-6 py-4 border-b border-purple-200">
                        <h2 className="text-lg font-bold text-purple-800">⚡ 3. Meter Readings</h2>
                    </div>
                    <div className="p-6 space-y-4 text-sm text-gray-700">
                        <div>
                            <h3 className="font-bold text-gray-800 mb-1">3a. Normal flow</h3>
                            <ol className="list-decimal pl-5 space-y-1">
                                <li>Open <strong>Meter</strong> tab. The first unit still needing a reading this month is already picked (ordered by building, then unit number).</li>
                                <li>App auto-fills <strong>Previous Reading</strong> from last month.</li>
                                <li>Enter <strong>Current Reading</strong>.</li>
                                <li>Units consumed = current − previous.</li>
                                <li>Electricity = units × rate (per-tenant rate wins).</li>
                                <li>Tap <strong>Save &amp; next →</strong> to move straight to the next pending unit, or <strong>Skip →</strong> if the tenant isn&apos;t home.</li>
                                <li>In a hurry? <strong>📝 Save reading only</strong> keeps the reading as a draft. Tap <strong>Generate N invoices</strong> at the end of the round.</li>
                                <li>Optional <strong>📷 Meter photo</strong> is saved on the invoice; the tenant can see it.</li>
                            </ol>
                            <p className="mt-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">⛔ A reading lower than last month&apos;s can&apos;t be saved — tick <strong>Meter was changed</strong> or enter manual units. ⚠️ A reading over 2× the usual usage asks you to re-check the meter first.</p>
                        </div>
                        <div>
                            <h3 className="font-bold text-gray-800 mb-1">3b. Meter changed / replaced</h3>
                            <p>Turn on <strong>⚠️ Meter was changed</strong>. Enter units consumed directly + the new meter&apos;s starting reading.</p>
                        </div>
                        <div>
                            <h3 className="font-bold text-gray-800 mb-1">3c. Manual override</h3>
                            <p>If calculated consumption is wrong (shared meter, faulty display), enter <strong>Manual Units Consumed</strong> + a <strong>reason</strong> (stored on the invoice for audit).</p>
                        </div>
                        <div>
                            <h3 className="font-bold text-gray-800 mb-1">3d. Per-tenant rate</h3>
                            <p>Set from <strong>Tenant Profile → ⚡ Electricity Rate</strong>. Leave empty to use the default. Historical invoices keep their original rate.</p>
                        </div>
                    </div>
                </section>

                {/* GENERATING INVOICES */}
                <section id="invoices" className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden scroll-mt-20">
                    <div className="bg-blue-50 px-6 py-4 border-b border-blue-200">
                        <h2 className="text-lg font-bold text-blue-800">🧾 4. Generating an Invoice</h2>
                    </div>
                    <div className="p-6 space-y-3 text-sm text-gray-700">
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>One invoice per unit per billing month</strong>. If one exists, the app warns before overriding. Payments already made are kept (the invoice becomes PAID or PARTIAL, never unpaid again).</li>
                            <li><strong>New tenant?</strong> Assign Tenant creates the first invoice: pro-rated rent from the move-in date, plus the opening meter reading.</li>
                            <li>Invoice ID format: <code className="text-xs bg-gray-100 px-1 rounded">inv_&lt;unitId&gt;_MM_YYYY</code></li>
                            <li>Rent invoiced = unit&apos;s <strong>Base Rent</strong> (edit from Collections tab if needed).</li>
                            <li>After generating, <strong>lastMeterReading</strong> auto-updates so next month works.</li>
                        </ul>
                        <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-green-800 text-xs">
                            <strong>💡 Carry-forward:</strong> Earlier unpaid months are shown on the new bill as a <code>carryForward</code> line, but they are still owed on their own invoices. In Collections the bill&apos;s row shows its own balance with <em>&quot;+ ₹X earlier months on this bill&quot;</em>. Recording a payment on it pays the earlier months first (oldest first), then this bill — so <strong>Full</strong> clears everything and nothing is counted twice.
                        </div>
                    </div>
                </section>

                {/* COLLECTING PAYMENTS */}
                <section id="collect" className="bg-white rounded-xl shadow-sm border border-indigo-200 overflow-hidden scroll-mt-20">
                    <div className="bg-indigo-50 px-6 py-4 border-b border-indigo-200">
                        <h2 className="text-lg font-bold text-indigo-800">💵 5. Collecting Payments</h2>
                    </div>
                    <div className="p-6 space-y-3 text-sm text-gray-700">
                        <p>Pending invoices are listed <strong>by due date</strong> — due today, then overdue, then due this week — from each unit&apos;s <strong>payment day</strong>. Tenants on Telegram get an automatic reminder the day before and on the day; Home → Today marks them <strong>🔔 Reminded</strong>, so call the others first. After every call or visit, tap <strong>📝 Log follow-up</strong> (No answer / Promised on a date / Will pay partly / Disputed) — a promise keeps them off Today until that day, and a broken promise is flagged.</p>
                        <p>From <strong>Collections</strong> tab, tap <span className="bg-green-100 text-green-800 px-2 py-0.5 rounded text-xs font-bold">✓ Settle</span> on a pending invoice. A modal opens with two big buttons at the top:</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="bg-green-50 border border-green-200 rounded-lg p-3">
                                <p className="font-bold text-green-800">Full ₹<em>remaining</em></p>
                                <p className="text-xs mt-1 text-green-900">Closes the invoice. <code>status → paid</code>, <code>paidAt</code> is stamped. Use this 95% of the time.</p>
                            </div>
                            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                                <p className="font-bold text-amber-800">Partial…</p>
                                <p className="text-xs mt-1 text-amber-900">Reveals an amount input + two shortcut chips: <span className="bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded text-[10px] font-bold">🏠 Rent only ₹X</span> <span className="bg-yellow-100 text-yellow-800 px-1.5 py-0.5 rounded text-[10px] font-bold">⚡ Elec only ₹Y</span>. Or type any custom amount.</p>
                            </div>
                        </div>
                        <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 text-indigo-900 text-xs">
                            <p className="font-bold mb-1">Live allocation preview</p>
                            <p>The modal shows how the amount will split between 🏠 Rent and ⚡ Electricity <em>before</em> you save, and whether the invoice will end up <span className="font-bold text-green-700">Fully Paid ✓</span> or leave <span className="font-bold text-amber-700">₹Z still due</span>.</p>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs border border-gray-200 rounded">
                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="px-3 py-2 text-left font-bold">Mode</th>
                                        <th className="px-3 py-2 text-left font-bold">What to record</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    <tr><td className="px-3 py-2 font-bold">💵 Cash</td><td className="px-3 py-2">Just confirm. Stored as <code>CASH_COLLECTED</code>.</td></tr>
                                    <tr><td className="px-3 py-2 font-bold">📱 UPI</td><td className="px-3 py-2">Enter the UPI transaction ID / reference.</td></tr>
                                    <tr><td className="px-3 py-2 font-bold">🏦 Bank</td><td className="px-3 py-2">Enter the bank UTR / reference.</td></tr>
                                    <tr><td className="px-3 py-2 font-bold">📝 Cheque</td><td className="px-3 py-2">Enter cheque number.</td></tr>
                                </tbody>
                            </table>
                        </div>
                        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3 text-yellow-800 text-xs">
                            The app stores mode + reference as <code>MODE:REFERENCE</code> (e.g. <code>UPI:9812…</code>). This is how the Settled Collections detail view decodes it.
                        </div>
                        <p className="text-xs"><strong>Payment note</strong> — optional free-text (e.g. &quot;paid to owner directly&quot;) stored on the invoice.</p>
                    </div>
                </section>

                {/* PARTIAL PAYMENTS */}
                <section id="partial" className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden scroll-mt-20">
                    <div className="bg-amber-50 px-6 py-4 border-b border-amber-200">
                        <h2 className="text-lg font-bold text-amber-800">🔁 6. Partial Payments (rent-only / elec-only / any split)</h2>
                    </div>
                    <div className="p-6 space-y-3 text-sm text-gray-700">
                        <p>Use Partial whenever the tenant is <em>not</em> clearing the whole invoice today.</p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                                <p className="font-bold text-blue-800">🏠 Rent only</p>
                                <p className="text-blue-900 mt-1">Tap <span className="font-bold">Partial</span> → <span className="font-bold">🏠 Rent only ₹X</span> chip → Save.</p>
                            </div>
                            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
                                <p className="font-bold text-yellow-800">⚡ Electricity only</p>
                                <p className="text-yellow-900 mt-1">Tap <span className="font-bold">Partial</span> → <span className="font-bold">⚡ Elec only ₹Y</span> chip → Save.</p>
                            </div>
                            <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                                <p className="font-bold text-gray-800">Any custom amount</p>
                                <p className="text-gray-900 mt-1">Tap <span className="font-bold">Partial</span> → type the amount → Save. Rent fills first, leftover goes to electricity.</p>
                            </div>
                        </div>
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-amber-900 text-xs space-y-1">
                            <p className="font-bold">Allocation rule (rent-first)</p>
                            <p>Anything received above the still-due rent flows into electricity. This is why the shortcut chips and the live preview work: they always show the same split the app will save.</p>
                        </div>
                        <ul className="list-disc pl-5 space-y-1">
                            <li>Invoice stays on the <strong>Pending Invoices</strong> list with an amber left border and a <span className="bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded text-xs font-bold">PARTIAL</span> badge.</li>
                            <li>Big number on the row = <strong>remaining balance</strong>. Sub-text = &quot;Paid ₹X of ₹Y&quot;.</li>
                            <li>Tap <span className="bg-green-100 text-green-800 px-2 py-0.5 rounded text-xs font-bold">✓ Settle</span> again next visit to record the next chunk. Repeat until fully paid.</li>
                            <li>Each partial writes a <strong>separate ledger entry</strong> (<code>type: partial-payment</code>) — full audit trail preserved. The final settle writes <code>type: payment</code> and stamps <code>paidAt</code>.</li>
                            <li>Admin&apos;s <strong>Per-Building Collections</strong> table splits partial <code>amountPaid</code> rent-first too — so a ₹1,500 electricity-only payment shows up under <strong>Collected Elec</strong> immediately, even while the invoice is still pending.</li>
                        </ul>
                        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-red-900 text-xs">
                            <p className="font-bold">Do NOT edit the invoice to &quot;zero out&quot; the rent or electricity portion.</p>
                            <p>The old workaround (Edit → set electricity to 0 → Settle) is no longer needed and breaks the audit trail. Always use <strong>Partial</strong> instead.</p>
                        </div>
                    </div>
                </section>

                {/* DAILY LEDGER */}
                <section id="ledger" className="bg-white rounded-xl shadow-sm border border-teal-200 overflow-hidden scroll-mt-20">
                    <div className="bg-teal-50 px-6 py-4 border-b border-teal-200">
                        <h2 className="text-lg font-bold text-teal-800">🏦 7. Daily Ledger (Inflow / Outflow)</h2>
                    </div>
                    <div className="p-6 space-y-3 text-sm text-gray-700">
                        <p>The <strong>Daily Ledger</strong> is the source of truth for <strong>cash movement day by day</strong>.</p>
                        <div className="bg-green-50 border border-green-200 rounded-lg p-3">
                            <p className="font-bold text-green-800">📥 Inflow — money received</p>
                            <ul className="list-disc pl-5 text-xs mt-1 space-y-0.5 text-green-800">
                                <li>Inflows are <strong>not entered here</strong>. Record tenant payments in <strong>Collections</strong> — each one adds its inflow row here automatically.</li>
                                <li>The totals split inflows into <strong>💵 Cash in hand</strong> and <strong>📱 UPI / Bank</strong> for end-of-day matching.</li>
                            </ul>
                        </div>
                        <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                            <p className="font-bold text-red-800">📤 Outflow — money spent</p>
                            <ul className="list-disc pl-5 text-xs mt-1 space-y-0.5 text-red-800">
                                <li>Outflow entries are <strong>mirrored to Expenses</strong> — both views stay in sync.</li>
                                <li>It is the same form as Expenses: the same categories (Labour, Material, Plumbing, …). <strong>Labour</strong> asks for the worker and hours, <strong>Material</strong> for quantity and vendor, other categories for who was paid. Pick a building to tie it to a unit.</li>
                                <li>Attach a <strong>receipt photo</strong> when you can: <strong>📷 Take photo</strong> opens the camera.</li>
                            </ul>
                        </div>
                        <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                            <p className="font-bold text-gray-800">🔒 Close the day — every evening</p>
                            <ul className="list-disc pl-5 text-xs mt-1 space-y-0.5 text-gray-700">
                                <li>Tap <strong>🔒 Close day</strong>. Expected cash = opening cash (carried from the last close) + cash received − outflows.</li>
                                <li>Count the cash, enter it and anything <strong>handed to the owner</strong>. If it doesn&apos;t match, add a note — the admin sees the difference.</li>
                                <li>Any inflow showing <strong>❔ Set mode…</strong> must be given a mode first. Earlier unclosed days must be closed first.</li>
                                <li>A closed day is <strong>read-only</strong>. If something changes later, ask the admin to <strong>reopen</strong> it.</li>
                            </ul>
                        </div>
                    </div>
                </section>

                {/* EXPENSES */}
                <section id="expenses" className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden scroll-mt-20">
                    <div className="bg-emerald-50 px-6 py-4 border-b border-emerald-200">
                        <h2 className="text-lg font-bold text-emerald-800">🧹 8. Expenses & Allocated Fund</h2>
                    </div>
                    <div className="p-6 space-y-3 text-sm text-gray-700">
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>Allocated Fund</strong> = money the manager set aside for repairs/supplies. Add from <strong>Expenses tab → + Allocate</strong>.</li>
                            <li>Every expense you <strong>✓ Settle</strong> deducts from the fund.</li>
                            <li>If settled expenses exceed the fund, an <strong>⚠️ Overspent</strong> warning appears.</li>
                            <li>Every expense also appears in <strong>Daily Ledger</strong> as an outflow (mirrored), with the same category.</li>
                            <li><strong>✏️ Edit</strong> fixes an unsettled expense (the Daily entry is updated too); search and filters find older ones.</li>
                        </ul>
                    </div>
                </section>

                {/* UNITS */}
                <section id="units" className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden scroll-mt-20">
                    <div className="bg-blue-50 px-6 py-4 border-b border-blue-200">
                        <h2 className="text-lg font-bold text-blue-800">🏘️ 9. Units & Tenants</h2>
                    </div>
                    <div className="p-6 space-y-4 text-sm text-gray-700">
                        <div>
                            <h3 className="font-bold text-gray-800 mb-1">9a. Assigning a tenant</h3>
                            <p>Only vacant units accept new tenants. Fields: name, phone, email, <strong>payment day</strong>, <strong>security deposit</strong>, <strong>move-in date</strong> and the <strong>opening meter reading</strong>. The unit becomes <code>occupied</code>.</p>
                            <p className="mt-1"><strong>📄 Generate first invoice now</strong> (on by default) bills rent from the move-in date to the first payment day of next month, pro-rated per day. Electricity starts from the opening reading at the next Meter round. Payment day, deposit and electricity rate can be changed later in the tenant profile (<strong>📅 Payment &amp; Security → Save</strong>).</p>
                        </div>
                        <div>
                            <h3 className="font-bold text-gray-800 mb-1">9b. Removing a tenant (vacating)</h3>
                            <ol className="list-decimal pl-5 space-y-1">
                                <li>When the tenant gives notice, enter the date in their profile (<strong>🚪 Moving out</strong>) — it then shows on Home under <strong>Coming up</strong>.</li>
                                <li>☰ <strong>Units</strong> → find the occupied unit → tap <strong>Remove</strong>.</li>
                                <li>Check the <strong>refund amount</strong> (deposit minus any move-out checklist deduction) and confirm.</li>
                                <li>The tenant is copied into <code>tenantHistory</code> and the unit becomes <code>vacant</code>.</li>
                                <li>The <strong>Final bill</strong> form opens. Check the <strong>move-out date</strong> and enter the <strong>final meter reading</strong>. The app works out:
                                    <ul className="list-disc pl-5 mt-0.5">
                                        <li><strong>Rent</strong> for the days stayed in the current rent cycle (from the payment day up to the day before the move-out).</li>
                                        <li><strong>Electricity</strong> = (final − last reading) × rate.</li>
                                        <li>Where it goes: if this cycle&apos;s invoice is still open, its full rent is reduced to the days stayed; if the cycle isn&apos;t billed yet, a new &quot;Final bill (Move-out)&quot; is created; if it&apos;s already paid, only electricity is billed and the form shows the rent paid for unused days (refund it with the deposit if agreed).</li>
                                    </ul>
                                    You can still change the amounts or pick another invoice. The final reading becomes the unit&apos;s last reading for the next tenant. <strong>Skip</strong> changes nothing. This form only shows right after removal.</li>
                                <li>Return the refund to the tenant. Unpaid invoices stay open until settled or written off.</li>
                                <li>The unit shows <strong>🧹 Getting ready</strong> in Units until you tap <strong>✓ Mark ready for next tenant</strong> (after cleaning and checks).</li>
                            </ol>
                        </div>
                        <div>
                            <h3 className="font-bold text-gray-800 mb-1">9c. Transferring a tenant</h3>
                            <p>Move a tenant A → B. The <strong>old unit</strong> gets one final unpaid invoice (see Collections), chosen in the Transfer form:</p>
                            <ul className="list-disc pl-5 mt-1 space-y-1">
                                <li><strong>Auto pro-rate</strong> – rent for the days stayed in that month plus electricity from the reading you enter.</li>
                                <li><strong>Custom amount</strong> – one amount and a note.</li>
                                <li><strong>No invoice</strong> – bill it yourself.</li>
                            </ul>
                            <p className="mt-1">Open invoices stay on the old unit; they do not move with the tenant. The new unit gets no invoice at transfer – it is billed from the next Meter round. Old unit&apos;s meter reading at transfer date is respected.</p>
                        </div>
                        <div>
                            <h3 className="font-bold text-gray-800 mb-1">9d. Co-tenants</h3>
                            <p>Multiple people can live in one unit — only the primary&apos;s email logs into the tenant portal. Co-tenants are contacts only.</p>
                        </div>
                    </div>
                </section>

                {/* SOFT DELETE */}
                <section id="delete" className="bg-white rounded-xl shadow-sm border border-red-200 overflow-hidden scroll-mt-20">
                    <div className="bg-red-50 px-6 py-4 border-b border-red-200">
                        <h2 className="text-lg font-bold text-red-800">🗑️ 10. Deleting Data (Soft Delete)</h2>
                    </div>
                    <div className="p-6 space-y-2 text-sm text-gray-700">
                        <ul className="list-disc pl-5 space-y-1">
                            <li><strong>Expenses & Daily Ledger entries</strong> can be soft-deleted with a <strong>mandatory reason</strong>. Record is flagged (<code>deleted: true</code>, <code>deleteReason</code>, <code>deletedBy</code>, <code>deletedAt</code>).</li>
                            <li>Expense ⇌ ledger are back-linked → deleting one cascades to the other.</li>
                            <li><strong>Invoices cannot be deleted by staff.</strong> Edit them for corrections; escalate to manager if wrong.</li>
                            <li><strong>Allocations</strong> are hard-deleted (reduces the allocated fund).</li>
                        </ul>
                    </div>
                </section>

                {/* MANAGER ONLY */}
                <section id="manager" className="bg-white rounded-xl shadow-sm border border-gray-300 overflow-hidden scroll-mt-20">
                    <div className="bg-gray-100 px-6 py-4 border-b border-gray-300">
                        <h2 className="text-lg font-bold text-gray-800">🔒 11. What Only the Manager Can Do</h2>
                    </div>
                    <div className="p-6 space-y-2 text-sm text-gray-700">
                        <p>You <strong>cannot</strong>:</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li>Approve tenant-submitted payment verifications</li>
                            <li>Approve new tenant applications</li>
                            <li>Broadcast announcements</li>
                            <li>Apply late fees in bulk</li>
                            <li>Bulk-generate invoices for every unit in one click</li>
                            <li>Export financial CSVs</li>
                            <li>Hard-delete invoices</li>
                        </ul>
                        <p className="text-xs text-gray-500 mt-2">Everything else — meter readings, individual invoices, collections, expenses, checklists, maintenance, tenant directory — is yours.</p>
                    </div>
                </section>

                {/* SCENARIOS */}
                <section id="scenarios" className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden scroll-mt-20">
                    <div className="bg-gray-900 px-6 py-4">
                        <h2 className="text-lg font-bold text-white">🧭 12. Common Scenarios</h2>
                    </div>
                    <div className="divide-y divide-gray-100">
                        {[
                            {
                                q: "Tenant just paid rent — what do I do?",
                                a: "Open Collections → find the invoice → tap ✓ Settle → pick mode → enter reference (if not cash) → Save.",
                            },
                            {
                                q: "Tenant paid, but there's no invoice yet.",
                                a: "Generate the invoice first from the Meter tab, then record the payment in Collections.",
                            },
                            {
                                q: "Tenant paid for several months at once, or paid extra.",
                                a: "Collections → ✓ Settle on any of their invoices → Other amount… → enter the whole amount. It clears that invoice, then their other pending invoices oldest-first; anything left is kept as an advance.",
                            },
                            {
                                q: "It's month-end — how do I bill everyone?",
                                a: "Open Meter tab. Record each reading — the app auto-generates the invoice (rent for upcoming month + electricity for last month). For bulk, ask the manager to use the admin Generate Invoices button.",
                            },
                            {
                                q: "Tenant wants to pay only rent (no electricity).",
                                a: "Tap ✓ Settle → Partial → 🏠 Rent only ₹X chip → Save. Invoice keeps a PARTIAL badge; electricity portion still shows as due.",
                            },
                            {
                                q: "Tenant wants to pay only electricity (no rent).",
                                a: "Tap ✓ Settle → Partial → ⚡ Elec only ₹Y chip → Save.",
                            },
                            {
                                q: "Tenant hands over an odd amount like ₹5,000.",
                                a: "Tap ✓ Settle → Partial → type 5000 → Save. Rent fills first, leftover goes to electricity automatically. Live preview shows the split before you save.",
                            },
                            {
                                q: "Tenant later pays the balance — how do I close the invoice?",
                                a: "Reopen the same invoice from Pending, tap ✓ Settle → Full ₹remaining → Save. Status flips to Paid, paidAt is stamped.",
                            },
                            {
                                q: "I recorded a wrong reading.",
                                a: "In Collections tap ✏️ Edit on the invoice → correct meter fields → Save. Unit's lastMeterReading also updates.",
                            },
                            {
                                q: "I made a wrong expense entry.",
                                a: "In Expenses (or Daily Ledger) tap 🗑 → give a reason. It's soft-deleted; audit trail preserved.",
                            },
                        ].map((s, i) => (
                            <div key={i} className="p-5">
                                <p className="font-bold text-gray-800 text-sm mb-1">❓ {s.q}</p>
                                <p className="text-sm text-gray-600">→ {s.a}</p>
                            </div>
                        ))}
                    </div>
                </section>

                {/* GOLDEN RULES */}
                <section className="bg-white rounded-xl shadow-sm border border-red-300 overflow-hidden">
                    <div className="bg-red-600 px-6 py-4">
                        <h2 className="text-lg font-bold text-white">🚨 13. Golden Rules</h2>
                    </div>
                    <div className="p-6 space-y-2 text-sm text-gray-700">
                        <ol className="list-decimal pl-5 space-y-1.5">
                            <li><strong>Never fake a meter reading.</strong> Previous vs current are stored — any discrepancy is auditable.</li>
                            <li><strong>Always include a reason</strong> when overriding units consumed or deleting an entry.</li>
                            <li><strong>Record every payment in Collections the day you receive it</strong> — that is what puts it in today&apos;s Daily Ledger, even if deposited tomorrow.</li>
                            <li><strong>Every rupee out has a receipt.</strong> Upload the photo.</li>
                            <li><strong>The tenant portal is a mirror.</strong> Anything you mark paid, they see. Be accurate; don&apos;t guess.</li>
                        </ol>
                    </div>
                </section>

                <p className="text-center text-xs text-gray-500 pt-2">📈 The app records when you open it, which screens you use and key actions (like a payment saved) so the manager can see usage. No tenant details are recorded.</p>

                <p className="text-center text-xs text-gray-400 pt-2">Last updated 28 November 2026 · If a rule here disagrees with the app, the app is authoritative — please notify the manager.</p>
            </main>
        </div>
    );
}
