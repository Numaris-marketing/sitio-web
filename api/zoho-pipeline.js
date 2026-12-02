// Vercel Serverless Function — Zoho CRM Pipeline Marketing
// GET /api/zoho-pipeline
// Uses pre-filtered Zoho search to stay within 30s timeout

import https from "https";
import { getZohoToken } from "./_zoho-token.js";

const ZOHO_BASE = "www.zohoapis.com";

// Excluded accounts (Tip, Mstar)
const EXCLUDED_ACCOUNT_IDS = new Set([
  "5991927000007362830", // TIP AUTO
  "5991927000065276241", // MSTAR INNOVATION
]);

// Pipeline includes these 16 commercial sellers
const INCLUDED_OWNER_NAMES = new Set([
  "Elizabeth Cortes Aguirre",
  "Uriel San Pedro Lopez",
  "Karen Andrea Gonzalez Ramirez",
  "Elizabeth Alejandra Pineda Gonzalez",
  "Andrea Quinones",
  "Orlak Efrain Castañeda Diaz",
  "Alan Badillo",
  "Hanna Vazquez",
  "David Urieta",
  "Gabriela Abigail Juarez Perez",
  "Joel Araiza",
  "Juan Alejandro Duarte Delgadillo",
  "Daniel Ocampo",
  "Diana Aylin Rodriguez Ornelas",
  "Guillermo Quijano Gómez",
]);

// Industry classification by Account Owner (Propietario de la cuenta)
// Exact names as they appear in Zoho CRM
const OWNER_TO_INDUSTRY = {
  // Transporte Pesado
  "Jose Guadalupe Castillo Olvera": "Transporte Pesado",
  "Lorena Bolaños Cacho":           "Transporte Pesado",
  "Mario Rincón":                   "Transporte Pesado",
  "Daniel Ocampo":                  "Transporte Pesado",
  "Uriel San Pedro Lopez":          "Transporte Pesado",
  "Elizabeth Cortes Aguirre":       "Transporte Pesado",
  "Angel Ontiveros":                "Transporte Pesado",
  "Gerardo Valls Abarca":           "Transporte Pesado",
  "Huver Arroyo Francisco":         "Transporte Pesado",

  // Logística y Distribución
  "Karen Andrea Gonzalez Ramirez":      "Logística y Distribución",
  "Diana Aylin Rodriguez Ornelas":      "Logística y Distribución",
  "Andrea Quinones":                    "Logística y Distribución",
  "Elizabeth Alejandra Pineda Gonzalez":"Logística y Distribución",
  "Joel Araiza":                        "Logística y Distribución",
  "Juan Alejandro Duarte Delgadillo":   "Logística y Distribución",
  "Israel Hernandez Ricalde":           "Logística y Distribución",
  "Mayra Alejandra Mendoza Gomez":      "Logística y Distribución",
  "Mina Gabriela Rodriguez Fajardo":    "Logística y Distribución",

  // Servicios Financieros y Movilidad
  "Orlak Efrain Castañeda Diaz":        "Servicios Financieros y Movilidad",
  "Marleem Hernandez Martinez":         "Servicios Financieros y Movilidad",
  "Hanna Vazquez":                      "Servicios Financieros y Movilidad",
  "Alan Badillo":                       "Servicios Financieros y Movilidad",
  "Guillermo Quijano":                  "Servicios Financieros y Movilidad",
  "Guillermo Quijano Gómez":            "Servicios Financieros y Movilidad",
  "Diana Georgina Vaca Estrada":        "Servicios Financieros y Movilidad",
  "Maria De Monserrat Samano Lomeli":   "Servicios Financieros y Movilidad",
  "Nayibe Tanus Rodriguez":             "Servicios Financieros y Movilidad",
  "Viridiana Cantu Lugo":               "Servicios Financieros y Movilidad",

  // Administración de Flota
  "David Urieta":                  "Administración de Flota",
  "Lorena Ruiz":                   "Administración de Flota",
  "lorena.ruiz":                   "Administración de Flota",
  "Iris Morales":                  "Administración de Flota",
  "Abigail Juarez":                "Administración de Flota",
  "Gabriela Abigail Juarez Perez": "Administración de Flota",

  "Esmeralda Salgado": "Administración de Flota",

  // Adicionales asignados manualmente
  "Carlos Humberto Toriz Flores":       "Transporte Pesado",
  "Karla Mariana Rodriguez Contreras":  "Logística y Distribución",
  "Laura Marcela Bocanegra Yepez":      "Logística y Distribución",
  "Aurora Margarita Araujo Montes":     "Logística y Distribución",
  "Alejandro Peña Navarro":             "Transporte Pesado",
};

const MARKETING_SOURCES = new Set([
  "Calendly",
  "Prospección Facebook",
  "WhatsApp - Numaris",
  "Campaña de mailing",
  "Google Ads - Pauta",
  "Expo como expositor (agregar etiqueta de Expo)",
  "Newsletter LinkedIn",
  "Expo como visitante (agregar etiqueta de Expo)",
  "Linkedin - Pauta",
  "LinkedIn Sales Navigator",
  "Formulario website",
  "Meta - Pauta",
  "mailing numaris",
]);

// ─── HTTP HELPERS ─────────────────────────────────────────────────────────────
function zohoRequest(hostname, path, method = "GET", body = null, token = null) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (body) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      headers["Content-Length"] = Buffer.byteLength(body);
    }
    const req = https.request({ hostname, path, method, headers }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`JSON: ${data.slice(0, 300)}`)); }
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

// Fetch with pre-filter criteria — much faster than fetching all records
async function fetchFiltered(module, fields, criteria, token) {
  const results = [];
  let page = 1;
  while (true) {
    const qs = `per_page=200&page=${page}&fields=${fields}&criteria=${criteria}`;
    const d = await zohoRequest(ZOHO_BASE, `/crm/v2/${module}/search?${qs}`, "GET", null, token);
    const batch = d.data || [];
    results.push(...batch);
    if (!d.info?.more_records) break;
    page++;
    await new Promise((r) => setTimeout(r, 100));
  }
  return results;
}

// COQL query with pagination — used for values that break the search criteria parser (e.g. parentheses)
async function fetchCoql(selectQuery, token) {
  const results = [];
  let offset = 0;
  while (true) {
    const paginatedQuery = `${selectQuery} LIMIT 200 OFFSET ${offset}`;
    const body = `select_query=${encodeURIComponent(paginatedQuery)}`;
    const d = await zohoRequest(ZOHO_BASE, "/crm/v2/coql", "POST", body, token);
    const batch = d.data || [];
    results.push(...batch);
    if (!d.info?.more_records || batch.length === 0) break;
    offset += 200;
    await new Promise((r) => setTimeout(r, 100));
  }
  return results;
}

// Fetch all records from a module without search criteria (uses list endpoint)
async function zohoGetAll(module, fields, token) {
  const results = [];
  let page = 1;
  while (true) {
    const qs = `per_page=200&page=${page}&fields=${fields}`;
    const d = await zohoRequest(ZOHO_BASE, `/crm/v2/${module}?${qs}`, "GET", null, token);
    const batch = d.data || [];
    if (batch.length === 0) break;
    results.push(...batch);
    if (!d.info?.more_records) break;
    page++;
    await new Promise((r) => setTimeout(r, 100));
  }
  return results;
}

function dealValue(d) {
  return d.Valor_Anual_de_contrato || 0;
}
function getAccId(d) {
  return typeof d.Account_Name === "object" ? d.Account_Name?.id : null;
}
function ownerName(d) {
  return typeof d.Owner === "object" ? (d.Owner?.name || "") : (d.Owner || "");
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");

  try {
    const token = req.query.t || await getZohoToken();

    // Pre-filter at Zoho API level — stage criteria only (safe, known to work)
    const dealCriteria = encodeURIComponent(
      "((Stage:equals:Oportunidad Identificada)or" +
      "(Stage:equals:Desarrollo de la solución)or" +
      "(Stage:equals:Pricing)or" +
      "(Stage:equals:Plan de Implementación)or" +
      "(Stage:equals:Propuesta)or" +
      "(Stage:equals:Firma de contrato)or" +
      "(Stage:equals:En pausa))"
    );

    // Campaign deals: all stages (Opportunity_Type filter applied in JS below)
    const campDealCriteria = encodeURIComponent(
      "((Stage:equals:Oportunidad Identificada)or" +
      "(Stage:equals:Desarrollo de la solución)or" +
      "(Stage:equals:Pricing)or" +
      "(Stage:equals:Plan de Implementación)or" +
      "(Stage:equals:Propuesta)or" +
      "(Stage:equals:Firma de contrato)or" +
      "(Stage:equals:Venta realizada))"
    );

    const dealFields = "Deal_Name,Stage,Amount,Valor_Anual_de_contrato,Account_Name,Campa_a,Cantidad_de_suscripciones,No_de_Veh_culos,Owner,Tipo_de_oportunidad,Closing_Date";
    const campDealFields = "Deal_Name,Stage,Amount,Valor_Anual_de_contrato,Account_Name,Campa_a,Campaign_Source,Cantidad_de_suscripciones,No_de_Veh_culos,Closing_Date,Owner,Tipo_de_oportunidad";

    // Accounts with marketing source — OR criteria unreliable in search endpoint,
    // so run parallel single-value queries (one per channel).
    // Channels with parentheses in their name break the search criteria parser → use COQL instead.
    const accFields = "id,Se_obtuvo_por";
    const mkSrc = [...MARKETING_SOURCES];

    // Separate channels: safe (no parens) vs special (need COQL)
    const safeChannels = mkSrc.filter((s) => !s.includes("("));
    const expoChannels = mkSrc.filter((s) => s.includes("("));

    const safeCriterias = safeChannels.map((s) => encodeURIComponent(`(Se_obtuvo_por:equals:${s})`));

    // Build COQL for Expo channels using IN operator (parentheses are safe inside SQL single-quotes)
    const expoValues = expoChannels.map((s) => `'${s.replace(/'/g, "\\'")}'`).join(", ");
    const expoCoql = `SELECT id, Se_obtuvo_por FROM Accounts WHERE Se_obtuvo_por in (${expoValues})`;

    const [activeDealsRaw, campDealsRaw, campaignRecords, expoAccounts, ...safeAccsBySrc] = await Promise.all([
      fetchFiltered("Deals", dealFields, dealCriteria, token),
      fetchFiltered("Deals", campDealFields, campDealCriteria, token),
      zohoGetAll("Campaigns",
        "id,Campaign_Name,Type,Status,Start_Date,End_Date,Budgeted_Cost,Actual_Cost",
        token),
      fetchCoql(expoCoql, token),
      ...safeCriterias.map((c) => fetchFiltered("Accounts", accFields, c, token)),
    ]);

    // Reconstruct accsBySrc in original mkSrc order (for per-channel debug counts)
    const accsBySrc = mkSrc.map((ch) => {
      if (ch.includes("(")) {
        return expoAccounts.filter((a) => a.Se_obtuvo_por === ch);
      }
      return safeAccsBySrc[safeChannels.indexOf(ch)] || [];
    });

    const marketingAccounts = accsBySrc.flat();

    // Build marketing account ID set + source lookup (Se_obtuvo_por → bySource)
    const marketingAccIds = new Set();
    const accSourceMap = {}; // accId → Se_obtuvo_por
    for (const acc of marketingAccounts) {
      if (!EXCLUDED_ACCOUNT_IDS.has(acc.id)) {
        marketingAccIds.add(acc.id);
        accSourceMap[acc.id] = acc.Se_obtuvo_por || "Sin clasificación";
      }
    }

    // Build campaign details lookup from Zoho Campaigns module
    const campaignDetails = {};
    for (const c of campaignRecords) {
      campaignDetails[c.id] = {
        id:           c.id,
        name:         c.Campaign_Name,
        type:         c.Type         || null,
        status:       c.Status       || null,
        startDate:    c.Start_Date   || null,
        endDate:      c.End_Date     || null,
        budgetedCost: c.Budgeted_Cost || 0,
        actualCost:   c.Actual_Cost   || 0,
      };
    }

    function dealSubs(d) {
      return d.Cantidad_de_suscripciones || d.No_de_Veh_culos || 0;
    }

    function dealIndustry(d) {
      return OWNER_TO_INDUSTRY[ownerName(d)] || "Sin asignar";
    }

    // Total pipeline: ALL active "Cliente nuevo" deals, any seller
    // (matches Zoho Analytics — no owner filter, Tipo = "Cliente nuevo" only)
    const activeDeals = activeDealsRaw.filter((d) => {
      if (EXCLUDED_ACCOUNT_IDS.has(getAccId(d))) return false;
      return d.Tipo_de_oportunidad === "Cliente nuevo";
    });

    // Campaign tracking: all deals linked to a campaign, regardless of seller
    const campDealsFiltered = campDealsRaw.filter((d) => {
      return !EXCLUDED_ACCOUNT_IDS.has(getAccId(d));
    });

    // Marketing pipeline: subset of total where the account has a marketing source
    const marketingDeals = activeDeals.filter((d) => {
      return marketingAccIds.has(getAccId(d));
    });

    // Metrics
    const totalPipeline = activeDeals.reduce((s, d) => s + dealValue(d), 0);
    const mktPipeline = marketingDeals.reduce((s, d) => s + dealValue(d), 0);
    const oppPct = activeDeals.length > 0
      ? (marketingDeals.length / activeDeals.length) * 100 : 0;
    const valPct = totalPipeline > 0 ? (mktPipeline / totalPipeline) * 100 : 0;

    // By stage
    const byStage = {};
    for (const d of marketingDeals) {
      const s = d.Stage || "Sin etapa";
      if (!byStage[s]) byStage[s] = { count: 0, value: 0, subs: 0 };
      byStage[s].count++;
      byStage[s].value += dealValue(d);
      byStage[s].subs += dealSubs(d);
    }

    // By source
    const bySource = {};
    for (const d of marketingDeals) {
      const src = accSourceMap[getAccId(d)] || "Sin clasificación";
      if (!bySource[src]) bySource[src] = { count: 0, value: 0 };
      bySource[src].count++;
      bySource[src].value += dealValue(d);
    }

    // Total by stage
    const totalByStage = {};
    for (const d of activeDeals) {
      const s = d.Stage || "Sin etapa";
      if (!totalByStage[s]) totalByStage[s] = { count: 0, value: 0, subs: 0 };
      totalByStage[s].count++;
      totalByStage[s].value += dealValue(d);
      totalByStage[s].subs += dealSubs(d);
    }

    // By industry — total active deals grouped by Deal Owner → industry mapping
    const totalByIndustry = {};
    for (const d of activeDeals) {
      const ind = dealIndustry(d);
      if (!totalByIndustry[ind]) totalByIndustry[ind] = { count: 0, value: 0 };
      totalByIndustry[ind].count++;
      totalByIndustry[ind].value += dealValue(d);
    }

    // By industry — marketing deals
    const mktByIndustry = {};
    for (const d of marketingDeals) {
      const ind = dealIndustry(d);
      if (!mktByIndustry[ind]) mktByIndustry[ind] = { count: 0, value: 0 };
      mktByIndustry[ind].count++;
      mktByIndustry[ind].value += dealValue(d);
    }

    // Combined industry view: each industry with total + mkt + participation %
    const byIndustry = {};
    for (const ind of new Set([...Object.keys(totalByIndustry), ...Object.keys(mktByIndustry)])) {
      const tot = totalByIndustry[ind] || { count: 0, value: 0 };
      const mkt = mktByIndustry[ind] || { count: 0, value: 0 };
      byIndustry[ind] = {
        totalCount: tot.count,
        totalValue: Math.round(tot.value),
        mktCount: mkt.count,
        mktValue: Math.round(mkt.value),
        oppPct: tot.count > 0 ? Math.round((mkt.count / tot.count) * 1000) / 10 : 0,
        valPct: tot.value > 0 ? Math.round((mkt.value / tot.value) * 1000) / 10 : 0,
      };
    }

    // By campaign — uses campDealsRaw which includes ALL stages (active + Venta realizada)
    // so expo deals are captured regardless of current stage.
    // Campaign catalog is derived directly from Campa_a objects on deals (no module fetch needed).
    const ACTIVE_STAGES = new Set([
      "Oportunidad Identificada",
      "Desarrollo de la solución",
      "Pricing",
      "Plan de Implementación",
      "Propuesta",
      "Firma de contrato",
    ]);

    const byCampaign = {};
    for (const d of campDealsFiltered) {
      const accId = getAccId(d);
      if (EXCLUDED_ACCOUNT_IDS.has(accId)) continue;

      // Check both the custom lookup field (Campa_a) and the standard Zoho campaign field (Campaign_Source)
      const camp = d.Campa_a || d.Campaign_Source;
      if (!camp) continue;
      const campId   = typeof camp === "object" ? camp.id   : camp;
      const campName = typeof camp === "object" ? camp.name : camp;
      if (!campId) continue;

      const isActive = ACTIVE_STAGES.has(d.Stage);
      const isWon    = d.Stage === "Venta realizada";

      if (!byCampaign[campId]) {
        byCampaign[campId] = {
          name:         campName,
          count:        0, value:      0,  // active pipeline
          wonCount:     0, wonValue:   0,  // closed/won
          totalCount:   0, totalValue: 0,  // all combined
          subs:         0,                 // active + won (Cantidad_de_suscripciones + No_de_Veh_culos)
          byIndustry:   {},               // deal count per vertical
        };
      }

      // Events use full contract value (Amount) for ROI; ACV only for main pipeline
      const v = d.Amount || 0;
      const s = dealSubs(d);

      byCampaign[campId].totalCount++;
      byCampaign[campId].totalValue += v;
      byCampaign[campId].subs += s;  // accumulate regardless of stage

      // Track by vertical (industry of deal owner)
      const ind = dealIndustry(d);
      if (!byCampaign[campId].byIndustry[ind]) byCampaign[campId].byIndustry[ind] = 0;
      byCampaign[campId].byIndustry[ind]++;

      if (isActive) {
        byCampaign[campId].count++;
        byCampaign[campId].value += v;
      } else if (isWon) {
        byCampaign[campId].wonCount++;
        byCampaign[campId].wonValue += v;
      }
    }

    // Debug
    const oppTypeValues = [...new Set(activeDealsRaw.map(d => d.Tipo_de_oportunidad).filter(Boolean))];
    const dealsWithCamp = campDealsFiltered.filter(d => d.Campa_a || d.Campaign_Source).length;
    const wonDealsWithCamp = campDealsFiltered.filter(d => (d.Campa_a || d.Campaign_Source) && d.Stage === "Venta realizada").length;
    const sampleCampSrc = campDealsFiltered.find(d => d.Campaign_Source) || null;
    const sampleCampa   = campDealsFiltered.find(d => d.Campa_a) || null;

    // Per-channel account count debug
    const perChannelCounts = {};
    for (let i = 0; i < mkSrc.length; i++) {
      perChannelCounts[mkSrc[i]] = accsBySrc[i].length;
    }

    res.status(200).json({
      generatedAt: new Date().toISOString(),
      summary: {
        totalActiveDeals: activeDeals.length,
        totalPipelineValue: Math.round(totalPipeline),
        marketingDeals: marketingDeals.length,
        marketingPipelineValue: Math.round(mktPipeline),
        marketingPct: Math.round(oppPct * 10) / 10,
        marketingValPct: Math.round(valPct * 10) / 10,
        marketingSubs: Object.values(byStage).reduce((acc, s) => acc + (s.subs || 0), 0),
        totalSubs: activeDeals.reduce((acc, d) => acc + dealSubs(d), 0),
      },
      topMarketingDeals: marketingDeals
        .filter(d => dealValue(d) > 0)
        .sort((a, b) => dealValue(b) - dealValue(a))
        .slice(0, 5)
        .map(d => ({
          name:        d.Deal_Name,
          stage:       d.Stage,
          value:       Math.round(dealValue(d)),
          subs:        dealSubs(d),
          closingDate: d.Closing_Date,
          owner:       ownerName(d),
          industry:    dealIndustry(d),
          accountId:   getAccId(d),
        })),
      byStage,
      totalByStage,
      bySource,
      byIndustry,
      byCampaign,
      campaignDetails,
      debug: {
        unmappedOwners: [...new Set(activeDeals.filter(d => dealIndustry(d) === "Sin asignar").map(d => typeof d.Owner === "object" ? d.Owner?.name : d.Owner))].sort(),
        activeDealsRawTotal:    activeDealsRaw.length,
        activeDealsFiltered:    activeDeals.length,
        marketingDealsActive:   marketingDeals.length,
        wonDealsWithCampaign:   wonDealsWithCamp,
        dealsWithCampaign:      dealsWithCamp,
        marketingAccountsFound: marketingAccounts.length,
        marketingUniqueAccounts: marketingAccIds.size,
        perChannelCounts,
      },
    });

  } catch (err) {
    console.error("zoho-pipeline:", err.message);
    res.status(500).json({ error: err.message });
  }
}
