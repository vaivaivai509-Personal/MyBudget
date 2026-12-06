(function () {
  "use strict";

  const KINDS = ["expense", "income", "transfer", "card-payment", "receivable", "collection"];
  const ACCOUNT_TYPES = ["bank", "card", "cash", "other"];
  const CATEGORIES = [
    "Groceries", "Household", "Dining", "Transport", "Bills & utilities",
    "EMI", "Health", "Shopping", "Entertainment", "Other"
  ];
  const INCOME_CATEGORIES = ["Salary", "Bank interest", "Reimbursement", "Other income"];
  const KIND_LABELS = {
    expense: "Expense", income: "Income", transfer: "Transfer", "card-payment": "Card repayment", receivable: "Amount owed", collection: "Collection"
  };
  const CSV_COLUMNS = [
    ["month", "Reporting month"], ["date", "Date"], ["kind", "Type"], ["description", "Description"],
    ["amount", "Amount"], ["account", "Bank / Card"], ["toAccount", "To account"],
    ["category", "Category"], ["paid", "Status"], ["note", "Notes"], ["person","Person"],
    ["owed","Their share (INR)"], ["monthly","Monthly template"], ["id","Transaction ID"],
    ["repeatOf","Repeat source"], ["claimId","Claim ID"], ["billId","Bill ID"]
  ];
  const INPUT_LIMIT = 100_000_000_000;
  const MAX_ENTRIES = 20_000;
  const moneyFormatter = new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2
  });
  const monthFormatter = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  const shortMonthFormatter = new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" });
  const dateFormatter = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  function emptyData() {
    return { version: 1, revision: 0, entries: [], accounts: [], categories: [], people: [], bills: [] };
  }

  function clean(value) {
    return String(value ?? "").trim();
  }

  function nameKey(value) {
    return clean(value).replace(/\s+/g, " ").toLocaleLowerCase("en-IN");
  }

  function validMonth(value) {
    return /^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(value);
  }

  function isoDate(date = new Date()) {
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
  }

  function normaliseDate(value) {
    const text = clean(value);
    if (!text) return "";
    const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    const indian = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
    if (!iso && !indian) return null;
    const [year, month, day] = iso ? iso.slice(1) : [indian[3], indian[2], indian[1]];
    const y = year.length === 2 ? 2000 + Number(year) : Number(year);
    const m = Number(month);
    const d = Number(day);
    const utc = new Date(Date.UTC(y, m - 1, d));
    if (y < 1900 || y > 2199 || utc.getUTCFullYear() !== y || utc.getUTCMonth() + 1 !== m || utc.getUTCDate() !== d) return null;
    return utc.toISOString().slice(0, 10);
  }

  function addMonths(month, offset) {
    const [year, number] = month.split("-").map(Number);
    const result = new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7);
    return validMonth(result) ? result : month;
  }

  function monthLabel(month, short = false) {
    if (!validMonth(month)) return "All months";
    return (short ? shortMonthFormatter : monthFormatter).format(new Date(month + "-01T00:00:00Z"));
  }

  function dateLabel(date) {
    return date ? dateFormatter.format(new Date(date + "T00:00:00Z")) : "—";
  }

  function toPaise(value) {
    if (typeof value === "number") {
      if (!Number.isFinite(value)) return null;
      const rounded = Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100);
      return Math.abs(rounded) <= INPUT_LIMIT ? rounded || 0 : null;
    }
    let text = clean(value).replace(/^(?:₹|INR\s*|Rs\.?\s*)/i, "").trim();
    if (/^\(.*\)$/.test(text)) text = "-" + text.slice(1, -1).trim();
    if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{2,3})*,\d{3}|\d+)(?:\.\d{1,2})?|\.\d{1,2})$/.test(text)) return null;
    return toPaise(Number(text.replaceAll(",", "")));
  }

  function money(paise) {
    return moneyFormatter.format(paise / 100);
  }

  function amountInput(paise) {
    return paise == null ? "" : (paise / 100).toFixed(2).replace(/\.00$/, "");
  }

  function id() {
    return globalThis.crypto?.randomUUID?.() || "tx-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }

  function isTransfer(kind) {
    return kind === "transfer" || kind === "card-payment";
  }

  function validPaise(value) {
    return Number.isSafeInteger(value) && Math.abs(value) <= INPUT_LIMIT;
  }

  function makeEntry(fields, { allowUnassigned = false } = {}) {
    if (fields.id && (typeof fields.id !== "string" || fields.id.length > 150)) throw new Error("Invalid transaction ID.");
    const kind = fields.kind || "expense";
    const month = clean(fields.month);
    const date = normaliseDate(fields.date);
    const description = clean(fields.description);
    const amount = fields.amountPaise ?? toPaise(fields.amount);
    const category = clean(fields.category);
    const account = clean(fields.account);
    const toAccount = isTransfer(kind) ? clean(fields.toAccount) : "";
    const note = clean(fields.note);
    if (!KINDS.includes(kind)) throw new Error("Choose a valid transaction type.");
    if (!validMonth(month)) throw new Error("Choose a reporting month.");
    if (date === null) throw new Error("Use a valid date in DD/MM/YYYY or YYYY-MM-DD format.");
    if (!description || description.length > 180) throw new Error("Enter a description of 1–180 characters.");
    if (!validPaise(amount) || !amount || (isTransfer(kind) && amount < 0)) {
      throw new Error(isTransfer(kind) ? "Enter an amount greater than zero." : "Enter a non-zero amount with up to two decimal places.");
    }
    if (category.length > 80 || account.length > 80 || toAccount.length > 80) throw new Error("Use 80 characters or fewer for each category or account.");
    if (note.length > 500) throw new Error("Use 500 characters or fewer for notes.");
    if (isTransfer(kind) && !allowUnassigned && (!account || !toAccount)) throw new Error("Enter both accounts.");
    if (isTransfer(kind) && account && nameKey(account) === nameKey(toAccount)) throw new Error("Choose two different accounts.");
    const person = clean(fields.person);
    const owed = fields.owedPaise ?? (fields.owed == null || fields.owed === "" ? 0 : toPaise(fields.owed));
    if (person.length > 80) throw new Error("Use up to 80 characters for a person’s name.");
    if (!validPaise(owed) || owed < 0 || (owed && (!person || kind !== "expense" || owed > amount))) throw new Error("The share owed must be positive, within the expense, and assigned to a person.");
    if (person && kind === "expense" && !owed) throw new Error("Enter the amount this person owes.");
    if (["receivable", "collection"].includes(kind) && (!person || amount <= 0)) throw new Error("Choose a person and enter a positive amount.");
    if (kind === "collection" && (!account || !fields.claimId)) throw new Error("Choose an amount owed and a deposit account.");
    for (const key of ["claimId", "billId", "repeatOf"]) {
      if (fields[key] && (typeof fields[key] !== "string" || fields[key].length > 150)) throw new Error("Invalid linked record.");
    }
    return {
      id: fields.id || id(), kind, month, date, description, amount, category, account, toAccount,
      paid: ["income", "collection", "receivable"].includes(kind) || fields.paid !== false, note,
      ...(person ? { person } : {}), ...(owed ? { owed } : {}),
      ...(fields.monthly ? { monthly: true } : {}), ...(fields.repeatOf ? {repeatOf: fields.repeatOf} : {}),
      ...(fields.claimId ? {claimId: fields.claimId} : {}), ...(fields.billId ? {billId: fields.billId} : {}),
      ...(fields.source ? { source: fields.source } : {})
    };
  }

  function guessAccountType(name) {
    const key = nameKey(name);
    if (key === "cash") return "cash";
    if (/(?:\bcard\b|\bcc\b|\bpay later\b)/i.test(key)) return "card";
    return "bank";
  }

  function accountFor(accounts, name) {
    return accounts.find((account) => nameKey(account.name) === nameKey(name));
  }

  function ensureAccount(accounts, name, type) {
    if (!name) return null;
    const existing = accountFor(accounts, name);
    if (existing) return existing;
    const account = { name, type: type || guessAccountType(name), snapshots: [] };
    accounts.push(account);
    return account;
  }

  function saveEntries(data, entries) {
    const positions = new Map(data.entries.map((entry, index) => [entry.id, index]));
    const newIds = new Set(entries.filter((entry) => !positions.has(entry.id)).map((entry) => entry.id));
    if (data.entries.length + newIds.size > MAX_ENTRIES) {
      throw new Error("This ledger has reached its entry limit. Export a backup before starting a new ledger.");
    }
    for (let entry of entries) {
      const account = ensureAccount(data.accounts, entry.account);
      const target = ensureAccount(data.accounts, entry.toAccount, entry.kind === "card-payment" ? "card" : undefined);
      if (entry.kind === "card-payment" && target && target.type !== "card") throw new Error("Select a credit card for the repayment.");
      if (entry.kind === "card-payment" && account?.type === "card") throw new Error("Select a bank or cash account to pay the card.");
      if (entry.person) {
        const existing = data.people.find((item) => nameKey(item.name) === nameKey(entry.person));
        if (!existing) data.people.push({name:entry.person});
        else entry = { ...entry, person:existing.name };
      }
      const saved = { ...entry, account: account?.name || "", toAccount: target?.name || "" };
      const index = positions.get(saved.id);
      if (index === undefined) {
        positions.set(saved.id, data.entries.length);
        data.entries.push(saved);
      } else {
        data.entries[index] = saved;
      }
    }
  }

  function mergeWorkbook(data, bundle) {
    const existing = new Set(data.entries.map((entry) => entry.id));
    for (const incoming of bundle.accounts) {
      const account = ensureAccount(data.accounts, incoming.name, incoming.type);
      if (account.type !== incoming.type) {
        throw new Error("The account “" + incoming.name + "” has a different type in your ledger. Review its name and type in Accounts before importing.");
      }
      for (const snapshot of incoming.snapshots) {
        if (!account.snapshots.some((item) => item.month === snapshot.month)) account.snapshots.push(snapshot);
      }
      account.snapshots.sort((a, b) => a.month.localeCompare(b.month));
    }
    const fresh = bundle.entries.filter((entry) => !existing.has(entry.id));
    saveEntries(data, fresh);
    return fresh.length;
  }

  function validateBackup(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.entries) || !Array.isArray(data.accounts) || data.entries.length > MAX_ENTRIES || data.accounts.length > 2000) {
      throw new Error("Choose a Rupee Ledger JSON backup.");
    }
    const ids = new Set();
    const names = new Set();
    const accounts = data.accounts.map((account) => {
      const name = clean(account?.name);
      if (!name || name.length > 80 || names.has(nameKey(name)) || !ACCOUNT_TYPES.includes(account.type) || !Array.isArray(account.snapshots)) {
        throw new Error("The backup contains an invalid or duplicate account.");
      }
      names.add(nameKey(name));
      const months = new Set();
      const snapshots = account.snapshots.map((snapshot) => {
        if (!snapshot || !validMonth(snapshot.month) || months.has(snapshot.month) ||
            (snapshot.opening !== null && !validPaise(snapshot.opening)) ||
            (snapshot.limit !== null && (!validPaise(snapshot.limit) || snapshot.limit <= 0))) {
          throw new Error("The backup contains an invalid account balance.");
        }
        months.add(snapshot.month);
        return { month: snapshot.month, opening: snapshot.opening, limit: snapshot.limit };
      });
      return { name, type: account.type, snapshots };
    });
    const entries = data.entries.map((entry) => {
      if (!entry || typeof entry.id !== "string" || !entry.id || entry.id.length > 150 || ids.has(entry.id) ||
          !validPaise(entry.amount) || typeof entry.paid !== "boolean" || !KINDS.includes(entry.kind)) {
        throw new Error("The backup contains an invalid or duplicate transaction.");
      }
      ids.add(entry.id);
      const source = entry.source && typeof entry.source.sheet === "string" && Number.isSafeInteger(entry.source.row)
        ? { sheet: entry.source.sheet.slice(0, 31), row: entry.source.row } : undefined;
      return makeEntry({ ...entry, amountPaise: entry.amount, owedPaise: entry.owed ?? 0, source }, { allowUnassigned: true });
    });
    const result = { ...emptyData(), entries, accounts };
    for (const key of ["categories", "people", "bills"]) {
      if (data[key] !== undefined && !Array.isArray(data[key])) throw new Error("Invalid " + key + " list.");
      result[key] = (data[key] || []).map((item) => {
        if (!item || typeof item !== "object") throw new Error("Invalid " + key + " record.");
        if (key === "bills") {
          if (typeof item.id !== "string" || !item.id || item.id.length > 150 || !validPaise(item.amount) || item.amount <= 0 ||
              !normaliseDate(item.generated) || !normaliseDate(item.due) || item.due < item.generated ||
              accountFor(accounts, item.card)?.type !== "card") throw new Error("Check the card, amount and dates on each bill.");
          return {id:item.id, card:item.card, amount:item.amount, generated:item.generated, due:item.due};
        }
        const name = clean(item.name);
        if (!name || name.length > 80) throw new Error("Enter a name of 1–80 characters.");
        if (key === "people") return {name};
        if (!["income", "expense"].includes(item.kind) || typeof item.active !== "boolean") throw new Error("Invalid category.");
        return {name, kind:item.kind, active:item.active};
      });
      const keys = result[key].map((item) => item.id || (item.kind || "") + "|" + nameKey(item.name));
      if (new Set(keys).size !== keys.length) throw new Error("Duplicate record in " + key + ".");
    }
    validateLinks(result);
    return result;
  }

  function claimAmount(entry) {
    return entry.kind === "receivable" ? entry.amount : entry.kind === "expense" ? entry.owed || 0 : 0;
  }

  function validateLinks(data) {
    const entries = new Map(data.entries.map(e => [e.id, e]));
    const bills = new Map(data.bills.map(b => [b.id, b]));
    const collected = new Map(), paid = new Map(), occurrences = new Set();
    for (const e of data.entries) {
      if (e.claimId || e.kind === "collection") {
        const claim = entries.get(e.claimId);
        const total = (collected.get(e.claimId) || 0) + e.amount;
        if (e.kind !== "collection" || !claim || !claimAmount(claim) || nameKey(claim.person) !== nameKey(e.person) || total > claimAmount(claim))
          throw new Error("Check the linked collections. Their total must fit the original amount owed by this person.");
        collected.set(e.claimId, total);
      }
      if (e.billId) {
        const bill = bills.get(e.billId);
        const total = (paid.get(e.billId) || 0) + (e.paid ? e.amount : 0);
        if (e.kind !== "card-payment" || !bill || nameKey(e.toAccount) !== nameKey(bill.card) || total > bill.amount || (e.date && e.date < bill.generated))
          throw new Error("Check the repayment date, credit card and amount against the statement.");
        paid.set(e.billId, total);
      }
      if (e.monthly || e.repeatOf) {
        if (e.billId || e.claimId || ["collection", "receivable"].includes(e.kind)) throw new Error("Linked payments and claims cannot repeat.");
        const occurrence = (e.repeatOf || e.id) + "/" + e.month;
        if (occurrences.has(occurrence)) throw new Error("This repeating transaction is already posted in that month.");
        occurrences.add(occurrence);
      }
    }
  }

  function totals(entries) {
    const sum = { income: 0, spending: 0, paid: 0, pending: 0, expenseCount: 0, incomeCount: 0, paidCount: 0, pendingCount: 0 };
    for (const entry of entries) {
      if (entry.kind === "income") {
        sum.income += entry.amount;
        sum.incomeCount += 1;
      } else if (entry.kind === "expense") {
        sum.spending += entry.amount;
        sum.expenseCount += 1;
        if (entry.paid) {
          sum.paid += entry.amount;
          sum.paidCount += 1;
        } else {
          sum.pending += entry.amount;
          sum.pendingCount += 1;
        }
      }
    }
    return { ...sum, net: sum.income - sum.spending };
  }

  function accountFigures(account, entries, month) {
    const key = nameKey(account.name);
    const snapshots = account.snapshots.filter((item) => item.month <= month).sort((a, b) => b.month.localeCompare(a.month));
    const startingPoint = snapshots.find((item) => item.opening != null);
    const limit = snapshots.find((item) => item.limit != null)?.limit ?? null;
    let carried = 0;
    let incoming = 0;
    let outgoing = 0;
    for (const entry of entries) {
      if (!entry.paid || entry.month > month || (startingPoint && entry.month < startingPoint.month)) continue;
      const from = nameKey(entry.account) === key;
      const to = nameKey(entry.toAccount) === key;
      let received = 0;
      let sent = 0;
      if (from && ["income", "collection"].includes(entry.kind)) received = entry.amount;
      if (from && !["income", "collection", "receivable"].includes(entry.kind)) sent = entry.amount;
      if (to && isTransfer(entry.kind)) received = entry.amount;
      if (entry.month === month) {
        incoming += received;
        outgoing += sent;
      } else {
        carried += received - sent;
      }
    }
    const direction = account.type === "card" ? -1 : 1;
    const opening = startingPoint ? startingPoint.opening + carried * direction : null;
    const change = (incoming - outgoing) * direction;
    const closing = opening == null ? null : opening + change;
    return { opening, incoming, outgoing, change, closing, limit, available: limit == null || closing == null ? null : limit - closing };
  }

  const ALIASES = {
    month: ["month", "reporting month", "period"], date: ["date", "transaction date"],
    kind: ["type", "kind", "transaction type"],
    description: ["description", "particular", "particulars", "expense", "name"],
    amount: ["amount", "amount inr", "amount (inr)", "amount (₹)"],
    account: ["account", "bank or cc", "bank / card", "bank/card", "bank", "payment account"],
    toAccount: ["to account", "target account", "target bank"],
    category: ["category", "categories"], paid: ["paid", "status"], note: ["note", "notes"],
    person:["person","person name"], owed:["their share (inr)","owed","share"],
    monthly:["monthly template","repeat monthly"], id:["transaction id"], repeatOf:["repeat source"],
    claimId:["claim id"], billId:["bill id"]
  };

  function parseDelimited(text) {
    const source = text.replace(/^\uFEFF/, "");
    const firstLine = source.trimStart().split(/\r?\n/, 1)[0];
    const delimiter = /\t/.test(firstLine.replace(/"(?:[^"]|"")*"/g, "")) ? "\t" : ",";
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      if (quoted) {
        if (char !== '"') {
          field += char;
        } else if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else if (char === '"' && !field) {
        quoted = true;
      } else if (char === delimiter) {
        row.push(field);
        field = "";
      } else if (char === "\r" || char === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
        if (char === "\r" && source[index + 1] === "\n") index += 1;
      } else {
        field += char;
      }
    }
    if (quoted) throw new Error("A quoted cell is missing its closing quote.");
    if (row.length || field) rows.push([...row, field]);
    return rows.filter((cells) => cells.some((cell) => clean(cell)));
  }

  function parseStatus(value) {
    const key = nameKey(value);
    if (["", "paid", "true", "yes", "1", "posted", "completed", "✓", "☑"].includes(key)) return true;
    if (["pending", "false", "no", "0", "unpaid", "☐"].includes(key)) return false;
    return null;
  }

  function parseKind(value) {
    const key = nameKey(value);
    if (!key) return "expense";
    return KINDS.find((kind) => key === kind || key === nameKey(KIND_LABELS[kind])) || key;
  }

  function bulkRows(text) {
    if (text.length > 2_000_000) throw new Error("This paste is too large. Use smaller batches.");
    const records = parseDelimited(text);
    if (!records.length) throw new Error("Paste at least one expense row.");
    const headers = records[0].map((cell) => Object.keys(ALIASES).find((key) => ALIASES[key].includes(nameKey(cell))));
    const hasHeader = headers.includes("description") && headers.includes("amount");
    const columns = hasHeader ? headers : records.every((record) => record.length <= 2)
      ? ["description", "amount"] : ["date", "description", "amount", "account", "category", "paid"];
    const body = hasHeader ? records.slice(1) : records;
    if (!body.length) throw new Error("Add at least one transaction below the header.");
    if (body.length > 1000) throw new Error("Use batches of up to 1,000 rows.");
    return body.map((record, index) => {
      if (!hasHeader && record.length > columns.length) throw new Error("Row " + (index + 1) + " has extra columns. Put amounts containing commas in quotes.");
      const fields = {};
      columns.forEach((key, position) => {
        if (!key) return;
        const cell = clean(record[position]);
        fields[key] = ["description", "account", "toAccount", "category", "note","person","id","repeatOf","claimId","billId"].includes(key)
          ? cell.replace(/^'(?=\s*[=+\-@])/, "") : cell;
      });
      if (fields.monthly) {
        const monthly = parseStatus(fields.monthly);
        if (monthly === null) throw new Error("Use TRUE or FALSE for Monthly template.");
        fields.monthly = monthly;
      }
      fields.kind = parseKind(fields.kind);
      return fields;
    });
  }

  function exportCSV(entries) {
    function csvCell(value, textField = false) {
      let text = String(value ?? "");
      if (textField && /^\s*[=+\-@]/.test(text)) text = "'" + text;
      return '"' + text.replaceAll('"', '""') + '"';
    }
    const header = CSV_COLUMNS.map(([, label]) => csvCell(label)).join(",");
    const lines = entries.map((entry) => CSV_COLUMNS.map(([key]) => {
      if (key === "amount") return csvCell(amountInput(entry.amount));
      if (key === "monthly") return csvCell(entry.monthly ? "TRUE" : "FALSE");
      if (key === "owed") return csvCell(amountInput(entry.owed));
      if (key === "paid") return csvCell(entry.paid ? "Paid" : "Pending");
      return csvCell(entry[key], ["description", "account", "toAccount", "category", "note","person","id","repeatOf","claimId","billId"].includes(key));
    }).join(","));
    return "\uFEFF" + [header, ...lines].join("\r\n");
  }

  globalThis.LedgerCore = {
    KINDS, KIND_LABELS, ACCOUNT_TYPES, CATEGORIES, INCOME_CATEGORIES, emptyData, clean, nameKey, validMonth,
    isoDate, normaliseDate, addMonths, monthLabel, dateLabel, toPaise, money, amountInput, isTransfer,
    makeEntry, guessAccountType, accountFor, ensureAccount, saveEntries, mergeWorkbook, validateBackup,
    id, claimAmount, validateLinks, totals, accountFigures, bulkRows, parseStatus, exportCSV
  };
})();
