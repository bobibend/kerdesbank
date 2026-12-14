import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { AnswerCertainty, Question } from '../types';
import { parseStructuredLines, type ParsedLine } from './textParser';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

interface HighlightRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: 'green' | 'yellow' | 'other';
}

type Matrix = [number, number, number, number, number, number];

function multiplyMatrices(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformPoint(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function classifyRGB(r: number, g: number, b: number): 'green' | 'yellow' | 'grey' | null {
  const nr = r > 1 ? r / 255 : r;
  const ng = g > 1 ? g / 255 : g;
  const nb = b > 1 ? b / 255 : b;

  if (ng > 0.65 && nr < 0.45 && nb < 0.45) {
    return 'green';
  }
  if (nr > 0.7 && ng > 0.7 && nb < 0.45) {
    return 'yellow';
  }
  if (Math.abs(nr - ng) < 0.05 && Math.abs(ng - nb) < 0.05 && nr > 0.85 && nr < 0.98) {
    return 'grey';
  }
  return null;
}

function parseColorArgs(args: unknown[]): [number, number, number] | null {
  if (!args || args.length === 0) return null;
  const first = args[0];
  if (typeof first === 'string' && first.startsWith('#') && first.length === 7) {
    return [
      parseInt(first.slice(1, 3), 16) / 255,
      parseInt(first.slice(3, 5), 16) / 255,
      parseInt(first.slice(5, 7), 16) / 255,
    ];
  }
  if (first && typeof first === 'object' && 'length' in first && (first as ArrayLike<number>).length >= 3) {
    const arr = first as ArrayLike<number>;
    return [Number(arr[0]), Number(arr[1]), Number(arr[2])];
  }
  if (args.length >= 3 && typeof args[0] === 'number' && typeof args[1] === 'number' && typeof args[2] === 'number') {
    return [args[0], args[1], args[2]];
  }
  return null;
}

async function extractPageHighlights(page: pdfjsLib.PDFPageProxy): Promise<{
  highlights: HighlightRect[];
  sidebarMinX: number | null;
}> {
  const opList = await page.getOperatorList();
  const OPS = pdfjsLib.OPS;
  const highlights: HighlightRect[] = [];
  let sidebarMinX: number | null = null;

  const stack: Array<{ ctm: Matrix; fill: [number, number, number] | null }> = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  let fill: [number, number, number] | null = null;
  let currentPathBounds: [number, number, number, number] | null = null;

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i] as unknown[];

    if (fn === OPS.save) {
      stack.push({ ctm: [...ctm] as Matrix, fill: fill ? [...fill] : null });
    } else if (fn === OPS.restore) {
      const prev = stack.pop();
      if (prev) {
        ctm = prev.ctm;
        fill = prev.fill;
      }
      currentPathBounds = null;
    } else if (fn === OPS.transform) {
      if (args && args.length >= 6) {
        ctm = multiplyMatrices(ctm, args as Matrix);
      }
    } else if (fn === OPS.setFillRGBColor) {
      const rgb = parseColorArgs(args);
      if (rgb) fill = rgb;
    } else if (fn === OPS.setFillGray) {
      if (typeof args[0] === 'number') {
        const g = args[0] > 1 ? args[0] / 255 : args[0];
        fill = [g, g, g];
      }
    } else if (fn === OPS.setFillCMYKColor) {
      if (args.length >= 4) {
        const [c, m, y, k] = args.map((v) => (Number(v) > 1 ? Number(v) / 255 : Number(v)));
        fill = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
      }
    } else if (fn === OPS.constructPath) {
      const minMax = args[2] as [number, number, number, number] | null | undefined;
      if (minMax && minMax.length === 4) {
        currentPathBounds = minMax;
      } else if (Array.isArray(args[1]) && args[1].length >= 4) {
        const coords = args[1] as number[];
        let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
        for (let j = 0; j + 1 < coords.length; j += 2) {
          if (coords[j] < xMin) xMin = coords[j];
          if (coords[j] > xMax) xMax = coords[j];
          if (coords[j + 1] < yMin) yMin = coords[j + 1];
          if (coords[j + 1] > yMax) yMax = coords[j + 1];
        }
        if (xMin < Infinity) currentPathBounds = [xMin, yMin, xMax, yMax];
      }
    } else if (fn === OPS.rectangle) {
      if (args.length >= 4) {
        const [x, y, w, h] = args as number[];
        currentPathBounds = [Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h)];
      }
    } else if (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.fillStroke || fn === OPS.eoFillStroke) {
      if (fill && currentPathBounds) {
        const kind = classifyRGB(fill[0], fill[1], fill[2]);
        if (kind) {
          const [px1, py1] = transformPoint(ctm, currentPathBounds[0], currentPathBounds[1]);
          const [px2, py2] = transformPoint(ctm, currentPathBounds[2], currentPathBounds[3]);
          const x1 = Math.min(px1, px2);
          const x2 = Math.max(px1, px2);
          const y1 = Math.min(py1, py2);
          const y2 = Math.max(py1, py2);
          const width = x2 - x1;
          const height = y2 - y1;

          if (kind === 'grey' && height > 150 && width > 100 && x1 > 450) {
            sidebarMinX = sidebarMinX === null ? x1 : Math.min(sidebarMinX, x1);
          } else if ((kind === 'green' || kind === 'yellow') && width > 3 && height > 4 && height < 80) {
            highlights.push({ x1, y1, x2, y2, kind });
          }
        }
      }
      currentPathBounds = null;
    } else if (fn === OPS.endPath || fn === OPS.stroke || fn === OPS.closeStroke) {
      currentPathBounds = null;
    }
  }

  try {
    const annotations = await page.getAnnotations();
    for (const ann of annotations) {
      if (ann.subtype === 'Highlight' && Array.isArray(ann.rect) && ann.rect.length === 4) {
        const [x1, y1, x2, y2] = ann.rect as number[];
        let kind: 'green' | 'yellow' | 'other' = 'green';
        if (Array.isArray(ann.color) && ann.color.length >= 3) {
          const classified = classifyRGB(ann.color[0], ann.color[1], ann.color[2]);
          if (classified === 'yellow') kind = 'yellow';
          else if (classified === 'green') kind = 'green';
        }
        highlights.push({ x1, y1, x2, y2, kind });
      }
    }
  } catch {
    // Ignore annotation errors
  }

  return { highlights, sidebarMinX };
}

function rectsOverlap(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number
): boolean {
  const overlapX = Math.min(ax2, bx2) - Math.max(ax1, bx1);
  const overlapY = Math.min(ay2, by2) - Math.max(ay1, by1);
  return overlapX > 1 && overlapY > 2;
}

interface RawItem {
  str: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  ty: number;
  highlight: 'green' | 'yellow' | null;
}

interface VisualLine {
  y: number;
  x1: number;
  x2: number;
  text: string;
  certainty: AnswerCertainty;
}

function clusterItemsIntoLines(items: RawItem[]): VisualLine[] {
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.ty - a.ty) > 3.5) return b.ty - a.ty;
    return a.x1 - b.x1;
  });

  const groups: Array<{ y: number; items: RawItem[] }> = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(last.y - item.ty) <= 3.5) {
      last.items.push(item);
    } else {
      groups.push({ y: item.ty, items: [item] });
    }
  }

  const result: VisualLine[] = [];
  for (const g of groups) {
    g.items.sort((a, b) => a.x1 - b.x1);
    let lineText = '';
    let prevX2: number | null = null;
    let lineHighlight: 'green' | 'yellow' | null = null;

    for (const item of g.items) {
      if (prevX2 !== null && item.x1 - prevX2 > 2 && !lineText.endsWith(' ') && !item.str.startsWith(' ')) {
        lineText += ' ';
      }
      lineText += item.str;
      prevX2 = item.x2;
      if (item.highlight === 'green') lineHighlight = 'green';
      else if (item.highlight === 'yellow' && lineHighlight !== 'green') lineHighlight = 'yellow';
    }

    const trimmed = lineText.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    if (/^\d{1,3}$/.test(trimmed)) continue;
    if (/^Commented\s*\[/i.test(trimmed)) continue;
    if (/^Page\s+\d+:\s*\[\d+\]\s*Commented/i.test(trimmed)) continue;
    if (/DISCLAIMER:/i.test(trimmed)) continue;

    result.push({
      y: g.y,
      x1: g.items[0].x1,
      x2: g.items[g.items.length - 1].x2,
      text: trimmed,
      certainty:
        lineHighlight === 'green' ? 'confirmed' : lineHighlight === 'yellow' ? 'uncertain' : 'unmarked',
    });
  }

  return result;
}

export interface PdfParseProgress {
  currentPage: number;
  totalPages: number;
}

export async function parsePdfToQuestions(
  file: File,
  onProgress?: (progress: PdfParseProgress) => void
): Promise<Question[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;

  const allLines: ParsedLine[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    onProgress?.({ currentPage: pageNum, totalPages: pdf.numPages });
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const { highlights, sidebarMinX } = await extractPageHighlights(page);
    const textContent = await page.getTextContent();

    const rawItems: RawItem[] = [];
    const maxMainX = sidebarMinX ? sidebarMinX - 5 : viewport.width > 740 ? 618 : viewport.width;

    for (const item of textContent.items) {
      if (!('str' in item) || !item.str || !item.str.trim()) continue;
      const [, , , d, tx, ty] = item.transform as number[];
      const x1 = tx;
      const width = item.width || item.str.length * 4;
      const height = Math.max(item.height || Math.abs(d) || 10, 8);
      const x2 = x1 + width;
      const y1 = ty - height * 0.25;
      const y2 = ty + height * 0.9;

      if (x1 >= maxMainX) continue;

      let highlight: 'green' | 'yellow' | null = null;
      for (const h of highlights) {
        if (rectsOverlap(x1, y1, x2, y2, h.x1, h.y1, h.x2, h.y2)) {
          if (h.kind === 'green') {
            highlight = 'green';
            break;
          }
          if (h.kind === 'yellow') {
            highlight = 'yellow';
          }
        }
      }

      rawItems.push({ str: item.str, x1, y1, x2, y2, ty, highlight });
    }

    // Detect if this page is a 2-column Q&A table (left col x < ~325, right col x >= ~325 with options)
    const splitX = 325;
    const rightItems = rawItems.filter((it) => it.x1 >= splitX);
    const leftItems = rawItems.filter((it) => it.x1 < splitX);
    const hasRightOptions = rightItems.some((it) => /^[a-d]([.)]|\s*$)/i.test(it.str.trim()));

    if (leftItems.length > 0 && rightItems.length > 0 && hasRightOptions) {
      // Cluster full-width lines first? Actually, split items by x1 < splitX vs x1 >= splitX,
      // except if a line in leftItems extends past splitX + 20 (full-width header).
      const leftLines = clusterItemsIntoLines(leftItems);
      const fullWidthLines: VisualLine[] = [];
      const pureLeftLines: VisualLine[] = [];

      for (const l of leftLines) {
        if (l.x2 > splitX + 20 && l.x1 > 70) {
          fullWidthLines.push(l);
        } else {
          pureLeftLines.push(l);
        }
      }

      const rightLines = clusterItemsIntoLines(rightItems);

      // Find row start y-coordinates: every right-column line starting with a) / a. / a
      const rowStarts: number[] = [];
      for (let idx = 0; idx < rightLines.length; idx++) {
        const rl = rightLines[idx];
        const isOptionA = /^a([.)]|\s+)/i.test(rl.text);
        if (isOptionA) {
          // Avoid false positive if previous right line was c) and this is a typo for d)
          const prevOptions = rightLines
            .slice(Math.max(0, idx - 6), idx)
            .filter((p) => /^[a-d]([.)]|\s+)/i.test(p.text));
          const lastOptLetter = prevOptions.length > 0 ? prevOptions[prevOptions.length - 1].text[0].toLowerCase() : null;
          if (lastOptLetter === 'c') {
            continue;
          }
          rowStarts.push(rl.y);
        }
      }

      if (rowStarts.length === 0) {
        // Continuation page with no 'a)' at all: emit left then right
        for (const l of [...fullWidthLines, ...pureLeftLines, ...rightLines]) {
          allLines.push({ text: l.text, certainty: l.certainty, pageNumber: pageNum });
        }
      } else {
        // Emit any full-width headers or right-column continuation lines ABOVE the first rowStart
        const firstY = rowStarts[0];
        for (const fl of fullWidthLines.filter((l) => l.y > firstY + 4)) {
          allLines.push({ text: fl.text, certainty: fl.certainty, pageNumber: pageNum });
        }
        for (const rl of rightLines.filter((l) => l.y > firstY + 4)) {
          allLines.push({ text: rl.text, certainty: rl.certainty, pageNumber: pageNum });
        }
        // Also any orphan left lines above firstY (rare)
        for (const ll of pureLeftLines.filter((l) => l.y > firstY + 4)) {
          allLines.push({ text: ll.text, certainty: ll.certainty, pageNumber: pageNum });
        }

        // For each row [rowStarts[r], rowStarts[r+1]): emit leftLines then rightLines
        for (let r = 0; r < rowStarts.length; r++) {
          const yTop = rowStarts[r] + 4;
          const yBottom = r + 1 < rowStarts.length ? rowStarts[r + 1] + 4 : -Infinity;

          for (const fl of fullWidthLines.filter((l) => l.y <= yTop && l.y > yBottom)) {
            allLines.push({ text: fl.text, certainty: fl.certainty, pageNumber: pageNum });
          }
          for (const ll of pureLeftLines.filter((l) => l.y <= yTop && l.y > yBottom)) {
            allLines.push({ text: ll.text, certainty: ll.certainty, pageNumber: pageNum });
          }
          for (const rl of rightLines.filter((l) => l.y <= yTop && l.y > yBottom)) {
            allLines.push({ text: rl.text, certainty: rl.certainty, pageNumber: pageNum });
          }
        }
      }
    } else {
      // Standard single-column layout
      const lines = clusterItemsIntoLines(rawItems);
      for (const l of lines) {
        allLines.push({ text: l.text, certainty: l.certainty, pageNumber: pageNum });
      }
    }
  }

  return parseStructuredLines(allLines);
}
