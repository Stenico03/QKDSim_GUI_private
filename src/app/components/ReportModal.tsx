"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ReportData } from "../lib/reportData";

type PreviewFigure = { src: string; width: number; height: number };

export type ReportModalProps = {
  data: ReportData;
  previewFigure?: PreviewFigure | null;
  defaultReportName: string;
  onClose: () => void;
};

export function ReportModal({ data, previewFigure, defaultReportName, onClose }: ReportModalProps) {
  const figurePreview = useMemo<PreviewFigure | null>(() => {
    if (previewFigure) return previewFigure;
    if (data.networkFigure) {
      return {
        src: data.networkFigure.dataUrl,
        width: data.networkFigure.width,
        height: data.networkFigure.height,
      };
    }
    return null;
  }, [previewFigure, data.networkFigure]);

  const [toastMessage, setToastMessage] = useState("");
  const [toastVisible, setToastVisible] = useState(false);
  const [pdfDialogOpen, setPdfDialogOpen] = useState(false);
  const [pendingReportName, setPendingReportName] = useState(defaultReportName);

  useEffect(() => {
    if (!toastMessage) return;
    setToastVisible(true);
    const hideId = window.setTimeout(() => setToastVisible(false), 1600);
    const clearId = window.setTimeout(() => setToastMessage(""), 2100);
    return () => {
      window.clearTimeout(hideId);
      window.clearTimeout(clearId);
    };
  }, [toastMessage]);
  const ensurePdfFilename = useCallback(
    (rawName: string) => {
      const fallback = defaultReportName.trim().length > 0 ? defaultReportName : "Report Network-1";
      const safeBase = (rawName || fallback)
        .trim()
        .replace(/[\\/:*?"<>|]+/g, "-")
        .replace(/\s+/g, " ")
        .trim();
      const base = safeBase.length > 0 ? safeBase : fallback;
      return base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
    },
    [defaultReportName]
  );
  useEffect(() => {
    if (pdfDialogOpen) {
      setPendingReportName(defaultReportName);
    }
  }, [pdfDialogOpen, defaultReportName]);
  const demandSummaryRows = useMemo(
    () =>
      data.demands.map((entry) => ({
        id: entry.id,
        sourceName: entry.source,
        targetName: entry.target,
        totalDistanceLabel:
          entry.routeLengthKm != null ? entry.routeLengthKm.toFixed(2) : "n/a",
        totalLossLabel:
          entry.totalLossDb != null ? entry.totalLossDb.toFixed(2) : "n/a",
        delivered: entry.deliveredLabel,
        requested: entry.requestedLabel,
        limiting: entry.limitingSummary ?? "n/a",
        robustness: entry.tRobust ? "Yes" : "No",
      })),
    [data.demands]
  );

  const demandPathRows = useMemo(
    () =>
      data.demands.map((entry) => ({
        id: entry.id,
        sourceName: entry.source,
        targetName: entry.target,
        route: entry.routeLabel ?? "(no routed path)",
        distanceLabel:
          entry.routeLengthKm != null ? entry.routeLengthKm.toFixed(2) : "n/a",
      })),
    [data.demands]
  );

  const downloadPdf = useCallback(async (requestedName: string) => {
    if (typeof window === "undefined") return;
    const filename = ensurePdfFilename(requestedName);
    const reportTitle = filename.replace(/\.pdf$/i, "");
    const { default: jsPDF } = await import("jspdf");

    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 48;
    const marginY = 60;
    const contentWidth = pageWidth - marginX * 2;
    const lineHeight = 14;

    let cursorY = marginY;

    const sanitizeForPdf = (value: string): string => {
      if (!value) return "";
      const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      return normalized
        .replace(/\u2022/g, "-")
        .replace(/\u2023/g, "-")
        .replace(/\u25CF/g, "-")
        .replace(/\u00B7/g, "-")
        .replace(/[“”«»]/g, '"')
        .replace(/[‘’‹›]/g, "'")
        .replace(/\u2013|\u2014|\u2015/g, "-")
        .replace(/\u2212/g, "-")
        .replace(/\u2192/g, "->")
        .replace(/\u2190/g, "<-")
        .replace(/\u2194/g, "<->")
        .replace(/\u2026/g, "...")
        .replace(/\u00A0/g, " ")
        .replace(/[^\x20-\x7E]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    };

    const ensureSpace = (height: number) => {
      if (cursorY + height > pageHeight - marginY) {
        doc.addPage();
        cursorY = marginY;
      }
    };

    const addSpacing = (amount = lineHeight) => {
      ensureSpace(amount);
      cursorY += amount;
    };

    const addTitle = (text: string, size = 20) => {
      ensureSpace(lineHeight * 2.6);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(size);
      doc.setTextColor(16, 95, 68);
      doc.text(sanitizeForPdf(text), pageWidth / 2, cursorY, { align: "center" });
      doc.setTextColor(28, 30, 33);
      cursorY += lineHeight * 2;
    };

    const addParagraph = (text: string) => {
      const cleanText = sanitizeForPdf(text);
      const lines = doc.splitTextToSize(cleanText, contentWidth);
      const height = lines.length * lineHeight + lineHeight / 2;
      ensureSpace(height);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(11);
      doc.setTextColor(55, 65, 81);
      lines.forEach((line, idx) => {
        doc.text(line, marginX, cursorY + lineHeight * idx);
      });
      doc.setTextColor(28, 30, 33);
      cursorY += height;
    };

    const addBulletList = (items: string[]) => {
      if (items.length === 0) return;
      items.forEach((item) => {
        const safeItem = sanitizeForPdf(item);
        const lines = doc.splitTextToSize(`- ${safeItem}`, contentWidth);
        const height = lines.length * lineHeight;
        ensureSpace(height);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.setTextColor(71, 85, 105);
        lines.forEach((line, idx) => {
          doc.text(line, marginX, cursorY + lineHeight * idx);
        });
        doc.setTextColor(28, 30, 33);
        cursorY += height;
      });
      cursorY += lineHeight / 2;
    };

    const addSectionHeading = (title: string, sectionNumber: number) => {
      ensureSpace(lineHeight * 2.2);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      const safeTitle = sanitizeForPdf(title);
      doc.text(`${sectionNumber}. ${safeTitle}`, marginX, cursorY);
      cursorY += lineHeight;
      doc.setDrawColor(180);
      doc.setLineWidth(0.5);
      doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
      cursorY += lineHeight / 2;
    };

    const addTable = (
      headers: string[],
      rows: string[][],
      ratios: number[]
    ) => {
      if (!rows.length) return;
      const widths = ratios.map((ratio) => ratio * contentWidth);
      const offsets = widths.reduce<number[]>((acc, width, idx) => {
        if (idx === 0) return [0];
        const prev = acc[idx - 1] + widths[idx - 1];
        return [...acc, prev];
      }, []);

      const renderRow = (
        cells: string[],
        { header = false, index = 0 }: { header?: boolean; index?: number } = {}
      ) => {
        const fontStyle = header ? "bold" : "normal";
        doc.setFont("helvetica", fontStyle);
        doc.setFontSize(header ? 11 : 10);
        const sanitizedCells = cells.map((cell) => sanitizeForPdf(cell ?? ""));
        const cellLines = sanitizedCells.map((cell, idx) =>
          doc.splitTextToSize(cell, Math.max(10, widths[idx] - 8))
        );
        const maxLines = Math.max(1, ...cellLines.map((lines) => lines.length));
        const basePadding = header ? 12 : 10;
        const rowHeight = maxLines * lineHeight + basePadding;
        ensureSpace(rowHeight);

        if (header) {
          doc.setFillColor(231, 247, 239);
          doc.rect(marginX, cursorY, contentWidth, rowHeight, "F");
          doc.setTextColor(14, 116, 74);
        } else if (index % 2 === 0) {
          doc.setFillColor(248, 250, 252);
          doc.rect(marginX, cursorY, contentWidth, rowHeight, "F");
          doc.setTextColor(28, 30, 33);
        } else {
          doc.setTextColor(28, 30, 33);
        }

        cellLines.forEach((lines, idx) => {
          lines.forEach((line, lineIdx) => {
            const yOffset = basePadding / 2 + lineHeight * (lineIdx + 1);
            doc.text(
              line,
              marginX + offsets[idx] + 4,
              cursorY + yOffset
            );
          });
        });

        cursorY += rowHeight;
      };

      renderRow(headers, { header: true });
      rows.forEach((row, idx) => renderRow(row, { index: idx }));
      cursorY += lineHeight / 2;
      doc.setTextColor(28, 30, 33);
    };

    // Title page
    doc.setProperties({
      title: sanitizeForPdf(reportTitle),
      subject: "QKD network simulation summary",
      creator: "QKD-Tres",
    });

    addTitle(reportTitle, 22);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(12);
    doc.text(sanitizeForPdf(`Generated on: ${data.summary.generatedAtLabel}`), pageWidth / 2, cursorY, {
      align: "center",
    });
    cursorY += lineHeight * 1.5;
    doc.text(
      sanitizeForPdf(`Produced by QKD-Tres version ${data.summary.appVersion}`),
      pageWidth / 2,
      cursorY,
      { align: "center" }
    );
    cursorY += lineHeight * 2;
    addParagraph(
      "This report mirrors the original QKD_Sim structure while reflecting metrics available in the QKD-Tres toolkit."
    );
    addSpacing(lineHeight);

    // Reserve Table of Contents page
    doc.addPage();
    const tocPage = doc.getNumberOfPages();

    const sections: { title: string; page: number }[] = [];

    const startSection = (title: string, sectionNumber: number, builder: () => void) => {
      doc.addPage();
      const pageNumber = doc.getNumberOfPages();
      cursorY = marginY;
      addSectionHeading(title, sectionNumber);
      sections.push({ title: sanitizeForPdf(title), page: pageNumber });
      builder();
    };

    // Section 1 – Network figure & legend
    startSection("QKD Network Figure", 1, () => {
      addParagraph(
        "This section records the network snapshot captured at report generation time and summarises the associated node composition."
      );
      const figureSrc = data.networkFigure?.dataUrl ?? figurePreview?.src ?? null;
      if (figureSrc) {
        const figWidth = figurePreview?.width ?? data.networkFigure?.width ?? 1200;
        const figHeight = figurePreview?.height ?? data.networkFigure?.height ?? 800;
        const targetWidth = contentWidth;
        const ratio = figWidth > 0 ? figHeight / figWidth : 0.6;
        const targetHeight = targetWidth * (ratio || 0.6);
        ensureSpace(targetHeight + lineHeight / 2);
        const format = figureSrc.startsWith("data:image/png")
          ? "PNG"
          : figureSrc.startsWith("data:image/jpeg")
          ? "JPEG"
          : "PNG";
        doc.addImage(figureSrc, format, marginX, cursorY, targetWidth, targetHeight);
        cursorY += targetHeight + lineHeight / 2;
      } else {
        addParagraph("Canvas snapshot unavailable in this session.");
      }
      addTable(
        ["Metric", "Value"],
        data.networkSummaryRows.map((row) => [row.label, row.value]),
        [0.45, 0.55]
      );
    });

    // Section 2 – Results
    startSection("Results", 2, () => {
      addParagraph(
        "The results section reports the delivered key rate between each client pair together with distance, loss and robustness metrics. This matches Table 4 of the reference report while substituting the QKD-Tres rate model for the secure key rate calculation."
      );
      addTable(
        [
          "Source node",
          "Target node",
          "Total Distance (km)",
          "Total Channel Loss (dB)",
          "Delivered Key Rate (bit/s)",
          "Requested Volume (bit/s)",
          "Rate-limiting edge(s)",
          "t-robust",
        ],
        demandSummaryRows.map((row) => [
          row.sourceName,
          row.targetName,
          row.totalDistanceLabel,
          row.totalLossLabel,
          row.delivered,
          row.requested,
          row.limiting,
          row.robustness,
        ]),
        [0.18, 0.18, 0.12, 0.12, 0.14, 0.14, 0.09, 0.03]
      );
      addBulletList(data.resultsFootnotes);
      addParagraph(
        "The second table provides the rate-determining paths used for allocation, equivalent to Table 5 in the legacy document."
      );
      addTable(
        [
          "Source node",
          "Target node",
          "Rate-Determining Path(s)",
          "Total Distance (km)",
        ],
        demandPathRows.map((row) => [
          row.sourceName,
          row.targetName,
          row.route,
          row.distanceLabel,
        ]),
        [0.25, 0.25, 0.35, 0.15]
      );
      addParagraph("How to interpret the path notation:");
      addBulletList(data.pathGuidance);
    });

    // Section 3 – Configuration
    startSection("Configuration", 3, () => {
      addParagraph(
        "This section gathers the physical link parameters (Table I) and the node device settings (Table II). Together they capture the assumptions embedded in the QKD-Tres rate calculator."
      );
      addTable(
        [
          "Edge",
          "Length (km)",
          "Links",
          "BB84 link",
          "TF link",
          "Loss",
          "Status",
        ],
        data.edges.map((edge) => [
          `${edge.id}   ${edge.label}`,
          edge.lengthKm.toFixed(2),
          `${edge.parallel} (BB:${edge.bb84Links}/TF:${edge.tfLinks})`,
          edge.bb84Label,
          edge.tfLabel,
          `${edge.channelLoss.toFixed(3)} dB/km + ${edge.additionalLoss.toFixed(2)} dB`,
          edge.failed ? "Failed" : "Active",
        ]),
        [0.28, 0.1, 0.15, 0.13, 0.13, 0.13, 0.08]
      );
      addTable(
        [
          "Node",
          "Trust",
          "Opt. loss (dB)",
          "Source rate (Hz)",
          "Min intensity",
          "Det. efficiency",
          "Dark count",
          "Detection rate",
        ],
        data.nodes.map((node) => [
          node.label,
          node.trust,
          node.opticalSwitchLossDb.toFixed(2),
          node.sourceRepetitionRate.toExponential(2),
          node.sourceMinIntensity.toExponential(2),
          node.detectorEfficiency.toFixed(3),
          node.detectorDarkCount.toExponential(2),
          node.detectorDetectionRate.toExponential(2),
        ]),
        [0.18, 0.12, 0.12, 0.16, 0.12, 0.12, 0.09, 0.09]
      );
    });

    // Section 4 – Metadata
    startSection("Metadata", 4, () => {
      addParagraph(
        "The metadata section records simulation context (Table III in the original report) and the Monte Carlo robustness sweep performed inside the GUI."
      );
      addTable(
        ["Label", "Value"],
        data.metadata.map((item) => [item.label, item.value]),
        [0.35, 0.65]
      );
      if (data.monteCarlo.length > 0) {
        addTable(
          ["k", "Success %"],
          data.monteCarlo.map((entry) => [
            String(entry.k),
            entry.successLabel,
          ]),
          [0.3, 0.7]
        );
      }
      data.notes.forEach((note, idx) => addParagraph(`${idx + 1}. ${sanitizeForPdf(note)}`));
    });

    // Populate Table of Contents
    doc.setPage(tocPage);
    cursorY = marginY;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("Table of Contents", marginX, cursorY);
    cursorY += lineHeight * 1.5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    sections.forEach((section, index) => {
      ensureSpace(lineHeight * 1.2);
      const entryTitle = sanitizeForPdf(section.title);
      doc.text(`${index + 1}. ${entryTitle}`, marginX, cursorY);
      doc.text(String(section.page), pageWidth - marginX, cursorY, {
        align: "right",
      });
      cursorY += lineHeight;
    });

    const tauri = typeof window !== "undefined" ? (window as any).__TAURI__ : undefined;
    const invokeFn = typeof tauri?.invoke === "function"
      ? tauri.invoke.bind(tauri)
      : typeof tauri?.core?.invoke === "function"
        ? tauri.core.invoke.bind(tauri.core)
        : undefined;

    if (invokeFn) {
      try {
        const arrayBuffer = doc.output("arraybuffer") as ArrayBuffer;
        const bytes = Array.from(new Uint8Array(arrayBuffer));
        const saved = (await invokeFn("save_pdf_to_project_dir", {
          fileName: filename,
          file_name: filename,
          bytes,
        })) as string | undefined;
        if (saved) {
          setToastMessage(`Saved ${filename}`);
          return;
        }
      } catch (error) {
        console.warn("Tauri save dialog failed", error);
      }
    }

    doc.save(filename);
    setToastMessage(`Saved ${filename}`);
  }, [data, demandPathRows, demandSummaryRows, figurePreview, ensurePdfFilename]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative flex w-full max-w-5xl flex-col gap-4 rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-emerald-700">
              QKD-Tres Simulation Report
            </h2>
            <p className="text-sm text-slate-600">
              Generated on {data.summary.generatedAtLabel} · Version {data.summary.appVersion}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPdfDialogOpen(true)}
              className="rounded-full border border-emerald-200 px-4 py-2 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50"
            >
              Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-100"
            >
              Close
            </button>
          </div>
        </div>

        <div className="h-[70vh] overflow-y-auto rounded-2xl border border-slate-200 bg-slate-50/80 p-6">
          <article className="space-y-10 text-sm text-slate-700">
            <section className="space-y-4">
              <header>
                <h3 className="text-lg font-semibold text-emerald-700">
                  1. QKD Network Figure
                </h3>
                <p className="text-xs text-slate-600">
                  {figurePreview
                    ? "Canvas snapshot captured when the report was generated."
                    : "Node composition summary for the current canvas state."}
                </p>
              </header>
              {figurePreview && (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  <img
                    src={figurePreview.src}
                    alt="Network topology snapshot"
                    className="w-full h-auto"
                  />
                </div>
              )}
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <table className="min-w-full text-left text-sm">
                  <tbody>
                    {data.networkSummaryRows.map((row) => (
                      <tr key={row.label} className="border-t border-slate-100">
                        <th className="w-1/2 px-4 py-2 font-semibold text-slate-600">
                          {row.label}
                        </th>
                        <td className="px-4 py-2 text-slate-700">{row.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-slate-500">
                Trusted nodes map to clients or trusted relays; untrusted nodes represent TF-compatible Charlies. The counts reflect only the nodes present in the canvas at report time.
              </p>
            </section>

            <section className="space-y-4">
              <header>
                <h3 className="text-lg font-semibold text-emerald-700">
                  2. Results
                </h3>
                <p className="text-xs text-slate-600">
                  Key-rate outcomes per client pair together with the rate-determining paths, mirroring Tables 4–5 of the reference report.
                </p>
              </header>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-100 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Source node</th>
                      <th className="px-4 py-2">Target node</th>
                      <th className="px-4 py-2">Total Distance (km)</th>
                      <th className="px-4 py-2">Total Channel Loss (dB)</th>
                      <th className="px-4 py-2">Delivered Key Rate (bit/s)</th>
                      <th className="px-4 py-2">Requested Volume (bit/s)</th>
                      <th className="px-4 py-2">Rate-limiting edge(s)</th>
                      <th className="px-4 py-2">t-robust</th>
                    </tr>
                  </thead>
                  <tbody>
                    {demandSummaryRows.map((row) => (
                      <tr key={row.id} className="border-t border-slate-100">
                        <td className="px-4 py-2 font-semibold text-slate-700">{row.sourceName}</td>
                        <td className="px-4 py-2">{row.targetName}</td>
                        <td className="px-4 py-2">{row.totalDistanceLabel}</td>
                        <td className="px-4 py-2">{row.totalLossLabel}</td>
                        <td className="px-4 py-2">{row.delivered}</td>
                        <td className="px-4 py-2">{row.requested}</td>
                        <td className="px-4 py-2">{row.limiting}</td>
                        <td className="px-4 py-2">{row.robustness}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
                <p className="font-semibold text-slate-700">Interpretation notes</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {data.resultsFootnotes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-100 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Source node</th>
                      <th className="px-4 py-2">Target node</th>
                      <th className="px-4 py-2">Rate-Determining Path(s)</th>
                      <th className="px-4 py-2">Total Distance (km)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {demandPathRows.map((row) => (
                      <tr key={row.id} className="border-t border-slate-100">
                        <td className="px-4 py-2 font-semibold text-slate-700">{row.sourceName}</td>
                        <td className="px-4 py-2">{row.targetName}</td>
                        <td className="px-4 py-2 text-slate-600">{row.route}</td>
                        <td className="px-4 py-2">{row.distanceLabel}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
                <p className="font-semibold text-slate-700">Reading the path notation</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {data.pathGuidance.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            </section>

            <section className="space-y-4">
              <header>
                <h3 className="text-lg font-semibold text-emerald-700">
                  3. Configuration
                </h3>
                <p className="text-xs text-slate-600">
                  Tables of edge parameters and node device assumptions. These correspond to Tables I–II in the traditional report.
                </p>
              </header>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-100 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Edge</th>
                      <th className="px-4 py-2">Length (km)</th>
                      <th className="px-4 py-2">Links</th>
                      <th className="px-4 py-2">BB84 link</th>
                      <th className="px-4 py-2">TF link</th>
                      <th className="px-4 py-2">Loss</th>
                      <th className="px-4 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.edges.map((edge) => (
                      <tr key={edge.id} className="border-t border-slate-100">
                        <td className="px-4 py-2 font-semibold text-slate-700">
                          {edge.id}
                          <span className="block text-xs text-slate-500">
                            {edge.label}
                          </span>
                        </td>
                        <td className="px-4 py-2">{edge.lengthKm.toFixed(2)}</td>
                        <td className="px-4 py-2">
                          {edge.parallel} (BB:{edge.bb84Links}/TF:{edge.tfLinks})
                        </td>
                        <td className="px-4 py-2">{edge.bb84Label}</td>
                        <td className="px-4 py-2">{edge.tfLabel}</td>
                        <td className="px-4 py-2">
                          {edge.channelLoss.toFixed(3)} dB/km + {edge.additionalLoss.toFixed(2)} dB
                        </td>
                        <td className="px-4 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              edge.failed
                                ? "bg-rose-100 text-rose-700"
                                : "bg-emerald-100 text-emerald-700"
                            }`}
                          >
                            {edge.failed ? "Failed" : "Active"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-100 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Node</th>
                      <th className="px-4 py-2">Trust</th>
                      <th className="px-4 py-2">Opt. loss (dB)</th>
                      <th className="px-4 py-2">Source rate (Hz)</th>
                      <th className="px-4 py-2">Min intensity</th>
                      <th className="px-4 py-2">Detector eff.</th>
                      <th className="px-4 py-2">Dark count</th>
                      <th className="px-4 py-2">Detection rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.nodes.map((node) => (
                      <tr key={node.id} className="border-t border-slate-100">
                        <td className="px-4 py-2 font-semibold text-slate-700">
                          {node.label}
                          <span className="block text-xs text-slate-500">
                            {node.position}
                          </span>
                        </td>
                        <td className="px-4 py-2">{node.trust}</td>
                        <td className="px-4 py-2">{node.opticalSwitchLossDb.toFixed(2)}</td>
                        <td className="px-4 py-2">{node.sourceRepetitionRate.toExponential(2)}</td>
                        <td className="px-4 py-2">{node.sourceMinIntensity.toExponential(2)}</td>
                        <td className="px-4 py-2">{node.detectorEfficiency.toFixed(3)}</td>
                        <td className="px-4 py-2">{node.detectorDarkCount.toExponential(2)}</td>
                        <td className="px-4 py-2">{node.detectorDetectionRate.toExponential(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-4">
              <header>
                <h3 className="text-lg font-semibold text-emerald-700">
                  4. Metadata & Notes
                </h3>
                <p className="text-xs text-slate-600">
                  Simulation context, Monte Carlo sweep outputs and explanatory notes – analogous to Section 7.3.4 of the legacy report.
                </p>
              </header>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <table className="min-w-full text-left text-sm">
                  <tbody>
                    {data.metadata.map((item) => (
                      <tr
                        key={`${item.label}-${item.value}`}
                        className="border-t border-slate-100"
                      >
                        <th className="w-1/3 px-4 py-2 font-semibold text-slate-600">
                          {item.label}
                        </th>
                        <td className="px-4 py-2 text-slate-700">{item.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {data.monteCarlo.length > 0 && (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  <table className="min-w-full text-left text-sm">
                    <thead className="bg-slate-100 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-2">k</th>
                        <th className="px-4 py-2">Success %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.monteCarlo.map((entry) => (
                        <tr key={entry.k} className="border-t border-slate-100">
                          <td className="px-4 py-2">{entry.k}</td>
                          <td className="px-4 py-2">{entry.successLabel}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {data.notes.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600">
                  {data.notes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              )}
            </section>
          </article>
        </div>
      </div>
      {pdfDialogOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 px-4"
          onClick={() => setPdfDialogOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-4 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-slate-800">Export PDF</h3>
            <p className="mt-2 text-xs text-slate-600">
              Choose a name for the report file. The <code>.pdf</code> extension will be appended automatically if missing.
            </p>
            <label className="mt-4 flex flex-col gap-1 text-xs font-medium text-slate-600">
              File name
              <input
                type="text"
                value={pendingReportName}
                onChange={(event) => setPendingReportName(event.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-full border border-slate-300 px-3 py-1 text-sm text-slate-600 transition hover:bg-slate-100"
                onClick={() => setPdfDialogOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100"
                onClick={() => {
                  void downloadPdf(pendingReportName);
                  setPdfDialogOpen(false);
                }}
              >
                Export
              </button>
            </div>
          </div>
        </div>
      )}
      <div
        className={`pointer-events-none fixed bottom-8 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-emerald-500 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-opacity duration-500 ${toastMessage ? "" : "hidden"} ${toastVisible ? "opacity-100" : "opacity-0"}`}
      >
        {toastMessage}
      </div>
    </div>
  );
}
