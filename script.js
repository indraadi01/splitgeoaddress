// script.js — final: preserve tipe kota/kabupaten dari sumber, isi Provinsi via lookup yang presisi
let hasilWorkbook = null;
let originalFileName = "hasil";

function log(msg) {
  const area = document.getElementById("logArea");
  if (!area) return;
  area.value += msg + "\n";
  area.scrollTop = area.scrollHeight;
  console.log(msg);
}

function normalizeForMatch(s) {
  if (s === null || s === undefined) return "";
  let str = String(s).trim();
  try { str = str.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); } catch (e) { }
  str = str.toLowerCase();
  // expand common abbreviations
  str = str.replace(/\bprov\.?\b/g, "provinsi");
  str = str.replace(/\bkab\.?\b/g, "kabupaten");
  str = str.replace(/\bkec\.?\b/g, "kecamatan");
  str = str.replace(/\bkota\b/g, "kota");
  // remove non letter/number except spaces (unicode aware)
  str = str.replace(/[^\p{L}0-9\s]/gu, " ");
  str = str.replace(/\s+/g, " ").trim();
  return str;
}

function toTitleCase(s) {
  if (!s) return s;
  return s.split(/\s+/).map(w => w ? w[0].toUpperCase() + w.slice(1) : "").join(" ");
}

function stripAdminPrefix(s) {
  if (!s) return s;
  return s.replace(/^(kabupaten|kab\.?|kota|kot\.?|provinsi|prov\.?)(\s+)/iu, "").trim();
}

function getOutputFileName(ext) {
  const dotIndex = originalFileName.lastIndexOf(".");
  const baseName = dotIndex > 0 ? originalFileName.substring(0, dotIndex) : originalFileName;
  return baseName + "_splitgeoaddress." + ext;
}

function buildPrecomputedMapping(mappingObj) {
  const patterns = [];
  const regencyLookup = {}; // exact normalized regency -> record
  const baseLookup = {}; // baseNormalized -> record (first)

  if (!mappingObj) return { patterns, regencyLookup, baseLookup };

  for (const rawKey in mappingObj) {
    if (!Object.prototype.hasOwnProperty.call(mappingObj, rawKey)) continue;
    const rec = mappingObj[rawKey] || {};
    const rawNorm = normalizeForMatch(rawKey);
    if (!rawNorm) continue;

    const base = stripAdminPrefix(rawNorm);

    const variants = new Set([
      base,
      rawNorm,
      "kabupaten " + base,
      "kota " + base,
      "kab " + base,
      base + " kabupaten",
      base + " kota"
    ]);

    for (const v of variants) {
      const clean = (v || "").replace(/\s+/g, " ").trim();
      if (!clean) continue;
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp('(^|[^\\p{L}0-9])' + escaped + '(?=[^\\p{L}0-9]|$)', 'u');
      patterns.push({
        rawKey,
        normKey: clean,
        regex: re,
        district: rec.district || "",
        regency: rec.regency || "",
        province: rec.province || ""
      });
    }

    const recRegRaw = rec.regency || "";
    const recRegNorm = normalizeForMatch(recRegRaw);
    const recBaseFromRecReg = normalizeForMatch(stripAdminPrefix(recRegNorm || ""));

    if (recRegNorm) {
      regencyLookup[recRegNorm] = { district: rec.district || "", regency: rec.regency || "", province: rec.province || "" };
    }

    if (recBaseFromRecReg) {
      regencyLookup["kabupaten " + recBaseFromRecReg] = { district: rec.district || "", regency: rec.regency || "", province: rec.province || "" };
      regencyLookup["kota " + recBaseFromRecReg] = { district: rec.district || "", regency: rec.regency || "", province: rec.province || "" };
      regencyLookup[recBaseFromRecReg] = { district: rec.district || "", regency: rec.regency || "", province: rec.province || "" };
    }

    const baseNorm = normalizeForMatch(base || "");
    if (baseNorm) {
      if (!baseLookup[baseNorm]) {
        baseLookup[baseNorm] = { district: rec.district || "", regency: rec.regency || "", province: rec.province || "" };
      }
    }
  }

  patterns.sort((a, b) => b.normKey.length - a.normKey.length);

  return { patterns, regencyLookup, baseLookup };
}

function findBestPatternMatch(addressNorm, precomputed) {
  const patterns = precomputed.patterns || [];
  let best = null;
  for (let i = 0; i < patterns.length; i++) {
    const p = patterns[i];
    const m = addressNorm.match(p.regex);
    if (m) {
      const score = p.normKey.length;
      if (!best || score > best.score) {
        best = { rec: p, score, matchedText: (m[0] || "").trim() };
      }
    }
  }
  return best;
}

function extractExplicitAdmin(raw) {
  if (!raw) return null;
  const s = String(raw);
  const reKab = /\b(kabupaten|kab\.?|kab)\b\s*\.?:?\s*([^,;()\n]+)/i;
  const m = s.match(reKab);
  if (m) return { type: "kabupaten", name: m[2].trim() };
  const reKota = /\b(kota|kot\.?|kot)\b\s*\.?:?\s*([^,;()\n]+)/i;
  const m2 = s.match(reKota);
  if (m2) return { type: "kota", name: m2[2].trim() };
  return null;
}

function formatRegencyFromRecord(rr, preferType) {
  if (!rr) return "";
  let reg = String(rr.regency || "").trim();
  if (!reg) return "";

  if (/^\s*(kabupaten|kota)\b/i.test(reg)) {
    return toTitleCase(reg);
  }
  const base = toTitleCase(stripAdminPrefix(reg));
  if (preferType === "kota") return "Kota " + base;
  if (preferType === "kabupaten") return "Kabupaten " + base;
  return toTitleCase(reg);
}

// -- MODIFIED: new function added here to sanitize/validate match results
function kontrolHasil(rr) {
  // pastikan rr adalah object; bila tidak -> kosongkan
  if (!rr || typeof rr !== "object") return { district: "", regency: "", province: "" };

  const district = (rr.district || "").trim();
  const regency = (rr.regency || "").trim();
  const province = (rr.province || "").trim();

  // jika tidak ada regency & tidak ada province, anggap tidak valid
  if (!regency && !province) {
    return { district: "", regency: "", province: "" };
  }

  // kembalikan bentuk yang konsisten
  return { district, regency, province };
}

async function prosesFile() {
  try {
    const fileInputEl = document.getElementById("fileInput");
    const fileInput = fileInputEl && fileInputEl.files ? fileInputEl.files[0] : null;
    const kolomAcuanRaw = (document.getElementById("kolomAcuan").value || "").trim();

    if (!fileInput) { const msg = "❌ Tidak ada file dipilih!"; log(msg); alert(msg); return; }
    if (!kolomAcuanRaw) { const msg = "❌ Kolom acuan belum diisi!"; log(msg); alert(msg); return; }

    const cekKec = document.getElementById("optKec").checked;
    const cekKab = document.getElementById("optKab").checked;
    const cekProv = document.getElementById("optProv").checked;
    if (!cekKec && !cekKab && !cekProv) { const msg = "❌ Pilih minimal satu opsi hasil (Kecamatan / Kabupaten/Kota / Provinsi)!"; log(msg); alert(msg); return; }

    originalFileName = fileInput.name || originalFileName;
    log("📂 Membaca file: " + originalFileName);

    const data = await fileInput.arrayBuffer();
    const wb = XLSX.read(data, { type: "array" });
    const sheetName = wb.SheetNames[0];
    const ws = wb.Sheets[sheetName];

    let raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

    function findHeaderRow(rawArr, targetCol) {
      for (let i = 0; i < rawArr.length; i++) {
        const row = (rawArr[i] || []).map(c => String(c || "").trim().toLowerCase());
        if (row.includes(targetCol.toLowerCase())) {
          log(`✅ Kolom acuan "${targetCol}" ditemukan di baris ${i + 1}`);
          return i;
        }
      }
      log(`⚠ Kolom acuan "${targetCol}" tidak ditemukan.`);
      log("🔎 Header kandidat yang terdeteksi:");
      rawArr.forEach((row, idx) => {
        const joined = (row || []).map(c => String(c || "").trim()).filter(Boolean).join(" | ");
        if (joined) log(`Baris ${idx + 1}: ${joined}`);
      });
      return 0;
    }

    const targetColumn = kolomAcuanRaw;
    const headerRowIndex = findHeaderRow(raw, targetColumn);

    const header = (raw[headerRowIndex] || []).map(h => String(h || "").trim());
    const dataRows = raw.slice(headerRowIndex + 1);

    let rows = dataRows.map(r => {
      const obj = {};
      header.forEach((h, i) => {
        if (h) obj[h] = r[i];
      });
      return obj;
    });

    if (!rows || rows.length === 0) {
      const msg = "❌ Tidak ada data setelah pembersihan kolom kosong.";
      log(msg); alert(msg); return;
    }

    rows = rows.map(r => {
      const out = {};
      for (const k in r) {
        if (!String(k).startsWith("__EMPTY")) out[k] = r[k];
      }
      return out;
    });

    if (!rows || rows.length === 0) { const msg = "❌ Tidak ada data setelah pembersihan kolom kosong."; log(msg); alert(msg); return; }

    const headers = Object.keys(rows[0]);
    log("🔎 Header tersedia: " + headers.join(" | "));
    const headerExact = headers.find(h => String(h).trim() === kolomAcuanRaw);
    if (!headerExact) {
      const msg = `❌ Kolom acuan '${kolomAcuanRaw}' tidak ditemukan (harus sama persis dengan header file).`;
      log(msg); alert(msg);
      log("📋 Silakan pilih/copy salah satu header yang tersedia dan paste ke kotak 'Nama kolom acuan'.");
      headers.forEach(h => log("  • " + h));
      return;
    }
    log(`✅ Kolom acuan ditemukan: '${headerExact}' (exact match)`);

    const pre = buildPrecomputedMapping(typeof mapping !== "undefined" ? mapping : {});
    if (!pre || (pre.patterns && pre.patterns.length === 0)) {
      log("⚠ Warning: mapping.js kosong atau tidak valid. Tidak ada pencocokan yang akan terjadi.");
    } else {
      log(`⚙ Mapping ter-load: patterns = ${pre.patterns.length}, regencyIndex = ${Object.keys(pre.regencyLookup).length}, baseIndex = ${Object.keys(pre.baseLookup).length}`);
    }

    log("⚙ Memproses " + rows.length + " baris data...");

    // -- MODIFIED: Ganti seluruh for-loop ini supaya hasil yang tidak valid dikosongkan (kontrolHasil)
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rawVal = row[headerExact] === undefined || row[headerExact] === null ? "" : row[headerExact];
      const alamatNorm = normalizeForMatch(rawVal);

      let kec = "", kab = "", prov = "", status = "NO_MATCH";
      let usedSource = "";

      // definisikan sekali, agar bisa dipakai di semua cabang
      const origExplicit = extractExplicitAdmin(rawVal);

      // --- 1. Cek explicit admin ---
      if (origExplicit && origExplicit.name) {
        const candidateBase = normalizeForMatch(stripAdminPrefix(origExplicit.name));
        const fullCandidate = normalizeForMatch((origExplicit.type === "kota" ? "kota " : "kabupaten ") + candidateBase);

        let rr = null;
        if (pre.regencyLookup[fullCandidate]) rr = pre.regencyLookup[fullCandidate];
        else if (pre.regencyLookup[candidateBase]) rr = pre.regencyLookup[candidateBase];
        else if (pre.baseLookup[candidateBase]) rr = pre.baseLookup[candidateBase];

        rr = kontrolHasil(rr);

        if (rr && (rr.regency || rr.province)) {
          kab = rr.regency || "";
          prov = rr.province || "";
          kec = rr.district || "";
          status = "MATCHED_EXPLICIT";
          usedSource = `explicit_exact(${origExplicit.type})`;
          log(`EXPLICIT mapped row ${i + 1}: '${rawVal}' -> ${kab} / ${prov}`);
        } else {
          // ✅ tambahan: coba fallback ke province lookup kalau kabupaten gagal
          // ✅ tambahan: coba fallback ke province lookup kalau kabupaten gagal
          let provCandidate = normalizeForMatch(candidateBase);
          let provRec = null;
          if (pre.provinceLookup) {
            if (pre.provinceLookup[provCandidate]) {
              provRec = pre.provinceLookup[provCandidate];
            } else {
              const normName = normalizeForMatch(origExplicit.name);
              if (pre.provinceLookup[normName]) {
                provRec = pre.provinceLookup[normName];
              }
            }
            if (provRec) {
              kab = ""; // tidak memaksakan kabupaten
              prov = provRec.province || provRec.name || "";
              kec = "";
              status = "MATCHED_EXPLICIT_PROVINCE";
              usedSource = `explicit_province(${origExplicit.type})`;
              log(`EXPLICIT province-only row ${i + 1}: '${rawVal}' -> ${prov}`);
            } else {
              // tetap kosongkan kalau benar-benar tidak ada match
              kab = ""; prov = ""; kec = "";
              status = "NO_MATCH";
              usedSource = `explicit_not_in_map(${origExplicit.type})`;
              log(`EXPLICIT not-in-map row ${i + 1}: no match for '${rawVal}'`);
            }

          }

          // let provCandidate = normalizeForMatch(candidateBase);
          // let provRec = pre.provinceLookup[provCandidate];
          // if (!provRec && pre.provinceLookup[normalizeForMatch(origExplicit.name)]) {
          //   provRec = pre.provinceLookup[normalizeForMatch(origExplicit.name)];
          // }

          // if (provRec) {
          //   kab = ""; // tidak memaksakan kabupaten
          //   prov = provRec.province || provRec.name || "";
          //   kec = "";
          //   status = "MATCHED_EXPLICIT_PROVINCE";
          //   usedSource = `explicit_province(${origExplicit.type})`;
          //   log(`EXPLICIT province-only row ${i + 1}: '${rawVal}' -> ${prov}`);
          // } else {
          //   // tetap kosongkan kalau benar-benar tidak ada match
          //   kab = ""; prov = ""; kec = "";
          //   status = "NO_MATCH";
          //   usedSource = `explicit_not_in_map(${origExplicit.type})`;
          //   log(`EXPLICIT not-in-map row ${i + 1}: no match for '${rawVal}'`);
          // }
        }
      }


      // --- 2. Cek pattern match ---
      if ((!kab || kab === "") || (!prov || prov === "")) {
        const best = findBestPatternMatch(alamatNorm, pre);
        if (best) {
          const rec = best.rec;
          let rr = {
            district: rec.district || "",
            regency: rec.regency || rec.normKey || "",
            province: rec.province || ""
          };
          rr = kontrolHasil(rr);

          const explicitKab = origExplicit && origExplicit.name ? origExplicit.name : "";
          const explicitProv = prov ? prov.trim() : "";

          const regBase = rr.regency ? normalizeForMatch(stripAdminPrefix(rr.regency)) : "";
          const provBase = rr.province ? normalizeForMatch(rr.province) : "";
          const hasRegencyWord = regBase && alamatNorm.includes(regBase);
          const hasProvinceWord = provBase && alamatNorm.includes(provBase);

          if (!explicitKab && rr.regency && hasRegencyWord) {
            kab = formatRegencyFromRecord(rr, origExplicit && origExplicit.type ? origExplicit.type : null);
            prov = prov || rr.province || "";
            kec = rr.district || "";
            status = "MATCHED_PATTERN";
            usedSource = `pattern(${rec.rawKey})`;
            log(`PATTERN match row ${i + 1}: matchedKey='${rec.rawKey}' -> ${kab} / ${prov}`);
          } else if (!explicitProv && rr.province && hasProvinceWord) {
            prov = rr.province;
            status = "MATCHED_PROVINCE_ONLY";
            usedSource = `pattern_province(${rec.rawKey})`;
            log(`PATTERN province-only row ${i + 1}: '${rawVal}' -> ${prov}`);
          } else {
            // 🚫 fallback: coba scan manual isi alamat untuk kabupaten/provinsi
            let foundKab = null;
            let foundProv = null;

            for (const key in pre.regencyLookup) {
              if (alamatNorm.includes(key)) {
                foundKab = pre.regencyLookup[key];
                break;
              }
            }
            if (!foundKab) {
              for (const key in pre.provinceLookup) {
                if (alamatNorm.includes(key)) {
                  foundProv = pre.provinceLookup[key];
                  break;
                }
              }
            }

            if (foundKab) {
              kab = foundKab.regency || "";
              prov = foundKab.province || "";
              status = "MATCHED_FALLBACK_SCAN";
              usedSource = "scan_regency";
              log(`SCAN fallback row ${i + 1}: '${rawVal}' -> ${kab} / ${prov}`);
            } else if (foundProv) {
              prov = foundProv.province || foundProv.name || "";
              status = "MATCHED_FALLBACK_SCAN_PROVINCE";
              usedSource = "scan_province";
              log(`SCAN fallback (prov only) row ${i + 1}: '${rawVal}' -> ${prov}`);
            } else {
              // benar-benar tidak ada hasil
              if (!kab && !prov) {
                kab = ""; prov = ""; kec = "";
                status = "NO_MATCH";
                usedSource = "pattern_skipped";
                log(`PATTERN skipped row ${i + 1}: '${rawVal}' (tidak ada kecocokan jelas di alamat)`);
              } else {
                log(`PATTERN ignored row ${i + 1}: '${rawVal}' (explicit hasil sudah terisi)`);
              }
            }
          }
        }
      }






      // --- 3. Cek extract dari teks (kab/kota) ---
      if ((!kab || kab === "") && alamatNorm) {
        const m2 = alamatNorm.match(/\b(?:kab(?:upaten)?|kab\.|kota)\b\s+([^,;]+)/u);
        if (m2) {
          let candidate = m2[1].trim();
          candidate = stripAdminPrefix(candidate);
          const candNorm = normalizeForMatch(candidate);
          let rr = null;
          if (candNorm && pre.regencyLookup["kabupaten " + candNorm]) rr = pre.regencyLookup["kabupaten " + candNorm];
          else if (candNorm && pre.regencyLookup["kota " + candNorm]) rr = pre.regencyLookup["kota " + candNorm];
          else if (candNorm && pre.baseLookup[candNorm]) rr = pre.baseLookup[candNorm];

          rr = kontrolHasil(rr);

          if (rr.regency || rr.province) {
            kab = rr.regency || "";
            prov = rr.province || "";
            kec = rr.district || "";
            status = "MATCHED_EXTRACTED";
            usedSource = "extract_kab_or_kota";
            log(`EXTRACT matched row ${i + 1}: ${kab} -> ${prov}`);
          } else {
            kab = ""; prov = ""; kec = "";
            status = "NO_MATCH";
            usedSource = "extract_only";
            log(`EXTRACT no match row ${i + 1}: '${candNorm}' not found in mapping`);
          }
        }
      }

      // --- 4. Cek isi provinsi kalau sudah ada kab ---
      if ((!prov || prov === "") && kab) {
        const normKab = normalizeForMatch(kab);
        const base = normalizeForMatch(stripAdminPrefix(kab));
        const variants = [];
        if (normKab) variants.push(normKab);
        if (base) {
          variants.push("kabupaten " + base);
          variants.push("kota " + base);
          variants.push(base);
        }
        let provFound = "";
        for (const v of variants) {
          const rr = pre.regencyLookup[v];
          if (rr && rr.province) {
            provFound = rr.province;
            usedSource = usedSource || "prov_lookup_exact";
            break;
          }
        }
        if (provFound) {
          prov = provFound;
          status = status === "NO_MATCH" ? "PROV_FILLED_LOOKUP" : status + "|PROV_FILLED";
          log(`PROV lookup row ${i + 1}: ${kab} -> ${prov}`);
        } else if (base && pre.baseLookup[base] && pre.baseLookup[base].province) {
          prov = pre.baseLookup[base].province;
          status = status === "NO_MATCH" ? "PROV_FILLED_BASE" : status + "|PROV_FILLED";
          usedSource = usedSource || "prov_lookup_base";
          log(`PROV lookup base row ${i + 1}: ${base} -> ${prov}`);
        } else {
          for (let pi = 0; pi < pre.patterns.length && !prov; pi++) {
            const pr = pre.patterns[pi];
            const recRegBase = normalizeForMatch(stripAdminPrefix(pr.regency || pr.normKey || ""));
            if (recRegBase && recRegBase === base) {
              if (pr.province) {
                prov = pr.province;
                status = status === "NO_MATCH" ? "PROV_FILLED_SEARCH" : status + "|PROV_FILLED";
                usedSource = usedSource || "prov_search_patterns";
                log(`PROV found by scanning patterns row ${i + 1}: ${kab} -> ${prov}`);
              }
            }
          }
        }
        if ((!prov || prov === "")) {
          log(`DEBUG: prov not found row ${i + 1}. attempted variants: ${variants.join(" | ")}`);
        }
      }

      row[""] = "";
      if (cekKec) row["Kecamatan"] = kec;
      if (cekKab) row["Kabupaten/Kota"] = kab;
      if (cekProv) row["Provinsi"] = prov;
      row["Status"] = status + (usedSource ? " [" + usedSource + "]" : "");
      if (i > 0 && i % 200 === 0) log(`  processed ${i} rows...`);
    }
    // -- end modified for-loop --

    const newWS = XLSX.utils.json_to_sheet(rows);
    const range = XLSX.utils.decode_range(newWS['!ref']);
    for (let R = range.s.r + 1; R <= range.e.r; R++) {
      const statusColIndex = Object.keys(rows[0]).indexOf("Status");
      if (statusColIndex < 0) continue;
      const statusCellAddr = XLSX.utils.encode_cell({ r: R, c: statusColIndex });
      const statusCell = newWS[statusCellAddr];
      const isNoMatch = statusCell && String(statusCell.v || "").startsWith("NO_MATCH");
      if (isNoMatch) {
        ["Kecamatan", "Kabupaten/Kota", "Provinsi"].forEach(colName => {
          const colIndex = Object.keys(rows[0]).indexOf(colName);
          if (colIndex < 0) return;
          const cellAddr = XLSX.utils.encode_cell({ r: R, c: colIndex });
          if (!newWS[cellAddr]) return;
          newWS[cellAddr].s = {
            fill: { patternType: "solid", fgColor: { rgb: "FFFF00" } },
            border: {
              top: { style: "thin", color: { rgb: "000000" } },
              bottom: { style: "thin", color: { rgb: "000000" } },
              left: { style: "thin", color: { rgb: "000000" } },
              right: { style: "thin", color: { rgb: "000000" } }
            }
          };
        });
      }
    }
    for (let R = range.s.r; R <= range.e.r; R++) {
      for (let C = range.s.c; C <= range.e.c; C++) {
        const cellAddr = XLSX.utils.encode_cell({ r: R, c: C });
        if (!newWS[cellAddr]) continue;
        if (!newWS[cellAddr].s) newWS[cellAddr].s = {};
        newWS[cellAddr].s.border = {
          top: { style: "thin", color: { rgb: "000000" } },
          bottom: { style: "thin", color: { rgb: "000000" } },
          left: { style: "thin", color: { rgb: "000000" } },
          right: { style: "thin", color: { rgb: "000000" } }
        };
      }
    }

    // === Statistik Mapping ===
    let totalRows = rows.filter(r => r[headerExact] && String(r[headerExact]).trim() !== "").length;

    let filledKab = rows.filter(r => r["Kabupaten/Kota"] && String(r["Kabupaten/Kota"]).trim() !== "").length;
    let emptyKab = totalRows - filledKab;

    let filledProv = rows.filter(r => r["Provinsi"] && String(r["Provinsi"]).trim() !== "").length;
    let emptyProv = totalRows - filledProv;

    let filledKec = rows.filter(r => r["Kecamatan"] && String(r["Kecamatan"]).trim() !== "").length;
    let emptyKec = totalRows - filledKec;

    let percentKab = totalRows ? ((filledKab / totalRows) * 100).toFixed(2) : 0;
    let percentProv = totalRows ? ((filledProv / totalRows) * 100).toFixed(2) : 0;
    let percentKec = totalRows ? ((filledKec / totalRows) * 100).toFixed(2) : 0;

    log("=== Statistik Mapping ===");
    log(`Total Tujuan valid     : ${totalRows}`);
    log(`Kabupaten/Kota terisi  : ${filledKab} baris (${percentKab}%)`);
    log(`Kabupaten/Kota kosong  : ${emptyKab} baris (${(100 - percentKab).toFixed(2)}%)`);
    log(`Provinsi terisi        : ${filledProv} baris (${percentProv}%)`);
    log(`Provinsi kosong        : ${emptyProv} baris (${(100 - percentProv).toFixed(2)}%)`);
    log(`Kecamatan terisi       : ${filledKec} baris (${percentKec}%)`);
    log(`Kecamatan kosong       : ${emptyKec} baris (${(100 - percentKec).toFixed(2)}%)`);


    hasilWorkbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(hasilWorkbook, newWS, "Hasil");
    log("✅ Proses selesai! File siap diunduh (" + rows.length + " baris).");
    const dl = document.getElementById("downloadBtn"); if (dl) dl.style.display = "inline-block";
  } catch (err) {
    console.error(err);
    log("❌ Error saat proses: " + (err && err.message ? err.message : String(err)));
    alert("Terjadi error saat proses. Cek console atau log.");
  }
}

function downloadHasil() {
  if (!hasilWorkbook) return;
  const type = prompt("Pilih format output: xlsx / csv / xls", "xlsx");
  if (!type) return;
  const outputName = getOutputFileName(type);
  if (type === "csv") {
    const ws = hasilWorkbook.Sheets["Hasil"];
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = outputName;
    link.click();
  } else {
    XLSX.writeFile(hasilWorkbook, outputName);
  }
}
