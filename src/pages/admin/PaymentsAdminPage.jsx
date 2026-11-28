import { useState, useMemo } from "react";
import { motion } from "framer-motion";
import { RefreshCw, Filter, Download } from "lucide-react";
import { Panel, Input, Select } from "../../components/ui/index.jsx";
import { reportsApi, firmsApi, agentsApi } from "../../api/resources";
import { useApi } from "../../api/hooks";
import * as XLSX from "xlsx";

const today = new Date().toISOString().slice(0, 10);
const monthStart = today.slice(0, 8) + "01";

// Format Date safely without timezone shifting
const formatDate = (dateStr) => {
  if (!dateStr) return "—";
  try {
    const isoMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
    }
    const dmyMatch = dateStr.match(/^(\d{2})-(\d{2})-(\d{4})/);
    if (dmyMatch) {
      return dateStr;
    }
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = d.getFullYear();
    return `${day}-${month}-${year}`;
  } catch (e) {
    return dateStr;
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

export default function PaymentsAdminPage() {
  const [firmId, setFirmId] = useState("");
  const [agentId, setAgentId] = useState("");
  const [orderType, setOrderType] = useState(""); // "" = All, "sales" = Sales Orders, "purchase" = Purchase Orders
  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(today);

  const { data: firmsData } = useApi(() => firmsApi.list({ limit: 100 }), []);
  const { data: agentsData } = useApi(() => agentsApi.list({ limit: 100 }), []);
  const firms = Array.isArray(firmsData) ? firmsData : firmsData?.rows || [];
  const agents = Array.isArray(agentsData) ? agentsData : agentsData?.rows || [];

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

  // Filter out any records where no payment has been collected/received (Paid <= 0)
  // and format fields to match: Order # | Vendor / Party | GSTIN | Date | Total | Paid | Outstanding | Firm
  const rows = useMemo(() => {
    return rawRows
      .map((row, idx) => {
        const paidVal = Number(
          row.paid != null
            ? row.paid
            : Number(row.cash || 0) + Number(row.ac_amount || 0)
        );
        const totalVal = Number(row.total != null ? row.total : paidVal);
        const outstandingVal = Number(
          row.outstanding != null
            ? row.outstanding
            : Math.max(0, totalVal - paidVal)
        );
        const orderNum =
          row.order_number ||
          (row.order_type === "Purchase"
            ? `PO-${String(idx + 1).padStart(4, "0")}`
            : `SO-${String(idx + 1).padStart(4, "0")}`);
        const vendorOrParty = row.vendor || row.party_name || "—";
        const gstin = row.gstin || row.vendor_gstin || "";
        const firmName = row.firm || row.firm_name || "—";
        const dateVal = row.date || row.collection_date || row.order_date;

        return {
          ...row,
          order_number: orderNum,
          vendor: vendorOrParty,
          party_name: vendorOrParty,
          gstin: gstin,
          date: dateVal,
          total: totalVal,
          paid: paidVal,
          outstanding: outstandingVal,
          firm: firmName,
          order_type: row.order_type || (orderNum.startsWith("PO-") ? "Purchase" : "Sales"),
        };
      })
      .filter((row) => {
        // Only display records whose payment is collected or received (Paid > 0)
        if (Number(row.paid || 0) <= 0) return false;
        if (orderType === "sales" && row.order_type === "Purchase") return false;
        if (orderType === "purchase" && row.order_type === "Sales") return false;
        return true;
      });
  }, [rawRows, orderType]);

  // Dynamic summary calculated strictly from collected payments
  const summary = useMemo(() => {
    let totalPaid = 0;
    let totalOutstanding = 0;
    let totalOrderValue = 0;
    rows.forEach((r) => {
      totalPaid += Number(r.paid || 0);
      totalOutstanding += Number(r.outstanding || 0);
      totalOrderValue += Number(r.total || 0);
    });
    return {
      total_paid: totalPaid,
      total_outstanding: totalOutstanding,
      total_order_value: totalOrderValue,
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

    // Headers exactly as attached Excel format:
    // Order # | Vendor | GSTIN | Date | Total | Paid | Outstanding | Firm
    const headerRow = [
      "Order #",
      "Vendor",
      "GSTIN",
      "Date",
      "Total",
      "Paid",
      "Outstanding",
      "Firm",
    ];

    const sheetData = [];
    sheetData.push(headerRow);

    rows.forEach((row) => {
      const rowData = [
        row.order_number || "-",
        row.vendor || row.party_name || "—",
        row.gstin || "",
        formatDate(row.date),
        Number(row.total || 0),
        Number(row.paid || 0),
        Number(row.outstanding || 0),
        row.firm || "",
      ];
      sheetData.push(rowData);
    });

    // Summary totals row
    sheetData.push([
      "TOTAL",
      "",
      "",
      "",
      Number(summary.total_order_value || 0),
      Number(summary.total_paid || 0),
      Number(summary.total_outstanding || 0),
      "",
    ]);

    const worksheet = XLSX.utils.aoa_to_sheet(sheetData);

    // Set column widths matching Excel format
    worksheet["!cols"] = [
      { wch: 22 }, // Order #
      { wch: 32 }, // Vendor
      { wch: 18 }, // GSTIN
      { wch: 14 }, // Date
      { wch: 16 }, // Total
      { wch: 14 }, // Paid
      { wch: 16 }, // Outstanding
      { wch: 30 }, // Firm
    ];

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

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card bg-emerald-50 border border-emerald-100 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">
            Total Paid / Collected
          </p>
          <p className="text-2xl font-display font-bold text-emerald-700 mt-1">
            {formatAmount(summary.total_paid)}
          </p>
        </div>
        <div className="card bg-rose-50 border border-rose-100 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-rose-600">
            Total Outstanding
          </p>
          <p className="text-2xl font-display font-bold text-rose-700 mt-1">
            {formatAmount(summary.total_outstanding)}
          </p>
        </div>
        <div className="card bg-brand-50 border border-brand-100 shadow-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-brand-600">
            Total Order Value
          </p>
          <p className="text-2xl font-display font-bold text-brand-700 mt-1">
            {formatAmount(summary.total_order_value)}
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
                  <th className="text-left w-44">Order #</th>
                  <th className="text-left">Vendor</th>
                  <th className="text-left w-36">GSTIN</th>
                  <th className="text-left w-28">Date</th>
                  <th className="text-right w-32">Total</th>
                  <th className="text-right w-32">Paid</th>
                  <th className="text-right w-32">Outstanding</th>
                  <th className="text-left w-48">Firm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 bg-white">
                {rows.map((row, index) => {
                  const totalVal = Number(row.total || 0);
                  const paidVal = Number(row.paid || 0);
                  const outstandingVal = Number(row.outstanding || 0);

                  return (
                    <tr key={row.id || row.order_number || index}>
                      <td className="text-left font-mono font-semibold text-brand-700 text-xs whitespace-nowrap">
                        {row.order_number || "—"}
                      </td>
                      <td className="text-left font-medium text-slate-800">
                        {row.vendor || row.party_name || "—"}
                      </td>
                      <td className="text-left font-mono text-xs text-slate-500">
                        {row.gstin || "—"}
                      </td>
                      <td className="text-left whitespace-nowrap text-xs text-slate-600">
                        {formatDate(row.date)}
                      </td>
                      <td className="text-right font-mono font-semibold text-slate-800">
                        {formatAmount(totalVal)}
                      </td>
                      <td className="text-right font-mono font-semibold text-emerald-600">
                        {formatAmount(paidVal)}
                      </td>
                      <td className="text-right font-mono font-semibold text-rose-600">
                        {formatAmount(outstandingVal)}
                      </td>
                      <td className="text-left text-xs text-slate-600 whitespace-nowrap">
                        {row.firm || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
