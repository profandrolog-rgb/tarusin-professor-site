# Выбор препаратов перед выпиской рецептов

Изменения максимальной длины ответов уже находятся в коммите `25275a6f`, который также является последним коммитом `origin/main`. Дополнительного коммита для них не требуется.

## Только запрошенные изменения

- Постоянно видимый список названий с галочками над бланками: можно снять отметку с любого препарата, не листая все рецепты. Создаются только отмеченные рецепты.
- Поздний ответ «Уточнить» сохраняет актуальный выбор препаратов и не возвращает снятые отметки.
- При исключении во время уточнения появляется сообщение, выбор сохраняется, повторный запуск остаётся доступен.
- Вход, сессия, маршруты, роли, модели ИИ, печать и сохранённые назначения не изменяются.

## Проверки

В отдельной копии прошли 11 тестов: выбор препаратов, сохранение отметок при позднем ответе, повтор после ошибки, прежнее листание и выборочная печать. Живой отказ распознавания пока не воспроизведён: для вызова нужна действующая сессия врача; инструмент проверки сейчас получает 401 без сессии. Это не доказывает ошибку входа у пользователя. Причину серверного отказа не утверждаю. Уточнение, какой именно вид распознавания не работает, задано отдельной карточкой.

## Файлы и полный точный diff

Меняются окно подготовки рецептов и новый тест. Другие файлы приложения не меняются.

```diff
--- a/src/components/cabinet/RxItemsPreviewDialog.tsx
+++ b/src/components/cabinet/RxItemsPreviewDialog.tsx
@@ -52,6 +52,10 @@
 }: Props) {
   const [normalizing, setNormalizing] = useState<string[]>([]);
   const autoDone = useRef(false);
+  const latestItems = useRef(items);
+  latestItems.current = items;
+  const dialogOpen = useRef(open);
+  dialogOpen.current = open;
   // Листание: по одному рецепту крупно либо все списком.
   const [view, setView] = useState<"one" | "list">("one");
   const [page, setPage] = useState(0);
@@ -88,10 +92,11 @@
         });
         return;
       }
+      if (!dialogOpen.current) return;
       const byId = new Map(targets.map((t, i) => [t._id, normalized[i]]));
       let unresolved = 0;
       onItemsChange(
-        items.map((it) => {
+        latestItems.current.map((it) => {
           const n = byId.get(it._id);
           if (!n) return it;
           const latin = n.medication_latin_name || it.medication_latin_name;
@@ -117,6 +122,10 @@
           description: "Впишите латынь в поле Rp вручную перед печатью.",
         });
       }
+    } catch {
+      toast.error("Не удалось уточнить препараты", {
+        description: "Выбор и введённые поля сохранены. Повторите «Уточнить» или заполните поля вручную.",
+      });
     } finally {
       setNormalizing([]);
     }
@@ -196,6 +205,18 @@
                   Уточнить все
                 </Button>
               </div>
+            </div>
+            <div className="flex flex-wrap gap-2" aria-label="Выбор препаратов для выписки">
+              {items.map((it, idx) => (
+                <label key={it._id} className="flex items-center gap-2 rounded-md border px-2 py-1 text-sm cursor-pointer">
+                  <Checkbox
+                    checked={it._selected}
+                    onCheckedChange={(v) => update(it._id, { _selected: v === true })}
+                    aria-label={`Выписать рецепт: ${it.medication_ru_name || it.medication_latin_name || `препарат ${idx + 1}`}`}
+                  />
+                  {it.medication_ru_name || it.medication_latin_name || `Препарат ${idx + 1}`}
+                </label>
+              ))}
             </div>
             {cyrillicWarnings > 0 && (
               <div className="flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">
--- /dev/null
+++ b/src/test/rxSelection.test.tsx
@@ -0,0 +1,49 @@
+import { useState } from "react";
+import { describe, it, expect, vi, afterEach } from "vitest";
+import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
+import { RxItemsPreviewDialog, type EditableRxItem } from "@/components/cabinet/RxItemsPreviewDialog";
+import { normalizeRxItems } from "@/lib/prescriptions/normalizeRx";
+import { toast } from "sonner";
+vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn() } }));
+vi.mock("@/lib/prescriptions/normalizeRx", async (orig) => ({
+  ...(await orig<typeof import("@/lib/prescriptions/normalizeRx")>()),
+  normalizeRxItems: vi.fn(),
+}));
+const drug = (id: string): EditableRxItem => ({
+  _id: id, _selected: true, _needsLookup: false,
+  medication_ru_name: `Препарат ${id}`, medication_latin_name: `Drug${id}`,
+  dosage_form: "tabulettae", dose: "", quantity: 1, frequency: "", duration: "",
+});
+function Host({ confirm }: { confirm: ReturnType<typeof vi.fn> }) {
+  const [items, setItems] = useState([drug("1"), drug("2"), drug("3")]);
+  return <RxItemsPreviewDialog open onOpenChange={() => {}} items={items} onItemsChange={setItems} onConfirm={confirm} />;
+}
+afterEach(() => { cleanup(); vi.clearAllMocks(); });
+describe("выбор препаратов перед выпиской", () => {
+  it("создаёт рецепты только для отмеченных препаратов, включая неоткрытый бланк", () => {
+    const confirm = vi.fn(); render(<Host confirm={confirm} />);
+    fireEvent.click(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" }));
+    fireEvent.click(screen.getByRole("button", { name: "Открыть форму рецептов (2)" }));
+    expect(confirm.mock.calls[0][0].map((d: EditableRxItem) => d.medication_ru_name)).toEqual(["Препарат 1", "Препарат 3"]);
+  });
+  it("позднее уточнение не возвращает снятую галочку", async () => {
+    let resolve!: (v: any) => void;
+    vi.mocked(normalizeRxItems).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
+    const confirm = vi.fn(); render(<Host confirm={confirm} />);
+    fireEvent.click(screen.getByRole("button", { name: "Уточнить все" }));
+    fireEvent.click(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" }));
+    await act(async () => resolve([1, 2, 3].map(id => ({ ...drug(String(id)), source: "cache", confidence: 1 }))));
+    expect(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" })).not.toBeChecked();
+    fireEvent.click(screen.getByRole("button", { name: "Открыть форму рецептов (2)" }));
+    expect(confirm.mock.calls[0][0]).toHaveLength(2);
+  });
+  it("ошибка уточнения сохраняет выбор и разрешает повторный запуск", async () => {
+    vi.mocked(normalizeRxItems).mockRejectedValueOnce(new Error("transport"));
+    render(<Host confirm={vi.fn()} />);
+    fireEvent.click(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" }));
+    fireEvent.click(screen.getByRole("button", { name: "Уточнить все" }));
+    await waitFor(() => expect(toast.error).toHaveBeenCalled());
+    expect(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" })).not.toBeChecked();
+    expect(screen.getByRole("button", { name: "Уточнить все" })).toBeEnabled();
+  });
+});
```

Коммит и выкладка этих новых правок не выполняются без отдельного разрешения.
