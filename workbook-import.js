(function () {
  "use strict";

  const L = globalThis.LedgerCore;
  const FILE_LIMIT = 12_000_000;
  const SHEET_MONTHS = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
    jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
  };

  function monthOfSheet(name) {
    const match = name.trim().toLowerCase().match(/^([a-z]+)[\s_-]*(\d{2}|\d{4})$/);
    if (!match || !Object.hasOwn(SHEET_MONTHS, match[1])) return "";
    const year = match[2].length === 2 ? "20" + match[2] : match[2];
    const month = year + "-" + String(SHEET_MONTHS[match[1]]).padStart(2, "0");
    return L.validMonth(month) ? month : "";
  }

  function elements(node, tag) {
    return Array.from(node.getElementsByTagNameNS("*", tag));
  }

  function child(node, tag) {
    return Array.from(node.children).find((element) => element.localName === tag);
  }

  function richText(node) {
    return elements(node, "t").map((part) => part.textContent).join("");
  }

  async function readXml(zip, path, required = true) {
    const item = zip.file(path);
    if (!item && !required) return null;
    if (!item) throw new Error("A required part of the workbook is missing.");
    const text = await item.async("string");
    if (text.length > 12_000_000) throw new Error("A workbook tab is too large to import.");
    const xml = new DOMParser().parseFromString(text, "application/xml");
    if (elements(xml, "parsererror").length) throw new Error("A workbook tab could not be read.");
    return xml;
  }

  function cellValue(cell, strings) {
    const type = cell.getAttribute("t") || "n";
    if (type === "inlineStr") return richText(cell);
    const raw = child(cell, "v")?.textContent;
    if (raw == null || raw === "" || type === "e") return null;
    if (type === "s") return strings[Number(raw)] ?? "";
    if (type === "b") return raw === "1";
    if (type === "n") return Number.isFinite(Number(raw)) ? Number(raw) : null;
    return raw;
  }

  function readRows(sheet, strings) {
    const rows = new Map();
    for (const cell of elements(sheet, "c")) {
      const address = (cell.getAttribute("r") || "").match(/^(C|D|E|F|G|H|J|K|P|Q|R|S|T)([1-9]\d{0,4})$/);
      if (!address) continue;
      const value = cellValue(cell, strings);
      if (value == null || value === "") continue;
      const rowNumber = Number(address[2]);
      const row = rows.get(rowNumber) || {};
      row[address[1]] = value;
      rows.set(rowNumber, row);
    }
    return rows;
  }

  function dateFromExcel(value, system1904) {
    if (typeof value !== "number") {
      if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) return L.normaliseDate(value.slice(0, 10)) || "";
      return L.normaliseDate(value) || "";
    }
    if (value <= 0 || value > 109_574) return "";
    const epoch = system1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, value < 60 ? 31 : 30);
    return L.normaliseDate(new Date(epoch + Math.floor(value) * 86_400_000).toISOString().slice(0, 10)) || "";
  }

  function storedPaise(value) {
    return typeof value === "number" || typeof value === "string" ? L.toPaise(value) : null;
  }

  function cardForBill(description, accounts) {
    const keys = [L.nameKey(description), L.nameKey(description).replace(/\s+(?:last\s+)?bill$/, "")];
    return accounts.find((account) => account.type === "card" && keys.includes(L.nameKey(account.name)))?.name || "";
  }

  function sourceEntry(kind, section, sheet, month, row, fields) {
    return L.makeEntry({
      id: ["workbook", month, section, row].join(":"),
      kind, month, source: { sheet, row }, ...fields
    }, { allowUnassigned: true });
  }

  async function parse(buffer) {
    if (!buffer.byteLength || buffer.byteLength > FILE_LIMIT) throw new Error("Choose an Excel workbook under 12 MB.");
    if (!globalThis.JSZip) throw new Error("The workbook reader is missing. Keep the vendor folder with the site.");
    let zip;
    try {
      zip = await globalThis.JSZip.loadAsync(buffer);
    } catch {
      throw new Error("This file is not a readable .xlsx workbook.");
    }
    const workbook = await readXml(zip, "xl/workbook.xml");
    const relationships = await readXml(zip, "xl/_rels/workbook.xml.rels");
    const stringsXml = await readXml(zip, "xl/sharedStrings.xml", false);
    const strings = stringsXml ? elements(stringsXml, "si").map(richText) : [];
    const sheetPaths = new Map();
    for (const rel of elements(relationships, "Relationship")) {
      if (!rel.getAttribute("Type")?.endsWith("/worksheet") || rel.getAttribute("TargetMode") === "External") continue;
      const target = rel.getAttribute("Target");
      if (!target) continue;
      const path = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
      sheetPaths.set(rel.getAttribute("Id"), path);
    }

    const system1904 = /^(1|true)$/.test(elements(workbook, "workbookPr")[0]?.getAttribute("date1904"));
    const grids = [];
    for (const sheet of elements(workbook, "sheet")) {
      const name = sheet.getAttribute("name") || "";
      if (!monthOfSheet(name)) continue;
      const relId = sheet.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") || sheet.getAttribute("r:id");
      grids.push({name, rows:readRows(await readXml(zip, sheetPaths.get(relId)), strings)});
    }
    return fromGrids(grids, system1904);
  }

  function fromGrids(grids, system1904 = false) {
    const data = { accounts: [], entries: [], months: [], skippedTabs: [], issues: { incomplete:0, noAmount: 0, missingTitle: 0, offMonth: 0, unmatchedCard: 0, unassigned: 0 } };
    const sheets = [];
    for (const {name, rows} of grids) {
      const month = monthOfSheet(name);
      if (!month) continue;
      if (L.nameKey(rows.get(4)?.C) !== "income" || L.nameKey(rows.get(19)?.C) !== "date" ||
          L.nameKey(rows.get(19)?.E) !== "amount" || L.nameKey(rows.get(19)?.H) !== "paid") { data.skippedTabs.push(name); continue; }
      if (data.months.includes(month)) throw new Error("The workbook has two tabs for " + L.monthLabel(month) + ".");
      data.months.push(month);
      sheets.push({ name, month, rows });

      for (let row = 6; row <= 14; row += 1) {
        const cells = rows.get(row) || {};
        if (!L.clean(cells.J)) continue;
        const account = L.ensureAccount(data.accounts, L.clean(cells.J), "bank");
        account.snapshots.push({ month, opening: storedPaise(cells.K), limit: null });
      }
      for (let row = 20; row <= 30; row += 1) {
        const cells = rows.get(row) || {};
        if (!L.clean(cells.J)) continue;
        const account = L.ensureAccount(data.accounts, L.clean(cells.J), "card");
        const limit = storedPaise(cells.K);
        account.snapshots.push({ month, opening: storedPaise(cells.P), limit: limit > 0 ? limit : null });
      }
    }

    if (!sheets.length) throw new Error("No matching monthly tabs were found. Choose your expense workbook or paste rows using Add in bulk.");

    for (const { name, month, rows } of sheets) {
      for (const [row, cells] of rows) {
        if (row >= 6 && row <= 15) {
          const amount = storedPaise(cells.F);
          if (amount && !L.clean(cells.C)) data.issues.incomplete++;
          if (amount && L.clean(cells.C)) {
            data.entries.push(sourceEntry("income", "income", name, month, row, {
              description: cells.C, account: cells.D, category: cells.E, amountPaise: amount, paid: true
            }));
          }
        }
        if (row >= 7 && row <= 13) {
          const amount = storedPaise(cells.T);
          if (amount > 0 && (!L.clean(cells.R) || !L.clean(cells.S))) data.issues.incomplete++;
          if (amount > 0 && L.clean(cells.R) && L.clean(cells.S)) {
            data.entries.push(sourceEntry("transfer", "transfer", name, month, row, {
              description: L.clean(cells.P) || "Account transfer", account: cells.R, toAccount: cells.S,
              date: dateFromExcel(cells.Q, system1904), amountPaise: amount, paid: true
            }));
          }
        }
        if (row < 20) continue;
        const title = L.clean(cells.D);
        if (/^(?:grand\s+)?total$/i.test(title)) continue;
        const amount = storedPaise(cells.E);
        if (!amount) {
          if (title) data.issues.noAmount += 1;
          continue;
        }
        if (!title) data.issues.missingTitle += 1;
        if (!L.clean(cells.F)) data.issues.unassigned += 1;
        const date = dateFromExcel(cells.C, system1904);
        if (date && date.slice(0, 7) !== month) data.issues.offMonth += 1;
        const isBill = L.nameKey(cells.G) === "credit card bill" && amount > 0;
        const toAccount = isBill ? cardForBill(title, data.accounts) : "";
        if (isBill && !toAccount) data.issues.unmatchedCard += 1;
        data.entries.push(sourceEntry(isBill ? "card-payment" : "expense", "expense", name, month, row, {
          description: title || "Unnamed expense (row " + row + ")", amountPaise: amount, date,
          account: cells.F, toAccount, category: cells.G, paid: L.parseStatus(cells.H) === true
        }));
      }
    }
    data.months.sort();
    return data;
  }

  globalThis.WorkbookImport = { parse, fromGrids, monthOfSheet, dateFromExcel };
})();
