import { useRef, useState, useMemo, useEffect } from "react";
import { printHtml, collectRxBlanksHtml, buildRxSheetsHtml, RX_SHEETS_CSS } from "@/lib/prescriptions/printHtml";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Eye, Printer, FileDown } from "lucide-react";
import type { PrescriptionLang } from "./PrescriptionPrint";
import { RxBlankPager } from "./RxBlankPager";
import { exportNodeToPdf } from "@/lib/exportPdf";
import { transliterateGOST } from "@/lib/transliterateGOST";

interface PrescriptionPreviewProps {
  prescription?: any;
  /** Несколько бланков сразу: листание, правка каждого и выборочная печать. */
  prescriptions?: any[];
  /** С какого бланка открыть предпросмотр. */
  initialIndex?: number;
  trigger?: React.ReactNode;
}

export function PrescriptionPreview({ prescription: single, prescriptions, initialIndex = 0, trigger }: PrescriptionPreviewProps) {
  const list = useMemo<any[]>(
    () => (prescriptions && prescriptions.length > 0 ? prescriptions : single ? [single] : []),
    [prescriptions, single],
  );
  const prescription = list[0];
  const many = list.length > 1;
  const [revision, setRevision] = useState(0);
  const [current, setCurrent] = useState(0);
  const [checked, setChecked] = useState<boolean[]>([]);
  const shown = Math.min(current, Math.max(list.length - 1, 0));
  const selectedCount = list.filter((_, i) => checked[i] !== false).length;
  const printRef = useRef<HTMLDivElement>(null);
  const [lang, setLang] = useState<PrescriptionLang>("ru");

  const autoLatin = useMemo(
    () =>
      prescription?.patient?.full_name_latin?.trim() ||
      transliterateGOST(prescription?.patient?.full_name || ""),
    [prescription?.patient?.full_name, prescription?.patient?.full_name_latin],
  );
  const [latinName, setLatinName] = useState<string>(autoLatin);
  useEffect(() => {
    setLatinName(autoLatin);
  }, [autoLatin]);

  const listForPrint = useMemo(() => {
    if (lang !== "en") return list;
    return list.map((p) => ({
      ...p,
      patient: { ...p.patient, full_name_latin: latinName || autoLatin },
    }));
  }, [list, lang, latinName, autoLatin]);

  const handlePrint = () => {
    const blanks = collectRxBlanksHtml(printRef.current);
    if (blanks.length === 0) { toast.error("Бланк рецепта ещё не готов к печати"); return; }
    const title = lang === "en" ? "Prescription" : "Рецепт";
    const failed = (err: any) => toast.error("Печать не открылась: " + (err?.message || String(err)));
    if (!many) {
      printHtml(title, blanks[0], "@page{size:A4 portrait;margin:0}body{margin:0;padding:0;display:flex;justify-content:flex-end}*{box-sizing:border-box}").catch(failed);
      return;
    }
    if (selectedCount === 0) { toast.error("Отметьте галочкой хотя бы один бланк для печати"); return; }
    printHtml(title, buildRxSheetsHtml(blanks, checked), RX_SHEETS_CSS).catch(failed);
  };

  return (
    <Dialog onOpenChange={(open) => { if (open) { setRevision((v) => v + 1); setCurrent(initialIndex); setChecked([]); } }}>
      <DialogTrigger asChild>
        {trigger || (
          <Button variant="outline">
            <Eye className="h-4 w-4 mr-2" /> Предпросмотр
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-w-[700px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {lang === "en" ? "Prescription preview" : "Предпросмотр рецепта"}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap gap-2 mb-4 items-center">
          <div className="inline-flex rounded-md border overflow-hidden" role="group" aria-label="Язык бланка">
            <button
              type="button"
              onClick={() => setLang("ru")}
              className={`px-3 py-1.5 text-xs font-medium transition ${lang === "ru" ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
              title="Русский"
            >
              RU
            </button>
            <button
              type="button"
              onClick={() => setLang("en")}
              className={`px-3 py-1.5 text-xs font-medium border-l transition ${lang === "en" ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
              title="English"
            >
              EN
            </button>
          </div>
          <Button variant="outline" onClick={() => setRevision((v) => v + 1)}>Сбросить к оригиналу</Button>
          <Button onClick={handlePrint}>
            <Printer className="h-4 w-4 mr-2" />
            {many
              ? (lang === "en" ? `Print selected (${selectedCount})` : `Печать выбранных (${selectedCount})`)
              : (lang === "en" ? "Print" : "Печать")}
          </Button>
          <Button
            variant="outline"
            onClick={async () => {
              const node = printRef.current?.querySelector<HTMLElement>(`[data-rx-blank="${shown}"]`);
              if (!node) return;
              const name = prescription?.patient_name?.replace(/\s+/g, "_") || "prescription";
              const suffix = lang === "en" ? "prescription" : "рецепт";
              await exportNodeToPdf(node, `${name}_${suffix}${many ? `_${shown + 1}` : ""}.pdf`);
            }}
          >
            <FileDown className="h-4 w-4 mr-2" />
            {many
              ? (lang === "en" ? "Download PDF (this form)" : "Скачать PDF (этот бланк)")
              : (lang === "en" ? "Download PDF" : "Скачать PDF")}
          </Button>
          {lang === "en" && (
            <span className="text-[11px] text-muted-foreground ml-1">
              MHH препаратов подставится после утверждения батч-перевода каталога
            </span>
          )}
        </div>
        {lang === "en" && (
          <div className="mb-3 p-2 rounded border bg-muted/30">
            <label className="text-[11px] font-medium text-muted-foreground block mb-1">
              Patient full name (auto-transliterated per RF passport / ICAO 9303)
            </label>
            <Input
              value={latinName}
              onChange={(e) => setLatinName(e.target.value)}
              placeholder={autoLatin}
              className="h-8 text-sm"
            />
            <div className="text-[10px] text-muted-foreground mt-1">
              edit if differs from passport
            </div>
          </div>
        )}
        <RxBlankPager
          prescriptions={listForPrint}
          lang={lang}
          editable
          resetKey={revision}
          current={shown}
          onCurrentChange={setCurrent}
          checked={checked}
          onCheckedChange={setChecked}
          containerRef={printRef}
        />
      </DialogContent>
    </Dialog>
  );
}
