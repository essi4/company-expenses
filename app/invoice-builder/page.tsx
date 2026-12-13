"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { toPng } from "html-to-image";
import jsPDF from "jspdf";
import { calculateInvoiceTotals, type InvoiceEntry, type InvoiceStatus } from "../../lib/invoice";
import { generateDocumentNumber, nextTemporarySequence } from "../../lib/document-number";
import { createClient } from "../../lib/supabase/client";
import { deleteOfflineDraft, loadOfflineDraft, saveOfflineDraft } from "../../lib/offline-drafts";

type Row = {
  id: number;
  date: string;
  description: string;
  amount: string;
};

type SignatureData = { image: string; name: string; signedAt: string };

type Draft = {
  company: string;
  title: string;
  invoiceNo: string;
  issueDate: string;
  reportYear?: string;
  reportMonth?: string;
  received: string;
  status: InvoiceStatus;
  buyer: string;
  note: string;
  rows: Row[];
  signature: SignatureData;
};

const DRAFT_KEY = "company-expenses:invoice-builder:draft:v1";

const invoiceDraftKey = (documentId: string | null) =>
  documentId ? `invoice-builder:${documentId}` : "invoice-builder:new";

const money = (value: number) => new Intl.NumberFormat("fa-IR").format(Math.round(value || 0));

const digits = (value: string) =>
  value
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

const emptyRow = (id: number): Row => ({
  id,
  date: "۱۴۰۵/۰۷/۱۰",
  description: "",
  amount: "",
});

const initialRows: Row[] = [
  { id: 1, date: "۱۴۰۵/۰۶/۰۷", description: "ناهار تل بارگاه", amount: "۷۰۰۰۰۰" },
  { id: 2, date: "۱۴۰۵/۰۶/۱۱", description: "ناهار سایت چاه ماهی", amount: "۱۱۶۰۰۰۰" },
  { id: 3, date: "۱۴۰۵/۰۶/۱۶", description: "ناهار تل بارگاه", amount: "۷۰۰۰۰۰" },
  { id: 4, date: "۱۴۰۵/۰۶/۱۷", description: "باطری قلم نوری", amount: "۲۵۰۰۰۰" },
  { id: 5, date: "۱۴۰۵/۰۶/۲۶", description: "کاغذ A4", amount: "۱۰۰۰۰۰۰" },
  { id: 6, date: "۱۴۰۵/۰۶/۳۱", description: "ناهار لایزنگان", amount: "۵۵۰۰۰۰" },
  { id: 7, date: "۱۴۰۵/۰۶/۳۱", description: "پر کردن پیک‌نیک", amount: "۳۰۰۰۰۰" },
  { id: 8, date: "۱۴۰۵/۰۷/۰۱", description: "خودرو ابراهیم رستگار", amount: "۲۰۰۰۰۰۰" },
  { id: 9, date: "۱۴۰۵/۰۷/۱۰", description: "کاغذ A4", amount: "۱۱۰۰۰۰۰" },
];

const defaultDraft: Draft = {
  company: "Alborz",
  title: "صورت‌حساب و فاکتور هزینه‌های اجرایی و تجهیزات",
  invoiceNo: "ASL-1405-083",
  issueDate: "۱۴۰۵/۰۷/۱۰",
  received: "۴۰۰۰۰۰۰",
  status: "review",
  buyer: "واحد / پروژه دریافت‌کننده",
  note: "",
  rows: initialRows,
  signature: { image: "", name: "", signedAt: "" },
};

export default function InvoiceBuilderPage() {
  const searchParams = useSearchParams();
  const documentId = searchParams.get("id");
  const [savedDocumentId, setSavedDocumentId] = useState<string | null>(documentId);
  const [company, setCompany] = useState(defaultDraft.company);
  const [title, setTitle] = useState(defaultDraft.title);
  const [invoiceNo, setInvoiceNo] = useState(defaultDraft.invoiceNo);
  const [issueDate, setIssueDate] = useState(defaultDraft.issueDate);
  const [reportYear, setReportYear] = useState("1405");
  const [reportMonth, setReportMonth] = useState("7");
  const [received, setReceived] = useState(defaultDraft.received);
  const [status, setStatus] = useState<InvoiceStatus>(defaultDraft.status);
  const [buyer, setBuyer] = useState(defaultDraft.buyer);
  const [note, setNote] = useState(defaultDraft.note);
  const [rows, setRows] = useState<Row[]>(defaultDraft.rows);
  const [signature, setSignature] = useState<SignatureData>(defaultDraft.signature);
  const [isEditing, setIsEditing] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState<Draft>(defaultDraft);
  const [hasLocalDraft, setHasLocalDraft] = useState(false);
  const [offlineUserId, setOfflineUserId] = useState<string | null>(null);
  const [offlineStatus, setOfflineStatus] = useState<"local-draft" | "pending-sync" | "synced" | null>(null);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [exporting, setExporting] = useState(false);
  const invoiceRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (documentId) return;
    const requestedYear = searchParams.get("year");
    const requestedMonth = searchParams.get("month");
    if (requestedYear && /^(13|14)\\d{2}$/.test(requestedYear)) setReportYear(requestedYear);
    if (requestedMonth && /^(?:[1-9]|1[0-2])$/.test(requestedMonth)) setReportMonth(requestedMonth);
  }, [documentId, searchParams]);

  useEffect(() => {
    if (documentId) {
      setSavedDocumentId(documentId);
      (async () => {
        try {
          const supabase = createClient();
          const { data: { session } } = await supabase.auth.getSession();
          const userId = session?.user?.id;
          if (userId) {
            setOfflineUserId(userId);
            const currentRecord = await loadOfflineDraft<Draft>(userId, invoiceDraftKey(documentId));
            const legacyRecord = currentRecord ? null : await loadOfflineDraft<Draft>(userId, "invoice-builder");
            const localRecord = currentRecord ?? (legacyRecord?.documentId === documentId ? legacyRecord : null);
            if (localRecord && localRecord.status !== "synced") {
              const localDraft = localRecord.data;
              setSavedDocumentId(localRecord.documentId);
              setCompany(localDraft.company);
              setTitle(localDraft.title);
              setInvoiceNo(localDraft.invoiceNo);
              setIssueDate(localDraft.issueDate);
              const localDate = digits(localDraft.issueDate ?? "۱۴۰۵/۰۷/۱۰").match(/(13\d{2}|14\d{2})[/-](\d{1,2})/);
              setReportYear(String(localDraft.reportYear ?? localDate?.[1] ?? "1405"));
              setReportMonth(String(localDraft.reportMonth ?? localDate?.[2] ?? "7"));
              setReceived(localDraft.received);
              setStatus(localDraft.status);
              setBuyer(localDraft.buyer);
              setNote(localDraft.note ?? "");
              setRows(localDraft.rows);
              setSignature(localDraft.signature ?? defaultDraft.signature);
              setSavedSnapshot({ ...localDraft, note: localDraft.note ?? "", signature: localDraft.signature ?? defaultDraft.signature });
              setPendingRequestId(localRecord.requestId ?? null);
              setOfflineStatus(localRecord.status);
              setHasLocalDraft(true);
              setIsEditing(true);
              setMessage(localRecord.documentId === documentId
                ? "تغییرات ذخیره‌نشده این فاکتور از حافظه گوشی بازیابی شد."
                : "یک پیش‌نویس محلی ارسال‌نشده بازیابی شد؛ ابتدا آن را همگام کنید، سپس سند دیگر را باز کنید.");
              return;
            }
          }
          const response = await fetch(`/api/documents?id=${encodeURIComponent(documentId)}`, { cache: "no-store" });
          const result = await response.json();
          if (!response.ok || !result.success) throw new Error(result.message || "دریافت فاکتور ناموفق بود");
          const doc = result.data;
          if (doc?.type !== "invoice") throw new Error("این سند فاکتور نیست.");
          const draft = typeof doc.payload_json === "string" ? JSON.parse(doc.payload_json) : doc.payload_json;
          if (!draft || !Array.isArray(draft.rows)) throw new Error("اطلاعات فاکتور ناقص است.");
          setCompany(draft.company ?? "");
          setTitle(draft.title ?? doc.title ?? "");
          setInvoiceNo(draft.invoiceNo ?? doc.document_number ?? "");
          setIssueDate(draft.issueDate ?? doc.issued_at ?? "");
          const legacyDate = digits(draft.issueDate ?? doc.issued_at ?? "۱۴۰۵/۰۷/۱۰").match(/(13\d{2}|14\d{2})[/-](\d{1,2})/);
          setReportYear(String(draft.reportYear ?? legacyDate?.[1] ?? "1405"));
          setReportMonth(String(draft.reportMonth ?? legacyDate?.[2] ?? "7"));
          setReceived(draft.received ?? "");
          setStatus(draft.status ?? doc.status ?? "draft");
          setBuyer(draft.buyer ?? "");
          setNote(draft.note ?? "");
          setRows(draft.rows);
          setSignature(draft.signature ?? defaultDraft.signature);
          const normalized = { ...draft, note: draft.note ?? "", signature: draft.signature ?? defaultDraft.signature };
          setSavedSnapshot(normalized);
          setHasLocalDraft(false);
          setIsEditing(false);
          setMessage("فاکتور از سوابق ماه باز شد.");
        } catch (error) {
          setMessage(error instanceof Error ? error.message : "دریافت فاکتور ناموفق بود");
        }
      })();
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const { data: { session } } = await supabase.auth.getSession();
        if (cancelled) return;
        const userId = session?.user?.id;
        if (!userId) {
          setMessage("برای بازیابی پیش‌نویس آفلاین ابتدا وارد حساب شوید.");
          return;
        }
        setOfflineUserId(userId);
        const currentRecord = await loadOfflineDraft<Draft>(userId, invoiceDraftKey(null));
        const legacyRecord = currentRecord ? null : await loadOfflineDraft<Draft>(userId, "invoice-builder");
        const record = currentRecord ?? (legacyRecord?.documentId == null ? legacyRecord : null);
        if (cancelled || !record || !record.data || !Array.isArray(record.data.rows)) return;
        const draft = record.data;
        setCompany(draft.company);
        setTitle(draft.title);
        setInvoiceNo(draft.invoiceNo);
        setIssueDate(draft.issueDate);
        const legacyDate = digits(draft.issueDate ?? "۱۴۰۵/۰۷/۱۰").match(/(13\d{2}|14\d{2})[/-](\d{1,2})/);
        setReportYear(String(draft.reportYear ?? legacyDate?.[1] ?? "1405"));
        setReportMonth(String(draft.reportMonth ?? legacyDate?.[2] ?? "7"));
        setReceived(draft.received);
        setStatus(draft.status);
        setBuyer(draft.buyer);
        setNote(draft.note ?? "");
        setRows(draft.rows);
        setSignature(draft.signature ?? defaultDraft.signature);
        setSavedSnapshot({ ...draft, note: draft.note ?? "", signature: draft.signature ?? defaultDraft.signature });
        setSavedDocumentId(record.documentId);
        setPendingRequestId(record.requestId ?? null);
        setOfflineStatus(record.status);
        setHasLocalDraft(true);
        setMessage(record.status === "pending-sync"
          ? "پیش‌نویس روی گوشی ذخیره شده و هنوز به سرور ارسال نشده است."
          : "پیش‌نویس ذخیره‌شده روی گوشی بازیابی شد.");
      } catch {
        if (!cancelled) setMessage("بازیابی پیش‌نویس آفلاین ناموفق بود؛ اطلاعات قبلی حذف نشده است.");
      }
    })();
    return () => { cancelled = true; };
  }, [documentId]);

  const snapshot = (): Draft => ({
    company,
    title,
    invoiceNo,
    issueDate,
    reportYear,
    reportMonth,
    received,
    status,
    buyer,
    note,
    rows,
    signature,
  });

  useEffect(() => {
    if (!offlineUserId || !isEditing) return;
    const timeout = window.setTimeout(() => {
      void saveOfflineDraft(
        offlineUserId,
        invoiceDraftKey(savedDocumentId),
        snapshot(),
        offlineStatus === "pending-sync" ? "pending-sync" : "local-draft",
        savedDocumentId,
        pendingRequestId,
      ).then(() => {
        setHasLocalDraft(true);
        if (offlineStatus !== "pending-sync") setOfflineStatus("local-draft");
      }).catch(() => {
        setMessage("ذخیره خودکار روی گوشی انجام نشد؛ فعلاً صفحه را نبندید.");
      });
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [offlineUserId, isEditing, company, title, invoiceNo, issueDate, reportYear, reportMonth, received, status, buyer, note, rows, signature, savedDocumentId, offlineStatus, pendingRequestId]);

  const startEditing = () => {
    setSavedSnapshot(snapshot());
    setIsEditing(true);
    setMessage("");
  };

  const cancelEditing = () => {
    const draft = savedSnapshot;
    setCompany(draft.company);
    setTitle(draft.title);
    setInvoiceNo(draft.invoiceNo);
    setIssueDate(draft.issueDate);
    const legacyDate = digits(draft.issueDate ?? "۱۴۰۵/۰۷/۱۰").match(/(13\d{2}|14\d{2})[/-](\d{1,2})/);
    setReportYear(String(draft.reportYear ?? legacyDate?.[1] ?? "1405"));
    setReportMonth(String(draft.reportMonth ?? legacyDate?.[2] ?? "7"));
    setReceived(draft.received);
    setStatus(draft.status);
    setBuyer(draft.buyer);
    setNote(draft.note ?? "");
    setRows(draft.rows);
    setSignature(draft.signature ?? defaultDraft.signature);
    setIsEditing(false);
    setMessage("تغییرات ذخیره‌نشده لغو شد.");
  };

  const saveDraft = async () => {
    const draft = snapshot();
    const year = digits(reportYear).trim();
    const monthNumber = Number(digits(reportMonth));
    const monthKey = /^14\d{2}$/.test(year) && Number.isInteger(monthNumber) && monthNumber >= 1 && monthNumber <= 12
      ? `${year}-${String(monthNumber).padStart(2, "0")}`
      : "";
    if (!monthKey) {
      setMessage("سال و ماه گزارش را درست انتخاب کنید.");
      return;
    }

    if (!offlineUserId) {
      setMessage("نشست کاربری برای ذخیره امن پیش‌نویس پیدا نشد. دوباره وارد حساب شوید.");
      return;
    }

    const isRetryingCreate = !savedDocumentId && Boolean(pendingRequestId);
    const requestId = savedDocumentId ? null : pendingRequestId ?? crypto.randomUUID();

    try {
      await saveOfflineDraft(offlineUserId, invoiceDraftKey(savedDocumentId), draft, "pending-sync", savedDocumentId, requestId);
      setHasLocalDraft(true);
      setOfflineStatus("pending-sync");
      setPendingRequestId(requestId);
    } catch {
      setMessage("ذخیره روی گوشی ناموفق بود؛ برای جلوگیری از گم‌شدن اطلاعات، ارسال به سرور انجام نشد.");
      return;
    }

    try {
      const payload = {
        type: "invoice",
        document_number: invoiceNo,
        issued_at: issueDate,
        month_key: monthKey,
        status,
        title,
        total_amount: total,
        total_days: 0,
        payload_json: draft,
      };
      const response = await fetch(savedDocumentId ? `/api/documents?id=${encodeURIComponent(savedDocumentId)}` : "/api/documents", {
        method: savedDocumentId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(savedDocumentId ? payload : { ...payload, id: requestId }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || "ذخیره فاکتور ناموفق بود");
      const confirmedId = result.data?.id || savedDocumentId || requestId;
      if (!confirmedId) throw new Error("شناسه فاکتور برای همگام‌سازی پیدا نشد.");
      if (isRetryingCreate) {
        const updateResponse = await fetch(`/api/documents?id=${encodeURIComponent(confirmedId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const updateResult = await updateResponse.json();
        if (!updateResponse.ok || !updateResult.success || updateResult.data?.changes === 0) {
          throw new Error(updateResult.message || "به‌روزرسانی فاکتور پس از ارسال مجدد ناموفق بود.");
        }
      }
      setSavedDocumentId(confirmedId);
      setPendingRequestId(null);
      await saveOfflineDraft(offlineUserId, invoiceDraftKey(confirmedId), draft, "synced", confirmedId, null);
      if (!savedDocumentId) await deleteOfflineDraft(offlineUserId, invoiceDraftKey(null));
      setOfflineStatus("synced");
      setSavedSnapshot(draft);
      setHasLocalDraft(true);
      setIsEditing(false);
      setMessage("فاکتور در D1 ذخیره شد و نسخه محلی هم نگهداری شد.");
    } catch (error) {
      setHasLocalDraft(true);
      setOfflineStatus("pending-sync");
      setMessage("فاکتور روی گوشی ذخیره شد، اما ارسال به سرور انجام نشد. پس از اتصال اینترنت، دکمه «همگام‌سازی پیش‌نویس» را بزنید.");
    }
  };

  const updateSignature = (patch: Partial<SignatureData>) =>
    setSignature((current) => ({ ...current, ...patch }));

  const clearSignature = () => updateSignature({ image: "", signedAt: "" });

  const clearLocalDraft = async () => {
    if (!offlineUserId) {
      setMessage("حساب کاربری برای پاک کردن پیش‌نویس محلی مشخص نیست.");
      return;
    }
    try {
      await deleteOfflineDraft(offlineUserId, invoiceDraftKey(savedDocumentId));
      await deleteOfflineDraft(offlineUserId, "invoice-builder");
      window.localStorage.removeItem(DRAFT_KEY);
      setHasLocalDraft(false);
      setOfflineStatus(null);
      setPendingRequestId(null);
      setMessage("پیش‌نویس محلی پاک شد؛ اطلاعات فعلی صفحه حفظ شده است.");
    } catch {
      setMessage("پاک کردن پیش‌نویس محلی ناموفق بود.");
    }
  };

  const invoiceEntries = useMemo<InvoiceEntry[]>(
    () => [
      {
        id: "deposit-1",
        kind: "deposit",
        date: issueDate,
        description: "مبلغ دریافتی شرکت",
        amount: Number(digits(received).replace(/[,٬]/g, "") || 0),
      },
      ...rows.map((row) => ({
        id: String(row.id),
        kind: "expense" as const,
        date: row.date,
        description: row.description,
        amount: Number(digits(row.amount).replace(/[,٬]/g, "") || 0),
      })),
    ],
    [issueDate, received, rows],
  );

  const totals = useMemo(() => calculateInvoiceTotals(invoiceEntries), [invoiceEntries]);
  const receivedValue = totals.totalDeposit;
  const total = totals.totalExpense;
  const balance = totals.balance;

  const updateRow = (id: number, patch: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const addRow = () =>
    setRows((current) => [...current, emptyRow(Math.max(0, ...current.map((row) => row.id)) + 1)]);

  const removeRow = (id: number) => setRows((current) => current.filter((row) => row.id !== id));

  const generateNextDocumentNumber = () => {
    const sequence = nextTemporarySequence(1405, "ASL");
    setInvoiceNo(generateDocumentNumber(1405, sequence, "ASL"));
    setMessage("شماره موقت جدید تولید شد.");
  };

  const exportImage = async () => {
    if (!invoiceRef.current || isEditing) return;
    setExporting(true);
    document.body.classList.add("document-export");
    try {
      const dataUrl = await toPng(invoiceRef.current, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: "#ffffff",
      });
      const link = document.createElement("a");
      link.download = `${invoiceNo || "invoice"}.png`;
      link.href = dataUrl;
      link.click();
    } finally {
      document.body.classList.remove("document-export");
      setExporting(false);
    }
  };

  const exportPdf = async () => {
    if (!invoiceRef.current || isEditing) return;
    setExporting(true);
    document.body.classList.add("document-export");
    try {
      const dataUrl = await toPng(invoiceRef.current, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: "#ffffff",
      });
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageWidth = 210;
      const pageHeight = 297;
      const margin = 8;
      const imageWidth = pageWidth - margin * 2;
      const imageHeight = (invoiceRef.current.scrollHeight / invoiceRef.current.scrollWidth) * imageWidth;
      const usableHeight = pageHeight - margin * 2;
      let offset = 0;
      while (offset < imageHeight) {
        if (offset > 0) pdf.addPage();
        pdf.addImage(dataUrl, "PNG", margin, margin - offset, imageWidth, imageHeight, undefined, "FAST");
        offset += usableHeight;
      }
      pdf.save(`${invoiceNo || "invoice"}.pdf`);
    } finally {
      document.body.classList.remove("document-export");
      setExporting(false);
    }
  };

  return (
    <main dir="rtl" className="min-h-screen bg-[#e9f0f5] text-slate-900">
      <div className="mx-auto max-w-6xl px-4 py-5 print:max-w-none print:px-0 print:py-0">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div>
            <p className="text-xs font-black tracking-wide text-[#0f766e]">مدیریت مالی Alborz</p>
            <h1 className="mt-0.5 text-2xl font-black tracking-tight text-[#102a43]">سازنده فاکتور</h1>
            <p className="mt-1 text-xs text-slate-500">
              {hasLocalDraft ? "پیش‌نویس محلی موجود است" : "فاکتور جدید"}
              {message ? ` · ${message}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => (window.location.href = "/")} className="rounded-xl bg-white px-4 py-2 font-bold text-[#102a43] shadow-sm ring-1 ring-slate-200 hover:bg-slate-50">
              ← داشبورد
            </button>
            {!isEditing ? (
              <>
                {offlineStatus === "pending-sync" && (
                  <button onClick={saveDraft} className="rounded-xl bg-amber-600 px-4 py-2 font-bold text-white shadow-sm hover:bg-amber-700">
                    ↻ همگام‌سازی پیش‌نویس
                  </button>
                )}
                <button onClick={startEditing} className="rounded-xl bg-[#102a43] px-4 py-2 font-bold text-white shadow-sm hover:bg-[#0b2033]">
                  ✏️ ویرایش فاکتور
                </button>
              </>
            ) : (
              <>
                <button onClick={saveDraft} className="rounded-xl bg-teal-700 px-4 py-2 font-bold text-white shadow-sm hover:bg-teal-800">
                  💾 ذخیره موقت
                </button>
                <button onClick={cancelEditing} className="rounded-xl bg-white px-4 py-2 font-bold ring-1 ring-slate-200">
                  ↩ لغو ویرایش
                </button>
              </>
            )}
            <button
              onClick={exportPdf}
              disabled={exporting || isEditing}
              title={isEditing ? "ابتدا تغییرات را ذخیره کنید" : "خروجی PDF"}
              className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white disabled:opacity-40"
            >
              {exporting ? "در حال آماده‌سازی…" : "📄 PDF"}
            </button>
            <button
              onClick={exportImage}
              disabled={exporting || isEditing}
              title={isEditing ? "ابتدا تغییرات را ذخیره کنید" : "خروجی تصویر"}
              className="rounded-xl bg-[#245f73] px-4 py-2 font-bold text-white shadow-sm hover:bg-[#1c4f61] disabled:opacity-40"
            >
              🖼 تصویر
            </button>
            {isEditing && (
              <button onClick={addRow} className="rounded-xl bg-white px-4 py-2 font-bold ring-1 ring-slate-200">
                ＋ ردیف هزینه
              </button>
            )}
            <button
              onClick={() => window.print()}
              disabled={isEditing}
              className="rounded-xl bg-[#102a43] px-4 py-2 font-bold text-white shadow-sm hover:bg-[#0b2033] disabled:opacity-40"
            >
              🖨 چاپ / ذخیره PDF
            </button>
          </div>
        </div>

        <section className="mb-4 grid gap-3 rounded-2xl border border-teal-100 bg-white p-4 shadow-sm ring-1 ring-slate-200 print:hidden sm:grid-cols-2">
          <label className="block">
            <span className="label">سال گزارش</span>
            <select value={reportYear} onChange={(e) => setReportYear(e.target.value)} className="input" aria-label="سال گزارش فاکتور">
              {Array.from({ length: 26 }, (_, index) => String(1390 + index)).map((year) => (
                <option key={year} value={year}>{year.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">ماه گزارش</span>
            <select value={reportMonth} onChange={(e) => setReportMonth(e.target.value)} className="input" aria-label="ماه گزارش فاکتور">
              {["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"].map((name, index) => (
                <option key={name} value={String(index + 1)}>{name}</option>
              ))}
            </select>
          </label>
        </section>

        {isEditing && (
          <section className="mb-4 grid gap-3 rounded-2xl bg-white p-4 ring-1 ring-slate-200 print:hidden sm:grid-cols-2 lg:grid-cols-4">
            <label className="block">
              <span className="label">نام شرکت</span>
              <input value={company} onChange={(e) => setCompany(e.target.value)} className="input" />
            </label>
            <label className="block">
              <span className="label">شماره سند</span>
              <div className="flex gap-2">
                <input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} className="input" />
                <button type="button" onClick={generateNextDocumentNumber} className="shrink-0 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white">
                  شماره جدید
                </button>
              </div>
            </label>
            <label className="block">
              <span className="label">تاریخ صدور</span>
              <input value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className="input" />
            </label>
            <label className="block">
              <span className="label">وضعیت</span>
              <select value={status} onChange={(e) => setStatus(e.target.value as InvoiceStatus)} className="input">
                <option value="draft">پیش‌نویس</option>
                <option value="review">در حال بررسی</option>
                <option value="final">نهایی</option>
                <option value="paid">پرداخت‌شده</option>
              </select>
            </label>
            <label className="block sm:col-span-2 lg:col-span-4">
              <span className="label">عنوان فاکتور</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} className="input" />
            </label>
            <label className="block">
              <span className="label">دریافت‌کننده / پروژه</span>
              <input value={buyer} onChange={(e) => setBuyer(e.target.value)} className="input" />
            </label>
            <label className="block sm:col-span-2">
              <span className="label">مبلغ دریافتی شرکت (تومان)</span>
              <input inputMode="numeric" value={received} onChange={(e) => setReceived(e.target.value)} className="input" />
            </label>
            <label className="block sm:col-span-2 lg:col-span-4">
              <span className="label">توضیحات / یادداشت</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} className="input min-h-20 resize-y" placeholder="اگر لازم است توضیح یا مورد دیگری به فاکتور اضافه شود، اینجا بنویسید." />
            </label>
          </section>
        )}

        <article ref={invoiceRef} className="invoice-paper overflow-hidden rounded-2xl bg-white p-5 shadow-2xl shadow-[#102a43]/15 ring-1 ring-[#c9dddd] print:rounded-none print:shadow-none print:ring-0 sm:p-8">
          <header className="flex flex-col gap-4 border-b-2 border-[#0f766e] pb-5 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-2xl font-black tracking-tight text-[#102a43]">{company}</h2>
              <p className="mt-1 text-sm font-bold text-slate-600">{title}</p>
              <p className="mt-1 text-xs text-slate-500">دریافت‌کننده: {buyer}</p>
            </div>
            <div className="text-sm leading-7 text-slate-600 sm:text-left">
              <div>شماره سند: <b className="text-slate-900">{invoiceNo}</b></div>
              <div>تاریخ صدور: <b className="text-slate-900">{issueDate}</b></div>
              <div>وضعیت: <b className="text-slate-900">{statusLabel(status)}</b></div>
            </div>
          </header>

          <div className="my-6 grid gap-3 sm:grid-cols-3">
            <Summary label="مبلغ دریافتی شرکت" value={money(receivedValue)} />
            <Summary label="جمع کل هزینه‌ها" value={money(total)} />
            <Summary label="مانده طلب تنخواه‌دار" value={money(balance)} highlight />
          </div>

          {note.trim() && (
            <section className="mb-5 rounded-xl border border-[#d9e3eb] bg-[#f5f8fb] p-3">
              <div className="text-sm font-black text-slate-700">توضیحات / یادداشت</div>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{note}</p>
            </section>
          )}

          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="border-r-4 border-[#0f766e] pr-3 text-base font-black text-[#102a43]">ریز هزینه‌ها و خریدهای انجام‌شده</div>
            {!isEditing && <span className="text-xs text-slate-400">برای تغییر اطلاعات، «ویرایش فاکتور» را بزنید.</span>}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm invoice-table">
              <thead>
                <tr className="bg-[#102a43] text-white">
                  <th className="border p-2">ردیف</th>
                  <th className="border p-2">تاریخ</th>
                  <th className="border p-2 text-right">شرح کالا / هزینه</th>
                  <th className="border p-2 text-left">مبلغ (تومان)</th>
                  <th className="w-10 border p-2 print:hidden" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.id}>
                    <td data-label="ردیف" className="border p-2 text-center">{(index + 1).toLocaleString("fa-IR")}</td>
                    <td data-label="تاریخ" className="border p-1">
                      {isEditing ? (
                        <input value={row.date} onChange={(e) => updateRow(row.id, { date: e.target.value })} className="w-full bg-transparent p-1 text-center outline-none" />
                      ) : (
                        <span className="block p-1 text-center">{row.date}</span>
                      )}
                    </td>
                    <td data-label="شرح" className="border p-1">
                      {isEditing ? (
                        <input value={row.description} onChange={(e) => updateRow(row.id, { description: e.target.value })} className="w-full bg-transparent p-1 outline-none" placeholder="شرح هزینه" />
                      ) : (
                        <span className="block p-1">{row.description || "—"}</span>
                      )}
                    </td>
                    <td data-label="مبلغ" className="border p-1">
                      {isEditing ? (
                        <input inputMode="numeric" value={row.amount} onChange={(e) => updateRow(row.id, { amount: e.target.value })} className="w-full bg-transparent p-1 text-left outline-none" />
                      ) : (
                        <span className="block p-1 text-left">{money(Number(digits(row.amount).replace(/[,٬]/g, "") || 0))}</span>
                      )}
                    </td>
                    <td className="actions border p-1 text-center print:hidden">
                      {isEditing && (
                        <button onClick={() => removeRow(row.id)} className="font-bold text-red-600" aria-label="حذف ردیف">
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="total-row bg-[#e9f0f5] font-black text-[#102a43]">
                  <td colSpan={3} className="border p-3">جمع کل هزینه‌ها</td>
                  <td className="border p-3 text-left">{money(total)}</td>
                  <td className="border print:hidden" />
                </tr>
                <tr className="bg-[#e4f3f0] font-black text-[#0b625c]">
                  <td colSpan={3} className="border border-[#bfe0da] p-3">مانده طلب تنخواه‌دار</td>
                  <td className="border border-[#bfe0da] p-3 text-left">{money(balance)}</td>
                  <td className="border border-[#bfe0da] print:hidden" />
                </tr>
              </tbody>
            </table>
          </div>

          <section className="mt-10 border-t-2 border-[#d7e5e5] pt-6">
            <div className="mb-4">
              <h4 className="font-black text-[#102a43]">امضا و تأیید</h4>
              <p className="mt-1 text-xs text-slate-500">تنظیم‌کننده فعلاً تنها جایگاه دارای امضای دیجیتال با انگشت است.</p>
            </div>
            <div className="grid gap-6 md:grid-cols-3">
              <Signature
                label="تنظیم‌کننده"
                value={signature}
                editing={isEditing}
                onChange={updateSignature}
                onClear={clearSignature}
              />
              <SignaturePlaceholder label="تأییدکننده (مدیر پروژه / سرپرست)" />
              <SignaturePlaceholder label="تصویب (مدیریت عامل / امور مالی)" />
            </div>
          </section>

          <p className="mt-8 text-center text-xs text-slate-500">
            این سند به‌صورت سیستمی توسط سامانه مالی شرکت صادر گردیده است.
          </p>
        </article>
      </div>

      <style jsx global>{`
        .label { display:block; margin-bottom:.35rem; font-size:.75rem; font-weight:700; color:#475569; }
        .input { width:100%; border-radius:.75rem; border:1px solid #e2e8f0; background:#fff; padding:.7rem .8rem; outline:none; }
        .input:focus { border-color:#0f766e; box-shadow:0 0 0 3px rgba(15,118,110,.1); }
        @media print {
          @page { size: A4; margin: 10mm; }
          body { background:#fff !important; }
          .invoice-paper { min-height: 270mm; border-radius: 0 !important; }
          input { border:0 !important; }
        }
      `}
      </style>
    </main>
  );
}

function SignaturePlaceholder({ label }: { label: string }) {
  return (
    <div className="text-center text-sm">
      <div className="font-bold">{label}</div>
      <div className="mt-3 h-[130px] border-b border-[#9aaebe]">
        <span className="text-xs text-slate-400">محل امضا</span>
      </div>
      <div className="mt-2 font-bold">نام و امضا: —</div>
      <div className="text-[10px] text-slate-400">در انتظار تأیید</div>
    </div>
  );
}

function Signature({
  label,
  value,
  editing,
  onChange,
  onClear,
}: {
  label: string;
  value: SignatureData;
  editing: boolean;
  onChange: (patch: Partial<SignatureData>) => void;
  onClear: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const history = useRef<string[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canvasVersion, setCanvasVersion] = useState(0);

  const setupCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.max(280, canvas.clientWidth || 280);
    const height = 130;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#102a43";
    return { canvas, ctx, width, height, ratio };
  };

  const clearCanvas = () => {
    const setup = setupCanvas();
    if (!setup) return;
    const { canvas, ctx, ratio } = setup;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  };

  const drawImage = (dataUrl: string) => {
    const setup = setupCanvas();
    if (!setup) return;
    const { ctx, width, height } = setup;
    ctx.clearRect(0, 0, setup.canvas.width, setup.canvas.height);
    if (!dataUrl) return;
    const image = new Image();
    image.onload = () => {
      if (canvasRef.current !== setup.canvas) return;
      ctx.setTransform(setup.ratio, 0, 0, setup.ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
    };
    image.src = dataUrl;
  };

  useEffect(() => {
    if (!editing) return;
    const setup = setupCanvas();
    if (!setup) return;
    history.current = [value.image || ""];
    setCanUndo(false);
    drawImage(value.image || "");
  }, [editing, canvasVersion, value.image]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editing) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const p = point(event);
    if (!ctx || !p) return;
    canvas?.setPointerCapture(event.pointerId);
    drawing.current = true;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };

  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    const p = point(event);
    if (!ctx || !p) return;
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const finish = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const image = canvas.toDataURL("image/png");
    history.current = [...history.current.slice(-19), image];
    setCanUndo(history.current.length > 1);
    onChange({ image, signedAt: new Date().toLocaleString("fa-IR") });
  };

  const undo = () => {
    if (history.current.length <= 1) return;
    history.current.pop();
    const previous = history.current[history.current.length - 1] || "";
    setCanUndo(history.current.length > 1);
    drawImage(previous);
    onChange({
      image: previous,
      signedAt: previous ? new Date().toLocaleString("fa-IR") : "",
    });
  };

  const clear = () => {
    drawing.current = false;
    history.current = [""];
    setCanUndo(false);
    setCanvasVersion((version) => version + 1);
    onChange({ image: "", signedAt: "" });
    onClear();
  };

  return (
    <div className="text-center text-sm">
      <div className="font-bold">{label}</div>
      {editing ? (
        <>
          <canvas
            key={canvasVersion}
            ref={canvasRef}
            className="mt-3 h-[130px] w-full touch-none rounded-xl border-2 border-dashed border-[#9ed8d1] bg-[#f3f9f8]"
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={finish}
            onPointerCancel={finish}
            onPointerLeave={finish}
            aria-label={"محل رسم امضای " + label}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              value={value.name}
              onChange={(e) => onChange({ name: e.target.value })}
              className="input min-w-0 flex-1"
              placeholder="نام امضاکننده"
            />
            <button
              type="button"
              onClick={undo}
              disabled={!canUndo}
              className="rounded-lg bg-white px-3 py-2 font-bold text-slate-700 ring-1 ring-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              ↶ بازگشت
            </button>
            <button
              type="button"
              onClick={clear}
              className="rounded-lg bg-white px-3 py-2 font-bold text-red-600 ring-1 ring-slate-200"
            >
              پاک‌کردن
            </button>
          </div>
        </>
      ) : (
        <div className="mt-3 h-[130px] border-b border-[#9aaebe]">
          {value.image ? (
            <img src={value.image} alt={"امضای " + label} className="mx-auto h-full max-w-full object-contain" />
          ) : (
            <span className="text-xs text-slate-400">بدون امضا</span>
          )}
        </div>
      )}
      <div className="mt-2 font-bold">{value.name || "—"}</div>
      {value.signedAt && <div className="text-[10px] text-slate-400">ثبت امضا: {value.signedAt}</div>}
    </div>
  );
}


function statusLabel(status: InvoiceStatus) {
  return { draft: "پیش‌نویس", review: "در حال بررسی", final: "نهایی", paid: "پرداخت‌شده" }[status];
}

function Summary({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`rounded-2xl border p-4 text-center shadow-sm ${highlight ? "border-[#9ed8d1] bg-[#e4f3f0]" : "border-[#d7e2ea] bg-[#f4f7fa]"}`}>
      <div className="text-xs font-bold text-slate-500">{label} (تومان)</div>
      <div className={`mt-1 text-2xl font-black tracking-tight ${highlight ? "text-[#0b625c]" : "text-[#102a43]"}`}>{value}</div>
    </div>
  );
}

