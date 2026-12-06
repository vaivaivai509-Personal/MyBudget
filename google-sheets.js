/* Private, browser-to-Google Sheets storage. All amounts in the ledger are integer paise. */
(() => {
  "use strict";
  const L = globalThis.LedgerCore;
  const endpoint = "https://sheets.googleapis.com/v4/spreadsheets";
  const scope = "https://www.googleapis.com/auth/spreadsheets";
  const marker = "RL Revision";
  const keys = ["entries", "accounts", "bills", "people", "categories"];
  const tabs = {
    entries: ["RL Transactions", ["ID","Reporting month","Date","Type","Description","Amount (INR)","Account","To account","Category","Paid","Notes","Person","Owed (INR)","Monthly template","Repeat source","Claim ID","Bill ID","Import sheet","Import row"]],
    accounts: ["RL Accounts", ["Name","Account type","Monthly openings and limits (JSON, paise)"]],
    bills: ["RL Bills", ["Bill ID","Card","Bill amount (INR)","Generated","Due"]],
    people: ["RL People", ["Name"]],
    categories: ["RL Categories", ["Name","Type","Active"]]
  };
  let accessToken = "", expires = 0, sdkPromise;
  function authorized() { return Boolean(accessToken) && Date.now() < expires; }
  function loadSDK() {
    if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
    if (!sdkPromise) sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.onload = resolve;
      script.onerror = () => { sdkPromise = null; script.remove(); reject(new Error("Google sign-in could not load. Check your connection and try again.")); };
      document.head.append(script);
    });
    return sdkPromise;
  }
  function signIn(clientId) {
    if (!globalThis.google?.accounts?.oauth2) throw new Error("Google sign-in is still loading. Try again in a moment.");
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error("Enter your Google Web application client ID.");
    return new Promise((resolve, reject) => {
      google.accounts.oauth2.initTokenClient({client_id:clientId, scope,
        callback: response => {
          if (!response.access_token || !google.accounts.oauth2.hasGrantedAllScopes(response, scope)) {
            reject(new Error(response.error_description || "Allow access to Google Sheets to connect the ledger.")); return;
          }
          accessToken = response.access_token;
          expires = Date.now() + (Number(response.expires_in) - 45) * 1000;
          resolve();
        },
        error_callback: () => reject(new Error("Google sign-in closed. Allow pop-ups and try again."))
      }).requestAccessToken({prompt:""});
    });
  }
  async function api(path, body) {
    if (!authorized()) throw new Error("Sign in to Google to sync.");
    const res = await fetch(endpoint + path, {method:body ? "POST" : "GET", cache:"no-store",
      headers:{Authorization:"Bearer " + accessToken, ...(body ? {"Content-Type":"application/json"} : {})},
      ...(body ? {body:JSON.stringify(body)} : {}), signal:AbortSignal.timeout(60000)});
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) { accessToken = ""; throw new Error("Google sign-in expired. Reconnect to send pending changes."); }
      throw new Error(data.error?.message || "Google Sheets returned HTTP " + res.status + ".");
    }
    return data;
  }
  function sheetId(value) {
    const id = value.trim().match(/^(?:https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/)?([\w-]{12,})(?:\/[^\s]*|[?#][^\s]*)?$/)?.[1];
    if (!id) throw new Error("Paste a Google Sheets URL or spreadsheet ID.");
    return id;
  }
  function rowKey(key, r) {
    if (key === "entries" || key === "bills") return r.id;
    return (key === "categories" ? r.kind + "/" : "") + L.nameKey(r.name);
  }
  function encode(key, r) {
    switch (key) {
      case "entries": return [r.id,r.month,r.date,r.kind,r.description,r.amount/100,r.account,r.toAccount,r.category,r.paid,r.note,r.person || "",(r.owed || 0)/100,!!r.monthly,r.repeatOf || "",r.claimId || "",r.billId || "",r.source?.sheet || "",r.source?.row ?? ""];
      case "accounts": return [r.name,r.type,JSON.stringify(r.snapshots)];
      case "bills": return [r.id,r.card,r.amount/100,r.generated,r.due];
      case "people": return [r.name];
      case "categories": return [r.name,r.kind,r.active];
    }
  }
  function same(key, a, b) { return !a || !b ? a === b : JSON.stringify(encode(key,a)) === JSON.stringify(encode(key,b)); }
  function decode(key, r) {
    switch (key) {
      case "entries": return L.makeEntry({id:r[0],month:r[1],date:r[2],kind:r[3],description:r[4],amount:r[5],account:r[6],toAccount:r[7],category:r[8],paid:bool(r[9]),note:r[10],person:r[11],owed:r[12] || 0,monthly:bool(r[13]),repeatOf:r[14],claimId:r[15],billId:r[16],source:r[17] ? {sheet:r[17],row:Number(r[18])} : undefined},{allowUnassigned:true});
      case "accounts": return {name:r[0], type:r[1], snapshots:JSON.parse(r[2])};
      case "bills": return {id:r[0],card:r[1],amount:L.toPaise(r[2]),generated:r[3],due:r[4]};
      case "people": return {name:r[0]};
      case "categories": return {name:r[0],kind:r[1],active:bool(r[2])};
    }
  }
  function bool(v) {
    if (v === true || v === "TRUE") return true;
    if (v === false || v === "FALSE" || v === "" || v == null) return false;
    throw new Error("Check the TRUE/FALSE cells in the ledger tabs.");
  }
  function index(key, rows) { return new Map(rows.map(r => [rowKey(key,r),r])); }
  // Keep the original value for each outstanding local change, including a deletion.
  function track(before, after, pending = []) {
    const changes = new Map(pending.map(c => [JSON.stringify([c.key,c.id]),c]));
    for (const key of keys) {
      const old = index(key,before[key]), next = index(key,after[key]);
      for (const id of new Set([...old.keys(),...next.keys()])) {
        const a = old.get(id) || null, b = next.get(id) || null;
        if (same(key,a,b)) continue;
        const tag = JSON.stringify([key,id]);
        const change = changes.get(tag) || {key,id,base:a};
        // A prior request may have succeeded just before the network failed.
        // Retain even a change reverted to its base until the sheet acknowledges it.
        changes.set(tag,change);
      }
    }
    return [...changes.values()];
  }
  function merge(remote, local, changes, choices = {}) {
    const data = L.emptyData(), conflicts = [];
    for (const key of keys) {
      const out = index(key,remote[key]), desired = index(key,local[key]);
      for (const change of changes.filter(c => c.key === key)) {
        const {id,base} = change, theirs = out.get(id) || null, mine = desired.get(id) || null;
        if (same(key,theirs,mine)) continue;
        if (!same(key,theirs,base)) {
          const tag = JSON.stringify([key,id]);
          const choice = choices[tag];
          if (!choice || !same(key,choice.remote,theirs)) { conflicts.push({key,id,tag,mine,theirs}); continue; }
          if (choice.use === "sheet") continue;
        }
        if (mine) out.set(id,mine); else out.delete(id);
      }
      data[key] = [...out.values()];
    }
    return {data:conflicts.length ? data : L.validateBackup(data), conflicts};
  }
  function val(value) {
    if (value === "" || value == null) return {};
    const type = typeof value === "number" ? "numberValue" : typeof value === "boolean" ? "boolValue" : "stringValue";
    return {userEnteredValue:{[type]:value}};
  }
  function gridRow(values) { return {values:values.map(val)}; }
  function uniqueId(used) {
    let value;
    do { value = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff; } while (!value || used.has(value));
    used.add(value); return value;
  }
  async function metadata(id) {
    return api("/" + id + "?fields=spreadsheetId,properties(title),sheets(properties(sheetId,title,gridProperties))");
  }
  async function values(id, ranges) {
    const params = new URLSearchParams({valueRenderOption:"UNFORMATTED_VALUE",dateTimeRenderOption:"SERIAL_NUMBER"});
    for (const range of ranges) params.append("ranges",range);
    return (await api("/" + id + "/values:batchGet?" + params)).valueRanges.map(r => r.values || []);
  }
  function quote(title) { return "'" + title.replaceAll("'","''") + "'"; }
  function book(meta) {
    const titles = new Map(meta.sheets.map(s => [s.properties.title,s.properties]));
    return {id:meta.spreadsheetId,title:meta.properties.title,titles,revision:titles.get(marker)?.sheetId};
  }
  async function read(id, meta) {
    const info = book(meta || await metadata(id));
    if (info.revision == null) throw new Error("This sheet has no Rupee Ledger database.");
    if (keys.some(k => !info.titles.has(tabs[k][0]))) throw new Error("A required RL tab is missing. Restore the tab before syncing.");
    const matrices = await values(id,[quote(marker)+"!A1:B1",...keys.map(k=>quote(tabs[k][0]))]);
    const stamp = matrices.shift()[0] || [];
    if (stamp[0] !== "Rupee Ledger v2" || stamp[1] !== info.revision) throw new Error("The sheet changed while loading or its revision is invalid. Retry sync.");
    const data = L.emptyData(), positions = {};
    keys.forEach((key,i) => {
      const [headers,...rows] = matrices[i];
      if (JSON.stringify(headers) !== JSON.stringify(tabs[key][1])) throw new Error("Check the column headers in " + tabs[key][0] + ".");
      positions[key] = new Map();
      rows.forEach((r,n) => {
        if (!r.some(v=>v !== "" && v != null)) return;
        if (!r[0]) throw new Error("A record ID or name is missing from " + tabs[key][0] + " row " + (n+2) + ".");
        const item = decode(key,r);
        positions[key].set(rowKey(key,item),n+1);
        data[key].push(item);
      });
    });
    return {...info,data:L.validateBackup(data),positions};
  }
  function props(title,id,rows,cols) { return {sheetId:id,title,gridProperties:{rowCount:Math.max(100,rows),columnCount:cols,frozenRowCount:1}}; }
  function revisionProps(id) { return {sheetId:id,title:marker,hidden:true,gridProperties:{rowCount:1,columnCount:2}}; }
  function put(id,start,rows) {
    return {updateCells:{start:{sheetId:id,rowIndex:start,columnIndex:0},rows:rows.map(gridRow),fields:"userEnteredValue"}};
  }
  function stampRow(id) { return ["Rupee Ledger v2",id]; }
  function headerStyle(id) {
    return {repeatCell:{range:{sheetId:id,startRowIndex:0,endRowIndex:1},cell:{userEnteredFormat:{backgroundColor:{red:.13,green:.23,blue:.53},textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}}}},fields:"userEnteredFormat"}};
  }
  async function install(id, title, data, meta) {
    const used = new Set((meta?.sheets || []).map(s=>s.properties.sheetId));
    const sheets = [], requests = [], rev = uniqueId(used);
    for (const key of keys) {
      const [name,columns] = tabs[key];
      const rows = [columns,...data[key].map(r=>encode(key,r))], tabId = uniqueId(used);
      const properties = props(name,tabId,rows.length,columns.length);
      sheets.push({properties,data:[{rowData:rows.map(gridRow)}]});
      requests.push({addSheet:{properties}},put(tabId,0,rows),headerStyle(tabId));
    }
    const properties = revisionProps(rev);
    if (id) {
      requests.push({addSheet:{properties}},put(rev,0,[stampRow(rev)]));
      await api("/" + id + ":batchUpdate",{requests});
    } else {
      sheets.push({properties,data:[{rowData:[gridRow(stampRow(rev))]}]});
      for (const s of sheets.slice(0,-1)) for (const c of s.data[0].rowData[0].values) c.userEnteredFormat=headerStyle(0).repeatCell.cell.userEnteredFormat;
      const created = await api("?fields=spreadsheetId",{properties:{title},sheets});
      id = created.spreadsheetId;
    }
    return id;
  }
  async function commit(snapshot, data) {
    const requests = [];
    for (const key of keys) {
      const table = snapshot.titles.get(tabs[key][0]), positions = snapshot.positions[key];
      const old = index(key,snapshot.data[key]), next = index(key,data[key]);
      let end = Math.max(0,...positions.values()) + 1;
      const writes = [];
      for (const id of new Set([...old.keys(),...next.keys()])) {
        const a = old.get(id) || null, b = next.get(id) || null;
        if (same(key,a,b)) continue;
        writes.push([positions.get(id) ?? end++, b ? encode(key,b) : tabs[key][1].map(()=>"")]);
      }
      if (end > table.gridProperties.rowCount) requests.push({appendDimension:{sheetId:table.sheetId,dimension:"ROWS",length:end-table.gridProperties.rowCount}});
      writes.sort((a,b)=>a[0]-b[0]);
      let block = [];
      for (const [row,cells] of writes) {
        if (block.length && row !== block[0][0] + block.length) { requests.push(put(table.sheetId,block[0][0],block.map(p=>p[1]))); block=[]; }
        block.push([row,cells]);
      }
      if (block.length) requests.push(put(table.sheetId,block[0][0],block.map(p=>p[1])));
    }
    if (!requests.length) return;
    const rev = uniqueId(new Set([...snapshot.titles.values()].map(s=>s.sheetId)));
    // Deleting the exact revision sheet serves as an atomic precondition for all writes.
    requests.unshift({deleteSheet:{sheetId:snapshot.revision}},{addSheet:{properties:revisionProps(rev)}},put(rev,0,[stampRow(rev)]));
    await api("/"+snapshot.id+":batchUpdate",{requests});
  }
  globalThis.LedgerSheets = {keys,tabs,marker,sheetId,loadSDK,signIn,authorized,metadata,values,quote,book,read,install,commit,track,merge,same,encode};
})();
