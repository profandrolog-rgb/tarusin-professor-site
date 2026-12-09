import { PDFDocument } from "npm:pdf-lib@1.17.1";
import { makePdfSplitter } from "./splitPdf.ts";

export const splitPdf = makePdfSplitter(PDFDocument);
