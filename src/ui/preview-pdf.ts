import { App, TFile } from "obsidian";

interface PrintWindow {
	loadURL(url: string): Promise<void>;
	destroy(): void;
	webContents: {
		executeJavaScript(code: string): Promise<unknown>;
		printToPDF(options: object): Promise<Uint8Array>;
	};
}

interface DesktopWindow extends Window {
	URL: typeof URL;
	electron?: {
		remote?: {
			BrowserWindow?: new (options: object) => PrintWindow;
		};
	};
}

const SNAPSHOT_PROPERTIES = [
	"display", "visibility", "font-family", "font-size", "font-style", "font-weight",
	"line-height", "letter-spacing", "text-transform", "text-align", "white-space",
	"margin-top", "margin-right", "margin-bottom", "margin-left",
	"padding-top", "padding-right", "padding-bottom", "padding-left",
	"min-height", "flex-direction", "flex-wrap", "align-items", "justify-content",
	"gap", "column-count", "column-gap", "column-rule", "break-inside"
];

/** Snapshot the rendered chart, rather than re-rendering its original source. */
export function snapshotPreview(chart: HTMLElement): string {
	const doc = chart.ownerDocument;
	const view = doc.defaultView;
	if (!view) throw new Error("The chart window is unavailable.");
	const copy = chart.cloneNode(true) as HTMLElement;
	const originals = [chart, ...Array.from(chart.querySelectorAll("*"))];
	const copies = [copy, ...Array.from(copy.querySelectorAll("*"))];

	originals.forEach((element, index) => {
		const target = copies[index];
		const computed = view.getComputedStyle(element);
		const styles = SNAPSHOT_PROPERTIES
			.map((property) => [property, computed.getPropertyValue(property)] as const)
			.filter(([, value]) => value)
			.map(([property, value]) => `${property}:${value};`)
			.join("");
		const width = element.classList.contains("sb-strip-diagram")
			? `width:${computed.width};`
			: "";
		target.setAttribute("style", styles + width);
	});

	copy.querySelectorAll(".sb-chart-audio").forEach((el) => el.remove());
	const printDoc = doc.implementation.createHTMLDocument("");
	const meta = printDoc.createElement("meta");
	meta.httpEquiv = "Content-Security-Policy";
	meta.content = "default-src 'none'; style-src 'unsafe-inline'; font-src data:";
	printDoc.head.append(meta);
	const style = printDoc.createElement("style");
	style.textContent = `
		body { background: white; color: black; margin: 0; }
		.sb-chart, .sb-chart * { color: black !important; }
		.sb-chart.sb-lyrics-only .chord { display: none !important; }
		.sb-chart .paragraph, .sb-chart-diagrams { break-inside: avoid; }
		.sb-diagram svg { width: 100%; height: auto; }
		.sb-form-chip { border: 1px solid black; border-radius: 10px; }
		.sb-diagram .finger-text, .sb-diagram .barre-text { fill: white; }
	`;
	printDoc.head.append(style);
	printDoc.body.append(copy);
	return "<!doctype html>\n" + printDoc.documentElement.outerHTML;
}

/** Render and save a snapshot using the desktop application's print engine. */
export async function exportPreviewPdf(app: App, file: TFile, doc: Document, html: string, folder: string): Promise<string> {
	const view = doc.defaultView as DesktopWindow | null;
	const BrowserWindow = view?.electron?.remote?.BrowserWindow;
	if (!view || !BrowserWindow) throw new Error("Desktop PDF export is unavailable in this version of Obsidian.");

	const url = view.URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
	let printWindow: PrintWindow | null = null;
	try {
		printWindow = new BrowserWindow({
			show: false,
			webPreferences: {
				contextIsolation: true,
				nodeIntegration: false,
				sandbox: true,
				backgroundThrottling: false
			}
		});
		await printWindow.loadURL(url);
		await printWindow.webContents.executeJavaScript("document.fonts.ready.then(() => true)");
		const pdf = await printWindow.webContents.printToPDF({
			pageSize: "A4",
			printBackground: false,
			margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
		});
		if (pdf.length < 5 || String.fromCharCode(...pdf.slice(0, 5)) !== "%PDF-") {
			throw new Error("The print engine returned invalid PDF data.");
		}
		let path = `${folder}${file.basename} - Preview.pdf`;
		for (let suffix = 2; app.vault.getAbstractFileByPath(path); suffix++) {
			path = `${folder}${file.basename} - Preview ${suffix}.pdf`;
		}
		const bytes = new Uint8Array(pdf);
		await app.vault.createBinary(path, bytes.buffer);
		return path;
	} finally {
		printWindow?.destroy();
		view.URL.revokeObjectURL(url);
	}
}
