import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import { RefreshCw, Filter, Download } from "lucide-react";
import { Panel, Input, Select } from "../../components/ui/index.jsx";
import { reportsApi, firmsApi, agentsApi, verticalsApi } from "../../api/resources";
import { useApi } from "../../api/hooks";
import XLSX from "xlsx-js-style";

const today = new Date().toISOString().slice(0, 10);
const monthStart = today.slice(0, 8) + "01";

// Format Date as DD-MM-YY safely without timezone shifting
const formatDate = (dateStr) => {
  if (!dateStr) return "—";
  try {
    const isoMatch = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1].slice(-2)}`;
    }
    const dmyMatch = String(dateStr).match(/^(\d{2})-(\d{2})-(\d{4})/);
    if (dmyMatch) {
      return `${dmyMatch[1]}-${dmyMatch[2]}-${dmyMatch[3].slice(-2)}`;
    }
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = String(d.getFullYear()).slice(-2);
    return `${day}-${month}-${year}`;
  } catch (e) {
    return String(dateStr);
  }
};

// Format amount to Indian standards with 2 decimal places
const formatAmount = (val) => {
  const num = Number(val);
  if (isNaN(num) || num === 0) return "0.00";
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
};

const formatWhole = (val) => {
  const num = Number(val);
  if (isNaN(num)) return "0";
  return String(Math.round(num * 100) / 100);
};

export default function PaymentsAdminPage() {
  const [firmId, setFirmId] = useState("");
  const [agentId, setAgentId] = useState("");
  const [orderType, setOrderType] = useState(""); // "" = All, "sales" = Sales Orders, "purchase" = Purchase Orders
  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(today);

  const { data: firmsData } = useApi(() => firmsApi.list({ limit: 100 }), []);
  const { data: agentsData } = useApi(() => agentsApi.list({ limit: 100 }), []);
  const { data: verticalsData } = useApi(() => verticalsApi.list(), []);
  const firms = Array.isArray(firmsData) ? firmsData : firmsData?.rows || [];
  const agents = Array.isArray(agentsData) ? agentsData : agentsData?.rows || [];
  const verticals = Array.isArray(verticalsData) ? verticalsData : verticalsData?.rows || [];

  const verticalLookup = useMemo(() => {
    const byId = {};
    verticals.forEach((v) => {
      if (v?.id != null && v?.name) byId[String(v.id)] = v.name;
    });

    const byAgentId = {};
    const byAgentName = {};
    agents.forEach((a) => {
      const vName =
        (Array.isArray(a.Verticals) && a.Verticals.length > 0
          ? a.Verticals.map((v) => v.name).join(", ")
          : null) ||
        byId[String(a.vertical_id)] ||
        a.vertical_name ||
        a.vertical ||
        "";
      if (!vName) return;
      if (a.id != null) byAgentId[String(a.id)] = vName;
      const aName = (a.User?.name || a.name || "").trim().toLowerCase();
      if (aName) byAgentName[aName] = vName;
    });

    return { byId, byAgentId, byAgentName };
  }, [verticals, agents]);

  const buildParams = () => {
    const p = { from_date: fromDate, to_date: toDate };
    if (firmId) p.firm_id = firmId;
    if (agentId) p.agent_id = agentId;
    return p;
  };

  const { data, loading, refetch } = useApi(
    () => reportsApi.collectionDetailed(buildParams()),
    [firmId, agentId, fromDate, toDate]
  );

  const rawRows = data?.rows || [];

  // Normalize rows to match report format:
  // SN | VERTICAL | DATE | PARTY NAME | ROUTE | DSR NAME | SALE | CASH | A/C | BALANCE | TOTAL
  const rows = useMemo(() => {
    return rawRows
      .map((row, idx) => {
        const payMethodLower = String(row.pay_method || row.payment_mode || "").toLowerCase();

        let cashVal =
          row.cash != null
            ? Number(row.cash || 0)
            : row.paid != null && payMethodLower === "cash"
            ? Number(row.paid || 0)
            : 0;

        let acVal =
          row.ac_amount != null
            ? Number(row.ac_amount || 0)
            : row.ac != null
            ? Number(row.ac || 0)
            : row.account != null
            ? Number(row.account || 0)
            : row.paid != null && payMethodLower !== "cash"
            ? Number(row.paid || 0)
            : 0;

        const paidFromRow = Number(row.paid ?? 0);
        const collectedVal = cashVal + acVal > 0 ? cashVal + acVal : paidFromRow;
        if (cashVal === 0 && acVal === 0 && collectedVal > 0) {
          if (payMethodLower === "cash") cashVal = collectedVal;
          else acVal = collectedVal;
        }

        const saleVal = Number(
          row.sale ??
            row.sale_amount ??
            row.order_total ??
            row.total_amount ??
            row.order_value ??
            (row.paid != null && row.total != null
              ? row.total
              : row.total != null && Number(row.total) >= collectedVal
              ? row.total
              : collectedVal)
        );

        const balanceVal = Number(
          row.balance ??
            row.remaining_balance ??
            row.outstanding ??
            row.outstanding_amount ??
            row.pending_amount ??
            Math.max(0, saleVal - collectedVal)
        );

        const dsrName =
          row.dsr_name ||
          row.salesman ||
          row.salesman_name ||
          row.agent_name ||
          row.Agent?.User?.name ||
          "";

        const verticalName =
          row.vertical ||
          row.vertical_name ||
          row.Vertical?.name ||
          verticalLookup.byId[String(row.vertical_id)] ||
          verticalLookup.byAgentId[String(row.agent_id)] ||
          verticalLookup.byAgentName[String(dsrName).trim().toLowerCase()] ||
          "";

        const partyName = row.party_name || row.party || row.vendor || "—";
        const routeName = row.route || row.route_name || row.party_route || row.area || "";
        const dateVal = row.date || row.collection_date || row.payment_date || row.order_date;
        const orderNum =
          row.order_number ||
          (row.order_type === "Purchase"
            ? `PO-${String(idx + 1).padStart(4, "0")}`
            : `SO-${String(idx + 1).padStart(4, "0")}`);

        return {
          ...row,
          order_number: orderNum,
          vertical: verticalName,
          date: dateVal,
          party_name: partyName,
          route: routeName,
          dsr_name: dsrName,
          sale: saleVal,
          cash: cashVal,
          ac_amount: acVal,
          balance: balanceVal,
          collected_total: collectedVal,
          paid: collectedVal,
          order_type: row.order_type || (orderNum.startsWith("PO-") ? "Purchase" : "Sales"),
        };
      })
      .filter((row) => {
        if (Number(row.collected_total || 0) <= 0) return false;
        if (orderType === "sales" && row.order_type === "Purchase") return false;
        if (orderType === "purchase" && row.order_type === "Sales") return false;
        return true;
      });
  }, [rawRows, orderType, verticalLookup]);

  // Dynamic summary calculated strictly from collected payments
  const summary = useMemo(() => {
    let totalSale = 0;
    let totalCash = 0;
    let totalAc = 0;
    let grandTotal = 0;
    rows.forEach((r) => {
      totalSale += Number(r.sale || 0);
      totalCash += Number(r.cash || 0);
      totalAc += Number(r.ac_amount || 0);
      grandTotal += Number(r.collected_total || 0);
    });
    return {
      total_sale: totalSale,
      total_cash: totalCash,
      total_ac: totalAc,
      grand_total: grandTotal,
    };
  }, [rows]);

  const firmOptions = [
    { label: "All Firms", value: "" },
    ...firms.map((f) => ({ label: f.name, value: String(f.id) })),
  ];
  const agentOptions = [
    { label: "All Sales Persons", value: "" },
    ...agents.map((a) => ({
      label: a.User?.name || a.name || `Sales Person ${a.id}`,
      value: String(a.id),
    })),
  ];
  const orderTypeOptions = [
    { label: "All Orders", value: "" },
    { label: "Sales Orders", value: "sales" },
    { label: "Purchase Orders", value: "purchase" },
  ];

  const exportToExcel = () => {
    const selectedFirm = firms.find((f) => String(f.id) === String(firmId));
    const selectedAgent = agents.find((a) => String(a.id) === String(agentId));

    const headerRow = [
      "SN",
      "VERTICAL",
      "DATE",
      "PARTY NAME",
      "ROUTE",
      "DSR NAME",
      "SALE",
      "CASH",
      "A/C",
      "BALANCE",
      "TOTAL",
    ];

    const thin = { style: "thin", color: { rgb: "000000" } };
    const medium = { style: "medium", color: { rgb: "000000" } };
    const baseFont = { name: "Calibri", sz: 11, color: { rgb: "000000" } };
    const boldFont = { ...baseFont, bold: true };
    const inrFormat = '"₹ "#,##0.00';

    const worksheet = {};
    const setCell = (r, c, cell) => {
      const ref = XLSX.utils.encode_cell({ r, c });
      worksheet[ref] = cell;
    };

    // Row 2 (r = 1): Header row A2:K2
    headerRow.forEach((title, c) => {
      setCell(1, c, {
        v: title,
        t: "s",
        s: {
          font: boldFont,
          alignment: { horizontal: "center", vertical: "center" },
          border: {
            top: medium,
            bottom: medium,
            left: c === 0 ? medium : thin,
            right: c === 10 ? medium : thin,
          },
        },
      });
    });

    // Data rows starting at Row 3 (r = 2)
    const lastDataRowIdx = 1 + rows.length; // 0-based
    rows.forEach((row, idx) => {
      const r = 2 + idx;
      const isLastData = idx === rows.length - 1;
      const rowBorder = (c) => ({
        top: thin,
        bottom: isLastData ? medium : thin,
        left: c === 0 ? medium : thin,
        right: c === 10 ? medium : thin,
      });

      setCell(r, 0, {
        v: idx + 1,
        t: "n",
        s: {
          font: baseFont,
          alignment: { horizontal: "right", vertical: "center" },
          border: rowBorder(0),
        },
      });
      setCell(r, 1, {
        v: row.vertical ? String(row.vertical).toUpperCase() : "",
        t: "s",
        s: {
          font: baseFont,
          alignment: { horizontal: "left", vertical: "center" },
          border: rowBorder(1),
        },
      });
      setCell(r, 2, {
        v: formatDate(row.date),
        t: "s",
        s: {
          font: baseFont,
          alignment: { horizontal: "center", vertical: "center" },
          border: rowBorder(2),
        },
      });
      setCell(r, 3, {
        v: row.party_name ? String(row.party_name).toUpperCase() : "",
        t: "s",
        s: {
          font: baseFont,
          alignment: { horizontal: "left", vertical: "center" },
          border: rowBorder(3),
        },
      });
      setCell(r, 4, {
        v: row.route ? String(row.route).toUpperCase() : "",
        t: "s",
        s: {
          font: baseFont,
          alignment: { horizontal: "left", vertical: "center" },
          border: rowBorder(4),
        },
      });
      setCell(r, 5, {
        v: row.dsr_name ? String(row.dsr_name).toUpperCase() : "",
        t: "s",
        s: {
          font: baseFont,
          alignment: { horizontal: "left", vertical: "center" },
          border: rowBorder(5),
        },
      });
      setCell(r, 6, {
        v: Number(row.sale || 0),
        t: "n",
        z: inrFormat,
        s: {
          font: baseFont,
          alignment: { horizontal: "right", vertical: "center" },
          border: rowBorder(6),
        },
      });
      setCell(r, 7, row.cash > 0
        ? {
            v: Number(row.cash),
            t: "n",
            s: {
              font: baseFont,
              alignment: { horizontal: "right", vertical: "center" },
              border: rowBorder(7),
            },
          }
        : {
            v: "",
            t: "s",
            s: { font: baseFont, border: rowBorder(7) },
          });
      setCell(r, 8, row.ac_amount > 0
        ? {
            v: Number(row.ac_amount),
            t: "n",
            s: {
              font: baseFont,
              alignment: { horizontal: "right", vertical: "center" },
              border: rowBorder(8),
            },
          }
        : {
            v: "",
            t: "s",
            s: { font: baseFont, border: rowBorder(8) },
          });
      setCell(r, 9, {
        v: Number(row.balance || 0),
        t: "n",
        s: {
          font: baseFont,
          alignment: { horizontal: "right", vertical: "center" },
          border: rowBorder(9),
        },
      });
      setCell(r, 10, {
        v: Number(row.collected_total || 0),
        t: "n",
        s: {
          font: baseFont,
          alignment: { horizontal: "right", vertical: "center" },
          border: rowBorder(10),
        },
      });
    });

    // Totals Row directly below data (1-based Excel row = totalRowExcel)
    const totalRowIdx = 2 + rows.length;
    const totalRowExcel = totalRowIdx + 1;
    const lastDataExcel = lastDataRowIdx + 1;

    setCell(totalRowIdx, 6, {
      v: Number(summary.total_sale || 0),
      t: "n",
      f: `SUM(G3:G${lastDataExcel})`,
      z: inrFormat,
      s: {
        font: boldFont,
        alignment: { horizontal: "right", vertical: "center" },
        border: { top: medium, bottom: medium, left: medium, right: thin },
      },
    });
    setCell(totalRowIdx, 7, {
      v: Number(summary.total_cash || 0),
      t: "n",
      f: `SUM(H3:H${lastDataExcel})`,
      z: inrFormat,
      s: {
        font: boldFont,
        alignment: { horizontal: "right", vertical: "center" },
        border: { top: medium, bottom: medium, left: thin, right: thin },
      },
    });
    setCell(totalRowIdx, 8, {
      v: Number(summary.total_ac || 0),
      t: "n",
      f: `SUM(I3:I${lastDataExcel})`,
      z: inrFormat,
      s: {
        font: boldFont,
        alignment: { horizontal: "right", vertical: "center" },
        border: { top: medium, bottom: medium, left: thin, right: thin },
      },
    });
    setCell(totalRowIdx, 9, {
      v: "",
      t: "s",
      s: {
        font: boldFont,
        border: { top: medium, bottom: medium, left: thin, right: thin },
      },
    });
    setCell(totalRowIdx, 10, {
      v: Number(summary.grand_total || 0),
      t: "n",
      f: `SUM(K3:K${lastDataExcel})`,
      s: {
        font: boldFont,
        alignment: { horizontal: "right", vertical: "center" },
        border: { top: medium, bottom: medium, left: thin, right: medium },
      },
    });

    // Right-side summary box at M3:N5 (r = 2, 3, 4; c = 12, 13)
    const summaryBoxRows = [
      { label: "CASH", val: Number(summary.total_cash || 0), formula: `H${totalRowExcel}` },
      { label: "ACCOUNT", val: Number(summary.total_ac || 0), formula: `I${totalRowExcel}` },
      { label: "TOTAL", val: Number(summary.grand_total || 0), formula: `K${totalRowExcel}` },
    ];

    summaryBoxRows.forEach((item, i) => {
      const r = 2 + i;
      const isTop = i === 0;
      const isBottom = i === summaryBoxRows.length - 1;
      setCell(r, 12, {
        v: item.label,
        t: "s",
        s: {
          font: baseFont,
          alignment: { horizontal: "left", vertical: "center" },
          border: {
            top: isTop ? medium : thin,
            bottom: isBottom ? medium : thin,
            left: medium,
            right: thin,
          },
        },
      });
      setCell(r, 13, {
        v: item.val,
        t: "n",
        f: item.formula,
        z: inrFormat,
        s: {
          font: isBottom ? boldFont : baseFont,
          alignment: { horizontal: "right", vertical: "center" },
          border: {
            top: isTop ? medium : thin,
            bottom: isBottom ? medium : thin,
            left: thin,
            right: medium,
          },
        },
      });
    });

    const maxRowIdx = Math.max(totalRowIdx, 4);
    worksheet["!ref"] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: maxRowIdx, c: 13 },
    });

    worksheet["!cols"] = [
      { wch: 7 },  // SN
      { wch: 12 }, // VERTICAL
      { wch: 11 }, // DATE
      { wch: 24 }, // PARTY NAME
      { wch: 16 }, // ROUTE
      { wch: 16 }, // DSR NAME
      { wch: 16 }, // SALE
      { wch: 14 }, // CASH
      { wch: 14 }, // A/C
      { wch: 12 }, // BALANCE
      { wch: 12 }, // TOTAL
      { wch: 6 },  // Spacer L
      { wch: 12 }, // CASH / ACCOUNT / TOTAL label
      { wch: 16 }, // Summary value
    ];

    worksheet["!rows"] = [{ hpt: 18 }, { hpt: 22 }];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Payment Records");
    const fileSuffix = selectedAgent
      ? `-${selectedAgent.User?.name || selectedAgent.name}`
      : selectedFirm
      ? `-${selectedFirm.name}`
      : "";
    XLSX.writeFile(
      workbook,
      `payment-records-${fromDate}-to-${toDate}${fileSuffix}.xlsx`
    );
  };

  return (
    <div className="space-y-6">
      <motion.div initial={{ y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-600 mb-1">
          Admin
        </p>
        <h1 className="font-display font-bold text-2xl text-slate-900">
          Payment Records
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          All collected payments and outstanding recoveries (orders with received payment)
        </p>
      </motion.div>

      <div className="card-lg">
        <p className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-4 flex items-center gap-2">
          <Filter size={12} /> Filters
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 items-end">
          <Input label="From Date" type="date" value={fromDate} onChange={setFromDate} />
          <Input label="To Date" type="date" value={toDate} onChange={setToDate} />
          <Select label="Firm" value={firmId} options={firmOptions} onChange={setFirmId} />
          <Select label="Sales Person" value={agentId} options={agentOptions} onChange={setAgentId} />
          <Select label="Order Type" value={orderType} options={orderTypeOptions} onChange={setOrderType} />
          <button onClick={refetch} disabled={loading} className="btn-secondary h-11 justify-center">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <div className="card bg-slate-50 border border-slate-200 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Total Sale
          </p>
          <p className="text-2xl font-display font-bold text-slate-800 mt-1">
            ₹ {formatAmount(summary.total_sale)}
          </p>
        </div>
        <div className="card bg-emerald-50 border border-emerald-100 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">
            Cash Collection
          </p>
          <p className="text-2xl font-display font-bold text-emerald-700 mt-1">
            ₹ {formatAmount(summary.total_cash)}
          </p>
        </div>
        <div className="card bg-blue-50 border border-blue-100 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600">
            Account (A/C) Collection
          </p>
          <p className="text-2xl font-display font-bold text-blue-700 mt-1">
            ₹ {formatAmount(summary.total_ac)}
          </p>
        </div>
        <div className="card bg-brand-50 border border-brand-100 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-brand-600">
            Total Collected
          </p>
          <p className="text-2xl font-display font-bold text-brand-700 mt-1">
            ₹ {formatAmount(summary.grand_total)}
          </p>
        </div>
      </div>

      <Panel
        title="Payment Records"
        subtitle={`${rows.length} collected records`}
        action={
          rows.length > 0 && (
            <button
              onClick={exportToExcel}
              className="btn-secondary h-9 px-3 text-xs flex items-center gap-1.5"
            >
              <Download size={13} />
              Export Report
            </button>
          )
        }
      >
        {loading ? (
          <div className="py-10 text-center">
            <div className="h-6 w-6 border-2 border-brand-600 border-t-transparent rounded-full animate-spin mx-auto" />
          </div>
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">
            No collected payment records for selected range.
          </p>
        ) : (
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="text-left w-12">SN</th>
                  <th className="text-left">VERTICAL</th>
                  <th className="text-left w-24">DATE</th>
                  <th className="text-left">PARTY NAME</th>
                  <th className="text-left">ROUTE</th>
                  <th className="text-left">DSR NAME</th>
                  <th className="text-right w-32">SALE</th>
                  <th className="text-right w-28">CASH</th>
                  <th className="text-right w-28">A/C</th>
                  <th className="text-right w-28">BALANCE</th>
                  <th className="text-right w-28">TOTAL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 bg-white">
                {rows.map((row, index) => (
                  <tr key={row.id || row.order_number || index}>
                    <td className="text-left font-semibold text-slate-500">
                      {index + 1}
                    </td>
                    <td className="text-left text-xs font-medium text-slate-600 uppercase">
                      {row.vertical || "—"}
                    </td>
                    <td className="text-left whitespace-nowrap text-xs text-slate-600">
                      {formatDate(row.date)}
                    </td>
                    <td className="text-left font-medium text-slate-800 uppercase">
                      {row.party_name || "—"}
                    </td>
                    <td className="text-left text-xs text-slate-600 uppercase">
                      {row.route || "—"}
                    </td>
                    <td className="text-left font-semibold text-slate-700 uppercase">
                      {row.dsr_name || "—"}
                    </td>
                    <td className="text-right font-mono font-semibold text-slate-800 whitespace-nowrap">
                      ₹ {formatAmount(row.sale)}
                    </td>
                    <td className="text-right font-mono font-semibold text-emerald-600">
                      {row.cash > 0 ? formatWhole(row.cash) : ""}
                    </td>
                    <td className="text-right font-mono font-semibold text-blue-600">
                      {row.ac_amount > 0 ? formatWhole(row.ac_amount) : ""}
                    </td>
                    <td className="text-right font-mono font-semibold text-rose-600">
                      {formatWhole(row.balance)}
                    </td>
                    <td className="text-right font-mono font-bold text-brand-700">
                      {formatWhole(row.collected_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold border-t-2 border-slate-200">
                  <td colSpan={6} className="text-right text-xs uppercase text-slate-500">
                    Total
                  </td>
                  <td className="text-right font-mono text-slate-900 whitespace-nowrap">
                    ₹ {formatAmount(summary.total_sale)}
                  </td>
                  <td className="text-right font-mono text-emerald-700 whitespace-nowrap">
                    ₹ {formatAmount(summary.total_cash)}
                  </td>
                  <td className="text-right font-mono text-blue-700 whitespace-nowrap">
                    ₹ {formatAmount(summary.total_ac)}
                  </td>
                  <td />
                  <td className="text-right font-mono text-brand-700">
                    {formatWhole(summary.grand_total)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
