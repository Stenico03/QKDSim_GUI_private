"use client";

import React, { useCallback, useMemo } from "react";
import { ReportData } from "../lib/reportData";

export type ReportModalProps = {
  data: ReportData;
  onClose: () => void;
};

export function ReportModal({ data, onClose }: ReportModalProps) {
  const demandSummaryRows = useMemo(
    () =>
      data.demands.map((entry) => ({
        id: entry.id,
        firstId: entry.sourceId,
        secondId: entry.targetId,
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
        firstId: entry.sourceId,
        secondId: entry.targetId,
        route: entry.routeLabel ?? "(no routed path)",
        distanceLabel:
          entry.routeLengthKm != null ? entry.routeLengthKm.toFixed(2) : "n/a",
      })),
    [data.demands]
  );

  const downloadPdf = useCallback(async () => {
    if (typeof window === "undefined") return;
    const { default: jsPDF } = await import("jspdf");

    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 48;
    const marginY = 60;
    const contentWidth = pageWidth - marginX * 2;
    const lineHeight = 14;

    let cursorY = marginY;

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
      doc.text(text, pageWidth / 2, cursorY, { align: "center" });
      cursorY += lineHeight * 2;
    };

    const addParagraph = (text: string) => {
      const lines = doc.splitTextToSize(text, contentWidth);
      const height = lines.length * lineHeight + lineHeight / 2;
      ensureSpace(height);
      doc.setFont("helvetica", "");
      doc.setFontSize(11);
      lines.forEach((line, idx) => {
        doc.text(line, marginX, cursorY + lineHeight * idx);
      });
      cursorY += height;
    };

    const addBulletList = (items: string[]) => {
      if (items.length === 0) return;
      items.forEach((item) => {
        const lines = doc.splitTextToSize(`• ${item}`, contentWidth);
        const height = lines.length * lineHeight;
        ensureSpace(height);
        lines.forEach((line, idx) => {
          doc.text(line, marginX, cursorY + lineHeight * idx);
        });
        cursorY += height;
      });
      cursorY += lineHeight / 2;
    };

    const addSectionHeading = (title: string, sectionNumber: number) => {
      ensureSpace(lineHeight * 2.2);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text(`${sectionNumber}. ${title}`, marginX, cursorY);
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

      const renderRow = (cells: string[], isHeader = false) => {
        const fontStyle = isHeader ? "bold" : "";
        doc.setFont("helvetica", fontStyle);
        doc.setFontSize(isHeader ? 11 : 9);
        const cellLines = cells.map((cell, idx) =>
          doc.splitTextToSize(cell ?? "", widths[idx] - 6)
        );
        const maxLines = Math.max(1, ...cellLines.map((lines) => lines.length));
        const rowHeight = maxLines * lineHeight + 6;
        ensureSpace(rowHeight);
        cellLines.forEach((lines, idx) => {
          lines.forEach((line, lineIdx) => {
            doc.text(
              line,
              marginX + offsets[idx] + 3,
              cursorY + lineHeight * (lineIdx + 1)
            );
          });
        });
        cursorY += rowHeight;
      };

      renderRow(headers, true);
      rows.forEach((row) => renderRow(row));
      cursorY += lineHeight / 2;
    };

    // Title page
    addTitle("QKD-Tres Simulation Report", 22);
    doc.setFont("helvetica", "");
    doc.setFontSize(12);
    doc.text(
      `Generated on: ${data.summary.generatedAtLabel}`,
      pageWidth / 2,
      cursorY,
      { align: "center" }
    );
    cursorY += lineHeight * 1.5;
    doc.text(
      `Produced by QKD-Tres version ${data.summary.appVersion}`,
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
      sections.push({ title, page: pageNumber });
      builder();
    };

    // Section 1 – Network figure & legend
    startSection("QKD Network Figure", 1, () => {
      addParagraph(
        "The first section displays the network topology information and summarises the node composition of the scenario. The legend mirrors the legacy report: trusted nodes act as clients or relays, untrusted nodes correspond to TF-compatible Charlies."
      );
      if (data.networkFigure?.dataUrl) {
        const fig = data.networkFigure;
        const targetWidth = contentWidth;
        const ratio = fig.width > 0 ? fig.height / fig.width : 0.6;
        const targetHeight = targetWidth * (ratio || 0.6);
        ensureSpace(targetHeight + lineHeight / 2);
        doc.addImage(fig.dataUrl, "PNG", marginX, cursorY, targetWidth, targetHeight);
        cursorY += targetHeight + lineHeight / 2;
      }
      addTable(
        ["Metric", "Value"],
        data.networkSummaryRows.map((row) => [row.label, row.value]),
        [0.45, 0.55]
      );
      addParagraph(
        data.networkFigure?.dataUrl
          ? "Topology image exported directly from the canvas at report time."
          : "The current GUI does not export the canvas snapshot automatically. Capture the canvas manually if the figure is required alongside this table."
      );
    });

    // Section 2 – Results
    startSection("Results", 2, () => {
      addParagraph(
        "The results section reports the delivered key rate between each client pair together with distance, loss and robustness metrics. This matches Table 4 of the reference report while substituting the QKD-Tres rate model for the secure key rate calculation."
      );
      addTable(
        [
          "First Node's ID",
          "Second Node's ID",
          "Total Distance (km)",
          "Total Channel Loss (dB)",
          "Delivered Key Rate (bit/s)",
          "Requested Volume (bit/s)",
          "Rate-limiting edge(s)",
          "t-robust",
        ],
        demandSummaryRows.map((row) => [
          row.firstId,
          row.secondId,
          row.totalDistanceLabel,
          row.totalLossLabel,
          row.delivered,
          row.requested,
          row.limiting,
          row.robustness,
        ]),
        [0.1, 0.1, 0.13, 0.13, 0.16, 0.14, 0.18, 0.06]
      );
      addBulletList(data.resultsFootnotes);
      addParagraph(
        "The second table provides the rate-determining paths used for allocation, equivalent to Table 5 in the legacy document."
      );
      addTable(
        [
          "First Node's ID",
          "Second Node's ID",
          "Rate-Determining Path(s)",
          "Total Distance (km)",
        ],
        demandPathRows.map((row) => [
          row.firstId,
          row.secondId,
          row.route,
          row.distanceLabel,
        ]),
        [0.15, 0.15, 0.5, 0.2]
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
          `${edge.parallel} (B:${edge.bb84Links}/T:${edge.tfLinks})`,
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
      data.notes.forEach((note, idx) => addParagraph(`${idx + 1}. ${note}`));
    });

    // Populate Table of Contents
    doc.setPage(tocPage);
    cursorY = marginY;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("Table of Contents", marginX, cursorY);
    cursorY += lineHeight * 1.5;
    doc.setFont("helvetica", "");
    doc.setFontSize(11);
    sections.forEach((section, index) => {
      ensureSpace(lineHeight * 1.2);
      doc.text(`${index + 1}. ${section.title}`, marginX, cursorY);
      doc.text(String(section.page), pageWidth - marginX, cursorY, {
        align: "right",
      });
      cursorY += lineHeight;
    });

    doc.save(
      `qkd-tres-report-${data.summary.generatedAtIso.replace(/[:T]/g, "-").slice(0, 19)}.pdf`
    );
  }, [data, demandPathRows, demandSummaryRows]);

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
              onClick={downloadPdf}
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
                  {data.networkFigure?.dataUrl
                    ? "Topology snapshot exported from the canvas at report time together with the counts below."
                    : "Summary of the node roles and link composition used in the current canvas. Capture the canvas manually if the topology figure is required alongside this table."}
                </p>
              </header>
              {data.networkFigure?.dataUrl && (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  <img
                    src={data.networkFigure.dataUrl}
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
                      <th className="px-4 py-2">First Node's ID</th>
                      <th className="px-4 py-2">Second Node's ID</th>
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
                        <td className="px-4 py-2 font-semibold text-slate-700">{row.firstId}</td>
                        <td className="px-4 py-2">{row.secondId}</td>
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
                      <th className="px-4 py-2">First Node's ID</th>
                      <th className="px-4 py-2">Second Node's ID</th>
                      <th className="px-4 py-2">Rate-Determining Path(s)</th>
                      <th className="px-4 py-2">Total Distance (km)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {demandPathRows.map((row) => (
                      <tr key={row.id} className="border-t border-slate-100">
                        <td className="px-4 py-2 font-semibold text-slate-700">{row.firstId}</td>
                        <td className="px-4 py-2">{row.secondId}</td>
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
                          {edge.parallel} (B:{edge.bb84Links}/T:{edge.tfLinks})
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
    </div>
  );
}
